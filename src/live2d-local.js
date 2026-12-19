// 本机模型文件夹浏览 / 扫描 / 读文件（Node 侧，只给本地 server.mjs 用）。
//
// 目的：桌面版（WebView2）不走系统原生的“选择此网站可以查看的文件夹”弹窗，也不触发浏览器
// 权限请求；改用应用内自绘的文件夹浏览器，通过本机 127.0.0.1 的 HTTP API 列目录、扫描模型、
// 按模型引用读取文件。只允许回环地址访问，响应不带 CORS 头；文件读取用扫描时签发的随机 token
// 限制在所选根目录内，避免任意路径读取。
import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import os from 'node:os';
import { randomBytes } from 'node:crypto';
import {
  MAX_MODELS,
  MAX_SCAN_DEPTH,
  SKIP_DIRS,
  applyModelDisplayName,
  collectModelFilePaths,
  isModelJsonCandidatePath,
  isModelJsonPath,
  looksLikeModelJson,
  modelDisplayNameFromJson,
  modelMetaFromJson,
  normalizeRelPath,
} from './live2d-library.js';

const MAX_SCAN_FILES = 60000;
const TOKEN_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_TOKENS = 64;
const MAX_DIRS = 1500;

const LOCAL_MIME = {
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.txt': 'text/plain; charset=utf-8',
  '.moc': 'application/octet-stream',
  '.moc3': 'application/octet-stream',
  '.mtn': 'application/octet-stream',
  '.motion3.json': 'application/json; charset=utf-8',
  '.exp3.json': 'application/json; charset=utf-8',
  '.exp.json': 'application/json; charset=utf-8',
  '.physics3.json': 'application/json; charset=utf-8',
  '.physics.json': 'application/json; charset=utf-8',
  '.pose3.json': 'application/json; charset=utf-8',
  '.cdi3.json': 'application/json; charset=utf-8',
};

function cleanInputPath(raw) {
  let p = String(raw == null ? '' : raw).trim();
  if ((p.startsWith('"') && p.endsWith('"')) || (p.startsWith("'") && p.endsWith("'"))) p = p.slice(1, -1).trim();
  if (!p) return '';
  if (/^~(?=$|[\\/])/.test(p)) p = join(os.homedir(), p.replace(/^~[\\/]?/, ''));
  return p;
}

function isSkippedDirName(name) {
  if (!name || name.startsWith('.')) return true;
  if (SKIP_DIRS.has(name)) return true;
  return name === '$RECYCLE.BIN' || name === 'System Volume Information' || name === 'node_modules';
}

function isInside(rootAbs, targetAbs) {
  const rel = relative(rootAbs, targetAbs);
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel);
}

function localMime(file) {
  const lower = file.toLowerCase();
  for (const ext of ['.motion3.json', '.exp3.json', '.exp.json', '.physics3.json', '.physics.json', '.pose3.json', '.cdi3.json']) {
    if (lower.endsWith(ext)) return LOCAL_MIME[ext];
  }
  return LOCAL_MIME[extname(lower)] || 'application/octet-stream';
}

function makeShortcuts(projectRoot) {
  const out = [];
  const seen = new Set();
  const add = (label, p, extra = {}) => {
    if (!p) return;
    let abs;
    try { abs = resolve(p); } catch { return; }
    if (!existsSync(abs)) return;
    try { if (!statSync(abs).isDirectory()) return; } catch { return; }
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ label, path: abs, ...extra });
  };
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const drive = `${letter}:\\`;
    if (existsSync(drive)) {
      try { if (statSync(drive).isDirectory()) add(`${letter}: 盘`, drive, { drive: true }); } catch {}
    }
  }
  add('用户目录', os.homedir());
  add('项目目录', projectRoot);
  add('Live2D 测试模型', join(projectRoot, 'test', 'assets', 'live2d'));
  return out;
}

export function createLive2DLocal({ projectRoot }) {
  const projectRootAbs = resolve(projectRoot || process.cwd());
  const tokens = new Map();

  function pruneTokens() {
    const now = Date.now();
    for (const [k, v] of tokens) if (!v || v.expiresAt <= now) tokens.delete(k);
    while (tokens.size > MAX_TOKENS) {
      const first = tokens.keys().next().value;
      if (first === undefined) break;
      tokens.delete(first);
    }
  }

  function rememberRoot(rootAbs) {
    pruneTokens();
    const token = randomBytes(12).toString('hex');
    tokens.set(token, { root: rootAbs, expiresAt: Date.now() + TOKEN_TTL_MS });
    return token;
  }

  function tokenRoot(token) {
    pruneTokens();
    const entry = tokens.get(String(token || ''));
    if (!entry || entry.expiresAt <= Date.now()) return '';
    return entry.root;
  }

  function safeJoin(rootAbs, rel) {
    const norm = normalizeRelPath(rel);
    if (!norm || isAbsolute(rel)) return '';
    const abs = resolve(rootAbs, norm);
    if (!isInside(rootAbs, abs)) return '';
    return abs;
  }

  function shortcuts() {
    return makeShortcuts(projectRootAbs);
  }

  // 列目录：空路径返回快捷入口 / 磁盘；绝对或相对路径返回该目录的子文件夹。
  async function list(rawPath) {
    const shortcutsList = shortcuts();
    const input = cleanInputPath(rawPath);
    if (!input) {
      return { ok: true, path: '', name: '', parent: null, dirs: [], shortcuts: shortcutsList, roots: shortcutsList };
    }
    let abs;
    try { abs = await realpath(resolve(input)); } catch { return { ok: false, error: `找不到文件夹：${input}` }; }
    let st;
    try { st = await stat(abs); } catch { return { ok: false, error: `无法读取：${input}` }; }
    if (!st.isDirectory()) return { ok: false, error: '这个路径不是文件夹' };
    let entries = [];
    try { entries = await readdir(abs, { withFileTypes: true }); } catch (err) { return { ok: false, error: `无法读取文件夹：${String((err && err.message) || err)}` }; }
    const dirs = [];
    for (const e of entries) {
      if (!e || !e.isDirectory() || e.isSymbolicLink()) continue;
      if (isSkippedDirName(e.name)) continue;
      dirs.push({ name: e.name, path: join(abs, e.name) });
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    const parentAbs = dirname(abs);
    const parent = parentAbs && parentAbs !== abs ? parentAbs : null;
    return {
      ok: true,
      path: abs,
      name: basename(abs) || abs,
      parent,
      dirs: dirs.slice(0, MAX_DIRS),
      truncated: dirs.length > MAX_DIRS,
      shortcuts: shortcutsList,
      roots: shortcutsList,
    };
  }

  async function scanNative(rootAbs) {
    let base;
    try { base = await realpath(rootAbs); } catch { throw new Error(`找不到文件夹：${rootAbs}`); }
    const st = await stat(base);
    if (!st.isDirectory()) throw new Error('这个路径不是文件夹');
    const entries = [];
    const errors = [];
    let truncated = false;
    let fileCount = 0;
    async function walk(dirAbs, rel, depth) {
      let items;
      try { items = await readdir(dirAbs, { withFileTypes: true }); } catch (err) {
        errors.push({ path: rel || '.', error: String((err && err.message) || err) });
        return;
      }
      items.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      for (const e of items) {
        if (!e || e.isSymbolicLink()) continue;
        if (!e.name || e.name.startsWith('.') || SKIP_DIRS.has(e.name)) continue;
        const name = e.name;
        const relPath = rel ? `${rel}/${name}` : name;
        if (e.isDirectory()) {
          if (depth < MAX_SCAN_DEPTH) await walk(join(dirAbs, name), relPath, depth + 1);
          continue;
        }
        if (!e.isFile()) continue;
        fileCount++;
        if (fileCount > MAX_SCAN_FILES) { truncated = true; return; }
        const standard = isModelJsonPath(name);
        if (!isModelJsonCandidatePath(relPath)) continue;
        // 标准命名的模型文件已达上限：不再读取后续模型，保持原有读取上限
        if (standard && entries.length >= MAX_MODELS) { truncated = true; continue; }
        try {
          const text = await readFile(join(dirAbs, name), 'utf8');
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object') throw new Error('模型 JSON 不是对象');
          if (!standard && !looksLikeModelJson(parsed)) continue;
          if (entries.length >= MAX_MODELS) { truncated = true; continue; }
          const meta = { modelPath: relPath, ...modelMetaFromJson(relPath, parsed) };
          applyModelDisplayName(meta, relPath, basename(base));
          entries.push(meta);
        } catch (err) {
          // 任意命名的 JSON 解析失败 / 不是对象：不是模型，静默忽略
          if (standard) errors.push({ path: relPath, error: String((err && err.message) || err) });
        }
      }
    }
    await walk(base, '', 0);
    entries.sort((a, b) => {
      const da = a.modelPath.split('/').length;
      const db = b.modelPath.split('/').length;
      return da !== db ? da - db : a.modelPath.localeCompare(b.modelPath);
    });
    return { base, entries, errors, truncated, fileCount };
  }

  async function scan(rawPath) {
    const input = cleanInputPath(rawPath);
    if (!input) return { ok: false, error: '请选择或粘贴一个文件夹路径' };
    let rootAbs;
    try { rootAbs = await realpath(resolve(input)); } catch { return { ok: false, error: `找不到文件夹：${input}` }; }
    let dirStat;
    try { dirStat = await stat(rootAbs); } catch { return { ok: false, error: `无法读取：${input}` }; }
    if (!dirStat.isDirectory()) return { ok: false, error: '这个路径不是文件夹' };
    let result;
    try { result = await scanNative(rootAbs); } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
    const token = rememberRoot(result.base);
    return {
      ok: true,
      token,
      root: result.base,
      name: basename(result.base) || result.base,
      entries: result.entries,
      errors: result.errors,
      truncated: result.truncated,
      fileCount: result.fileCount,
      shortcuts: shortcuts(),
    };
  }

  // 返回某个模型需要读取的文件清单（相对根目录）；浏览器端再逐文件取回构造 File。
  async function modelFiles(token, modelPath) {
    const rootAbs = tokenRoot(token);
    if (!rootAbs) return { ok: false, code: 'token', error: '模型库授权已过期，请重新扫描文件夹' };
    const mp = normalizeRelPath(modelPath);
    if (!mp || mp.startsWith('..') || isAbsolute(mp)) return { ok: false, error: '模型路径无效' };
    const absModel = safeJoin(rootAbs, mp);
    if (!absModel) return { ok: false, error: '模型路径不在所选文件夹内' };
    let parsed;
    try {
      parsed = JSON.parse(await readFile(absModel, 'utf8'));
    } catch (err) {
      return { ok: false, error: `模型 JSON 读取失败：${String((err && err.message) || err)}` };
    }
    const paths = collectModelFilePaths(mp, parsed);
    const files = [];
    const missing = [];
    for (const rel of paths) {
      const abs = safeJoin(rootAbs, rel);
      if (!abs) { missing.push(rel); continue; }
      try {
        const st = await stat(abs);
        if (!st.isFile()) { missing.push(rel); continue; }
        files.push({ rel, size: st.size });
      } catch { missing.push(rel); }
    }
    return { ok: true, root: rootAbs, modelPath: mp, name: modelDisplayNameFromJson(mp, parsed), files, missing };
  }

  // 读取模型引用到的单个文件；必须带有效 token 且路径位于该 token 的根目录内。
  async function fileFor(token, rel) {
    const rootAbs = tokenRoot(token);
    if (!rootAbs) return { ok: false, code: 'token', error: '模型库授权已过期，请重新扫描文件夹' };
    const abs = safeJoin(rootAbs, rel);
    if (!abs) return { ok: false, error: '文件路径不在所选文件夹内' };
    let real;
    try { real = await realpath(abs); } catch { return { ok: false, error: '文件不存在' }; }
    if (!isInside(rootAbs, real)) return { ok: false, error: '文件路径不在所选文件夹内' };
    let st;
    try { st = await stat(real); } catch { return { ok: false, error: '文件不存在' }; }
    if (!st.isFile()) return { ok: false, error: '不是文件' };
    if (st.size > 80 * 1024 * 1024) return { ok: false, error: '文件过大（>80MB）' };
    let data;
    try { data = await readFile(real); } catch (err) { return { ok: false, error: `读取失败：${String((err && err.message) || err)}` }; }
    return { ok: true, data, mime: localMime(real), size: data.length, name: basename(real) };
  }

  return { list, scan, modelFiles, fileFor, shortcuts };
}
