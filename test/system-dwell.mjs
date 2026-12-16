import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

// 系统级指向：跟手、圆环中心 = 食指、悬停任意软件 1.6 秒自动单击。
// 1) 系统指针移动第一帧残差（快而准，不再被平滑拖后）；
// 2) 页面隐藏 / 指向非应用区域：稳定悬停 1.6 秒 → 发送一次系统 click，带进度弧，不连点；移动后重新计时；
// 3) 边缘扩展：中心 60% 保持 1:1（食指尖 = 圆环中心），只有靠边才加速到屏幕边缘。

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1500, height: 950 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

await page.goto(BASE + '/?autostart=1&preset=system&bridge=1&bridgeDry=1&overlay=1&pointerGlobal=1&reach=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 15000 });
await sleep(400);

const geom = await page.evaluate(() => ({
  w: window.innerWidth, h: window.innerHeight,
  preset: window.__demo.state.gesturePreset,
  mode: window.__demo.overlay.pointerMode,
}));
assert.equal(geom.preset, 'system');
assert.equal(geom.mode, 'system');

// ---------- 1) 系统指针第一步残差（指向右侧 / 左侧目标） ----------
const follow = await page.evaluate(() => {
  window.__target = (sel) => {
    const el = document.querySelector(sel);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const a = window.__target('.page-dot[data-page="1"]');
  const b = window.__target('.page-dot[data-page="2"]');
  const t0 = performance.now();
  window.__demo.hands = [window.__demo.pointerHandAt(a.x, a.y, 0.9)];
  window.__demo.testControls(t0);
  window.__demo.hands = [window.__demo.pointerHandAt(b.x, b.y, 0.9)];
  window.__demo.testControls(t0 + 100);
  const moves = window.__demo.bridge.mouse.filter((m) => m.action === 'move');
  const last = moves[moves.length - 1];
  return {
    a, b, last,
    x: window.__demo.overlay.global.x, y: window.__demo.overlay.global.y,
    w: window.innerWidth, h: window.innerHeight,
    residual: last ? Math.hypot((last.x - b.x / window.innerWidth) * window.innerWidth, (last.y - b.y / window.innerHeight) * window.innerHeight) : 999,
    moves: moves.length,
  };
});
assert.ok(follow.moves >= 2, '应发送多次系统 move');
assert.ok(follow.residual <= 3.5, `系统指针第一帧应紧跟食指（残差 ${follow.residual.toFixed(2)}px）：${JSON.stringify(follow)}`);
assert.ok(Math.abs(follow.x * follow.w - follow.b.x) <= 3 && Math.abs(follow.y * follow.h - follow.b.y) <= 3, '圆环中心（指针坐标）应与目标位置重合');
console.log(JSON.stringify({ follow: { residualPx: +follow.residual.toFixed(2), target: follow.b, moves: follow.moves } }));

// ---------- 2) 边缘扩展：中心 1:1、靠边加速 ----------
const reach = await page.evaluate(() => {
  const center = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5 };
  const edgeEl = document.getElementById('cameraRefresh').getBoundingClientRect();
  const edge = { x: edgeEl.left + edgeEl.width / 2, y: edgeEl.top + edgeEl.height / 2 };
  const onC = window.__demo.pointerHandAt(center.x, center.y, 0.9).landmarks[8];
  const onE = window.__demo.pointerHandAt(edge.x, edge.y, 0.9).landmarks[8];
  window.__demo.setPointerReach(false);
  const offC = window.__demo.pointerHandAt(center.x, center.y, 0.9).landmarks[8];
  const offE = window.__demo.pointerHandAt(edge.x, edge.y, 0.9).landmarks[8];
  window.__demo.setPointerReach(true);
  return { onC, offC, onE, offE, edge };
});
assert.ok(Math.abs(reach.onC.x - reach.offC.x) < 0.004 && Math.abs(reach.onC.y - reach.offC.y) < 0.004, `中心区域开 / 关边缘扩展都应是 1:1：${JSON.stringify(reach)}`);
assert.ok(Math.abs(reach.onC.x - 0.5) < 0.02 && Math.abs(reach.onC.y - 0.5) < 0.02);
assert.ok(Math.abs(reach.onE.x - 0.5) < Math.abs(reach.offE.x - 0.5) - 0.01, `靠边时开启扩展应让手离画面边缘更远：${JSON.stringify({ on: reach.onE, off: reach.offE })}`);
assert.ok(reach.onE.x >= 0.12 && reach.onE.x <= 0.88, '边缘扩展后的手部坐标应仍在有效区内');
console.log(JSON.stringify({ reach: { centerOn: reach.onC, centerOff: reach.offC, edgeOn: reach.onE, edgeOff: reach.offE } }));

// ---------- 3) 应用内按钮 0.8 秒点击仍然只触发一次，不被系统级悬停重复触发 ----------
const inApp = await page.evaluate(() => {
  const el = document.querySelector('.page-dot[data-page="1"]');
  const r = el.getBoundingClientRect();
  const now = performance.now();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const before = window.__demo.bridge.mouse.filter((m) => m.action === 'click').length;
  window.__demo.hands = [window.__demo.pointerHandAt(x, y, 0.9)];
  window.__demo.testControls(now);
  window.__demo.hands = [window.__demo.pointerHandAt(x, y, 0.9)];
  window.__demo.testControls(now + 900);
  return {
    before,
    after: window.__demo.bridge.mouse.filter((m) => m.action === 'click').length,
    target: String(window.__demo.overlay.global.target || ''),
    clickSeq: window.__demo.overlay.state.clickSeq,
    now, x, y,
  };
});
await sleep(100);
assert.equal(inApp.after, inApp.before + 1, '应用内 0.8 秒停留只应触发一次点击（不叠加系统级 1.6 秒点击）');
assert.ok(inApp.target.includes('page-dot'), '应用内目标应被正确悬停');

// ---------- 4) 系统级悬停点击：页面隐藏 / 非应用目标，约 1.6 秒自动单击 ----------
const other = await browser.newPage();
await other.goto(BASE + '/?bridge=0', { waitUntil: 'domcontentloaded' });
await other.bringToFront();
await sleep(450);
assert.equal(await page.evaluate(() => document.visibilityState), 'hidden');
assert.equal(await page.evaluate(() => window.__demo.overlay.pointerMode), 'system');

const base = await page.evaluate(() => {
  window.__demo.hands = [];
  const now = performance.now();
  const x = window.innerWidth * 0.42;
  const y = window.innerHeight * 0.38;
  window.__demo.hands = [window.__demo.pointerHandAt(x, y, 0.9)];
  window.__demo.testControls(now);
  const clicks = window.__demo.bridge.mouse.filter((m) => m.action === 'click').length;
  return { now, x, y, clicks, clickSeq: window.__demo.overlay.state.clickSeq };
});
await sleep(80);
// 600ms：进度弧出现但还不点击
let mid = await page.evaluate(({ base }) => {
  window.__demo.hands = [window.__demo.pointerHandAt(base.x, base.y, 0.9)];
  window.__demo.testControls(base.now + 600);
  return {
    clicks: window.__demo.bridge.mouse.filter((m) => m.action === 'click').length,
    dwell: window.__demo.overlay.state.dwell,
    armed: window.__demo.overlay.global.osDwellArmed,
    has: window.__demo.overlay.global.osDwellHas,
    clickSeq: window.__demo.overlay.state.clickSeq,
    dwellLog: window.__demo.overlay.log.some((m) => m.action === 'state' && m.dwell > 0.2),
  };
}, { base });
await sleep(80);
assert.equal(mid.clicks, base.clicks, '未满 1.6 秒不应点击');
assert.equal(mid.has, true, '应开始记录系统级悬停锚点');
assert.ok(mid.dwell > 0.25 && mid.dwell < 0.55, `悬停进度应在 0.3–0.5 左右：${mid.dwell}`);
assert.equal(mid.dwellLog, true, '圆环状态应带 dwell 进度（驱动进度弧）');

// 1.7 秒：精确触发一次系统 click + 圆环涟漪
const clicked = await page.evaluate(({ base }) => {
  window.__demo.hands = [window.__demo.pointerHandAt(base.x, base.y, 0.9)];
  window.__demo.testControls(base.now + 1700);
  return {
    clicks: window.__demo.bridge.mouse.filter((m) => m.action === 'click').length,
    clickSeq: window.__demo.overlay.state.clickSeq,
    dwell: window.__demo.overlay.state.dwell,
    armed: window.__demo.overlay.global.osDwellArmed,
  };
}, { base });
await sleep(100);
assert.equal(clicked.clicks, base.clicks + 1, '稳定悬停 1.6 秒应发送一次系统 click');
assert.equal(clicked.clickSeq, base.clickSeq + 1, '应触发一次圆环点击涟漪');
assert.equal(clicked.armed, false, '点过一次后应解除武装，保持不动不连点');

// 继续按住 / 不动：不重复点击
const held = await page.evaluate(({ base }) => {
  window.__demo.hands = [window.__demo.pointerHandAt(base.x, base.y, 0.9)];
  window.__demo.testControls(base.now + 2400);
  window.__demo.testControls(base.now + 3300);
  return {
    clicks: window.__demo.bridge.mouse.filter((m) => m.action === 'click').length,
    clickSeq: window.__demo.overlay.state.clickSeq,
  };
}, { base });
await sleep(80);
assert.equal(held.clicks, base.clicks + 1, '保持不动不应连续点击');
assert.equal(held.clickSeq, base.clickSeq + 1);

// 移动到新位置：重新计时，1.6 秒后再次点击
const moved = await page.evaluate(({ base }) => {
  const x2 = window.innerWidth * 0.66;
  const y2 = window.innerHeight * 0.44;
  window.__demo.hands = [window.__demo.pointerHandAt(x2, y2, 0.9)];
  window.__demo.testControls(base.now + 3500);
  window.__demo.testControls(base.now + 4300);
  const before = window.__demo.bridge.mouse.filter((m) => m.action === 'click').length;
  window.__demo.hands = [window.__demo.pointerHandAt(x2, y2, 0.9)];
  window.__demo.testControls(base.now + 5200);
  return {
    before,
    after: window.__demo.bridge.mouse.filter((m) => m.action === 'click').length,
    clickSeq: window.__demo.overlay.state.clickSeq,
    x2, y2,
  };
}, { base });
await sleep(100);
assert.equal(moved.before, base.clicks + 1, '移动后未满 1.6 秒不应立即点击');
assert.equal(moved.after, base.clicks + 2, '移动到新位置并悬停 1.6 秒后应再次点击');
assert.equal(moved.clickSeq, base.clickSeq + 2);

console.log(JSON.stringify({
  osDwell: { baseClicks: base.clicks, afterOne: clicked.clicks, afterHold: held.clicks, afterMove: moved.after },
  inApp: { before: inApp.before, after: inApp.after, target: inApp.target },
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
