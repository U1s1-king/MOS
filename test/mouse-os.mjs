import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
// bridgeDry=1：验证鼠标移动 / 按下 / 松开 / 拖拽 / 双击的消息链路，不真的移动系统鼠标
await page.goto(BASE + '/?autostart=1&preset=mouse&bridgeDry=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
const initial = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  count: document.querySelectorAll('#gesturePresets button').length,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  leftButton: window.__demo.state.mouseClickGesture,
  selectValue: document.getElementById('mouseClickGesture').value,
}));
assert.equal(initial.preset, 'mouse');
assert.equal(initial.count, 8);
assert.equal(initial.active, 'mouse');
assert.equal(initial.leftButton, 'pinch');
assert.equal(initial.selectValue, 'pinch');

await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__mkMouseHand = (key, states, pinch, nx, ny) => ({
    key, source: 'mediapipe', handedness: 'Right',
    gesture: states.index ? 'Pointing_Up' : 'None', gestureScore: 0.9,
    landmarks: Array.from({ length: 21 }, (_, i) => ({ x: i === 8 ? nx : 0.5, y: i === 8 ? ny : 0.5, z: 0 })),
    palm: { x: nx, y: ny }, vel: { x: 0, y: 0 }, pinch, openness: 0.5,
    fingerCount: ['index', 'middle', 'ring', 'pinky'].filter((n) => states[n]).length,
    longCount: ['index', 'middle', 'ring', 'pinky'].filter((n) => states[n]).length,
    fingerStates: states,
  });
  window.__mouseHand = (kind, pinch, nx, ny) => {
    // 真实捏合时其余手指通常不会全部握死；保留一根小指伸开，避免被当成完整握拳
    const states = kind === 'point'
      ? { index: true, middle: false, ring: false, pinky: false, thumb: false }
      : kind === 'pinch'
        ? { index: false, middle: false, ring: false, pinky: true, thumb: false }
        : { index: false, middle: false, ring: false, pinky: false, thumb: false };
    window.__demo.hands = [window.__mkMouseHand('Right0', states, pinch, nx, ny)];
    window.__demo.testControls(performance.now());
  };
});
const point = { index: true, middle: false, ring: false, pinky: false, thumb: false };
const fist = { index: false, middle: false, ring: false, pinky: false, thumb: false };
const actionsOf = async () => (await page.evaluate(() => window.__demo.bridge.mouse)).map(m => m.action);

// 0) 真实握拳的 pinch 值很低（实测约 0.2）：捏合模式下不能把完整握拳当成按住左键
await page.evaluate(({ s }) => {
  window.__demo.hands = [window.__mkMouseHand('Right0', s, 0.9, 0.35, 0.45)];
  window.__demo.testControls(performance.now());
}, { s: point });
await sleep(250);
await page.evaluate(({ s }) => {
  window.__demo.hands = [window.__mkMouseHand('Right0', s, 0.21, 0.35, 0.45)];
  window.__demo.testControls(performance.now());
}, { s: fist });
await sleep(250);
assert.ok(!(await actionsOf()).includes('down'), '捏合模式下完整握拳不应按下左键');
await page.evaluate(({ s }) => {
  window.__demo.hands = [window.__mkMouseHand('Right0', s, 0.9, 0.35, 0.45)];
  window.__demo.testControls(performance.now());
}, { s: point });
await sleep(150);

// 1) 食指定位 -> 捏合按住（开始拖动）-> 按住移动 -> 松开
await page.evaluate(({ s }) => {
  window.__demo.hands = [window.__mkMouseHand('Right0', s, 0.9, 0.35, 0.45)];
  window.__demo.testControls(performance.now());
}, { s: point });
await sleep(250);
assert.ok((await actionsOf()).includes('move'));
await page.evaluate(() => window.__mouseHand('pinch', 0.12, 0.35, 0.45));
await sleep(120);
assert.ok((await actionsOf()).includes('down'));
await page.evaluate(() => window.__mouseHand('pinch', 0.12, 0.48, 0.45));
await sleep(120);
const duringDrag = await page.evaluate(() => window.__demo.bridge.mouse);
const downAt = duringDrag.findIndex((m) => m.action === 'down');
const moveAfterDown = duringDrag.slice(downAt + 1).some((m) => m.action === 'move');
assert.ok(moveAfterDown, '按住移动时应发送 mouse move 进行拖拽');
await page.evaluate(() => window.__mouseHand('point', 0.9, 0.48, 0.45));
await sleep(250);
let actions = await actionsOf();
assert.ok(actions.includes('up'), '松开捏合时应释放左键');
const downCount = actions.filter((a) => a === 'down').length;
const upCount = actions.filter((a) => a === 'up').length;
assert.ok(downCount >= 1 && upCount >= 1);
assert.equal(actions.filter((a) => a === 'click').length, 0, '左键按下/松开不再额外发送 click');

// 2) 快速两次捏合 = 两次按下/松开，系统层面识别为双击（用于启动桌面图标）
for (let i = 0; i < 2; i++) {
  await page.evaluate(() => window.__mouseHand('point', 0.9, 0.40, 0.40));
  await sleep(90);
  await page.evaluate(() => window.__mouseHand('pinch', 0.12, 0.40, 0.40));
  await sleep(80);
}
await page.evaluate(() => window.__mouseHand('point', 0.9, 0.40, 0.40));
await sleep(300);
actions = await actionsOf();
assert.ok(actions.filter((a) => a === 'down').length >= 3, '两次快速捏合应产生两次新的按下');
assert.ok(actions.filter((a) => a === 'up').length >= 3);

// 3) 切换左键手势为握拳：握拳按下 -> 松开，仍支持按住拖动
await page.select('#mouseClickGesture', 'fist');
await sleep(250);
assert.equal(await page.evaluate(() => window.__demo.state.mouseClickGesture), 'fist');
const beforeFist = await page.evaluate(() => window.__demo.bridge.mouse.length);
await page.evaluate(({ s }) => {
  window.__demo.hands = [window.__mkMouseHand('Right0', s, 0.9, 0.55, 0.5)];
  window.__demo.testControls(performance.now());
}, { s: point });
await sleep(150);
await page.evaluate(({ s }) => {
  window.__demo.hands = [window.__mkMouseHand('Right0', s, 0.9, 0.55, 0.5)];
  window.__demo.testControls(performance.now());
}, { s: fist });
await sleep(150);
await page.evaluate(({ s }) => {
  window.__demo.hands = [window.__mkMouseHand('Right0', s, 0.9, 0.55, 0.5)];
  window.__demo.testControls(performance.now());
}, { s: point });
await sleep(250);
const afterFist = await page.evaluate(() => window.__demo.bridge.mouse);
const newActions = afterFist.slice(beforeFist).map((m) => m.action);
assert.ok(newActions.includes('down') && newActions.includes('up'), '握拳左键手势应发送按下/松开');

const acks = await page.evaluate(() => window.__demo.bridge.acks);
assert.ok(acks.some((a) => a.action === 'mouse-move' && a.dryRun));
assert.ok(acks.some((a) => a.action === 'mouse-down' && a.dryRun && a.ok));
assert.ok(acks.some((a) => a.action === 'mouse-up' && a.dryRun && a.ok));

console.log(JSON.stringify({
  initial,
  drag: { downAt, moveAfterDown, downCount, upCount },
  doubleClickDowns: actions.filter((a) => a === 'down').length,
  fistActions: newActions,
  errors,
}, null, 1));
await browser.close();
