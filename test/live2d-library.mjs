import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import puppeteer from 'puppeteer-core';
import {
  applyModelDisplayName,
  collectModelFilePaths,
  isModelJsonCandidatePath,
  isModelJsonPath,
  loadSavedRoots,
  looksLikeModelJson,
  modelKindFromJson,
  modelKindFromPath,
  modelMetaFromJson,
  modelNameFromJson,
  modelNameFromPath,
  normalizeRelPath,
  readModelFilesFromHandle,
  resolveModelRef,
  rootNameFromFiles,
  saveSavedRoots,
  scanDirectoryHandle,
  scanFileList,
} from '../src/live2d-library.js';
import { buildModelFromFiles, buildModelFromUrl, buildQuickReactions, friendlyMotionLabel, pickReaction } from '../src/live2d.js';
import { createLive2DLocal } from '../src/live2d-local.js';

// Live2D 模型库回归：
// A. 纯 Node 单元：文件夹递归扫描（moc3 + moc2 混在一个总文件夹）、跳过隐藏/依赖目录、
//    按模型引用收集文件（含跨目录音效）、从目录句柄读文件、坏 JSON 容错；
//    任意命名的模型 JSON（rem.json）按内容识别：原生扫描 / 目录句柄 / FileList / 本机 API / URL；
// B. 浏览器 E2E：选择总文件夹（拖入/回退 FileList）→ 列出全部模型 → 切换；
//    模拟 showDirectoryPicker 走目录句柄加载 / 同文件夹重复选择 / 移除文件夹；
//    应用内本机文件夹加载任意命名的 rem.json（moc2，无 expressions）；
//    IndexedDB 记住文件夹（用可克隆的假句柄验证存取与“没有找到模型”状态）；
//    上次模型自动恢复（示例）；显式 ?live2d= 参数优先。
// 只使用官方示例 Haru / Shizuku；私有模型不参与测试、不出现在输出里。

const ASSETS = path.resolve('test/assets/live2d');
const HARU_DIR = path.join(ASSETS, 'haru');
const SHIZUKU_DIR = path.join(ASSETS, 'shizuku');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function listFiles(dir, base = dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) listFiles(p, base, out);
    else out.push(path.relative(base, p).replace(/\\/g, '/'));
  }
  return out;
}

// 用本地 Haru / Shizuku 构造一个内存里的“目录句柄”，模拟 File System Access API。
// 只暴露这两个官方示例目录，避免私有模型被扫描进测试输出。
function makeMockRoot(dir) {
  const makeDir = (abs, name) => {
    const entries = fs.readdirSync(abs, { withFileTypes: true });
    const handle = {
      kind: 'directory',
      name,
      async *entries() {
        for (const e of entries) {
          if (e.isDirectory()) yield [e.name, makeDir(path.join(abs, e.name), e.name)];
          else {
            yield [e.name, {
              kind: 'file', name: e.name,
              async getFile() { return new File([fs.readFileSync(path.join(abs, e.name))], e.name); },
            }];
          }
        }
      },
      async getDirectoryHandle(n) {
        const hit = entries.find((e) => e.isDirectory() && e.name === n);
        if (!hit) throw new Error('NotFound: ' + n);
        return makeDir(path.join(abs, n), n);
      },
      async getFileHandle(n) {
        const hit = entries.find((e) => e.isFile() && e.name === n);
        if (!hit) throw new Error('NotFound: ' + n);
        return { kind: 'file', name: n, async getFile() { return new File([fs.readFileSync(path.join(abs, n))], n); } };
      },
      async isSameEntry(other) { return other === handle; },
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
    };
    return handle;
  };
  // 根目录只暴露 haru / shizuku 两个子目录（不枚举 test/assets/live2d 里的其它模型）
  const rootEntries = ['haru', 'shizuku'].map((n) => [n, makeDir(path.join(dir, n), n)]);
  const root = {
    kind: 'directory', name: 'examples',
    async *entries() { for (const [n, h] of rootEntries) yield [n, h]; },
    async getDirectoryHandle(n) { const hit = rootEntries.find(([name]) => name === n); if (!hit) throw new Error('NotFound: ' + n); return hit[1]; },
    async getFileHandle(n) { throw new Error('NotFound: ' + n); },
    async isSameEntry(other) { return other === root; },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
  };
  return root;
}

// 用磁盘上的临时目录递归构造目录句柄，模拟 File System Access API（用于任意命名模型 JSON 的扫描测试）
function makeDiskHandle(abs, name) {
  const entries = fs.readdirSync(abs, { withFileTypes: true });
  const makeFile = (p, n) => ({ kind: 'file', name: n, async getFile() { return new File([fs.readFileSync(p)], n); } });
  const handle = {
    kind: 'directory', name,
    async *entries() {
      for (const e of entries) {
        if (e.isDirectory()) yield [e.name, makeDiskHandle(path.join(abs, e.name), e.name)];
        else yield [e.name, makeFile(path.join(abs, e.name), e.name)];
      }
    },
    async getDirectoryHandle(n) {
      const hit = entries.find((e) => e.isDirectory() && e.name === n);
      if (!hit) throw new Error('NotFound: ' + n);
      return makeDiskHandle(path.join(abs, n), n);
    },
    async getFileHandle(n) {
      const hit = entries.find((e) => e.isFile() && e.name === n);
      if (!hit) throw new Error('NotFound: ' + n);
      return makeFile(path.join(abs, n), n);
    },
    async isSameEntry(other) { return other === handle; },
    async queryPermission() { return 'granted'; },
    async requestPermission() { return 'granted'; },
  };
  return handle;
}

// ---------- A. 纯 Node 单元 ----------
assert.equal(normalizeRelPath('a\\b/./c/../d'), 'a/b/d');
assert.equal(resolveModelRef('models/haru/haru.model3.json', '../shared/a.png'), 'models/shared/a.png');
assert.equal(resolveModelRef('models/haru/haru.model3.json', '../../shared.png'), 'shared.png');
assert.equal(resolveModelRef('models/haru/haru.model3.json', '../../../escape.png'), '');
assert.equal(resolveModelRef('models/haru/haru.model3.json', 'https://example.com/a.png'), '');
assert.equal(resolveModelRef('models/haru/haru.model3.json', 'sounds/a.mp3?x=1'), 'models/haru/sounds/a.mp3');

// 模型 JSON 命名兼容：model.json / model3.json / *.model.json / *.model3.json
assert.equal(isModelJsonPath('model.json'), true, '裸 model.json 必须被识别（很多 moc2 模型包这样命名）');
assert.equal(isModelJsonPath('model3.json'), true);
assert.equal(isModelJsonPath('foo.model.json'), true);
assert.equal(isModelJsonPath('foo.model3.json'), true);
assert.equal(isModelJsonPath('foo/mymodel.json'), false, '普通 xxxmodel.json 不是模型 JSON');
assert.equal(isModelJsonPath('foo/model.json.bak'), false);
assert.equal(modelKindFromPath('pack/01/model.json'), 2);
assert.equal(modelKindFromPath('pack/01/model3.json'), 4);
assert.equal(modelNameFromPath('haru/haru_greeter_t03.model3.json'), 'haru_greeter_t03');
assert.equal(modelNameFromPath('shizuku/shizuku.model.json'), 'shizuku');
assert.equal(modelNameFromPath('Bang/01/model.json'), '01', '通用 model.json 用父文件夹名显示');
assert.equal(modelNameFromPath('Bang/foo/model3.json'), 'foo');

const mockRoot = makeMockRoot(ASSETS);
const scan = await scanDirectoryHandle(mockRoot);
assert.equal(scan.rootName, 'examples');
assert.equal(scan.entries.length, 2, `应扫描到 2 个示例模型：${JSON.stringify(scan.entries.map((e) => e.modelPath))}`);
const [haruMeta, shizukuMeta] = scan.entries;
assert.equal(haruMeta.modelPath, 'haru/haru_greeter_t03.model3.json');
assert.equal(haruMeta.kind, 4);
assert.equal(haruMeta.name, 'haru_greeter_t03');
assert.equal(haruMeta.motionCount, 2);
assert.equal(haruMeta.expressionCount, 8);
assert.equal(shizukuMeta.modelPath, 'shizuku/shizuku.model.json');
assert.equal(shizukuMeta.kind, 2);
assert.equal(shizukuMeta.name, 'shizuku');
assert.equal(shizukuMeta.motionCount, 6);
assert.equal(shizukuMeta.expressionCount, 4);
assert.equal(scan.errors.length, 0);

// 裸 model.json + data/ 子目录的经典 moc2 包结构（很多下载的模型是 model.json 而不是 *.model.json）
const bareModelJson = JSON.stringify({
  model: 'data/model.moc', textures: ['data/textures/texture_00.png'],
  motions: { idle01: [{ file: 'data/motions/idle01.mtn' }], smile01: [{ file: 'data/motions/smile01.mtn' }] },
  expressions: [{ name: 'default', file: 'data/expressions/default.exp.json' }],
  physics: 'data/physics.json',
});
const bareHandle = {
  kind: 'directory', name: '01',
  async *entries() {
    yield ['model.json', { kind: 'file', name: 'model.json', async getFile() { return new File([bareModelJson], 'model.json'); } }];
    yield ['data', {
      kind: 'directory', name: 'data',
      async *entries() {
        const files = [
          ['model.moc', 'MOC'], ['physics.json', '{}'],
          ['textures/texture_00.png', 'PNG'], ['motions/idle01.mtn', 'MTN'], ['motions/smile01.mtn', 'MTN'],
          ['expressions/default.exp.json', '{}'],
        ];
        for (const [rel, text] of files) yield [rel, { kind: 'file', name: rel, async getFile() { return new File([text], rel.split('/').pop()); } }];
      },
    }];
  },
  async getDirectoryHandle(n) { if (n !== 'data') throw new Error('NotFound'); return {
    kind: 'directory', name: 'data',
    async *entries() {
      const files = [
        ['model.moc', 'MOC'], ['physics.json', '{}'],
        ['textures/texture_00.png', 'PNG'], ['motions/idle01.mtn', 'MTN'], ['motions/smile01.mtn', 'MTN'],
        ['expressions/default.exp.json', '{}'],
      ];
      for (const [rel, text] of files) yield [rel.split('/').pop(), { kind: 'file', name: rel.split('/').pop(), async getFile() { return new File([text], rel.split('/').pop()); } }];
    },
    async getDirectoryHandle(sub) {
      if (sub === 'textures' || sub === 'motions' || sub === 'expressions') return {
        kind: 'directory', name: sub,
        async *entries() {
          const names = sub === 'textures' ? ['texture_00.png'] : sub === 'motions' ? ['idle01.mtn', 'smile01.mtn'] : ['default.exp.json'];
          for (const nm of names) yield [nm, { kind: 'file', name: nm, async getFile() { return new File([nm], nm); } }];
        },
        async getFileHandle(nm) {
          const ok = sub === 'textures' ? nm === 'texture_00.png' : sub === 'motions' ? ['idle01.mtn', 'smile01.mtn'].includes(nm) : nm === 'default.exp.json';
          if (!ok) throw new Error('NotFound');
          return { kind: 'file', name: nm, async getFile() { return new File([nm], nm); } };
        },
      };
      throw new Error('NotFound');
    },
    async getFileHandle(nm) {
      const files = ['model.moc', 'physics.json'];
      if (!files.includes(nm)) throw new Error('NotFound');
      return { kind: 'file', name: nm, async getFile() { return new File([nm], nm); } };
    },
  }; },
  async getFileHandle(n) {
    if (n !== 'model.json') throw new Error('NotFound');
    return { kind: 'file', name: 'model.json', async getFile() { return new File([bareModelJson], 'model.json'); } };
  },
  async isSameEntry() { return false; },
  async queryPermission() { return 'granted'; },
  async requestPermission() { return 'granted'; },
};
const bareScan = await scanDirectoryHandle(bareHandle);
assert.equal(bareScan.entries.length, 1, '裸 model.json 应被扫描到');
assert.equal(bareScan.entries[0].modelPath, 'model.json');
assert.equal(bareScan.entries[0].kind, 2);
assert.equal(bareScan.entries[0].name, '01', 'model.json 用文件夹名');
assert.equal(bareScan.entries[0].motionCount, 2);
assert.equal(bareScan.entries[0].expressionCount, 1);
const bareRefs = collectModelFilePaths('model.json', JSON.parse(bareModelJson));
assert.deepEqual(bareRefs, ['model.json', 'data/model.moc', 'data/physics.json', 'data/textures/texture_00.png', 'data/expressions/default.exp.json', 'data/motions/idle01.mtn', 'data/motions/smile01.mtn']);
const bareRead = await readModelFilesFromHandle(bareHandle, bareScan.entries[0]);
assert.equal(bareRead.missing.length, 0);
assert.deepEqual(bareRead.files.map((f) => f.webkitRelativePath), ['model.json', 'data/model.moc', 'data/physics.json', 'data/textures/texture_00.png', 'data/expressions/default.exp.json', 'data/motions/idle01.mtn', 'data/motions/smile01.mtn']);

// 嵌套 + 跳过隐藏目录 / node_modules / dist；坏 JSON 记入 errors 但不拖垮其它模型
const wrapped = {
  kind: 'directory', name: 'library',
  async *entries() {
    yield ['.hidden', { kind: 'directory', name: '.hidden', async *entries() { yield ['secret.model3.json', { kind: 'file', name: 'secret.model3.json', async getFile() { return new File(['{}'], 'secret.model3.json'); } }]; } }];
    yield ['node_modules', { kind: 'directory', name: 'node_modules', async *entries() { yield ['dep.model3.json', { kind: 'file', name: 'dep.model3.json', async getFile() { return new File(['{}'], 'dep.model3.json'); } }]; } }];
    yield ['sets', {
      kind: 'directory', name: 'sets',
      async *entries() {
        yield ['nested', { kind: 'directory', name: 'nested', async *entries() { yield ['deep.model3.json', { kind: 'file', name: 'deep.model3.json', async getFile() { return new File([JSON.stringify({ FileReferences: { Moc: 'deep.moc3', Textures: ['t.png'], Motions: { Idle: [{ File: 'm.motion3.json' }] } } })], 'deep.model3.json'); } }]; } }];
        yield ['broken.model3.json', { kind: 'file', name: 'broken.model3.json', async getFile() { return new File(['{bad json'], 'broken.model3.json'); } }];
      },
    }];
  },
};
const nested = await scanDirectoryHandle(wrapped);
assert.deepEqual(nested.entries.map((e) => e.modelPath), ['sets/nested/deep.model3.json']);
assert.equal(nested.errors.length, 1);
assert.ok(nested.errors[0].path.endsWith('broken.model3.json'));

// 按引用收集：Haru 需要跨目录引用 shizuku 的 Tap 音效；Shizuku 的 moc2 文件也都收集到
const haruJson = JSON.parse(fs.readFileSync(path.join(HARU_DIR, 'haru_greeter_t03.model3.json'), 'utf8'));
const haruRefs = collectModelFilePaths(haruMeta.modelPath, haruJson);
assert.ok(haruRefs.includes('haru/haru_greeter_t03.model3.json'));
assert.ok(haruRefs.includes('haru/haru_greeter_t03.moc3'));
assert.ok(haruRefs.some((p) => p.endsWith('.motion3.json')));
assert.ok(haruRefs.some((p) => p.endsWith('.exp3.json')));
assert.ok(haruRefs.some((p) => p.endsWith('.png')));
assert.ok(haruRefs.some((p) => p.startsWith('shizuku/sounds/')), `Haru 的 Tap 音效在 shizuku/sounds，应被收集：${JSON.stringify(haruRefs)}`);
assert.equal(haruRefs.some((p) => p.startsWith('..')), false);
assert.equal(new Set(haruRefs).size, haruRefs.length);

const shizukuJson = JSON.parse(fs.readFileSync(path.join(SHIZUKU_DIR, 'shizuku.model.json'), 'utf8'));
const shizukuRefs = collectModelFilePaths(shizukuMeta.modelPath, shizukuJson);
assert.ok(shizukuRefs.includes('shizuku/shizuku.model.json'));
assert.ok(shizukuRefs.includes('shizuku/shizuku.moc'));
assert.ok(shizukuRefs.some((p) => p.endsWith('.mtn')));
assert.ok(shizukuRefs.some((p) => p.endsWith('.mp3')));

const haruRead = await readModelFilesFromHandle(mockRoot, haruMeta);
assert.equal(haruRead.missing.length, 0);
assert.equal(haruRead.files.length, haruRefs.length);
assert.equal(haruRead.files[0].webkitRelativePath, 'haru/haru_greeter_t03.model3.json');
assert.ok(haruRead.files.every((f) => f.webkitRelativePath && !f.webkitRelativePath.startsWith('..')));
assert.ok(haruRead.files.every((f) => f.size > 0));
const shizukuRead = await readModelFilesFromHandle(mockRoot, shizukuMeta);
assert.equal(shizukuRead.missing.length, 0);
assert.ok(shizukuRead.files.length >= 40);
assert.equal(shizukuRead.files[0].webkitRelativePath, 'shizuku/shizuku.model.json');

// 模拟拖入 / webkitdirectory：File 只有 relPath 或 webkitRelativePath
const fakeFiles = [
  Object.assign(new File([JSON.stringify({ FileReferences: { Moc: 'a.moc3', Textures: [], Motions: { Idle: [{ File: 'i.motion3.json' }] } } })], 'a.model3.json'), { relPath: 'pack/a/a.model3.json' }),
  Object.assign(new File([JSON.stringify({ FileReferences: { model: 'b.moc', Textures: [] } })], 'b.model.json'), { relPath: 'pack/b/b.model.json' }),
  Object.assign(new File([JSON.stringify({ model: 'data/model.moc', textures: [], motions: { Idle: [{ file: 'data/i.mtn' }] } })], 'model.json'), { relPath: 'pack/solo/model.json' }),
  Object.assign(new File(['{}'], 'i.motion3.json'), { relPath: 'pack/a/i.motion3.json' }),
  Object.assign(new File(['{bad'], 'broken.model3.json'), { relPath: 'pack/c/broken.model3.json' }),
];
const fileScan = await scanFileList(fakeFiles);
assert.equal(fileScan.rootName, 'pack');
assert.deepEqual(fileScan.entries.map((e) => e.modelPath), ['pack/a/a.model3.json', 'pack/b/b.model.json', 'pack/solo/model.json']);
assert.equal(fileScan.entries[2].name, 'solo');
assert.equal(fileScan.errors.length, 1);
assert.equal(rootNameFromFiles(fakeFiles), 'pack');

// 中文 / 空格目录：pixi 的文件夹 FileLoader 对非 ASCII 路径校验有 bug，buildModelFromFiles
// 必须把交给库的路径安全化并同步改写模型 JSON 引用（否则选了含中文的上级目录会报 doesn't exist）
const cjkDir = '中文目录/01';
const cjkModel = JSON.stringify({
  model: 'data/model.moc', textures: ['data/textures/texture_00.png'],
  motions: { idle01: [{ file: 'data/motions/idle01.mtn' }], smile01: [{ file: 'data/motions/smile01.mtn' }] },
  expressions: [{ name: 'default', file: 'data/expressions/default.exp.json' }],
  physics: 'data/physics.json',
});
const cjkFiles = [
  Object.assign(new File([cjkModel], 'model.json'), { relPath: cjkDir + '/model.json' }),
  Object.assign(new File(['MOC'], 'model.moc'), { relPath: cjkDir + '/data/model.moc' }),
  Object.assign(new File(['PNG'], 'texture_00.png'), { relPath: cjkDir + '/data/textures/texture_00.png' }),
  Object.assign(new File(['MTN'], 'idle01.mtn'), { relPath: cjkDir + '/data/motions/idle01.mtn' }),
  Object.assign(new File(['MTN'], 'smile01.mtn'), { relPath: cjkDir + '/data/motions/smile01.mtn' }),
  Object.assign(new File(['{}'], 'default.exp.json'), { relPath: cjkDir + '/data/expressions/default.exp.json' }),
  Object.assign(new File(['{}'], 'physics.json'), { relPath: cjkDir + '/data/physics.json' }),
];
const builtCjk = await buildModelFromFiles(cjkFiles, { modelPath: cjkDir + '/model.json' });
assert.equal(builtCjk.kind, 2);
assert.equal(builtCjk.name, '01');
assert.ok(builtCjk.files.every((f) => /^[\x20-\x7E]+$/.test(f.webkitRelativePath)), `交给 pixi 的路径应全为 ASCII：${JSON.stringify(builtCjk.files.map((f) => f.webkitRelativePath))}`);
assert.ok(builtCjk.files[0].name.endsWith('model.json'));
assert.ok(builtCjk.files[0].webkitRelativePath.endsWith('/01/model.json'));
const cjkJson = JSON.parse(await builtCjk.files[0].text());
assert.equal(cjkJson.model, 'data/model.moc');
assert.equal(cjkJson.physics, 'data/physics.json');
assert.deepEqual(cjkJson.textures, ['data/textures/texture_00.png']);
assert.equal(cjkJson.motions.idle01[0].file, 'data/motions/idle01.mtn');
assert.equal(cjkJson.expressions[0].file, 'data/expressions/default.exp.json');
assert.equal(new Set(builtCjk.files.map((f) => f.webkitRelativePath)).size, builtCjk.files.length);

// 纯 ASCII 路径不重排（保持旧行为，Haru / Shizuku 等测试路径不变）
const asciiFiles = [
  Object.assign(new File([JSON.stringify({ model: 'data/model.moc', textures: [] })], 'model.json'), { relPath: 'pack/01/model.json' }),
  Object.assign(new File(['MOC'], 'model.moc'), { relPath: 'pack/01/data/model.moc' }),
];
const builtAscii = await buildModelFromFiles(asciiFiles, { modelPath: 'pack/01/model.json' });
assert.equal(builtAscii.files[0].webkitRelativePath, 'pack/01/model.json');
assert.ok(builtAscii.files.some((f) => f.webkitRelativePath === 'pack/01/data/model.moc'));

// 没有 hit_areas / tap 类动作的模型（很多 moc2 包）：点击按位置兜底到开心 / 挥手等动作；快捷按钮给前 5 个 + 待机
const bareGroups = ['angry01', 'bye01', 'cry01', 'idle01', 'kime01', 'm_awate', 'smile01'];
assert.deepEqual(buildQuickReactions(bareGroups).map((q) => q.label), ['生气', '挥手', '哭泣', '摆姿势', '慌张', '待机']);
assert.equal(friendlyMotionLabel('m_surprised'), '惊讶');
assert.equal(friendlyMotionLabel('shame01'), '害羞');
assert.equal(friendlyMotionLabel('serious01'), '认真');
assert.equal(pickReaction(['Head'], bareGroups).group, 'smile01', '无 tap 动作时点头部用开心类动作兜底');
assert.equal(pickReaction(['Body'], bareGroups).group, 'bye01', '无 tap 动作时点身体用挥手 / 开心类动作兜底');
assert.equal(pickReaction([], ['angry01', 'idle01']).group, 'angry01', '没有命中区域时用第一个非待机动作兜底');
assert.equal(pickReaction(['head'], ['flick_head', 'smile01']).group, 'flick_head', '有摸头动作时仍优先摸头');

// 本机文件夹 API（应用内选择器后端）：列目录 / 扫描 / 文件清单 / token 读取 / 越界与坏 token 拒绝
const localTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-local-unit-'));
const localDir = path.join(localTmp, '中文目录', '01');
fs.mkdirSync(path.join(localDir, 'data'), { recursive: true });
fs.writeFileSync(path.join(localDir, 'model.json'), JSON.stringify({
  model: 'data/model.moc', textures: ['data/t.png'],
  motions: { idle01: [{ file: 'data/i.mtn' }] }, expressions: [{ name: 'a', file: 'data/a.exp.json' }],
}));
for (const [rel, text] of [['data/model.moc', 'MOC'], ['data/t.png', 'PNG'], ['data/i.mtn', 'MTN'], ['data/a.exp.json', '{}']]) {
  fs.writeFileSync(path.join(localDir, rel), text);
}
const localApi = createLive2DLocal({ projectRoot: process.cwd() });
const lRoots = await localApi.list('');
assert.ok(lRoots.ok && lRoots.roots.some((r) => r.drive) && lRoots.roots.some((r) => r.label === '项目目录'), '应列出磁盘与项目目录快捷入口');
const lList = await localApi.list(path.join(localTmp, '中文目录'));
assert.ok(lList.ok && lList.dirs.some((d) => d.name === '01'));
const lScan = await localApi.scan(path.join(localTmp, '中文目录'));
assert.ok(lScan.ok && lScan.token && lScan.entries.length === 1);
assert.equal(lScan.entries[0].modelPath, '01/model.json');
assert.equal(lScan.entries[0].name, '01');
assert.equal(lScan.entries[0].kind, 2);
const lmf = await localApi.modelFiles(lScan.token, lScan.entries[0].modelPath);
assert.ok(lmf.ok && lmf.files.length === 5 && lmf.missing.length === 0, JSON.stringify(lmf));
const lf = await localApi.fileFor(lScan.token, '01/data/model.moc');
assert.ok(lf.ok && lf.size === 3);
assert.equal((await localApi.fileFor(lScan.token, '../outside.txt')).ok, false, '越界文件必须拒绝');
assert.equal((await localApi.fileFor('bad-token', '01/model.json')).ok, false, '坏 token 必须拒绝');
const lEmptyDir = path.join(localTmp, 'empty');
fs.mkdirSync(lEmptyDir);
const lEmpty = await localApi.scan(lEmptyDir);
assert.ok(lEmpty.ok && lEmpty.entries.length === 0);
assert.equal((await localApi.scan(path.join(localTmp, 'no-such-dir'))).ok, false);
fs.rmSync(localTmp, { recursive: true, force: true });

// 任意命名的模型 JSON（rem.json）：moc2 + textures / physics / pose / motions，无 expressions。
// 全部使用通用占位数据；不引入私有模型或私有模型名。
const customTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-rem-json-'));
const remPackDir = path.join(customTmp, 'pack');
const remMotionsDir = path.join(remPackDir, 'motions');
fs.mkdirSync(remMotionsDir, { recursive: true });
const remJson = {
  name: 'custom-rem',
  model: 'model.moc',
  textures: ['texture_00.png'],
  physics: 'physics.json',
  pose: 'pose.json',
  motions: {
    idle: [{ file: 'motions/idle.mtn' }],
    tap_body: [{ file: 'motions/tap.mtn' }],
  },
};
fs.writeFileSync(path.join(remPackDir, 'rem.json'), JSON.stringify(remJson));
for (const [rel, text] of [
  ['model.moc', 'MOC'], ['texture_00.png', 'PNG'], ['physics.json', '{}'], ['pose.json', '{}'],
  ['motions/idle.mtn', 'MTN'], ['motions/tap.mtn', 'MTN'],
]) fs.writeFileSync(path.join(remPackDir, rel), text);
// 非模型 / 明显素材 JSON：应静默忽略（不报错、不作为模型）
fs.writeFileSync(path.join(remPackDir, 'config.json'), '{"foo":"bar"}');
fs.writeFileSync(path.join(remPackDir, 'broken.json'), '{bad');
fs.writeFileSync(path.join(remPackDir, '.hidden.json'), JSON.stringify(remJson));
fs.writeFileSync(path.join(remPackDir, 'custom.user.json'), JSON.stringify(remJson));
fs.writeFileSync(path.join(remPackDir, 'custom.exp.json'), JSON.stringify(remJson));
fs.writeFileSync(path.join(remMotionsDir, 'extra.json'), JSON.stringify(remJson));
// 标准命名的坏 JSON：仍应报告解析错误
const brokenPackDir = path.join(customTmp, 'broken-pack');
fs.mkdirSync(brokenPackDir, { recursive: true });
fs.writeFileSync(path.join(brokenPackDir, 'broken.model.json'), '{bad json');

// 命名 / 内容识别规则
assert.equal(isModelJsonPath('rem.json'), false, 'rem.json 不走标准命名，改由内容识别');
assert.equal(modelKindFromPath('rem.json'), 2, '非 model3 路径按 moc2 识别');
assert.equal(isModelJsonCandidatePath('pack/rem.json'), true);
assert.equal(isModelJsonCandidatePath('pack/config.json'), true, '普通命名 JSON 只是候选，读取后再按内容判断');
for (const name of ['a.exp.json', 'a.exp3.json', 'a.motion3.json', 'a.physics.json', 'a.physics3.json', 'a.pose.json', 'a.pose3.json', 'a.cdi3.json', 'a.settings.json', 'a.user.json']) {
  assert.equal(isModelJsonCandidatePath('pack/' + name), false, `明显不是模型的 JSON 不应读取：${name}`);
}
assert.equal(isModelJsonCandidatePath('pack/.hidden.json'), false, '隐藏文件不探测');
assert.equal(isModelJsonCandidatePath('pack/motions/extra.json'), false, '已知素材目录里的 JSON 不探测');
assert.equal(isModelJsonCandidatePath('pack/sub/physics/a.json'), false, '已知素材目录里的 JSON 不探测（嵌套）');
assert.equal(isModelJsonCandidatePath('pack/sub/rem.json'), true);
assert.equal(looksLikeModelJson(remJson), true, '带 model + textures/motions/physics/pose 的 moc2 应按内容识别');
assert.equal(looksLikeModelJson({ model: 'x.moc', textures: [] }), true, '有 model 且带素材字段即可（空数组也算字段存在）');
assert.equal(looksLikeModelJson({ model: 'x.moc' }), false, '只有 model 字段、没有任何素材字段不足以判定为模型');
assert.equal(looksLikeModelJson({ model: 'x.moc', pose: null }), false, '值为 null 的可选字段不算存在');
assert.equal(looksLikeModelJson({ foo: 'bar' }), false);
assert.equal(looksLikeModelJson([]), false);
assert.equal(looksLikeModelJson({ Version: 3, FileReferences: { Moc: 'x.moc3', Textures: ['t.png'] } }), true, 'moc3 按 FileReferences 识别');
assert.equal(modelKindFromJson('pack/rem3.json', { Version: 3, FileReferences: { Moc: 'x.moc3' } }), 4, '任意命名的 moc3 也按内容判为 moc3');

const remMeta = modelMetaFromJson('pack/rem.json', remJson);
assert.equal(remMeta.name, 'custom-rem', '模型 JSON 自带 name 时用于 modelMetaFromJson');
assert.equal(remMeta.kind, 2);
assert.equal(remMeta.motionCount, 2);
assert.equal(remMeta.expressionCount, 0);
assert.equal(modelNameFromPath('pack/rem.json'), 'rem', '自定义命名模型 JSON 的兜底显示名用去掉 .json 的文件名');
assert.equal(modelNameFromJson('pack/rem.json', { ...remJson, name: '  ' }), 'rem', 'name 为空白时回退文件名');
assert.equal(modelMetaFromJson('pack/model.json', { model: 'm.moc', textures: ['t.png'] }).name, 'pack', '通用 model.json 无 name 时用父文件夹名');
// 扫描 / 加载时的显示名：通用 model.json 仍用文件夹名；自定义命名与其它文件用 JSON name
const displayName = (modelPath, parsed, rootName = '') => applyModelDisplayName({ modelPath, ...modelMetaFromJson(modelPath, parsed) }, modelPath, rootName).name;
assert.equal(displayName('pack/rem.json', remJson), 'custom-rem');
assert.equal(displayName('pack/model.json', { name: 'json-name', model: 'm.moc', textures: ['t.png'] }), 'pack', '通用 model.json 扫描时保留父文件夹名');
assert.equal(displayName('model.json', { name: 'json-name', model: 'm.moc', textures: ['t.png'] }, 'my-folder'), 'my-folder', '直接选中模型文件夹时保留根文件夹名覆盖');
assert.equal(displayName('model.json', { name: 'json-name', model: 'm.moc', textures: ['t.png'] }), 'model', '无根文件夹信息时通用 model.json 回退原有规则');

// 只读资源收集：rem.json 的贴图 / 物理 / 姿势 / 动作都应收集；没有 expressions
const remRefs = collectModelFilePaths('pack/rem.json', remJson);
assert.deepEqual(remRefs, [
  'pack/rem.json', 'pack/model.moc', 'pack/physics.json', 'pack/pose.json', 'pack/texture_00.png',
  'pack/motions/idle.mtn', 'pack/motions/tap.mtn',
]);
assert.equal(remRefs.some((p) => p.includes('expressions')), false);

// 原生扫描（应用内文件夹浏览器后端）：找到 rem.json；只对标准命名的坏 JSON 报错
const remLocalScan = await localApi.scan(customTmp);
assert.ok(remLocalScan.ok && remLocalScan.token);
assert.deepEqual(remLocalScan.entries.map((e) => e.modelPath), ['pack/rem.json'], '原生扫描应找到任意命名的 rem.json');
const remEntry = remLocalScan.entries[0];
assert.equal(remEntry.name, 'custom-rem');
assert.equal(remEntry.kind, 2);
assert.equal(remEntry.motionCount, 2);
assert.equal(remEntry.expressionCount, 0);
assert.equal(remLocalScan.errors.length, 1, '只有标准命名的坏 JSON 报错；非模型 JSON 静默忽略');
assert.ok(remLocalScan.errors[0].path.endsWith('broken.model.json'));
assert.equal(remLocalScan.errors.some((e) => /config\.json|broken\.json|extra\.json|hidden/.test(e.path)), false, '非模型 JSON 不应出现在错误里');
const remFilesInfo = await localApi.modelFiles(remLocalScan.token, remEntry.modelPath);
assert.ok(remFilesInfo.ok && remFilesInfo.missing.length === 0, JSON.stringify(remFilesInfo));
assert.deepEqual(remFilesInfo.files.map((f) => f.rel), remRefs, '本机 API 只读文件清单应覆盖 rem.json 的全部引用');
assert.equal(remFilesInfo.name, 'custom-rem');

// 目录句柄扫描 + 显式 rem.json 的 readModelFilesFromHandle
const remHandleRoot = makeDiskHandle(customTmp, 'rem-fixture');
const remHandleScan = await scanDirectoryHandle(remHandleRoot);
assert.deepEqual(remHandleScan.entries.map((e) => e.modelPath), ['pack/rem.json'], '目录句柄扫描应找到 rem.json');
assert.equal(remHandleScan.entries[0].name, 'custom-rem');
assert.equal(remHandleScan.entries[0].kind, 2);
assert.equal(remHandleScan.entries[0].motionCount, 2);
assert.equal(remHandleScan.entries[0].expressionCount, 0);
assert.equal(remHandleScan.errors.length, 1);
assert.ok(remHandleScan.errors[0].path.endsWith('broken.model.json'));
const remHandleRead = await readModelFilesFromHandle(remHandleRoot, remHandleScan.entries[0]);
assert.equal(remHandleRead.missing.length, 0);
assert.deepEqual(remHandleRead.files.map((f) => f.webkitRelativePath), remRefs);
const remStringRead = await readModelFilesFromHandle(remHandleRoot, 'pack/rem.json');
assert.equal(remStringRead.missing.length, 0, '显式传入 rem.json 作为 modelPath 时不应被 isModelJsonPath 拦下');
assert.deepEqual(remStringRead.files.map((f) => f.webkitRelativePath), remRefs);

// FileList 扫描（拖拽 / <input webkitdirectory>）
const remListFiles = listFiles(customTmp).map((rel) => {
  const abs = path.join(customTmp, rel);
  return Object.assign(new File([fs.readFileSync(abs)], path.basename(rel)), { relPath: rel });
});
const remFileScan = await scanFileList(remListFiles);
assert.deepEqual(remFileScan.entries.map((e) => e.modelPath), ['pack/rem.json'], 'FileList 扫描应找到 rem.json');
assert.equal(remFileScan.entries[0].name, 'custom-rem');
assert.equal(remFileScan.entries[0].kind, 2);
assert.equal(remFileScan.entries[0].motionCount, 2);
assert.equal(remFileScan.entries[0].expressionCount, 0);
assert.equal(remFileScan.errors.length, 1);
assert.ok(remFileScan.errors[0].path.endsWith('broken.model.json'));
assert.equal(remFileScan.modelCount, 1, '非模型 JSON 不应计入模型数量');

// 未显式提供 modelPath 的 buildModelFromFiles（拖入文件）也应识别 rem.json
const remPackFiles = remListFiles.filter((f) => f.relPath.startsWith('pack/'));
const builtRem = await buildModelFromFiles(remPackFiles);
assert.equal(builtRem.kind, 2);
assert.equal(builtRem.modelPath, 'pack/rem.json');
assert.equal(builtRem.name, 'custom-rem');
assert.equal(builtRem.motions.length, 2);
assert.equal(builtRem.expressions.length, 0);
assert.equal(builtRem.modelPath, 'pack/rem.json', '对外的 modelPath 保持用户原始文件名');
assert.equal(builtRem.files[0].webkitRelativePath, 'pack/rem.model.json', '交给运行时的设置文件用 *model*.json 别名，pixi 文件夹加载器才能识别');
const builtRemExplicit = await buildModelFromFiles(remPackFiles, { modelPath: 'pack/rem.json' });
assert.equal(builtRemExplicit.kind, 2);
assert.equal(builtRemExplicit.modelPath, 'pack/rem.json');
assert.equal(builtRemExplicit.name, 'custom-rem');
// 中文目录 + 任意命名：别名与 ASCII 安全路径同时生效
const remCjkFiles = remPackFiles.map((f) => Object.assign(new File([f], f.name, { type: f.type }), { relPath: f.relPath.replace(/^pack\//, '中文/01/') }));
const builtRemCjk = await buildModelFromFiles(remCjkFiles);
assert.equal(builtRemCjk.modelPath, '中文/01/rem.json');
assert.equal(builtRemCjk.kind, 2);
assert.equal(builtRemCjk.name, 'custom-rem');
assert.ok(builtRemCjk.files.every((f) => /^[\x20-\x7E]+$/.test(f.webkitRelativePath)), '中文路径下的任意命名模型也应交给运行时 ASCII 安全路径');
assert.ok(builtRemCjk.files[0].webkitRelativePath.endsWith('.model.json'), '中文路径下也应使用 *model*.json 别名');
// URL 加载路径：任意命名的 moc2 / moc3 按内容识别类型与显示名（用 data URL，不依赖服务器文件）
const remDataUrl = 'data:application/json,' + encodeURIComponent(JSON.stringify(remJson));
const builtUrl = await buildModelFromUrl(remDataUrl);
assert.equal(builtUrl.kind, 2);
assert.equal(builtUrl.name, 'custom-rem');
assert.equal(builtUrl.motions.length, 2);
const moc3DataUrl = 'data:application/json,' + encodeURIComponent(JSON.stringify({ Version: 3, FileReferences: { Moc: 'x.moc3', Textures: ['t.png'] }, name: 'custom-moc3' }));
const builtUrl3 = await buildModelFromUrl(moc3DataUrl);
assert.equal(builtUrl3.kind, 4, '任意命名的 moc3 通过 URL 加载时按 FileReferences 判为 moc3');
assert.equal(builtUrl3.name, 'custom-moc3');
fs.rmSync(customTmp, { recursive: true, force: true });

// Node 下没有 IndexedDB 时应安全降级，不抛错
assert.deepEqual(await loadSavedRoots(), []);
assert.equal(await saveSavedRoots([{ id: 'x', name: 'x', handle: {} }]), false);
console.log(JSON.stringify({ unit: { models: scan.entries.map((e) => e.name), haruFiles: haruRead.files.length, shizukuFiles: shizukuRead.files.length, nested: nested.entries.map((e) => e.modelPath), badJson: nested.errors.length } }));

// ---------- B. 浏览器 E2E ----------
const haruFiles = listFiles(HARU_DIR).map((rel) => ({ rel: 'haru/' + rel, url: '/test/assets/live2d/haru/' + rel }));
const shizukuFiles = listFiles(SHIZUKU_DIR).map((rel) => ({ rel: 'shizuku/' + rel, url: '/test/assets/live2d/shizuku/' + rel }));
const allFiles = [...haruFiles, ...shizukuFiles];

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1600, height: 1000 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !t.startsWith('INFO:') && !t.includes('OpenGL')) errors.push(t.slice(0, 200)); });
fs.mkdirSync('test/shots', { recursive: true });

async function openPage(query = '') {
  await page.goto(BASE + '/?autostart=1&bridge=0&page=1' + query, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.__ready === true');
  await page.waitForFunction('window.__demo?.live2dLibrary?.snapshot().ready === true', { timeout: 20000 });
  await sleep(250);
}
const snap = () => page.evaluate(() => window.__demo.live2dLibrary.snapshot());
const cards = () => page.evaluate(() => Array.from(document.querySelectorAll('#live2dModelList .l2d-model')).map((e) => ({
  key: e.dataset.modelKey, name: e.querySelector('.l2d-model-name')?.textContent || '',
  meta: e.querySelector('.l2d-model-path')?.textContent || '', state: e.querySelector('.l2d-model-state')?.textContent || '',
  active: e.classList.contains('is-active'), kind: e.querySelector('.l2d-kind')?.textContent || '',
})));
async function clickCard(key) {
  await page.evaluate((k) => { const el = [...document.querySelectorAll('#live2dModelList .l2d-model')].find((e) => e.dataset.modelKey === k); el?.click(); }, key);
}
async function openNativePickerMock() {
  // 默认点“选择文件夹”打开应用内文件夹浏览器；点其中的“系统选择器”走原生（测试里用 mock 句柄）
  await page.click('#live2dPick');
  await page.waitForFunction(() => window.__demo.live2dLibrary.localState().open === true, { timeout: 15000 });
  await page.click('#localFolderNative');
}

// 1) 空状态：引导清楚、未加载模型时不显示互动控件
await openPage();
let s0 = await snap();
assert.equal(s0.count, 0);
assert.equal(s0.activeKey, '');
assert.equal(await page.evaluate(() => document.getElementById('live2dPick').textContent.includes('扫描全部模型')), true);
assert.equal(await page.evaluate(() => document.querySelectorAll('#live2dModelList .l2d-empty').length), 1);
assert.equal(await page.evaluate(() => document.getElementById('live2dSearch').hidden), true);
assert.equal(await page.evaluate(() => document.querySelector('.page-live2d').classList.contains('has-model')), false);
const emptyInfo = await page.evaluate(() => ({
  empty: document.querySelector('.l2d-empty')?.textContent.replace(/\s+/g, ' ').trim() || '',
  status: document.getElementById('live2dStatus').textContent,
  controlsHidden: ['.live2d-motion', '.live2d-exprs', '.live2d-quick', '.live2d-live']
    .every((s) => getComputedStyle(document.querySelector('.page-live2d ' + s)).display === 'none'),
  rescanDisabled: document.getElementById('live2dRescanAll').disabled,
}));
assert.ok(emptyInfo.empty.includes('选择文件夹') && emptyInfo.empty.includes('示例'));
assert.ok(emptyInfo.status.includes('就绪'), `空状态应提示引擎就绪：${emptyInfo.status}`);
assert.equal(emptyInfo.controlsHidden, true, '没有模型时应隐藏动作 / 表情控件');
assert.equal(emptyInfo.rescanDisabled, true, '没有文件夹时重新扫描应禁用');
// 应用内文件夹浏览器：默认不弹系统原生窗口；有关键入口、可取消
await page.click('#live2dPick');
await page.waitForFunction(() => {
  const s = window.__demo.live2dLibrary.localState();
  return s.open === true && !s.loading;
}, { timeout: 15000 });
const modal0 = await page.evaluate(() => {
  const s = window.__demo.live2dLibrary.localState();
  const el = document.getElementById('localFolderModal');
  return {
    open: s.open, title: document.getElementById('localFolderTitle')?.textContent || '',
    shortcuts: s.shortcuts.map((x) => x.label),
    chooseDisabled: document.getElementById('localFolderChoose').disabled,
    modalVisible: !el.classList.contains('hidden'),
    tip: el.querySelector('.local-folder-tip')?.textContent || '',
    nativeBtn: !!document.getElementById('localFolderNative'),
  };
});
assert.equal(modal0.open, true);
assert.equal(modal0.modalVisible, true);
assert.ok(modal0.title.includes('模型文件夹'), modal0.title);
assert.ok(modal0.shortcuts.length >= 2 && modal0.shortcuts.some((s) => s.includes('项目目录')), JSON.stringify(modal0.shortcuts));
assert.equal(modal0.chooseDisabled, true, '还没选到文件夹时“选择当前文件夹”应禁用');
assert.equal(modal0.nativeBtn, true, '应保留“系统选择器”回退');
await page.click('#localFolderCancel');
await sleep(150);
assert.equal(await page.evaluate(() => document.getElementById('localFolderModal').classList.contains('hidden')), true);

// 2) 模拟拖入 / 回退 FileList：一个总路径下同时有 Haru(moc3) 与 Shizuku(moc2)
const added = await page.evaluate(async (list) => {
  const files = [];
  for (const { rel, url } of list) {
    const blob = await (await fetch(url)).blob();
    const name = rel.split('/').pop();
    const f = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    try { Object.defineProperty(f, 'webkitRelativePath', { value: rel, configurable: true }); } catch {}
    files.push(f);
  }
  const info = await window.__demo.live2dLibrary.addFiles(files);
  return { name: info && info.name };
}, allFiles);
assert.equal(added.name, 'haru_greeter_t03');
await page.waitForFunction('window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 4', { timeout: 60000 });
await sleep(500);
let s1 = await snap();
assert.equal(s1.count, 2, `应列出 2 个模型：${JSON.stringify(s1.models)}`);
assert.equal(s1.roots.length, 1);
assert.equal(s1.roots[0].transient, true);
assert.deepEqual(s1.models.map((m) => m.name), ['haru_greeter_t03', 'shizuku']);
assert.deepEqual(s1.models.map((m) => m.kind), [4, 2]);
assert.equal(s1.models[0].active, true);
assert.ok(s1.models[0].motionCount === 2 && s1.models[0].expressionCount === 8);
assert.ok(s1.models[1].motionCount === 6 && s1.models[1].expressionCount === 4);
let c1 = await cards();
assert.equal(c1.length, 2);
assert.deepEqual(c1.map((c) => c.name), ['haru_greeter_t03', 'shizuku']);
assert.deepEqual(c1.map((c) => c.kind), ['moc3', 'moc2']);
assert.equal(c1[0].active, true);
assert.equal(c1[0].state, '当前');
assert.ok(c1[0].meta.includes('拖入的模型') && c1[0].meta.includes('haru/haru_greeter_t03.model3.json'));
assert.equal(await page.evaluate(() => document.querySelector('.page-live2d').classList.contains('has-model')), true);
assert.ok((await page.evaluate(() => document.getElementById('live2dExprs').children.length)) === 8);
assert.ok((await page.evaluate(() => document.getElementById('live2dQuick').children.length)) === 2);
const st1 = await page.evaluate(() => document.getElementById('live2dStatus').textContent);
assert.ok(st1.includes('haru_greeter_t03') && st1.includes('本次共扫描到 2 个模型'), st1);
const rootText = await page.evaluate(() => document.getElementById('live2dRoots').textContent.replace(/\s+/g, ' '));
assert.ok(rootText.includes('拖入的模型') && rootText.includes('2 个模型') && rootText.includes('本次'), rootText);
const stats = await page.evaluate(() => document.getElementById('live2dLibStats').textContent);
assert.ok(stats.includes('1 个文件夹') && stats.includes('2 个模型'), stats);

// 3) 搜索过滤（只有 2 个模型时输入框隐藏，但逻辑仍可用）
await page.evaluate(() => {
  const el = document.getElementById('live2dSearch');
  el.value = 'shizuku';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(120);
let cSearch = await cards();
assert.deepEqual(cSearch.map((c) => c.name), ['shizuku']);
await page.evaluate(() => {
  const el = document.getElementById('live2dSearch');
  el.value = 'no-such-model';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(100);
assert.ok((await page.evaluate(() => document.querySelector('#live2dModelList .l2d-empty')?.textContent || '')).includes('没有匹配'));
await page.evaluate(() => {
  const el = document.getElementById('live2dSearch');
  el.value = '';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(100);

// 4) 切换模型：不重新选文件夹，直接点列表切到 Shizuku(moc2)，再切回 Haru(moc3)
const shizukuKey = c1.find((c) => c.name === 'shizuku').key;
const haruKey = c1.find((c) => c.name === 'haru_greeter_t03').key;
await clickCard(shizukuKey);
await page.waitForFunction('window.__demo.live2d.instance?.kind === 2 && window.__demo.live2d.instance?.modelName === "shizuku"', { timeout: 60000 });
await sleep(500);
let s2 = await snap();
assert.ok(s2.activeKey.endsWith('shizuku/shizuku.model.json'));
assert.equal(s2.models.find((m) => m.name === 'shizuku').active, true);
assert.equal(s2.models.find((m) => m.name === 'haru_greeter_t03').active, false);
assert.equal(await page.evaluate(() => document.querySelectorAll('#live2dExprs .btn').length), 4);
assert.equal(await page.evaluate(() => document.querySelectorAll('#live2dQuick .btn').length), 5);
let c2 = await cards();
assert.equal(c2.find((c) => c.name === 'shizuku').state, '当前');
assert.equal(c2.find((c) => c.name === 'haru_greeter_t03').state, '');
assert.ok((await page.evaluate(() => document.getElementById('live2dStatus').textContent)).includes('shizuku'));
await clickCard(haruKey);
await page.waitForFunction('window.__demo.live2d.instance?.kind === 4', { timeout: 60000 });
await sleep(400);
assert.ok((await snap()).activeKey.endsWith('haru/haru_greeter_t03.model3.json'));

// 5) 模拟 showDirectoryPicker：真实走目录句柄扫描 + 按模型引用读取文件加载
await page.evaluate(async (list) => {
  const entries = [];
  for (const { rel, url } of list) {
    const blob = await (await fetch(url)).blob();
    const name = rel.split('/').pop();
    const f = new File([blob], name, { type: blob.type || 'application/octet-stream' });
    entries.push({ rel, file: f });
  }
  const tree = {};
  for (const { rel, file } of entries) {
    const parts = rel.split('/');
    let node = tree;
    for (let i = 0; i < parts.length - 1; i++) { node[parts[i]] = node[parts[i]] || {}; node = node[parts[i]]; }
    node[parts[parts.length - 1]] = { __file: file };
  }
  function makeNode(node, name) {
    const handle = {
      kind: 'directory', name,
      async *entries() {
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (v && v.__file) yield [k, { kind: 'file', name: k, async getFile() { return v.__file; } }];
          else yield [k, makeNode(v, k)];
        }
      },
      async getDirectoryHandle(n) {
        const v = node[n];
        if (!v || v.__file) throw new DOMException('NotFound', 'NotFoundError');
        return makeNode(v, n);
      },
      async getFileHandle(n) {
        const v = node[n];
        if (!v || !v.__file) throw new DOMException('NotFound', 'NotFoundError');
        return { kind: 'file', name: n, async getFile() { return v.__file; } };
      },
      async isSameEntry(other) { return other === handle; },
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
    };
    return handle;
  }
  const root = makeNode(tree, 'My Models');
  window.__mockRoot = root;
  window.showDirectoryPicker = async () => root;
}, allFiles);
await openNativePickerMock();
await page.waitForFunction(() => {
  const s = window.__demo.live2dLibrary.snapshot();
  return s.roots.length === 2 && s.roots.some((r) => r.name === 'My Models' && r.entryCount === 2 && !r.transient);
}, { timeout: 60000 });
await page.waitForFunction(() => {
  const s = window.__demo.live2dLibrary.snapshot();
  const root = s.roots.find((r) => r.name === 'My Models');
  return root && s.activeKey.startsWith(root.id + ':') && window.__demo.live2d.instance?.kind === 4;
}, { timeout: 60000 });
await sleep(500);
let s3 = await snap();
const myRoot = s3.roots.find((r) => r.name === 'My Models');
assert.ok(myRoot && myRoot.entryCount === 2 && !myRoot.transient);
assert.equal(s3.count, 4, `两个文件夹共 4 个模型：${JSON.stringify(s3.models.map((m) => m.name))}`);
assert.equal(s3.models.filter((m) => m.rootId === myRoot.id).length, 2);
assert.equal(await page.evaluate(() => document.querySelectorAll('#live2dModelList .l2d-model').length), 4);
// 通过目录句柄加载的 Haru 应正常（这一步覆盖 readModelFilesFromHandle + buildModelFromFiles 的 modelPath 选择）
assert.equal(await page.evaluate(() => window.__demo.live2d.instance?.modelName), 'haru_greeter_t03');
const st3 = await page.evaluate(() => document.getElementById('live2dStatus').textContent);
assert.ok(st3.includes('haru_greeter_t03') && st3.includes('文件夹共 2 个模型'), st3);
// 切到经目录句柄加载的 Shizuku（moc2）
const mockShizuku = s3.models.find((m) => m.rootId === myRoot.id && m.name === 'shizuku');
await clickCard(mockShizuku.key);
await page.waitForFunction('window.__demo.live2d.instance?.kind === 2 && window.__demo.live2d.instance?.modelName === "shizuku"', { timeout: 60000 });
await sleep(500);
assert.ok((await snap()).activeKey === mockShizuku.key);
assert.equal(await page.evaluate(() => window.__demo.live2d.instance?.kind), 2);
assert.ok((await page.evaluate(() => document.getElementById('live2dStatus').textContent)).includes('shizuku'));

// 6) 同一个文件夹再选一次：去重、不重复添加；当前模型保持
const beforeDup = await snap();
await openNativePickerMock();
await sleep(700);
const afterDup = await snap();
assert.equal(afterDup.roots.length, 2, '同一文件夹重复选择不应新增根');
assert.equal(afterDup.count, 4);
assert.equal(afterDup.activeKey, beforeDup.activeKey, '重复选同一文件夹应保持当前模型');
assert.ok((await page.evaluate(() => document.getElementById('live2dStatus').textContent)).includes('已重新扫描'));

// 截图供人工检查（test/shots 已被忽略；只含官方示例）
await page.screenshot({ path: 'test/shots/92-live2d-library.png' });

// 7) 移除“本次拖入”的文件夹：只移除列表项，当前（目录句柄里的）模型仍保留
const transientRoot = s3.roots.find((r) => r.transient);
await page.evaluate((id) => {
  const row = document.querySelector(`#live2dRoots [data-root-id="${id}"]`);
  row?.querySelector('[data-root-action="remove"]')?.click();
}, transientRoot.id);
await page.waitForFunction(() => window.__demo.live2dLibrary.snapshot().roots.length === 1, { timeout: 15000 });
await sleep(350);
const s4 = await snap();
assert.equal(s4.count, 2);
assert.equal(s4.activeKey, mockShizuku.key, '移除其它文件夹不应中断当前模型');
assert.equal(await page.evaluate(() => window.__demo.live2d.instance?.kind), 2);
assert.ok((await page.evaluate(() => document.getElementById('live2dStatus').textContent)).includes('已移除文件夹'));

// 8) IndexedDB 记住文件夹：写入一个可结构化克隆的假句柄，刷新后应恢复为“需要扫描的文件夹”
//    （真实 FileSystemDirectoryHandle 无法在测试里构造；这里只验证 IDB 存取 / 恢复 / 0 模型空状态 / 移除）
await page.evaluate(async () => {
  const lib = await import('./src/live2d-library.js');
  await lib.saveSavedRoots([{ id: 'persist-fake', name: 'Saved Folder', handle: { name: 'Saved Folder' } }]);
});
await openPage();
await page.waitForFunction(() => window.__demo.live2dLibrary.snapshot().roots.some((r) => r.name === 'Saved Folder'), { timeout: 20000 });
const s5 = await snap();
const savedRoot = s5.roots.find((r) => r.name === 'Saved Folder');
assert.ok(savedRoot, '刷新后应恢复上次记住的文件夹');
assert.equal(savedRoot.entryCount, 0);
assert.equal(savedRoot.permission, 'granted');
assert.equal(await page.evaluate(() => document.querySelector('#live2dRoots').textContent.replace(/\s+/g, ' ')).then((t) => t.includes('没有找到模型')), true);
assert.ok((await page.evaluate(() => document.querySelector('#live2dModelList .l2d-empty')?.textContent || '')).includes('文件夹里没有找到模型'));
assert.equal(await page.evaluate(() => window.__demo.live2d.loaded), false, '旧模型恢复不了时不应错误加载');
// 移除后 IDB 也应清空
await page.evaluate(() => {
  const row = document.querySelector('#live2dRoots [data-root-id="persist-fake"]') || document.querySelector('#live2dRoots .l2d-root');
  row?.querySelector('[data-root-action="remove"]')?.click();
});
await page.waitForFunction(() => window.__demo.live2dLibrary.snapshot().roots.length === 0, { timeout: 15000 });
await sleep(200);
assert.ok((await page.evaluate(() => document.querySelector('.l2d-empty')?.textContent || '')).includes('还没有模型'));
assert.deepEqual(await page.evaluate(async () => (await import('./src/live2d-library.js')).loadSavedRoots()), []);

// 8.5) 中文总文件夹 + 裸 model.json 的 moc2 包（用 Shizuku 改名为 model.json 模拟，不引入私有模型）
// 同时覆盖两种之前的坑：model.json 识别、pixi FileLoader 对中文路径的校验失败。
const shizukuRel = listFiles(SHIZUKU_DIR);
const cjkPack = shizukuRel.map((rel) => ({
  url: '/test/assets/live2d/shizuku/' + rel.split('/').map(encodeURIComponent).join('/'),
  rel: rel === 'shizuku.model.json' ? '中文/01/model.json' : '中文/01/' + rel,
}));
await page.evaluate(async (list) => {
  const flat = [];
  for (const { rel, url } of list) {
    const blob = await (await fetch(url)).blob();
    flat.push({ rel, file: new File([blob], rel.split('/').pop(), { type: blob.type || 'application/octet-stream' }) });
  }
  const tree = {};
  for (const { rel, file } of flat) {
    const parts = rel.split('/');
    let n = tree;
    for (let i = 0; i < parts.length - 1; i++) { n[parts[i]] = n[parts[i]] || {}; n = n[parts[i]]; }
    n[parts[parts.length - 1]] = { __file: file };
  }
  function mk(node, name) {
    const h = {
      kind: 'directory', name,
      async *entries() {
        for (const k of Object.keys(node)) {
          const v = node[k];
          if (v && v.__file) yield [k, { kind: 'file', name: k, async getFile() { return v.__file; } }];
          else yield [k, mk(v, k)];
        }
      },
      async getDirectoryHandle(n) { const v = node[n]; if (!v || v.__file) throw new DOMException('NotFound', 'NotFoundError'); return mk(v, n); },
      async getFileHandle(n) { const v = node[n]; if (!v || !v.__file) throw new DOMException('NotFound', 'NotFoundError'); return { kind: 'file', name: n, async getFile() { return v.__file; } }; },
      async isSameEntry(other) { return other === h; },
      async queryPermission() { return 'granted'; },
      async requestPermission() { return 'granted'; },
    };
    return h;
  }
  window.showDirectoryPicker = async () => mk(tree, '测试库');
}, cjkPack);
await openNativePickerMock();
await page.waitForFunction(() => {
  const s = window.__demo.live2dLibrary.snapshot();
  const root = s.roots.find((r) => r.name === '测试库');
  return root && root.entryCount === 1 && s.activeKey.startsWith(root.id + ':') && window.__demo.live2d.instance?.kind === 2 && !!window.__demo.live2d.instance?.model;
}, { timeout: 60000 });
await sleep(700);
const bare = await page.evaluate(() => ({
  status: document.getElementById('live2dStatus').textContent,
  model: window.__demo.live2d.instance?.modelName,
  kind: window.__demo.live2d.instance?.kind,
  snap: window.__demo.live2dLibrary.snapshot(),
  exprs: document.querySelectorAll('#live2dExprs .btn').length,
  quick: document.querySelectorAll('#live2dQuick .btn').length,
  cards: Array.from(document.querySelectorAll('#live2dModelList .l2d-model')).map((e) => ({ name: e.querySelector('.l2d-model-name')?.textContent || '', path: e.querySelector('.l2d-model-path')?.textContent || '', active: e.classList.contains('is-active') })),
}));
const bareRoot = bare.snap.roots.find((r) => r.name === '测试库');
const bareModel = bare.snap.models.find((m) => m.rootId === bareRoot.id);
assert.ok(bareRoot && bareRoot.entryCount === 1, '中文总文件夹里应扫描到裸 model.json');
assert.equal(bareModel.modelPath, '中文/01/model.json');
assert.equal(bareModel.name, '01', '裸 model.json 用文件夹名 01 显示');
assert.equal(bareModel.kind, 2);
assert.equal(bareModel.motionCount, 6);
assert.equal(bareModel.expressionCount, 4);
assert.equal(bareModel.error, '');
assert.equal(bare.model, '01');
assert.equal(bare.kind, 2);
assert.ok(bare.status.includes('已加载 01'), `中文路径 + 裸 model.json 应成功加载：${bare.status}`);
assert.equal(bare.exprs, 4);
assert.equal(bare.quick, 5);
assert.deepEqual(bare.cards.map((c) => c.name), ['01']);
assert.ok(bare.cards[0].path.includes('中文/01/model.json'));
await page.evaluate((id) => {
  const row = document.querySelector(`#live2dRoots [data-root-id="${id}"]`);
  row?.querySelector('[data-root-action="remove"]')?.click();
}, bareRoot.id);
await page.waitForFunction(() => window.__demo.live2dLibrary.snapshot().roots.length === 0, { timeout: 15000 });
await sleep(200);

// 8.6) 应用内文件夹浏览器（本机 API）：不弹系统原生窗口 / 权限请求；粘贴路径 → 进子目录 → 返回 → 选择当前文件夹
// 临时模型库放在系统临时目录：haru/（moc3）+ 中文/01/model.json（moc2，裸 model.json），完整覆盖中文路径。
const tempLocal = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-l2-local-'));
fs.cpSync(HARU_DIR, path.join(tempLocal, 'haru'), { recursive: true });
const tempCjk = path.join(tempLocal, '中文', '01');
fs.mkdirSync(tempCjk, { recursive: true });
for (const e of fs.readdirSync(SHIZUKU_DIR, { withFileTypes: true })) {
  const src = path.join(SHIZUKU_DIR, e.name);
  const name = e.name === 'shizuku.model.json' ? 'model.json' : e.name;
  if (e.isDirectory()) fs.cpSync(src, path.join(tempCjk, name), { recursive: true });
  else fs.copyFileSync(src, path.join(tempCjk, name));
}
await page.click('#live2dPick');
await page.waitForFunction(() => {
  const s = window.__demo.live2dLibrary.localState();
  return s.open === true && !s.loading && s.shortcuts.length > 0;
}, { timeout: 15000 });
const localOpen = await page.evaluate(() => {
  const s = window.__demo.live2dLibrary.localState();
  return { shortcuts: s.shortcuts.map((x) => x.label), nativeBtn: !!document.getElementById('localFolderNative') };
});
assert.ok(localOpen.shortcuts.some((s) => s.includes('项目目录')) || localOpen.shortcuts.some((s) => s.includes('盘')), `应有磁盘 / 快捷入口：${JSON.stringify(localOpen.shortcuts)}`);
assert.equal(localOpen.nativeBtn, true);
await page.evaluate((p) => {
  const el = document.getElementById('localFolderPath');
  el.value = p;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, tempLocal);
await page.click('#localFolderGo');
await page.waitForFunction((p) => {
  const s = window.__demo.live2dLibrary.localState();
  return s.path === p && !s.loading && s.dirs.some((d) => d.name === '中文') && s.dirs.some((d) => d.name === 'haru');
}, { timeout: 15000 }, tempLocal);
// 点进“中文”子目录 → 看到 01 → 返回上级
const entered = await page.evaluate(() => {
  const b = [...document.querySelectorAll('#localFolderList .local-folder-dir')].find((e) => e.querySelector('.local-folder-name')?.textContent === '中文');
  if (!b) return false;
  b.click();
  return true;
});
assert.equal(entered, true, '应能点进“中文”子目录');
await page.waitForFunction(() => {
  const s = window.__demo.live2dLibrary.localState();
  return s.path.endsWith('中文') && s.dirs.some((d) => d.name === '01');
}, { timeout: 10000 });
await page.click('#localFolderUp');
await page.waitForFunction((p) => {
  const s = window.__demo.live2dLibrary.localState();
  return s.path === p && s.dirs.some((d) => d.name === '中文');
}, { timeout: 10000 }, tempLocal);
// 随便粘贴一个不存在的路径：在应用内提示错误，不弹原生弹窗
await page.evaluate(() => {
  const el = document.getElementById('localFolderPath');
  el.value = 'Z:\\no-such-folder-for-mos-test';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.click('#localFolderGo');
await page.waitForFunction(() => {
  const e = document.getElementById('localFolderError');
  return e && !e.classList.contains('hidden') && e.textContent.trim().length > 0;
}, { timeout: 10000 });
assert.equal(await page.evaluate(() => document.getElementById('localFolderModal').classList.contains('hidden')), false, '路径错误时模态框应保持打开');
// 改回正确路径并选择当前文件夹
await page.evaluate((p) => {
  const el = document.getElementById('localFolderPath');
  el.value = p;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, tempLocal);
await page.click('#localFolderChoose');
await page.waitForFunction((p) => {
  const s = window.__demo.live2dLibrary.snapshot();
  return s.roots.some((r) => r.local && r.path === p && r.entryCount === 2)
    && window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 4
    && document.getElementById('localFolderModal').classList.contains('hidden');
}, { timeout: 60000 }, tempLocal);
await sleep(500);
let s6 = await snap();
const localRoot = s6.roots.find((r) => r.local && r.path === tempLocal);
assert.ok(localRoot, '本机文件夹应加入模型库并记住路径');
assert.equal(localRoot.permission, 'granted');
assert.equal(localRoot.entryCount, 2);
assert.equal(s6.models.filter((m) => m.rootId === localRoot.id).length, 2);
const localNames = s6.models.filter((m) => m.rootId === localRoot.id).map((m) => m.name);
assert.ok(localNames.includes('01') && localNames.includes('haru_greeter_t03'), JSON.stringify(localNames));
assert.equal(await page.evaluate(() => window.__demo.live2d.instance?.modelName), 'haru_greeter_t03');
// 切到中文路径下的裸 model.json（moc2）
const localCjk = s6.models.find((m) => m.rootId === localRoot.id && m.name === '01');
await clickCard(localCjk.key);
await page.waitForFunction('window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 2 && window.__demo.live2d.instance?.modelName === "01"', { timeout: 60000 });
await sleep(500);
assert.ok((await page.evaluate(() => document.getElementById('live2dStatus').textContent)).includes('已加载 01'));
assert.equal(await page.evaluate(() => document.querySelectorAll('#live2dExprs .btn').length), 4);
assert.equal(await page.evaluate(() => document.querySelectorAll('#live2dQuick .btn').length), 5);
// 刷新：本机文件夹按路径自动恢复（不用重新授权 / 不再弹原生窗口），上次模型 01 自动加载
await openPage();
await page.waitForFunction((p) => {
  const s = window.__demo.live2dLibrary.snapshot();
  return s.roots.some((r) => r.local && r.path === p && r.entryCount === 2);
}, { timeout: 30000 }, tempLocal);
await page.waitForFunction(() => window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 2 && window.__demo.live2d.instance?.modelName === '01', { timeout: 60000 });
await sleep(400);
const afterLocalReload = await page.evaluate(() => ({
  snap: window.__demo.live2dLibrary.snapshot(),
  modalHidden: document.getElementById('localFolderModal').classList.contains('hidden'),
  model: window.__demo.live2d.instance?.modelName,
  kind: window.__demo.live2d.instance?.kind,
  active: window.__demo.live2d.activeKey,
}));
const reloadedLocalRoot = afterLocalReload.snap.roots.find((r) => r.local && r.path === tempLocal);
assert.ok(reloadedLocalRoot && reloadedLocalRoot.entryCount === 2, '刷新后本机文件夹应自动恢复');
assert.equal(reloadedLocalRoot.permission, 'granted');
assert.equal(reloadedLocalRoot.id, localRoot.id, '本机文件夹 id 应按路径稳定');
assert.equal(afterLocalReload.modalHidden, true);
assert.equal(afterLocalReload.model, '01');
assert.equal(afterLocalReload.kind, 2);
assert.ok(afterLocalReload.active.startsWith(localRoot.id + ':'));
// 移除本机文件夹；路径记录也应清掉
await page.evaluate((id) => {
  const row = document.querySelector(`#live2dRoots [data-root-id="${id}"]`);
  row?.querySelector('[data-root-action="remove"]')?.click();
}, localRoot.id);
await page.waitForFunction(() => window.__demo.live2dLibrary.snapshot().roots.length === 0, { timeout: 15000 });
await sleep(200);
assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mocap.live2d.localRoots') || '[]')), []);
fs.rmSync(tempLocal, { recursive: true, force: true });

// 8.7) 任意命名的 moc2 模型 JSON（rem.json）通过应用内本机文件夹路径加载：
// 用官方 Shizuku 复制并改名 / 改 name / 去掉 expressions 模拟“rem.json + moc + 贴图 + 物理 + 姿势 + 动作”的包；
// 不引入私有模型，也不使用私有模型名。
const remLocal = fs.mkdtempSync(path.join(os.tmpdir(), 'mos-l2-rem-'));
const remModelDir = path.join(remLocal, 'rem-pack');
fs.cpSync(SHIZUKU_DIR, remModelDir, { recursive: true });
fs.renameSync(path.join(remModelDir, 'shizuku.model.json'), path.join(remModelDir, 'rem.json'));
{
  const j = JSON.parse(fs.readFileSync(path.join(remModelDir, 'rem.json'), 'utf8'));
  j.name = 'custom-rem';
  delete j.expressions;
  fs.writeFileSync(path.join(remModelDir, 'rem.json'), JSON.stringify(j));
}
await page.click('#live2dPick');
await page.waitForFunction(() => {
  const s = window.__demo.live2dLibrary.localState();
  // 上一次本机文件夹已被删除并清理，这里只等模态框打开；随后直接粘贴临时路径
  return s.open === true && !s.loading;
}, { timeout: 15000 });
await page.evaluate((p) => {
  const el = document.getElementById('localFolderPath');
  el.value = p;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, remLocal);
await page.click('#localFolderGo');
await page.waitForFunction((p) => {
  const s = window.__demo.live2dLibrary.localState();
  return s.path === p && !s.loading && s.dirs.some((d) => d.name === 'rem-pack');
}, { timeout: 15000 }, remLocal);
await page.click('#localFolderChoose');
await page.waitForFunction((p) => {
  const s = window.__demo.live2dLibrary.snapshot();
  return s.roots.some((r) => r.local && r.path === p && r.entryCount === 1)
    && window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 2
    && window.__demo.live2d.instance?.modelName === 'custom-rem'
    && document.getElementById('localFolderModal').classList.contains('hidden');
}, { timeout: 60000 }, remLocal);
await sleep(600);
const remE2E = await page.evaluate(() => ({
  snap: window.__demo.live2dLibrary.snapshot(),
  model: window.__demo.live2d.instance?.modelName,
  kind: window.__demo.live2d.instance?.kind,
  status: document.getElementById('live2dStatus').textContent,
  cards: Array.from(document.querySelectorAll('#live2dModelList .l2d-model')).map((e) => ({
    name: e.querySelector('.l2d-model-name')?.textContent || '',
    meta: e.querySelector('.l2d-model-path')?.textContent || '',
    kind: e.querySelector('.l2d-kind')?.textContent || '',
    active: e.classList.contains('is-active'),
  })),
  exprs: document.querySelectorAll('#live2dExprs .btn').length,
  quick: document.querySelectorAll('#live2dQuick .btn').length,
}));
const remRoot = remE2E.snap.roots.find((r) => r.local && r.path === remLocal);
const remModel = remRoot ? remE2E.snap.models.find((m) => m.rootId === remRoot.id) : null;
assert.ok(remRoot, '任意命名 rem.json 的本机文件夹应加入模型库');
assert.equal(remRoot.entryCount, 1);
assert.ok(remModel, '模型库里应列出 rem.json');
assert.equal(remModel.modelPath, 'rem-pack/rem.json');
assert.equal(remModel.name, 'custom-rem', '显示名应来自模型 JSON 的 name');
assert.equal(remModel.kind, 2, 'rem.json 应按 moc2 加载');
assert.equal(remModel.motionCount, 6, '应识别到 moc2 的全部动作组');
assert.equal(remModel.expressionCount, 0);
assert.equal(remModel.error, '');
assert.equal(remE2E.model, 'custom-rem');
assert.equal(remE2E.kind, 2);
assert.ok(remE2E.status.includes('已加载 custom-rem'), `本机路径 rem.json 应成功加载：${remE2E.status}`);
assert.equal(remE2E.exprs, 0);
assert.ok(remE2E.quick >= 1, '应识别到动作并生成快捷互动按钮');
assert.deepEqual(remE2E.cards.map((c) => c.name), ['custom-rem']);
assert.equal(remE2E.cards[0].kind, 'moc2');
assert.ok(remE2E.cards[0].meta.includes('rem-pack/rem.json'));
assert.equal(remE2E.cards[0].active, true);
// 移除本机文件夹并清理临时目录，避免影响后续示例恢复
await page.evaluate((id) => {
  const row = document.querySelector(`#live2dRoots [data-root-id="${id}"]`);
  row?.querySelector('[data-root-action="remove"]')?.click();
}, remRoot.id);
await page.waitForFunction(() => window.__demo.live2dLibrary.snapshot().roots.length === 0, { timeout: 15000 });
await sleep(200);
fs.rmSync(remLocal, { recursive: true, force: true });

// 9) 上次加载的示例自动恢复；显式 ?live2d= 参数优先
await page.evaluate(() => window.__demo.loadLive2DDemo('moc3'));
await page.waitForFunction('window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 4', { timeout: 60000 });
assert.equal(await page.evaluate(() => localStorage.getItem('mocap.live2d.lastModel')), 'example:moc3');
await openPage();
await page.waitForFunction('window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 4', { timeout: 60000 });
await sleep(600);
const restored = await page.evaluate(() => ({
  kind: window.__demo.live2d.instance?.kind,
  name: window.__demo.live2d.instance?.modelName,
  active: window.__demo.live2d.activeKey,
  demoActive: document.getElementById('live2dDemoMoc3').classList.contains('is-active'),
  status: document.getElementById('live2dStatus').textContent,
}));
assert.equal(restored.kind, 4);
assert.equal(restored.active, 'example:moc3');
assert.equal(restored.demoActive, true);
assert.ok(restored.status.includes('haru_greeter_t03'), restored.status);
// 显式参数优先于上次模型
await page.goto(BASE + '/?autostart=1&bridge=0&page=1&live2d=demo2', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 2', { timeout: 60000 });
await sleep(400);
const explicit = await page.evaluate(() => ({ kind: window.__demo.live2d.instance?.kind, active: window.__demo.live2d.activeKey, demoActive2: document.getElementById('live2dDemoMoc2').classList.contains('is-active') }));
assert.equal(explicit.kind, 2);
assert.equal(explicit.active, 'example:moc2');
assert.equal(explicit.demoActive2, true);

console.log(JSON.stringify({ e2e: { added: s1.count, switchedTo: 'shizuku', handleRootModels: myRoot.entryCount, afterRemove: s4.count, restored: restored.active, explicit: explicit.active } }));
await browser.close();
assert.deepEqual(errors, []);
