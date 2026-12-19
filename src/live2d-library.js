// Live2D 模型库：扫描文件夹里的全部模型、按模型读取引用文件、记住文件夹句柄。
// 不依赖页面 DOM；Node 下也能用（File / Blob 需要 Node 20+，IndexedDB 会安全降级）。
//
// 设计目标：
// - 用户选一个“总文件夹”（可以是模型集合 / 模型下载目录），递归找出里面所有
//   .model3.json / .model.json，而不是只能加载第一个；
// - 每个模型按自己的 JSON 引用读取所需文件（moc / 贴图 / 物理 / 动作 / 表情 / 声音），
//   不再把整个文件夹所有模型的贴图都塞给一次加载；
// - 目录句柄（File System Access API）存入 IndexedDB，下次打开可以恢复模型库；
// - 不支持目录句柄 / 权限未授予时由调用方回退到 <input webkitdirectory> / 拖拽。

// 兼容常见命名：model.json / model3.json / *.model.json / *.model3.json
// （很多 moc2 模型包直接叫 model.json，例如 data/model.moc + model.json 的结构）
// 另外支持任意命名的模型 JSON（例如 rem.json）：路径只是候选，读取后再按内容确认，见 looksLikeModelJson。
export const MODEL_JSON_RE = /(?:^|\/)(?:[^/]+\.)?model3?\.json$/i;
// 已知素材目录：任意命名的模型 JSON 探测不读取这些目录里的 JSON；标准命名保持原有识别行为
export const MODEL_ASSET_DIRS = new Set([
  'motions', 'motion', 'expressions', 'expression', 'sounds', 'sound', 'textures', 'texture', 'physics', 'pose',
]);
// 明显不是模型定义的 JSON：表情 / 动作 / 物理 / 姿势 / 显示信息 / 设置 / 用户配置
const NON_MODEL_JSON_RE = /(?:^|\.)(?:exp3?|motion3?|physics3?|pose3?|cdi3|settings|user)\.json$/i;
export const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '.certs', '.desktop-profile', '.chrome-mocap-profile',
  'vendor', 'dist', 'build', 'out', '__pycache__', '.venv', 'venv',
]);
export const MAX_SCAN_DEPTH = 8;
export const MAX_MODELS = 300;
const MAX_SCAN_FILES = 60000;
const DB_NAME = 'mos-live2d-library';
const STORE = 'kv';
const ROOTS_KEY = 'roots';
const LAST_KEY = 'mocap.live2d.lastModel';

export function normalizeRelPath(p) {
  const raw = String(p || '').replace(/\\/g, '/');
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { parts.pop(); continue; }
    parts.push(seg);
  }
  return parts.join('/');
}

export function dirname(p) {
  const s = normalizeRelPath(p);
  const i = s.lastIndexOf('/');
  return i >= 0 ? s.slice(0, i) : '';
}

export function basename(p) {
  const s = normalizeRelPath(p);
  const i = s.lastIndexOf('/');
  return i >= 0 ? s.slice(i + 1) : s;
}

export function isModelJsonPath(p) {
  return MODEL_JSON_RE.test(String(p || ''));
}

// 是否是“可能为模型定义”的 JSON 路径：
// - 标准命名保持原有行为；
// - 其它命名只排除隐藏文件、已知素材目录与明显不是模型的 JSON，读取后再用 looksLikeModelJson 确认。
export function isModelJsonCandidatePath(p) {
  const s = normalizeRelPath(p);
  if (!s) return false;
  const base = basename(s);
  if (!/\.json$/i.test(base) || base.startsWith('.')) return false;
  const dirs = s.split('/').slice(0, -1);
  if (dirs.some((seg) => !seg || seg.startsWith('.') || SKIP_DIRS.has(seg))) return false;
  if (isModelJsonPath(s)) return true;
  if (NON_MODEL_JSON_RE.test(base)) return false;
  if (dirs.some((seg) => MODEL_ASSET_DIRS.has(seg.toLowerCase()))) return false;
  return true;
}

// 按内容判断是否像 Live2D 模型定义（只用于非标准命名的模型 JSON）：
// - moc3：带对象类型的 FileReferences（通常同时有 Version）；
// - moc2：有非空字符串 model，且至少带 textures / motions / expressions / physics / pose 之一。
export function looksLikeModelJson(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const fileRefs = parsed.FileReferences;
  if (fileRefs && typeof fileRefs === 'object' && !Array.isArray(fileRefs)) return true;
  if (typeof parsed.model !== 'string' || !parsed.model.trim()) return false;
  return ['textures', 'motions', 'expressions', 'physics', 'pose'].some((key) => {
    const v = parsed[key];
    if (v == null) return false;
    return typeof v === 'string' ? !!v.trim() : typeof v === 'object';
  });
}

export function modelKindFromPath(p) {
  return /(?:^|\/)(?:[^/]+\.)?model3\.json$/i.test(String(p || '')) ? 4 : 2;
}

// 按内容判断 moc3 / moc2：moc3 定义一定带 FileReferences，因此任意命名的 moc3 也能正确识别；
// 其它情况沿用路径规则（model3.json -> 4，其余非 model3 一律按 moc2）。
export function modelKindFromJson(modelPath, parsed) {
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const fileRefs = parsed.FileReferences;
    if (fileRefs && typeof fileRefs === 'object' && !Array.isArray(fileRefs)) return 4;
  }
  return modelKindFromPath(modelPath);
}

export function modelNameFromPath(p) {
  const base = basename(p);
  let name = base.replace(/(?:^|\.)?model3?\.json$/i, '').replace(/\.$/, '');
  // 任意命名的模型 JSON（如 rem.json）：用去掉 .json 的文件名作为显示名
  if (name === base && /\.json$/i.test(name)) name = name.replace(/\.json$/i, '');
  if (!name || /^(model|model3)$/i.test(name)) {
    // model.json / model3.json 这种通用文件名：用父文件夹名作为显示名
    const parts = String(p || '').split('/').filter(Boolean);
    const parent = parts.length > 1 ? parts[parts.length - 2] : '';
    if (parent && !/^(model|model3)$/i.test(parent)) name = parent;
  }
  return name || 'model';
}

// 模型 JSON 自带字符串 name 时优先用于显示（如任意命名 JSON 里的 "name": "custom-rem"）；
// 否则沿用路径规则（通用 model.json 用文件夹名、自定义文件名用去掉 .json 的文件名）。
export function modelNameFromJson(modelPath, parsed) {
  const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed.name : '';
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return modelNameFromPath(modelPath);
}

// 扫描 / 加载时对显示名的兼容修正：通用命名 model.json / model3.json 沿用原有规则
// （直接选中模型文件夹时用根文件夹名；嵌套时用父文件夹名），避免改变已有模型库的显示名；
// 其它命名使用 modelNameFromJson（优先 JSON 里的 name，其次去掉 .json 的文件名）。
export function applyModelDisplayName(meta, modelPath, rootName) {
  if (!meta) return meta;
  const p = normalizeRelPath(modelPath);
  if (!/^(?:model|model3)\.json$/i.test(basename(p))) return meta;
  if (p.includes('/')) meta.name = modelNameFromPath(p);
  else meta.name = rootName || modelNameFromPath(p);
  return meta;
}

// buildModelFromFiles / buildModelFromUrl 等非扫描路径使用的显示名，规则与扫描结果一致。
export function modelDisplayNameFromJson(modelPath, parsed, rootName = '') {
  return applyModelDisplayName({ name: modelNameFromJson(modelPath, parsed) }, modelPath, rootName).name;
}

// 把模型 JSON 里的相对引用解析成“相对所选根目录”的路径；越出根目录 / 绝对 URL 返回空串。
export function resolveModelRef(modelPath, ref) {
  if (typeof ref !== 'string') return '';
  let r = ref.trim();
  if (!r) return '';
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(r)) return '';
  if (/^[a-zA-Z]:[\\/]/.test(r) || r.startsWith('/')) return '';
  r = r.replace(/\\/g, '/').replace(/[?#].*$/, '');
  const base = dirname(modelPath);
  const raw = (base ? base + '/' : '') + r;
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return '';
      parts.pop();
      continue;
    }
    parts.push(seg);
  }
  return parts.join('/');
}

// 从模型 JSON 收集加载这个模型所需的所有文件（含跨目录的共享声音等，只要仍在所选根目录内）。
export function collectModelFilePaths(modelPath, parsed) {
  const mp = normalizeRelPath(modelPath);
  const paths = new Set(mp ? [mp] : []);
  const refs = (parsed && (parsed.FileReferences || parsed)) || {};
  const add = (v) => {
    const rel = resolveModelRef(mp, v);
    if (rel) paths.add(rel);
  };
  add(refs.Moc ?? refs.moc ?? refs.model);
  add(refs.Physics ?? refs.physics);
  add(refs.Pose ?? refs.pose);
  add(refs.DisplayInfo ?? refs.displayInfo);
  const textures = refs.Textures ?? refs.textures;
  if (Array.isArray(textures)) textures.forEach(add);
  const exprs = refs.Expressions ?? refs.expressions;
  if (Array.isArray(exprs)) exprs.forEach((e) => add(e && (e.File ?? e.file)));
  const motions = refs.Motions ?? refs.motions;
  if (motions && typeof motions === 'object') {
    for (const group of Object.values(motions)) {
      if (!Array.isArray(group)) continue;
      for (const m of group) {
        add(m && (m.File ?? m.file));
        add(m && (m.Sound ?? m.sound));
      }
    }
  }
  return Array.from(paths);
}

export function modelMetaFromJson(modelPath, parsed) {
  const refs = (parsed && (parsed.FileReferences || parsed)) || {};
  const exprRefs = refs.Expressions ?? refs.expressions ?? [];
  const expressions = (Array.isArray(exprRefs) ? exprRefs : [])
    .map((e, i) => (e && (e.Name ?? e.name)) || ('expr' + i))
    .filter(Boolean);
  const motionMap = refs.Motions ?? refs.motions ?? {};
  const motions = motionMap && typeof motionMap === 'object' ? Object.keys(motionMap) : [];
  return {
    name: modelNameFromJson(modelPath, parsed),
    kind: modelKindFromJson(modelPath, parsed),
    dir: dirname(modelPath),
    expressions,
    motions,
    expressionCount: expressions.length,
    motionCount: motions.length,
  };
}

function pathHasSkippedDir(p) {
  const parts = String(p || '').split('/');
  for (let i = 0; i < parts.length - 1; i++) {
    const seg = parts[i];
    if (!seg || seg.startsWith('.') || SKIP_DIRS.has(seg)) return true;
  }
  return false;
}

function sortModelEntries(entries) {
  return entries.sort((a, b) => {
    const da = a.modelPath.split('/').length;
    const db = b.modelPath.split('/').length;
    if (da !== db) return da - db;
    return a.modelPath.localeCompare(b.modelPath);
  });
}

async function readMetaFromFile(file, modelPath, errors) {
  const standard = isModelJsonPath(modelPath);
  let parsed;
  try {
    parsed = JSON.parse(await file.text());
  } catch (err) {
    // 标准命名的模型 JSON 解析失败仍要报告；任意命名的 JSON 解析失败说明它不是模型，静默忽略
    if (standard) errors.push({ path: modelPath, error: String((err && err.message) || err) });
    return null;
  }
  if (!parsed || typeof parsed !== 'object') {
    if (standard) errors.push({ path: modelPath, error: '模型 JSON 不是对象' });
    return null;
  }
  if (!standard && !looksLikeModelJson(parsed)) return null;
  return { modelPath, ...modelMetaFromJson(modelPath, parsed) };
}

export function rootNameFromFiles(files) {
  const names = Array.from(files || []).map((f) => normalizeRelPath(f.relPath || f.webkitRelativePath || f.name)).filter(Boolean);
  if (!names.length) return '模型文件夹';
  if (!names.some((n) => n.includes('/'))) return '拖入的模型';
  const first = names[0].split('/')[0];
  if (names.every((n) => n.split('/')[0] === first)) return first;
  return '拖入的模型';
}

// 从 <input webkitdirectory> / 拖拽得到的 File 列表扫描全部模型（每个模型带动作组 / 表情数量）。
export async function scanFileList(files, opts = {}) {
  const list = Array.from(files || []);
  const map = new Map();
  for (const f of list) {
    const p = normalizeRelPath(f.relPath || f.webkitRelativePath || f.name);
    if (p && !map.has(p)) map.set(p, f);
  }
  const modelPaths = Array.from(map.keys())
    .filter((p) => isModelJsonCandidatePath(p) && !pathHasSkippedDir(p))
    .sort((a, b) => {
      const da = a.split('/').length;
      const db = b.split('/').length;
      return da !== db ? da - db : a.localeCompare(b);
    });
  const maxModels = opts.maxModels || MAX_MODELS;
  const entries = [];
  const errors = [];
  let truncated = false;
  for (const mp of modelPaths) {
    const standard = isModelJsonPath(mp);
    // 标准命名的模型文件已达上限：不再读取后续模型，保持原有读取上限
    if (standard && entries.length >= maxModels) { truncated = true; break; }
    const meta = await readMetaFromFile(map.get(mp), mp, errors);
    if (!meta) continue;
    if (entries.length >= maxModels) { truncated = true; continue; }
    entries.push(meta);
  }
  sortModelEntries(entries);
  const rootName = rootNameFromFiles(list);
  // 通用 model.json / model3.json 的显示名保留原有规则（父文件夹名 / 直接选中模型文件夹时用根文件夹名）
  const rootOverride = rootName && rootName !== '拖入的模型' ? rootName : '';
  for (const e of entries) applyModelDisplayName(e, e.modelPath, rootOverride);
  return { entries, errors, truncated, rootName, fileCount: map.size, modelCount: entries.length };
}

async function listDirectory(dirHandle) {
  const out = [];
  if (!dirHandle) return out;
  try {
    if (typeof dirHandle.entries === 'function') {
      for await (const pair of dirHandle.entries()) {
        if (Array.isArray(pair)) out.push([pair[0], pair[1]]);
      }
      return out;
    }
  } catch {}
  try {
    if (typeof dirHandle.values === 'function') {
      for await (const h of dirHandle.values()) {
        if (h && h.name) out.push([h.name, h]);
      }
      return out;
    }
  } catch {}
  try {
    if (typeof dirHandle[Symbol.asyncIterator] === 'function') {
      for await (const h of dirHandle) {
        if (Array.isArray(h)) out.push([h[0], h[1]]);
        else if (h && h.name) out.push([h.name, h]);
      }
    }
  } catch {}
  return out;
}

// 递归扫描 FileSystemDirectoryHandle（File System Access API），返回所有模型的元数据。
export async function scanDirectoryHandle(rootHandle, opts = {}) {
  const maxDepth = opts.maxDepth ?? MAX_SCAN_DEPTH;
  const maxModels = opts.maxModels ?? MAX_MODELS;
  const entries = [];
  const errors = [];
  let truncated = false;
  let fileCount = 0;
  const queue = [{ dir: rootHandle, rel: '', depth: 0 }];
  while (queue.length) {
    const { dir, rel, depth } = queue.shift();
    let items = await listDirectory(dir);
    items.sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    for (const [name, handle] of items) {
      if (!name || name.startsWith('.') || SKIP_DIRS.has(name)) continue;
      const p = rel ? rel + '/' + name : name;
      if (handle && handle.kind === 'directory') {
        if (depth < maxDepth) queue.push({ dir: handle, rel: p, depth: depth + 1 });
        continue;
      }
      fileCount++;
      if (fileCount > MAX_SCAN_FILES) { truncated = true; break; }
      const standard = isModelJsonPath(name);
      if (!isModelJsonCandidatePath(p)) continue;
      // 标准命名的模型文件已达上限：不再读取后续模型，保持原有读取上限
      if (standard && entries.length >= maxModels) { truncated = true; continue; }
      try {
        const file = await handle.getFile();
        const parsed = JSON.parse(await file.text());
        if (!parsed || typeof parsed !== 'object') throw new Error('模型 JSON 不是对象');
        if (!standard && !looksLikeModelJson(parsed)) continue;
        if (entries.length >= maxModels) { truncated = true; continue; }
        const meta = { modelPath: p, ...modelMetaFromJson(p, parsed) };
        // 通用 model.json / model3.json 的显示名保留原有规则（直接选模型文件夹时用文件夹名）
        applyModelDisplayName(meta, p, (rootHandle && rootHandle.name) || '');
        entries.push(meta);
      } catch (err) {
        // 任意命名的 JSON 解析失败 / 不是对象：不是模型，静默忽略
        if (standard) errors.push({ path: p, error: String((err && err.message) || err) });
      }
    }
    if (truncated && fileCount > MAX_SCAN_FILES) break;
  }
  sortModelEntries(entries);
  return { entries, errors, truncated, fileCount, rootName: (rootHandle && rootHandle.name) || '' };
}

export async function getFileFromHandle(rootHandle, relPath) {
  const parts = normalizeRelPath(relPath).split('/').filter(Boolean);
  if (!parts.length) throw new Error('空文件路径');
  let dir = rootHandle;
  for (let i = 0; i < parts.length - 1; i++) {
    dir = await dir.getDirectoryHandle(parts[i], { create: false });
  }
  const fh = await dir.getFileHandle(parts[parts.length - 1], { create: false });
  return await fh.getFile();
}

// 只读取某个模型真正引用到的文件，构造带 webkitRelativePath 的 File[]，交给 buildModelFromFiles。
export async function readModelFilesFromHandle(rootHandle, entryOrPath) {
  const modelPath = normalizeRelPath(typeof entryOrPath === 'string' ? entryOrPath : (entryOrPath && (entryOrPath.modelPath || entryOrPath.path)));
  if (!modelPath) throw new Error('模型路径为空');
  if (!isModelJsonCandidatePath(modelPath)) throw new Error('模型路径不是模型定义 JSON');
  const standard = isModelJsonPath(modelPath);
  const modelFile = await getFileFromHandle(rootHandle, modelPath);
  let parsed;
  try {
    parsed = JSON.parse(await modelFile.text());
  } catch {
    throw new Error(`模型 JSON 解析失败：${basename(modelPath)}`);
  }
  if (!parsed || typeof parsed !== 'object') throw new Error(`模型 JSON 不是对象：${basename(modelPath)}`);
  if (!standard && !looksLikeModelJson(parsed)) throw new Error(`不是有效的模型定义 JSON：${basename(modelPath)}`);
  const paths = collectModelFilePaths(modelPath, parsed);
  const files = [];
  const missing = [];
  for (const rel of paths) {
    let file = null;
    if (rel === modelPath) file = modelFile;
    else {
      try { file = await getFileFromHandle(rootHandle, rel); } catch { missing.push(rel); continue; }
    }
    const name = basename(rel);
    const out = new File([file], name, { type: file.type || (name.endsWith('.json') ? 'application/json' : '') });
    try { Object.defineProperty(out, 'webkitRelativePath', { value: rel, configurable: true }); } catch {}
    files.push(out);
  }
  // 模型 JSON 放到最前（buildModelFromFiles 也会再排一次）
  files.sort((a, b) => {
    const pa = normalizeRelPath(a.webkitRelativePath || a.name);
    const pb = normalizeRelPath(b.webkitRelativePath || b.name);
    if (pa === modelPath) return -1;
    if (pb === modelPath) return 1;
    return 0;
  });
  return { files, modelPath, parsed, missing };
}

// ---------- 记住文件夹句柄（IndexedDB） ----------
function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB 不可用')); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, 1); } catch (err) { reject(err); return; }
    req.onupgradeneeded = () => {
      try {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      } catch {}
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 打开失败'));
  });
}

function idbGet(key) {
  return openDB().then((db) => new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => { try { db.close(); } catch {} resolve(req.result); };
      req.onerror = () => { try { db.close(); } catch {} resolve(undefined); };
    } catch { try { db.close(); } catch {} resolve(undefined); }
  })).catch(() => undefined);
}

function idbPut(key, value) {
  return openDB().then((db) => new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => { try { db.close(); } catch {} resolve(true); };
      tx.onerror = () => { try { db.close(); } catch {} resolve(false); };
      tx.onabort = () => { try { db.close(); } catch {} resolve(false); };
    } catch { try { db.close(); } catch {} resolve(false); }
  })).catch(() => false);
}

export async function loadSavedRoots() {
  const raw = await idbGet(ROOTS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter((r) => r && typeof r === 'object' && r.handle && r.id).map((r) => ({
    id: String(r.id), name: String(r.name || (r.handle && r.handle.name) || '模型文件夹'), handle: r.handle,
  }));
}

export async function saveSavedRoots(roots) {
  const payload = Array.from(roots || [])
    .filter((r) => r && r.handle && r.id && !r.transient)
    .map((r) => ({ id: String(r.id), name: String(r.name || ''), handle: r.handle }));
  return idbPut(ROOTS_KEY, payload);
}

export function loadLastModel() {
  try { return localStorage.getItem(LAST_KEY) || ''; } catch { return ''; }
}

export function saveLastModel(key) {
  try {
    if (key) localStorage.setItem(LAST_KEY, String(key));
    else localStorage.removeItem(LAST_KEY);
  } catch {}
}

// ---------- 权限 ----------
export async function handlePermission(handle) {
  try {
    if (!handle || typeof handle.queryPermission !== 'function') return 'granted';
    return await handle.queryPermission({ mode: 'read' });
  } catch { return 'prompt'; }
}

export async function requestHandlePermission(handle) {
  try {
    if (!handle || typeof handle.requestPermission !== 'function') return 'granted';
    return await handle.requestPermission({ mode: 'read' });
  } catch { return 'denied'; }
}

export async function sameHandle(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  try {
    if (typeof a.isSameEntry === 'function') return await a.isSameEntry(b);
  } catch {}
  return false;
}

// ---------- 本机文件夹 API（应用内文件夹浏览器；只在本机 server.mjs 存在时可用） ----------
async function localPost(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    cache: 'no-store',
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok || !data || data.ok === false) {
    const err = new Error((data && data.error) || `请求失败（${res.status}）`);
    err.code = data && data.code;
    throw err;
  }
  return data;
}

// 探测本机 API 是否可用（桌面应用 / npm start 时可用；静态托管或局域网访问不可用）
export async function localApiAvailable() {
  try {
    const data = await localPost('/api/local/live2d/list', {});
    return !!(data && data.ok && Array.isArray(data.roots));
  } catch {
    return false;
  }
}

export async function localList(dirPath) {
  return localPost('/api/local/live2d/list', { path: dirPath || '' });
}

export async function localScan(dirPath) {
  return localPost('/api/local/live2d/scan', { path: dirPath });
}

export async function readModelFilesFromLocal(token, modelPath) {
  const info = await localPost('/api/local/live2d/files', { token, modelPath });
  const files = [];
  const missing = Array.isArray(info.missing) ? info.missing.slice() : [];
  const loaded = await Promise.all((info.files || []).map(async (f) => {
    try {
      const res = await fetch(`/api/local/live2d/file?token=${encodeURIComponent(token)}&rel=${encodeURIComponent(f.rel)}`, { cache: 'no-store' });
      if (!res.ok) { missing.push(f.rel); return null; }
      const blob = await res.blob();
      const name = basename(f.rel);
      const file = new File([blob], name, { type: blob.type || res.headers.get('content-type') || 'application/octet-stream' });
      try { Object.defineProperty(file, 'webkitRelativePath', { value: f.rel, configurable: true }); } catch {}
      return file;
    } catch {
      missing.push(f.rel);
      return null;
    }
  }));
  for (const f of loaded) if (f) files.push(f);
  return { files, modelPath: info.modelPath, missing, name: info.name };
}

export function localRootId(p) {
  const s = String(p || '').toLowerCase();
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return 'local-' + h.toString(36);
}

const LOCAL_ROOTS_KEY = 'mocap.live2d.localRoots';

export function loadSavedLocalRoots() {
  try {
    const raw = JSON.parse(localStorage.getItem(LOCAL_ROOTS_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((r) => r && typeof r.path === 'string' && r.path).map((r) => ({
      id: String(r.id || localRootId(r.path)), path: String(r.path), name: String(r.name || basename(r.path) || '模型文件夹'),
    }));
  } catch { return []; }
}

export function saveSavedLocalRoots(roots) {
  try {
    const list = Array.from(roots || [])
      .filter((r) => r && r.local && r.path && !r.transient)
      .map((r) => ({ id: String(r.id || localRootId(r.path)), path: String(r.path), name: String(r.name || basename(r.path) || '模型文件夹') }));
    localStorage.setItem(LOCAL_ROOTS_KEY, JSON.stringify(list));
  } catch {}
}
