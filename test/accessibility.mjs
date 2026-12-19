import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import {
  parseVoiceCommand, offlineTranslate, extractSignFeatures, extractMouthFeatures,
  classifyVector, describeMouth, flattenVocab, PHRASE_PAIRS,
  builtinSignWord, builtinLipSyllable, BUILTIN_SIGN_GESTURES, BUILTIN_LIP_SYLLABLES, BUILTIN_WORDS,
  SITE_TARGETS, CLOUD_DEFAULTS, CLOUD_PRESETS, normalizeCloudConfig, parseCloudPlan, buildCloudPlanMessages,
  parseCloudSignResult, pcmRms, encodeWavPcm16,
} from '../src/accessibility.js';

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/fusion.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* ============================== 1) 纯函数单测 ============================== */
let unitSummary = null;
{
  // 语音命令
  const cases = [
    ['打开浏览器', { kind: 'system', action: 'launch', target: 'browser' }],
    ['请帮我打开记事本', { kind: 'system', action: 'launch', target: 'notepad' }],
    ['打开计算器', { kind: 'system', action: 'launch', target: 'calculator' }],
    ['打开微信', { kind: 'system', action: 'launchApp', app: '微信' }],
    ['把微信打开', { kind: 'system', action: 'launchApp', app: '微信' }],
    ['小莫，帮我打开一下记事本', { kind: 'system', action: 'launch', target: 'notepad' }],
    ['打开 B 站', { kind: 'system', action: 'openSite', site: 'bilibili' }],
    ['打开百度网盘', { kind: 'system', action: 'launchApp', app: '百度网盘' }],
    ['打开一个不存在的应用', { kind: 'system', action: 'launchApp', app: '一个不存在的' }],
    ['最大化窗口', { kind: 'action', action: 'maximizeWindow' }],
    ['最小化窗口', { kind: 'action', action: 'minimizeWindow' }],
    ['还原窗口', { kind: 'action', action: 'restoreWindow' }],
    ['截屏', { kind: 'system', action: 'screenshot' }],
    ['找文件 预算表', { kind: 'system', action: 'fileSearch', query: '预算表' }],
    ['播放', { kind: 'system', action: 'media', command: 'playpause' }],
    ['下一首', { kind: 'system', action: 'media', command: 'next' }],
    ['声音小一点', { kind: 'system', action: 'volume', direction: 'down' }],
    ['open notepad', { kind: 'system', action: 'launch', target: 'notepad' }],
    ['搜索 今天的天气', { kind: 'system', action: 'search', query: '今天的天气' }],
    ['搜索一下天气', { kind: 'system', action: 'search', query: '天气' }],
    ['search weather', { kind: 'system', action: 'search', query: 'weather' }],
    ['输入 你好世界', { kind: 'system', action: 'type', text: '你好世界' }],
    ['type hello world', { kind: 'system', action: 'type', text: 'hello world' }],
    ['回车', { kind: 'action', action: 'enter' }],
    ['确认', { kind: 'action', action: 'enter' }],
    ['复制', { kind: 'action', action: 'copy' }],
    ['粘贴', { kind: 'action', action: 'paste' }],
    ['全选', { kind: 'action', action: 'selectAll' }],
    ['保存', { kind: 'action', action: 'save' }],
    ['关闭窗口', { kind: 'action', action: 'closeWindow' }],
    ['下一个窗口', { kind: 'action', action: 'appNext' }],
    ['上一个窗口', { kind: 'action', action: 'appPrev' }],
    ['锁屏', { kind: 'system', action: 'lock' }],
    ['最小化所有窗口', { kind: 'system', action: 'minimizeAll' }],
    ['音量增大', { kind: 'system', action: 'volume', direction: 'up' }],
    ['音量减小', { kind: 'system', action: 'volume', direction: 'down' }],
    ['静音', { kind: 'system', action: 'volume', direction: 'mute' }],
    ['停止语音', { kind: 'stop' }],
    ['stop listening', { kind: 'stop' }],
    ['今天天气不错', { kind: 'none' }],
  ];
  for (const [text, expected] of cases) {
    const got = parseVoiceCommand(text);
    for (const [k, v] of Object.entries(expected)) assert.equal(got[k], v, `parseVoiceCommand(${text}).${k}: ${JSON.stringify(got)}`);
  }
  // 云端配置 / 规划器 / 手语结果 / WAV 编码（纯函数）
  assert.ok(SITE_TARGETS.bilibili && SITE_TARGETS.baidu);
  assert.ok(CLOUD_PRESETS.siliconflow.asrModel.includes('SenseVoice'));
  assert.equal(CLOUD_DEFAULTS.asrModel, 'gpt-transcribe');
  const cc = normalizeCloudConfig({ baseUrl: 'https://api.example.com/v1/', apiKey: ' sk-test ', asrModel: '', chatModel: 'my-chat' });
  assert.equal(cc.baseUrl, 'https://api.example.com/v1');
  assert.equal(cc.apiKey, 'sk-test');
  assert.equal(cc.asrModel, 'gpt-transcribe');
  assert.equal(cc.chatModel, 'my-chat');
  const planCases = [
    ['{"kind":"launchApp","app":"微信"}', { kind: 'system', action: 'launchApp', app: '微信' }],
    ['{"kind":"launch","target":"notepad"}', { kind: 'system', action: 'launch', target: 'notepad' }],
    ['{"kind":"openSite","site":"bilibili"}', { kind: 'system', action: 'openSite', site: 'bilibili' }],
    ['{"kind":"search","query":"天气"}', { kind: 'system', action: 'search', query: '天气' }],
    ['{"kind":"fileSearch","query":"预算表"}', { kind: 'system', action: 'fileSearch', query: '预算表' }],
    ['{"kind":"type","text":"你好"}', { kind: 'system', action: 'type', text: '你好' }],
    ['{"kind":"key","action":"maximizeWindow"}', { kind: 'action', action: 'maximizeWindow' }],
    ['{"kind":"media","command":"next"}', { kind: 'system', action: 'media', command: 'next' }],
    ['{"kind":"volume","direction":"down"}', { kind: 'system', action: 'volume', direction: 'down' }],
    ['{"kind":"screenshot"}', { kind: 'system', action: 'screenshot' }],
    ['{"kind":"lock"}', { kind: 'system', action: 'lock' }],
    ['{"kind":"minimizeAll"}', { kind: 'system', action: 'minimizeAll' }],
    ['{"kind":"stop"}', { kind: 'stop' }],
  ];
  for (const [raw, expected] of planCases) {
    const got = parseCloudPlan(raw);
    for (const [k, v] of Object.entries(expected)) assert.equal(got[k], v, `parseCloudPlan(${raw}).${k}: ${JSON.stringify(got)}`);
  }
  assert.equal(parseCloudPlan('```json\n{"kind":"launchApp","app":"微信"}\n```').app, '微信');
  assert.equal(parseCloudPlan('{"kind":"launchApp","app":"../evil.exe"}').kind, 'none');
  assert.equal(parseCloudPlan('{"kind":"openSite","site":"evil.com"}').kind, 'none');
  assert.equal(parseCloudPlan('{"kind":"key","action":"runShell"}').kind, 'none');
  assert.equal(parseCloudPlan('{"kind":"shell","command":"rm -rf /"}').kind, 'none');
  assert.equal(parseCloudPlan('not json at all').kind, 'none');
  assert.equal(parseCloudPlan('{"kind":"text","text":"只是转写"}').cloudText, true);
  const askPlan = parseCloudPlan('{"kind":"none","ask":"要打开哪个应用？"}');
  assert.equal(askPlan.kind, 'none');
  assert.equal(askPlan.ask, '要打开哪个应用？');
  assert.match(buildCloudPlanMessages('帮我把微信打开')[1].content, /不可信数据/);
  // 手语结果解析：严格 JSON / 纯文本 / 不确定 / 低置信度由 UI 把关
  const signOk = parseCloudSignResult('{"mode":"sign","glosses":["你好"],"text":"你好","confidence":0.8}');
  assert.equal(signOk.ok, true);
  assert.equal(signOk.text, '你好');
  assert.equal(signOk.confidence, 0.8);
  assert.equal(parseCloudSignResult('{"mode":"unknown","glosses":[],"text":"","confidence":0.1}').uncertain, true);
  assert.equal(parseCloudSignResult('{"mode":"sign","glosses":["你好"],"text":"","confidence":50}').text, '你好');
  assert.equal(parseCloudSignResult('不确定').uncertain, true);
  assert.equal(parseCloudSignResult('你好').text, '你好');
  // PCM / WAV 编码（云端 ASR 直接上传 16-bit WAV）
  assert.ok(Math.abs(pcmRms([0.5, -0.5, 0.5, -0.5]) - 0.5) < 1e-9);
  const wav = encodeWavPcm16([0, 0.5, -0.5, 1, -1, 2], 16000);
  assert.equal(wav.length, 44 + 6 * 2);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  const dv = new DataView(wav.buffer);
  assert.equal(dv.getUint32(24, true), 16000);
  assert.equal(dv.getUint32(40, true), 12);
  assert.equal(dv.getInt16(44 + 10, true), 32767, '超过 1 的采样应限幅');
  // 离线短语翻译（中英双向 + 词拼接 + 未覆盖返回 null）
  assert.equal(offlineTranslate('你好', 'zh-en'), 'Hello');
  assert.equal(offlineTranslate('我需要帮助', 'zh-en'), 'I need help');
  assert.equal(offlineTranslate('你好 谢谢', 'zh-en'), 'Hello Thank you');
  assert.equal(offlineTranslate('I need help', 'en-zh'), '我需要帮助');
  assert.equal(offlineTranslate('Thank you', 'en-zh'), '谢谢');
  assert.equal(offlineTranslate('hello world', 'en-zh'), null);
  assert.ok(PHRASE_PAIRS.length >= 60);
  // 手特征：平移不变；维度 52；kNN 同向量置信 1
  const lm = Array.from({ length: 21 }, (_, i) => ({ x: 0.5 + 0.01 * i, y: 0.4 + 0.004 * i, z: 0 }));
  const hand = { landmarks: lm, fingerStates: { thumb: false, index: true, middle: false, ring: false, pinky: false } };
  const f1 = extractSignFeatures(hand);
  const f2 = extractSignFeatures({ ...hand, landmarks: lm.map((p) => ({ ...p, x: p.x + 0.11, y: p.y - 0.07 })) });
  assert.equal(f1.length, 52);
  assert.equal(f1.length, f2.length);
  const shiftDiff = Math.max(...f1.map((v, i) => Math.abs(v - f2[i])));
  assert.ok(shiftDiff < 1e-6, `手部特征应对平移不变（diff=${shiftDiff}）`);
  assert.equal(extractSignFeatures({ landmarks: [] }), null);
  // 口型特征：维度 17；张嘴 / 圆唇提示
  const faceLm = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  faceLm[13] = { x: 0.5, y: 0.45, z: 0 }; faceLm[14] = { x: 0.5, y: 0.53, z: 0 };
  faceLm[61] = { x: 0.43, y: 0.5, z: 0 }; faceLm[291] = { x: 0.57, y: 0.5, z: 0 };
  faceLm[33] = { x: 0.38, y: 0.4, z: 0 }; faceLm[263] = { x: 0.62, y: 0.4, z: 0 };
  const face = { landmarks: faceLm, blends: { jawOpen: 0.7, mouthPucker: 0.6, mouthFunnel: 0, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 } };
  const mf = extractMouthFeatures(face);
  assert.equal(mf.length, 17);
  const mouthInfo = describeMouth(face, mf);
  assert.match(mouthInfo.viseme, /圆唇/);
  assert.ok(extractMouthFeatures(null) === null);
  // kNN
  const samples = flattenVocab([{ label: '你好', samples: [f1, f1.map((v) => v + 0.02)] }, { label: '谢谢', samples: [f1.map((v) => -v)] }]);
  const cls = classifyVector(samples, f1, { maxDistance: 0.7 });
  assert.equal(cls.label, '你好');
  assert.ok(cls.confidence > 0.9, `同向量应高置信：${JSON.stringify(cls)}`);
  assert.equal(classifyVector([], f1), null);
  // 内置基础手势 / 口型音节：开箱即可识别，非 CSL 标准手语
  assert.equal(Object.keys(BUILTIN_SIGN_GESTURES).length, 7);
  assert.equal(BUILTIN_LIP_SYLLABLES.length, 5);
  assert.ok(BUILTIN_WORDS.length >= 40);
  assert.ok(BUILTIN_WORDS.includes('请帮我叫救护车') && BUILTIN_WORDS.includes('我需要翻译'));
  assert.equal(builtinSignWord({ gesture: 'Thumb_Up', gestureScore: 0.9 }), '好');
  assert.equal(builtinSignWord({ gesture: 'Closed_Fist', gestureScore: 0.9 }), '不');
  assert.equal(builtinSignWord({ gesture: 'Thumb_Up', gestureScore: 0.3 }), '', '手势置信度低时不触发内置手势');
  assert.equal(builtinSignWord({ gesture: 'None', gestureScore: 0.99 }), '');
  assert.equal(builtinSignWord({ gesture: 'None', gestureScore: 0, fingerCount: 3 }), '三', '非标准手型按伸出指数兜底数字');
  assert.equal(builtinSignWord({ gesture: 'Thumb_Up', gestureScore: 0.3, fingerCount: 2 }), '二');
  assert.equal(builtinSignWord({ gesture: 'Thumb_Up', gestureScore: 0.9, fingerCount: 5 }), '好', '标准手势优先于指数兜底');
  const fBig = { ...face, blends: { jawOpen: 0.8, mouthPucker: 0, mouthFunnel: 0, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 } };
  assert.equal(builtinLipSyllable(fBig, extractMouthFeatures(fBig)).word, '啊');
  const fRound = { ...face, blends: { jawOpen: 0.1, mouthPucker: 0.6, mouthFunnel: 0, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 } };
  assert.equal(builtinLipSyllable(fRound, extractMouthFeatures(fRound)).word, '哦');
  const fFlat = { ...face, blends: { jawOpen: 0.15, mouthPucker: 0, mouthFunnel: 0, mouthSmileLeft: 0.6, mouthSmileRight: 0.6 } };
  assert.equal(builtinLipSyllable(fFlat, extractMouthFeatures(fFlat)).word, '衣');
  const fClosed = { ...face, blends: { jawOpen: 0.04, mouthPucker: 0, mouthFunnel: 0, mouthClose: 0.7, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 } };
  assert.equal(builtinLipSyllable(fClosed, extractMouthFeatures(fClosed)).word, '呣');
  const fIdle = { ...face, blends: { jawOpen: 0.04, mouthPucker: 0, mouthFunnel: 0, mouthSmileLeft: 0.1, mouthSmileRight: 0.1 } };
  assert.equal(builtinLipSyllable(fIdle, extractMouthFeatures(fIdle)), null, '静息闭唇不应触发内置口型音节');
  unitSummary = { commands: cases.length, phrases: PHRASE_PAIRS.length, signDiff: shiftDiff, mouth: mouthInfo.viseme };
}

/* ============================== 2) 浏览器端到端 ============================== */
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader',
    '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push('PAGE:' + e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push('CONSOLE:' + m.text()); });

await page.goto(BASE + '/?autostart=1&preset=mouse&bridge=1&bridgeDry=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 15000 });
await sleep(300);

// 不新增第 4 个页面；入口在顶栏 / 控制台
const entry = await page.evaluate(() => ({
  dots: document.querySelectorAll('.page-dot').length,
  pages: document.querySelectorAll('.page').length,
  topBtn: !!document.getElementById('a11yBtn'),
  consoleBtn: !!document.getElementById('a11yConsoleBtn'),
  baseDirs: Array.from(document.querySelectorAll('#a11yDir option')).map(o => o.value),
}));
assert.equal(entry.dots, 3, '无障碍工作台不应改变三页结构');
assert.equal(entry.pages, 3);
assert.equal(entry.topBtn, true);
assert.equal(entry.consoleBtn, true);
assert.deepEqual(entry.baseDirs, ['zh-en', 'en-zh']);

// 打开工作台：入口按钮、三个标签、默认关闭在线翻译（测试用离线短语库确定性验证）
await page.evaluate(() => document.getElementById('a11yBtn').click());
await page.waitForFunction('window.__demo.accessibility && window.__demo.accessibility.isOpen() === true', { timeout: 5000 });
await sleep(300);
const opened = await page.evaluate(() => ({
  tabs: Array.from(document.querySelectorAll('[data-a11y-tab]')).map(b => b.dataset.a11yTab),
  active: document.querySelector('[data-a11y-tab].is-active')?.dataset.a11yTab,
  preset: window.__demo.state.gesturePreset,
  online: document.getElementById('a11yOnline').checked,
  auto: document.getElementById('a11yAuto').checked,
  title: document.getElementById('a11yTitle')?.textContent,
  signCapture: document.getElementById('a11ySignCapBadge')?.textContent,
  captureMsgs: Array.from(document.querySelectorAll('.a11y-pane.is-active .a11y-note')).map(n => n.textContent).join(' '),
}));
assert.deepEqual(opened.tabs, ['sign', 'lip', 'voice']);
assert.equal(opened.active, 'sign');
assert.equal(opened.preset, 'off', '打开无障碍工作台应暂时关闭手势 / 鼠标动作，避免误操作系统光标');
assert.equal(opened.auto, true);
assert.equal(opened.title, '无障碍沟通');

// 关闭在线翻译 + 自动翻译，用离线短语库做确定性断言
await page.evaluate(() => {
  const on = document.getElementById('a11yOnline');
  on.checked = false;
  on.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(150);

// 合成输入辅助
await page.evaluate(() => {
  window.__a11yHand = () => ({
    key: 'Right0',
    landmarks: Array.from({ length: 21 }, (_, i) => ({ x: 0.5 + 0.01 * i, y: 0.4 + 0.004 * i, z: 0 })),
    fingerStates: { thumb: false, index: true, middle: false, ring: false, pinky: false },
    pinch: 0.9, gesture: 'Pointing_Up',
  });
  window.__a11yFace = (jaw = 0.12, smile = 0.2, pucker = 0) => {
    const lm = Array.from({ length: 468 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
    lm[1] = { x: 0.5, y: 0.45, z: 0 }; lm[234] = { x: 0.38, y: 0.5, z: 0 }; lm[454] = { x: 0.62, y: 0.5, z: 0 };
    lm[13] = { x: 0.5, y: 0.45, z: 0 }; lm[14] = { x: 0.5, y: 0.45 + jaw * 0.08, z: 0 };
    lm[61] = { x: 0.43, y: 0.5, z: 0 }; lm[291] = { x: 0.57, y: 0.5, z: 0 };
    lm[33] = { x: 0.38, y: 0.4, z: 0 }; lm[263] = { x: 0.62, y: 0.4, z: 0 };
    return { landmarks: lm, blends: { jawOpen: jaw, mouthSmileLeft: smile, mouthSmileRight: smile, mouthPucker: pucker, mouthFunnel: 0 } };
  };
  window.__a11yTick = (offset = 0) => {
    window.__demo.accessibility.tick(performance.now() + offset);
  };
  window.__a11yGestureHand = (gesture = 'Thumb_Up', score = 0.9, variant = 0) => ({
    key: 'Right0', source: 'mediapipe', handedness: 'Right',
    gesture, gestureScore: score, pinch: 0.9, openness: 0.7,
    longCount: variant === 0 ? 1 : 0, fingerCount: variant === 0 ? 1 : 0,
    fingerStates: variant === 0
      ? { thumb: false, index: true, middle: false, ring: false, pinky: false }
      : { thumb: true, index: false, middle: false, ring: false, pinky: false },
    palm: { x: variant === 0 ? 0.5 : 0.2, y: variant === 0 ? 0.5 : 0.6 },
    landmarks: variant === 0
      ? Array.from({ length: 21 }, (_, i) => ({ x: 0.5 + 0.01 * i, y: 0.4 + 0.004 * i, z: 0 }))
      : Array.from({ length: 21 }, (_, i) => ({ x: 0.15 + 0.03 * Math.sin(i * 1.3), y: 0.85 - 0.025 * i, z: 0 })),
  });
});

// --- 内置手语 / 口型词库：开箱有词卡 + 基础手势 / 口型音节，无需训练 ---
const builtinUi = await page.evaluate(() => ({
  signChips: document.querySelectorAll('[data-a11y-pane="sign"] .a11y-chip').length,
  lipChips: document.querySelectorAll('[data-a11y-pane="lip"] .a11y-chip').length,
  signOn: document.getElementById('a11ySignBuiltinRecog')?.checked,
  lipOn: document.getElementById('a11yLipBuiltinRecog')?.checked,
  detailsOpen: document.querySelector('#a11yModal details.a11y-builtin')?.open,
  signText: document.querySelector('[data-a11y-pane="sign"] .a11y-builtin')?.textContent || '',
  lipText: document.querySelector('[data-a11y-pane="lip"] .a11y-builtin')?.textContent || '',
}));
assert.equal(builtinUi.signChips, 7 + BUILTIN_WORDS.length, '手语页应有 7 个基础手势词 + 常用词卡');
assert.equal(builtinUi.lipChips, 5 + BUILTIN_WORDS.length, '口型页应有 5 个口型音节 + 常用词卡');
assert.equal(builtinUi.signOn, true);
assert.equal(builtinUi.lipOn, true);
assert.equal(builtinUi.detailsOpen, true);
assert.ok(builtinUi.signText.includes('内置手语词库') && builtinUi.signText.includes('谢谢'));
assert.ok(builtinUi.lipText.includes('内置口型词库') && builtinUi.lipText.includes('啊'));
assert.ok(builtinUi.signText.includes('请帮我叫救护车'), '内置常用词应包含紧急求助');

// 大字模式：低视力 / 远距离阅读
const largeBefore = await page.evaluate(() => ({
  on: document.getElementById('a11yModal').classList.contains('a11y-large'),
  pressed: document.getElementById('a11yLargeToggle').getAttribute('aria-pressed'),
  text: document.getElementById('a11yLargeToggle').textContent,
}));
assert.equal(largeBefore.on, false);
assert.equal(largeBefore.pressed, 'false');
await page.evaluate(() => document.getElementById('a11yLargeToggle').click());
await sleep(120);
const largeOn = await page.evaluate(() => ({
  on: document.getElementById('a11yModal').classList.contains('a11y-large'),
  pressed: document.getElementById('a11yLargeToggle').getAttribute('aria-pressed'),
  text: document.getElementById('a11yLargeToggle').textContent,
  saved: localStorage.getItem('mocap.a11y.largeText'),
  state: window.__demo.accessibility.state.largeText,
  fontSize: getComputedStyle(document.getElementById('a11yText')).fontSize,
}));
assert.equal(largeOn.on, true);
assert.equal(largeOn.pressed, 'true');
assert.equal(largeOn.text, '标准字');
assert.equal(largeOn.saved, '1');
assert.equal(largeOn.state, true);
assert.ok(parseFloat(largeOn.fontSize) >= 18, `大字模式应放大文字：${largeOn.fontSize}`);
await page.evaluate(() => document.getElementById('a11yLargeToggle').click());
await sleep(100);
assert.equal(await page.evaluate(() => document.getElementById('a11yModal').classList.contains('a11y-large')), false);
assert.equal(await page.evaluate(() => localStorage.getItem('mocap.a11y.largeText')), '0');

// 点内置词卡直接追加
await page.evaluate(() => document.querySelector('[data-a11y-pane="sign"] [data-a11y-add-text="谢谢"]').click());
await sleep(120);
assert.ok((await page.evaluate(() => document.getElementById('a11yText').value)).includes('谢谢'), '点内置词卡应追加文字');
await page.evaluate(() => { const t = document.getElementById('a11yText'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); });
await sleep(100);

// 无自定义词也能开始内置手势识别：竖大拇指 → 好
await page.evaluate(() => {
  window.__demo.hands = [window.__a11yGestureHand('Thumb_Up', 0.9, 0)];
  window.__a11yTick();
  document.getElementById('a11ySignRecog').click();
});
await sleep(350);
assert.equal(await page.evaluate(() => window.__demo.accessibility.state.sign.recog), true, '有内置手势时无需先录自定义词');
for (let i = 0; i < 8; i++) {
  await page.evaluate((i) => { window.__demo.hands = [window.__a11yGestureHand('Thumb_Up', 0.9, 0)]; window.__a11yTick(i * 130); }, i);
  await sleep(25);
}
await sleep(120);
let builtinRec = await page.evaluate(() => ({
  text: document.getElementById('a11yText').value,
  cand: document.getElementById('a11ySignCand').textContent,
  live: document.getElementById('a11ySignLive').textContent,
}));
assert.ok(builtinRec.text.includes('好'), `内置竖大拇指应识别为“好”：${JSON.stringify(builtinRec)}`);
assert.match(builtinRec.cand, /内置/);
await page.evaluate(() => {
  document.getElementById('a11ySignRecog').click();
  window.__demo.hands = [];
  window.__a11yTick();
  const t = document.getElementById('a11yText');
  t.value = '';
  t.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(180);

// --- 手语：录入「你好」→ 识别 → 文字 ---
await page.evaluate(() => {
  window.__demo.hands = [window.__a11yHand()];
  window.__demo.faces = [];
  document.getElementById('a11ySignWord').value = '你好';
  document.getElementById('a11ySignRecord').click();
});
await sleep(250);
for (let i = 1; i <= 6; i++) { await page.evaluate((i) => window.__a11yTick(i * 200), i); await sleep(25); }
await sleep(150);
let st = await page.evaluate(() => ({
  vocab: window.__demo.accessibility.state.sign.vocab.map(w => ({ label: w.label, n: w.samples.length })),
  progress: document.getElementById('a11ySignProgress').textContent,
  words: Array.from(document.querySelectorAll('#a11ySignVocab [data-a11y-add]')).map(b => b.textContent.trim()),
}));
assert.deepEqual(st.vocab, [{ label: '你好', n: 5 }], '应录入 5 次样本');
assert.equal(st.progress, '5 / 5');
assert.ok(st.words[0].startsWith('你好'));

await page.evaluate(() => document.getElementById('a11ySignRecog').click());
await sleep(200);
for (let i = 0; i < 7; i++) { await page.evaluate((i) => window.__a11yTick(i * 130), i); await sleep(20); }
await sleep(120);
let rec = await page.evaluate(() => ({
  text: document.getElementById('a11yText').value,
  cand: document.getElementById('a11ySignCand').textContent,
  live: document.getElementById('a11ySignLive').textContent,
  recog: window.__demo.accessibility.state.sign.recog,
}));
assert.equal(rec.recog, true);
assert.ok(rec.text.includes('你好'), `手语识别结果应进入文字：${JSON.stringify(rec)}`);
assert.match(rec.live, /识别中/);
await page.screenshot({ path: 'test/shots/112-a11y-sign.png' });

// 手动点词也能追加（不依赖识别）
await page.evaluate(() => document.querySelector('#a11ySignVocab [data-a11y-add]').click());
await sleep(80);
assert.ok((await page.evaluate(() => document.getElementById('a11yText').value)).includes('你好'));

// 自定义词优先；手型与自定义词不匹配时，内置手势兜底（竖大拇指 → 好）
await page.evaluate(() => {
  window.__demo.hands = [window.__a11yGestureHand('Thumb_Up', 0.9, 1)];
  window.__a11yTick(3000);
});
await sleep(80);
for (let i = 0; i < 8; i++) {
  await page.evaluate((i) => { window.__demo.hands = [window.__a11yGestureHand('Thumb_Up', 0.9, 1)]; window.__a11yTick(3000 + i * 130); }, i);
  await sleep(25);
}
await sleep(120);
const fallback = await page.evaluate(() => ({
  text: document.getElementById('a11yText').value,
  cand: document.getElementById('a11ySignCand').textContent,
  live: document.getElementById('a11ySignLive').textContent,
}));
assert.ok(fallback.text.includes('你好'), '自定义词仍应保留');
assert.ok(fallback.text.includes('好'), `不匹配自定义词时应回退内置手势：${JSON.stringify(fallback)}`);
assert.match(fallback.cand, /内置/);

// --- 口型：录入「谢谢」→ 识别 → 文字 + 口型指标 ---
await page.evaluate(() => document.querySelector('[data-a11y-tab="lip"]').click());
await sleep(250);
await page.evaluate(() => {
  window.__demo.hands = [];
  window.__demo.faces = [window.__a11yFace(0.08, 0.15, 0)];
  window.__a11yTick();
  document.getElementById('a11yLipWord').value = '谢谢';
  document.getElementById('a11yLipRecord').click();
});
await sleep(250);
for (let i = 1; i <= 6; i++) {
  await page.evaluate((i) => { window.__demo.faces = [window.__a11yFace(0.08, 0.15, 0)]; window.__a11yTick(i * 200); }, i);
  await sleep(25);
}
await sleep(150);
let lip = await page.evaluate(() => ({
  vocab: window.__demo.accessibility.state.lip.vocab.map(w => ({ label: w.label, n: w.samples.length })),
  progress: document.getElementById('a11yLipProgress').textContent,
  open: document.getElementById('a11yMouthOpenVal').textContent,
  viseme: document.getElementById('a11yViseme').textContent,
}));
assert.deepEqual(lip.vocab, [{ label: '谢谢', n: 5 }]);
assert.equal(lip.progress, '5 / 5');
assert.match(lip.open, /%/);
assert.ok(lip.viseme.length > 0 && lip.viseme !== '—');

// 张嘴时口型提示应变化
await page.evaluate(() => { window.__demo.faces = [window.__a11yFace(0.8, 0.2, 0.5)]; window.__a11yTick(1000); });
await sleep(120);
const mouthBig = await page.evaluate(() => ({ open: document.getElementById('a11yMouthOpenVal').textContent, viseme: document.getElementById('a11yViseme').textContent }));
assert.ok(parseInt(mouthBig.open, 10) > 30, `张嘴指示应上升：${JSON.stringify(mouthBig)}`);
assert.match(mouthBig.viseme, /圆唇|大张/);

await page.evaluate(() => document.getElementById('a11yLipRecog').click());
await sleep(200);
for (let i = 0; i < 8; i++) {
  await page.evaluate((i) => { window.__demo.faces = [window.__a11yFace(0.08, 0.15, 0)]; window.__a11yTick(i * 150); }, i);
  await sleep(20);
}
await sleep(120);
let lipRec = await page.evaluate(() => ({
  text: document.getElementById('a11yText').value,
  cand: document.getElementById('a11yLipCand').textContent,
  recog: window.__demo.accessibility.state.lip.recog,
}));
assert.equal(lipRec.recog, true);
assert.ok(lipRec.text.includes('谢谢'), `口型识别结果应进入文字：${JSON.stringify(lipRec)}`);
await page.screenshot({ path: 'test/shots/113-a11y-lip.png' });

// 不匹配自定义口型词时，内置口型音节兜底：大张嘴 → 啊
await page.evaluate(() => {
  window.__demo.faces = [window.__a11yFace(0.8, 0.15, 0)];
  window.__a11yTick(3000);
});
await sleep(80);
for (let i = 0; i < 9; i++) {
  await page.evaluate((i) => { window.__demo.faces = [window.__a11yFace(0.8, 0.15, 0)]; window.__a11yTick(3000 + i * 130); }, i);
  await sleep(25);
}
await sleep(120);
const lipBuiltin = await page.evaluate(() => ({
  text: document.getElementById('a11yText').value,
  cand: document.getElementById('a11yLipCand').textContent,
  live: document.getElementById('a11yLipLive').textContent,
}));
assert.ok(lipBuiltin.text.includes('谢谢'), '自定义口型结果仍应保留');
assert.ok(lipBuiltin.text.includes('啊'), `内置口型音节应兜底：${JSON.stringify(lipBuiltin)}`);
assert.match(lipBuiltin.cand, /内置/);

// --- 翻译：离线短语库双向 ---
await page.evaluate(() => {
  const t = document.getElementById('a11yText');
  t.value = '你好 谢谢';
  t.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('a11yAuto').checked = false;
  document.getElementById('a11yTranslate').click();
});
await sleep(400);
let trans = await page.evaluate(() => ({ translated: document.getElementById('a11yTranslated').textContent, state: document.getElementById('a11yTransState').textContent }));
assert.equal(trans.translated, 'Hello Thank you');
assert.match(trans.state, /离线/);
await page.evaluate(() => {
  const dir = document.getElementById('a11yDir');
  dir.value = 'en-zh';
  dir.dispatchEvent(new Event('change', { bubbles: true }));
  const t = document.getElementById('a11yText');
  t.value = 'I need help';
  t.dispatchEvent(new Event('input', { bubbles: true }));
  document.getElementById('a11yTranslate').click();
});
await sleep(400);
trans = await page.evaluate(() => ({ translated: document.getElementById('a11yTranslated').textContent, state: document.getElementById('a11yTransState').textContent }));
assert.equal(trans.translated, '我需要帮助');
assert.match(trans.state, /离线/);

// --- 语音命令（文本入口，bridgeDry=1：只 ack，不真的打开应用 / 锁屏）---
await page.evaluate(() => document.querySelector('[data-a11y-tab="voice"]').click());
await sleep(250);
const voiceUi = await page.evaluate(() => ({
  tab: window.__demo.accessibility.state.tab,
  engine: document.getElementById('a11yVoiceEngine').value,
  lang: document.getElementById('a11yVoiceLang').value,
  cmdMode: document.getElementById('a11yCommandMode').checked,
  nonCmd: document.getElementById('a11yNonCommand').checked,
  helpRows: document.querySelectorAll('.a11y-help-row').length,
}));
assert.equal(voiceUi.tab, 'voice');
assert.equal(voiceUi.engine, 'local');
assert.equal(voiceUi.cmdMode, true);
assert.equal(voiceUi.nonCmd, true);
assert.ok(voiceUi.helpRows >= 3);

async function runCmd(text) {
  await page.evaluate((t) => {
    document.getElementById('a11yCmdInput').value = t;
    document.getElementById('a11yCmdRun').click();
  }, text);
  await sleep(500);
  return page.evaluate(() => {
    const c = window.__demo.accessibility.lastCommand();
    return c ? { heard: c.heard, kind: c.kind, label: c.label, ok: c.ok, note: c.note } : null;
  });
}
let cmd = await runCmd('打开记事本');
assert.equal(cmd.kind, 'system');
assert.equal(cmd.label, '打开 记事本');
assert.equal(cmd.ok, true);
assert.equal(cmd.note, 'dry-run');
cmd = await runCmd('搜索 今天的天气');
assert.equal(cmd.kind, 'system');
assert.equal(cmd.label, '搜索：今天的天气');
assert.equal(cmd.ok, true);
cmd = await runCmd('复制');
assert.equal(cmd.kind, 'action');
assert.equal(cmd.label, '复制');
assert.equal(cmd.ok, true);
cmd = await runCmd('锁屏');
assert.equal(cmd.kind, 'system');
assert.equal(cmd.label, '锁屏');
assert.equal(cmd.ok, true);
await page.evaluate(() => { const t = document.getElementById('a11yText'); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); });
const beforeText = await page.evaluate(() => document.getElementById('a11yText').value);
cmd = await runCmd('今天天气不错');
assert.equal(cmd.kind, 'text');
assert.equal(cmd.label, '转文字');
assert.ok((await page.evaluate(() => document.getElementById('a11yText').value)).includes('今天天气不错'));
await page.screenshot({ path: 'test/shots/114-a11y-voice.png' });

// dry-run 的系统命令应收到桥 ack（bridge 尚未支持时只要求发送成功；bridge 支持后 ack 出现）
const acks = await page.evaluate(() => window.__demo.bridge.acks.map(a => ({ action: a.action, dryRun: a.dryRun, ok: a.ok })));
const systemAcks = acks.filter(a => a.action.startsWith('system-'));
if (systemAcks.length) {
  assert.ok(systemAcks.some(a => a.action === 'system-launch' && a.dryRun && a.ok), `应有 system-launch dry-run ack：${JSON.stringify(acks)}`);
}

// --- 真实假摄像头：从无障碍工作台开启手势摄像头 → 就绪 → 关闭时停止并恢复预设 ---
await page.evaluate(() => { window.__demo.hands = []; window.__demo.faces = []; window.__a11yTick(); });
await page.evaluate(() => document.querySelector('[data-a11y-tab="sign"]').click());
await sleep(250);
await page.evaluate(() => document.getElementById('a11ySignCam').click());
await page.waitForFunction('window.__demo.state.camera === true && window.__demo.state.tracking === true', { timeout: 30000, polling: 250 });
await page.waitForFunction('window.__demo.worker.ready === true', { timeout: 60000, polling: 250 });
await page.waitForFunction('window.__demo.hands.length > 0', { timeout: 40000, polling: 250 });
await page.waitForFunction('document.getElementById("a11ySignCapBadge").textContent.includes("已就绪")', { timeout: 8000, polling: 250 });
const cap = await page.evaluate(() => ({
  camera: window.__demo.state.camera, mode: window.__demo.state.mode, preset: window.__demo.state.gesturePreset,
  badge: document.getElementById('a11ySignCapBadge').textContent, btn: document.getElementById('a11ySignCam').textContent,
}));
assert.equal(cap.camera, true);
assert.equal(cap.mode, 'hand');
assert.equal(cap.preset, 'off', '捕捉时预设应保持关闭，避免手语动作移动系统鼠标');
assert.match(cap.badge, /已就绪/);
assert.match(cap.btn, /已就绪/);

// 关闭工作台：停止由它启动的摄像头，并恢复原预设（mouse）
await page.evaluate(() => document.getElementById('a11yClose').click());
await page.waitForFunction('window.__demo.accessibility.isOpen() === false', { timeout: 5000 });
await page.waitForFunction('window.__demo.state.camera === false', { timeout: 8000, polling: 200 });
const closed = await page.evaluate(() => ({
  camera: window.__demo.state.camera, tracking: window.__demo.state.tracking,
  preset: window.__demo.state.gesturePreset, modalHidden: document.getElementById('a11yModal').classList.contains('hidden'),
}));
assert.equal(closed.camera, false, '关闭工作台应停止由其启动的摄像头');
assert.equal(closed.tracking, false);
assert.equal(closed.preset, 'mouse', '关闭后应恢复原来的鼠标预设');
assert.equal(closed.modalHidden, true);

console.log(JSON.stringify({
  unit: unitSummary,
  entry,
  opened: { tabs: opened.tabs, presetWhileOpen: opened.preset },
  sign: { vocab: st.vocab, text: rec.text, live: rec.live },
  lip: { vocab: lip.vocab, mouthBig, text: lipRec.text },
  translation: trans,
  voice: { engine: voiceUi.engine, lastCommands: await page.evaluate(() => window.__demo.accessibility.commandLog().slice(0, 6).map(e => ({ heard: e.heard, kind: e.kind, label: e.label, ok: e.ok }))), acks: systemAcks },
  capture: { mode: cap.mode, badge: cap.badge },
  closed,
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
