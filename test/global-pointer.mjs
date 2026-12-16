import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

// bridgeDry=1：桥保持连接但鼠标只走 dry-run；overlay=1 + pointerGlobal=1：测试系统级指向逻辑与圆环状态，
// 但不真正弹出全局悬浮窗、不移动真实光标（真实悬浮窗由 bridge + scripts/pointer_overlay.py 另行验证）。
await page.goto(BASE + '/?autostart=1&preset=pointer&bridge=1&bridgeDry=1&overlay=1&pointerGlobal=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 15000 });
await sleep(400);

const mode = await page.evaluate(() => ({
  overlay: window.__demo.overlay,
  preset: window.__demo.state.gesturePreset,
  ringToggle: document.getElementById('globalRingToggle')?.checked,
  systemPointer: window.__demo.state.systemPointer,
  systemPointerToggle: document.getElementById('systemPointerToggle')?.checked,
}));
assert.equal(mode.preset, 'pointer');
assert.equal(mode.systemPointer, true);
assert.equal(mode.systemPointerToggle, true);
assert.equal(mode.overlay.pointerMode, 'system');
assert.equal(mode.overlay.enabled, true);
assert.equal(mode.overlay.wire, true);
assert.equal(mode.overlay.globalPointer, true);
assert.equal(mode.overlay.shouldShow, true);
assert.equal(mode.ringToggle, true);
assert.equal(mode.overlay.state.style, 'pointer');

await page.evaluate(() => {
  window.__pointerHand = (clientX, clientY, pinch) => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const vw = 16, vh = 9;
    const scale = Math.max(W / vw, H / vh);
    const dw = vw * scale, dh = vh * scale;
    const ox = (W - dw) / 2, oy = (H - dh) / 2;
    let sx = clientX / W;
    const sy = clientY / H;
    if (window.__demo.state.mirror) sx = 1 - sx;
    const nx = (sx * W - ox) / dw;
    const ny = (sy * H - oy) / dh;
    const lm = (x, y) => ({ x, y, z: 0 });
    return {
      key: 'Right0', source: 'mediapipe', handedness: 'Right', gesture: 'Pointing_Up', gestureScore: 0.9,
      landmarks: Array.from({ length: 21 }, () => lm(nx, ny)),
      palm: { x: nx, y: ny }, vel: { x: 0, y: 0 }, pinch, openness: 0.6,
      fingerCount: 1, longCount: 1,
      fingerStates: { index: true, middle: false, ring: false, pinky: false, thumb: pinch < 0.4 },
    };
  };
  window.__targetCenter = (index) => {
    const el = document.querySelector(`.page-dot[data-page="${index}"]`);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
});

// 1) 悬停：全局模式隐藏应用内 DOM 光标，改用屏幕圆环；应用内目标高亮 + 圆环 hover 状态
const hover = await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.85)];
  window.__demo.testControls(performance.now());
  return {
    overlay: window.__demo.overlay,
    hoverClass: document.querySelector('.page-dot[data-page="1"]').classList.contains('pointer-hover'),
    domCursor: document.getElementById('pointerCursor').classList.contains('visible'),
  };
});
assert.equal(hover.hoverClass, true, '应用内悬停高亮应由系统级指向触发');
assert.equal(hover.domCursor, false, '全局模式不应再显示应用内自定义光标');
assert.equal(hover.overlay.global.active, true);
assert.equal(hover.overlay.global.target, 'page-dot pointer-hover');
assert.equal(hover.overlay.state.visible, true);
assert.equal(hover.overlay.state.hover, true);
assert.equal(hover.overlay.state.style, 'pointer');
assert.ok(hover.overlay.log.some(m => m.action === 'state' && m.visible && m.hover && m.style === 'pointer'), '应向 bridge 发送圆环 hover 状态');
const mouseHover = await page.evaluate(() => window.__demo.bridge.mouse);
assert.ok(mouseHover.some(m => m.action === 'move'), '系统级指向应发送鼠标 move');

// 2) 捏合：down → pressed 状态；松开 → up + 点击涟漪（clickSeq 增加）
await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.15)];
  window.__demo.testControls(performance.now());
});
await sleep(120);
const pressed = await page.evaluate(() => window.__demo.overlay);
assert.equal(pressed.global.buttonHeld, true);
assert.equal(pressed.state.pressed, true);
await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(performance.now() + 160);
});
await sleep(160);
const released = await page.evaluate(() => ({ ov: window.__demo.overlay, mouse: window.__demo.bridge.mouse }));
assert.equal(released.ov.global.buttonHeld, false);
assert.ok(released.ov.log.some(m => m.action === 'state' && m.pressed), '按压状态应发送到圆环');
assert.ok(released.ov.log.some(m => m.action === 'state' && m.clickSeq >= 1), '松开应触发圆环点击涟漪');
assert.ok(released.mouse.some(m => m.action === 'down') && released.mouse.some(m => m.action === 'up'), '捏合应向桥发送 down/up');

// 3) 停留 0.8 秒：系统级 click（dry-run），圆环再次涟漪；应用内按钮由真实系统光标点击，不双触发
await sleep(420);
const dwellBase = await page.evaluate(() => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  const now = performance.now();
  window.__demo.testControls(now);
  return { now, clickSeq: window.__demo.overlay.state.clickSeq };
});
await page.evaluate((base) => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(base.now + 900);
}, dwellBase);
await sleep(160);
const dwell = await page.evaluate(() => ({ ov: window.__demo.overlay, mouse: window.__demo.bridge.mouse }));
assert.ok(dwell.ov.state.clickSeq > dwellBase.clickSeq, '滑动到新目标后停留点击应产生圆环涟漪');
assert.ok(dwell.mouse.some(m => m.action === 'click'), '停留 0.8 秒应通过桥发送系统级 click');
assert.ok(String(dwell.ov.global.target || '').includes('page-dot'), `停留点击目标应是当前按钮（实际 ${dwell.ov.global.target}）`);

// 4) 页面隐藏：没有焦点时不再做应用内 hover / 停留点击，但圆环状态与系统级点击仍继续发送
const other = await browser.newPage();
await other.goto(BASE + '/?bridge=0', { waitUntil: 'domcontentloaded' });
await other.bringToFront();
await sleep(500);
const hiddenInfo = await page.evaluate(() => ({ visibility: document.visibilityState, hasFocus: document.hasFocus() }));
assert.equal(hiddenInfo.visibility, 'hidden', '切到其他标签页后页面应进入 hidden');
const beforeHidden = await page.evaluate(() => window.__demo.overlay);
await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(performance.now());
});
await sleep(100);
await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.15)];
  window.__demo.testControls(performance.now() + 120);
});
await sleep(80);
await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(performance.now() + 120);
});
await sleep(160);
const hidden = await page.evaluate(() => ({ ov: window.__demo.overlay, mouse: window.__demo.bridge.mouse, vis: document.visibilityState }));
const hiddenMoves = hidden.mouse.filter(m => m.action === 'move').length;
const hiddenClicks = hidden.mouse.filter(m => m.action === 'down').length;
assert.equal(hidden.vis, 'hidden');
assert.ok(hiddenClicks > 0, '页面隐藏时捏合仍应发送系统级 down/up，控制其他程序');
assert.ok(hiddenMoves > 0, '页面隐藏时仍应发送系统级 move');
assert.ok(hidden.ov.log.length > beforeHidden.log.length, '页面隐藏时仍应持续发送圆环状态');
const hiddenLogs = hidden.ov.log.slice(beforeHidden.log.length);
assert.ok(hiddenLogs.some(m => m.action === 'state' && m.visible), '隐藏时圆环应保持可见（页面隐藏仍显示）');
assert.equal(hidden.ov.state.hover, false, '页面隐藏 / 失焦时不做应用内 hover');
assert.ok(!hiddenLogs.some(m => m.hover === true), '页面隐藏时圆环不应报告应用内 hover');

await page.bringToFront();
await sleep(300);
await page.evaluate(() => { window.__demo.hands = []; window.__demo.testControls(performance.now()); });
await page.evaluate(() => window.__demo.setGlobalRing(false));
const off = await page.evaluate(() => ({ ov: window.__demo.overlay, toggle: document.getElementById('globalRingToggle').checked, saved: localStorage.getItem('mocap.globalRing') }));
assert.equal(off.toggle, false);
assert.equal(off.saved, '0');
assert.equal(off.ov.enabled, false);
assert.equal(off.ov.globalPointer, false);
assert.ok(off.ov.log.some(m => m.action === 'hide'), '关闭全局指向环应通知悬浮窗隐藏');

// 5) 关闭圆环后「指向」回退应用内双光标（原行为）
const fallback = await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.85)];
  window.__demo.testControls(performance.now());
  return { cursor: document.getElementById('pointerCursor').classList.contains('visible'), hover: t.el ? false : false, page: window.__demo.page };
});
await sleep(120);
const fallback2 = await page.evaluate(() => ({
  cursor: document.getElementById('pointerCursor').classList.contains('visible'),
  hover: document.querySelector('.page-dot[data-page="1"]').classList.contains('pointer-hover'),
  page: window.__demo.page,
}));
assert.equal(fallback2.cursor, true, '关闭全局环后应回退应用内光标');
assert.equal(fallback2.hover, true);

console.log(JSON.stringify({
  hover: { target: hover.overlay.global.target, hoverState: hover.overlay.state.hover, domCursor: hover.domCursor },
  pressed, released: { clickSeq: released.ov.state.clickSeq, mouseActions: released.mouse.map(m => m.action) },
  dwell: { mouseActions: dwell.mouse.map(m => m.action), target: dwell.ov.global.target },
  hidden: { visibility: hidden.vis, moves: hiddenMoves, downs: hiddenClicks, hover: hidden.ov.state.hover, logDelta: hidden.ov.log.length - beforeHidden.log.length },
  off: { toggle: off.toggle, saved: off.saved, hideSent: off.ov.log.some(m => m.action === 'hide') },
  fallback: fallback2,
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
