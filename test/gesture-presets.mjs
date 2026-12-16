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
// 左右手分工预设 + 本地桥 dry-run（不注入真实按键）
await page.goto(BASE + '/?autostart=1&preset=hands&bridgeDry=1&head=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
const initial = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  legend: document.getElementById('gestureLegend').textContent,
  flip: window.__demo.state.flipHands,
  page: window.__demo.page,
}));
assert.equal(initial.preset, 'hands');
assert.equal(initial.active, 'hands');
assert.match(initial.legend, /左手/);
assert.equal(initial.flip, false);

await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__mkHand = (x, fc, handedness) => ({
    key: handedness + '0', source: 'mediapipe', handedness, gesture: 'None', gestureScore: 0,
    landmarks: Array.from({ length: 21 }, (_, i) => ({ x: i === 8 ? x : 0.5, y: 0.5, z: 0 })),
    palm: { x: 0.5, y: 0.5 }, vel: { x: 0, y: 0 }, pinch: 0.5, openness: 1,
    fingerCount: fc, fingerStates: { index: fc >= 1, middle: fc >= 2, ring: fc >= 3, pinky: fc >= 4, thumb: false },
  });
});
async function flick(fc, handedness) {
  await page.evaluate(({ n, side }) => { window.__demo.hands = [window.__mkHand(0.72, n, side)]; window.__demo.testControls(performance.now()); }, { n: fc, side: handedness });
  await sleep(120);
  await page.evaluate(({ n, side }) => { window.__demo.hands = [window.__mkHand(0.28, n, side)]; window.__demo.testControls(performance.now()); }, { n: fc, side: handedness });
  await sleep(300);
}
const actions = () => page.evaluate(() => window.__demo.bridge.actions.map((a) => a.action));

// 左右手预设：左手 = 上一，右手 = 下一（滑动方向不重要）
await flick(1, 'Left');
await sleep(500);
const afterLeft = await page.evaluate(() => window.__demo.page);
let seen = await actions();
assert.equal(afterLeft, 2);
assert.ok(seen.includes('prev'));
await flick(1, 'Right');
await sleep(500);
const afterRight = await page.evaluate(() => window.__demo.page);
seen = await actions();
assert.equal(afterRight, 0);
assert.ok(seen.includes('next'));

// 2 指右手 -> 下一个标签；3 指左手 -> 上一个程序；都不改本应用页面
await flick(2, 'Right');
await sleep(600);
seen = await actions();
assert.equal(await page.evaluate(() => window.__demo.page), 0);
assert.ok(seen.includes('ctrlTab'));
await flick(3, 'Left');
await sleep(600);
seen = await actions();
assert.equal(await page.evaluate(() => window.__demo.page), 0);
assert.ok(seen.includes('appPrev'));

// 头部左右扭：直接调用头部检测，验证页面与桥动作
await page.evaluate(() => {
  window.__demo.hands = [];
  const n = performance.now();
  window.__demo.testHead(n, 0);
  window.__demo.testHead(n + 10, 0.5);
});
await sleep(220);
await page.evaluate(() => window.__demo.testHead(performance.now(), 0.5));
await sleep(400);
const afterHeadNext = await page.evaluate(() => window.__demo.page);
assert.equal(afterHeadNext, 1);
await sleep(750);
await page.evaluate(() => {
  const n = performance.now();
  window.__demo.testHead(n, 0);
  window.__demo.testHead(n + 10, -0.5);
});
await sleep(220);
await page.evaluate(() => window.__demo.testHead(performance.now(), -0.5));
await sleep(400);
const afterHeadPrev = await page.evaluate(() => window.__demo.page);
assert.equal(afterHeadPrev, 0);
seen = await actions();
assert.ok(seen.includes('next') && seen.includes('prev'));

// 预设切换：关闭后手势不触发；切回标准后方向翻页生效
await page.evaluate(() => window.__demo.setGesturePreset('off'));
await sleep(300);
const beforeOff = await page.evaluate(() => window.__demo.page);
const actionsBeforeOff = (await actions()).length;
await flick(1, 'Right');
await sleep(500);
assert.equal(await page.evaluate(() => window.__demo.page), beforeOff);
assert.equal((await actions()).length, actionsBeforeOff);
const offUi = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  saved: localStorage.getItem('mocap.gesturePreset3'),
}));
assert.equal(offUi.preset, 'off');
assert.equal(offUi.active, 'off');
assert.equal(offUi.saved, 'off');

await page.evaluate(() => window.__demo.setGesturePreset('standard'));
await sleep(300);
await flick(1, 'Right');
await sleep(500);
assert.equal(await page.evaluate(() => window.__demo.page), (beforeOff + 1) % 3);

// 左右手反向开关：持久化并翻转当前手部标签
const flip = await page.evaluate(() => {
  const el = document.getElementById('flipHandsToggle');
  el.click();
  const on = { flip: window.__demo.state.flipHands, saved: localStorage.getItem('mocap.flipHands'), checked: el.checked };
  el.click();
  return { on, off: { flip: window.__demo.state.flipHands, saved: localStorage.getItem('mocap.flipHands'), checked: el.checked } };
});
assert.deepEqual(flip.on, { flip: true, saved: '1', checked: true });
assert.deepEqual(flip.off, { flip: false, saved: '0', checked: false });

console.log(JSON.stringify({ initial, afterLeft, afterRight, afterHeadNext, afterHeadPrev, offUi, flip, errors }, null, 1));
await browser.close();
