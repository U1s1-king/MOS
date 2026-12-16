import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { detectSystemWakeGesture, isOpenPalmHand, isIndexDownHand, WAKE_GESTURE } from '../src/services/wake-gesture.js';

// 系统唤醒手势：一只手掌张开（停 / 等一下），另一只手食指朝下点向掌心。
// 触发后从任意预设切到“系统”预设（并自动打开全局指向环 / 本地桥就绪时进入系统级指向）。
// 1) 纯函数单测；2) 浏览器端到端：合成双手姿态 → 切换、驻留防重复、移开重触发、关闭开关、错误姿态不触发。

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lm = (x, y) => ({ x, y, z: 0 });
function palmHand(x, y, key = 'Right0') {
  const points = Array.from({ length: 21 }, () => lm(x, y));
  points[9] = lm(x, y);
  points[0] = lm(x, y + 0.12);
  return {
    key, gesture: 'Open_Palm', gestureScore: 0.96, landmarks: points, palm: { x, y }, pinch: 0.9,
    fingerStates: { thumb: true, index: true, middle: true, ring: true, pinky: true }, fingerCount: 5, longCount: 4,
  };
}
function pointDownHand(x, y, key = 'Left0') {
  const points = Array.from({ length: 21 }, () => lm(x, y));
  points[0] = lm(x, y - 0.16);
  points[5] = lm(x, y - 0.1);
  points[6] = lm(x, y - 0.06);
  points[8] = lm(x, y);
  return {
    key, gesture: 'None', gestureScore: 0, landmarks: points, palm: { x, y: y - 0.1 }, pinch: 0.9,
    fingerStates: { thumb: false, index: true, middle: false, ring: false, pinky: false }, fingerCount: 1, longCount: 1,
  };
}

// ---------- 1) 纯函数 ----------
const open = palmHand(0.55, 0.5);
const down = pointDownHand(0.58, 0.54);
assert.equal(isOpenPalmHand(open), true);
assert.equal(isOpenPalmHand(palmHand(0.5, 0.5)), true);
assert.equal(isOpenPalmHand(down), false);
assert.equal(isIndexDownHand(down, open), true);
assert.equal(isIndexDownHand(pointDownHand(0.9, 0.9), open), false, '食指离掌心太远不算');
const pointUp = pointDownHand(0.58, 0.54);
pointUp.landmarks[6] = lm(0.58, 0.6);
pointUp.landmarks[8] = lm(0.58, 0.54);
assert.equal(isIndexDownHand(pointUp, open), false, '食指朝上（离掌心近也不应误判）');
const pointUpNear = pointDownHand(0.555, 0.505);
pointUpNear.landmarks[6] = lm(0.555, 0.56);
pointUpNear.landmarks[8] = lm(0.555, 0.505);
assert.equal(isIndexDownHand(pointUpNear, open), true, '指尖几乎贴住掌心时允许方向模糊');
assert.equal(detectSystemWakeGesture([open, down])?.key, 'Right0+Left0');
assert.equal(detectSystemWakeGesture([down, open])?.key, 'Right0+Left0', '左右手顺序互换也能识别');
assert.equal(detectSystemWakeGesture([open]), null, '单手不触发');
assert.equal(detectSystemWakeGesture([open, palmHand(0.6, 0.5, 'Left0')]), null, '双手都张开不触发');
assert.equal(detectSystemWakeGesture([down, pointDownHand(0.6, 0.5, 'Right0')]), null, '双手都只伸食指不触发');
assert.equal(WAKE_GESTURE.holdMs, 320);
console.log(JSON.stringify({ pure: { open, down: { tip: down.landmarks[8], pip: down.landmarks[6] }, holdMs: WAKE_GESTURE.holdMs } }));

// ---------- 2) 浏览器端到端 ----------
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1500, height: 950 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

await page.goto(BASE + '/?autostart=1&preset=pointer&bridge=1&bridgeDry=1&overlay=1&pointerGlobal=1&wake=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 15000 });
await sleep(350);

const ui0 = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  wake: window.__demo.wakeGesture,
  toggle: document.getElementById('wakeGestureToggle')?.checked,
  ring: window.__demo.state.globalRing,
}));
assert.equal(ui0.preset, 'pointer');
assert.equal(ui0.wake.enabled, true);
assert.equal(ui0.toggle, true);
assert.equal(ui0.ring, true);

await page.evaluate(() => {
  window.__wakeOpen = (x, y, key = 'Right0') => {
    const h = window.__demo.pointerHandAt(x, y, 0.9, { key, handedness: key.startsWith('Left') ? 'Left' : 'Right' });
    h.gesture = 'Open_Palm';
    h.gestureScore = 0.96;
    h.fingerStates = { thumb: true, index: true, middle: true, ring: true, pinky: true };
    h.fingerCount = 5;
    h.longCount = 4;
    return h;
  };
  window.__wakeDown = (x, y, key = 'Left0') => {
    const h = window.__demo.pointerHandAt(x, y, 0.9, { key, handedness: key.startsWith('Left') ? 'Left' : 'Right' });
    const tip = h.landmarks[8];
    h.gesture = 'None';
    h.gestureScore = 0;
    h.fingerStates = { thumb: false, index: true, middle: false, ring: false, pinky: false };
    h.fingerCount = 1;
    h.longCount = 1;
    h.landmarks[5] = { x: tip.x, y: tip.y - 0.1, z: 0 };
    h.landmarks[6] = { x: tip.x, y: tip.y - 0.06, z: 0 };
    return h;
  };
  window.__wakeBoth = () => [window.__wakeOpen(640, 440, 'Right0'), window.__wakeDown(690, 470, 'Left0')];
  window.__wakeTick = (t) => window.__demo.testControls(t);
});
const state = () => page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  page: window.__demo.page,
  wake: window.__demo.wakeGesture,
  ring: window.__demo.state.globalRing,
  overlay: window.__demo.overlay,
  toast: document.getElementById('toast')?.textContent || '',
}));

// 姿态保持 320ms 才触发；未满不切换
const base = 10000;
await page.evaluate(({ base }) => { window.__demo.hands = window.__wakeBoth(); window.__wakeTick(base); }, { base });
let s = await state();
assert.equal(s.preset, 'pointer', '刚摆出手势不应立即切换');
assert.equal(s.wake.candidate.includes('+'), true);
await page.evaluate(({ base }) => { window.__demo.hands = window.__wakeBoth(); window.__wakeTick(base + 160); }, { base });
s = await state();
assert.equal(s.preset, 'pointer', '未稳定到 0.32 秒不应切换');
await page.evaluate(({ base }) => { window.__demo.hands = window.__wakeBoth(); window.__wakeTick(base + 340); }, { base });
await sleep(120);
s = await state();
assert.equal(s.preset, 'system', '张掌 + 食指下指保持约 0.32 秒应切到“系统”预设');
assert.equal(s.wake.triggers, 1);
assert.equal(s.wake.armed, false);
assert.equal(s.overlay.pointerMode, 'system', '有本地桥 + 全局环时应进入系统级指向');
assert.equal(s.wake.lastKeys, 'Right0+Left0');
assert.equal(s.ring, true);

// 按住不重复触发
await page.evaluate(({ base }) => { window.__demo.hands = window.__wakeBoth(); window.__wakeTick(base + 700); window.__wakeTick(base + 1200); }, { base });
await sleep(80);
s = await state();
assert.equal(s.wake.triggers, 1, '持续保持同一手势不应重复切换');

// 移开后再次使用可再次触发
await page.evaluate(({ base }) => { window.__demo.hands = []; window.__wakeTick(base + 1300); window.__wakeTick(base + 1600); }, { base });
await page.evaluate(({ base }) => { window.__demo.hands = window.__wakeBoth(); window.__wakeTick(base + 1700); window.__wakeTick(base + 2060); }, { base });
await sleep(100);
s = await state();
assert.equal(s.wake.triggers, 2, '移开并重新做手势后应再次触发');
assert.equal(s.preset, 'system');

// 错误姿态：双手张开 / 食指朝上 / 单手 → 不触发
await page.evaluate(({ base }) => { window.__demo.hands = []; window.__wakeTick(base + 2300); window.__wakeTick(base + 2600); }, { base });
await page.evaluate(() => {
  const open2 = window.__wakeOpen(620, 440, 'Right0');
  const open3 = window.__wakeOpen(700, 470, 'Left0');
  window.__demo.hands = [open2, open3];
  window.__wakeTick(13000);
  window.__wakeTick(13350);
});
await sleep(80);
let bad = await state();
assert.equal(bad.wake.triggers, 2, '双手张开不应触发');
await page.evaluate(() => {
  window.__demo.hands = [];
  window.__wakeTick(13400);
  window.__wakeTick(13700);
  const up = window.__wakeDown(690, 470, 'Left0');
  up.landmarks[6] = { x: up.landmarks[8].x, y: up.landmarks[8].y + 0.08, z: 0 };
  window.__demo.hands = [window.__wakeOpen(640, 440, 'Right0'), up];
  window.__wakeTick(14000);
  window.__wakeTick(14400);
});
await sleep(80);
bad = await state();
assert.equal(bad.wake.triggers, 2, '食指朝上不应触发唤醒');
assert.equal(bad.preset, 'system');

// 关闭开关：不触发；重新开启后可触发
await page.evaluate(() => { window.__demo.hands = []; window.__wakeTick(14600); window.__wakeTick(14900); });
await page.evaluate(() => { document.getElementById('wakeGestureToggle').click(); });
await sleep(80);
assert.equal(await page.evaluate(() => window.__demo.wakeGesture.enabled), false);
assert.equal(await page.evaluate(() => localStorage.getItem('mocap.wakeGesture')), '0');
await page.evaluate(() => { window.__demo.hands = window.__wakeBoth(); window.__wakeTick(15200); window.__wakeTick(15600); });
await sleep(80);
s = await state();
assert.equal(s.wake.triggers, 2, '关闭唤醒手势后不应切换');
assert.equal(await page.evaluate(() => document.getElementById('wakeGestureToggle').checked), false);
await page.evaluate(() => { window.__demo.hands = []; window.__wakeTick(15700); window.__wakeTick(16000); document.getElementById('wakeGestureToggle').click(); });
await sleep(80);
assert.equal(await page.evaluate(() => window.__demo.wakeGesture.enabled), true);
assert.equal(await page.evaluate(() => localStorage.getItem('mocap.wakeGesture')), '1');
await page.evaluate(() => { window.__demo.hands = window.__wakeBoth(); window.__wakeTick(16200); window.__wakeTick(16550); });
await sleep(80);
s = await state();
assert.equal(s.wake.triggers, 3, '重新开启后可再次触发');

console.log(JSON.stringify({
  switched: { preset: s.preset, triggers: s.wake.triggers, lastKeys: s.wake.lastKeys },
  overlay: { pointerMode: s.overlay.pointerMode, globalPointer: s.overlay.globalPointer },
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
