import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1600, height: 1000 } });
const errors = [];
const page = await browser.newPage();
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

// ---------- 指向模式：两只手两个独立光标 ----------
await page.goto(BASE + '/?autostart=1&preset=pointer&bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(500);
await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__screenToHand = (clientX, clientY) => {
    const W = window.innerWidth, H = window.innerHeight;
    const vw = 16, vh = 9;
    const scale = Math.max(W / vw, H / vh);
    const dw = vw * scale, dh = vh * scale;
    const ox = (W - dw) / 2, oy = (H - dh) / 2;
    let sx = clientX / W;
    const sy = clientY / H;
    if (window.__demo.state.mirror) sx = 1 - sx;
    return { nx: (sx * W - ox) / dw, ny: (sy * H - oy) / dh };
  };
  window.__pHand = (key, handedness, targetIndex, pinch) => {
    const el = document.querySelector(`.page-dot[data-page="${targetIndex}"]`);
    const r = el.getBoundingClientRect();
    const { nx, ny } = window.__screenToHand(r.left + r.width / 2, r.top + r.height / 2);
    const pointing = pinch >= 0.4;
    return {
      key, source: 'mediapipe', handedness, gesture: pointing ? 'Pointing_Up' : 'None', gestureScore: 0.9,
      landmarks: Array.from({ length: 21 }, (_, i) => ({ x: nx, y: ny, z: 0 })),
      palm: { x: nx, y: ny }, vel: { x: 0, y: 0 }, pinch, openness: pointing ? 0.7 : 0.3,
      fingerCount: pointing ? 1 : 0, longCount: pointing ? 1 : 0,
      fingerStates: { index: pointing, middle: false, ring: false, pinky: !pointing, thumb: pinch < 0.5 },
    };
  };
  window.__twoHands = (leftPinch, rightPinch) => {
    window.__demo.hands = [window.__pHand('Left0', 'Left', 1, leftPinch), window.__pHand('Right0', 'Right', 0, rightPinch)];
    window.__demo.testControls(performance.now());
  };
  window.__pinchLeft = () => {
    window.__demo.hands = [window.__pHand('Left0', 'Left', 1, 0.15), window.__pHand('Right0', 'Right', 0, 0.85)];
    window.__demo.testControls(performance.now());
  };
  window.__pinchRightAt = (idx) => {
    window.__demo.hands = [window.__pHand('Left0', 'Left', 1, 0.85), window.__pHand('Right0', 'Right', idx, 0.15)];
    window.__demo.testControls(performance.now());
  };
  window.__pointRightAt = (idx) => {
    window.__demo.hands = [window.__pHand('Left0', 'Left', 1, 0.85), window.__pHand('Right0', 'Right', idx, 0.85)];
    window.__demo.testControls(performance.now());
  };
  window.__parkBoth = () => {
    const park = (key, handedness) => {
      const h = window.__pHand(key, handedness, 0, 0.85);
      h.landmarks = h.landmarks.map(() => ({ x: 0.25, y: 0.25, z: 0 }));
      return h;
    };
    window.__demo.hands = [park('Left0', 'Left'), park('Right0', 'Right')];
    window.__demo.testControls(performance.now());
  };
});
await page.evaluate(() => window.__twoHands(0.85, 0.85));
await sleep(120);
const both = await page.evaluate(() => ({
  count: document.querySelectorAll('.pointer-cursor').length,
  c1: document.getElementById('pointerCursor').classList.contains('visible'),
  c2: document.getElementById('pointerCursor2').classList.contains('visible'),
  hover1: document.querySelector('.page-dot[data-page="1"]').classList.contains('pointer-hover'),
  hover0: document.querySelector('.page-dot[data-page="0"]').classList.contains('pointer-hover'),
  page: window.__demo.page,
}));
assert.equal(both.count, 2, '应有两个指向光标');
assert.equal(both.c1, true);
assert.equal(both.c2, true);
assert.equal(both.hover1, true, '左手应悬停在 Live2D 页');
assert.equal(both.hover0, true, '右手应悬停在控制台页');
assert.equal(both.page, 0);
await page.screenshot({ path: 'test/shots/104-two-hand-pointer.png' });

// 左手 pinch：即使在捏合时食指弯下，也应点击左手悬停的“离线”页
await page.evaluate(() => window.__parkBoth());
await sleep(80);
await page.evaluate(() => window.__twoHands(0.85, 0.85));
await sleep(100);
await page.evaluate(() => window.__pinchLeft());
await sleep(250);
assert.equal(await page.evaluate(() => window.__demo.page), 1, '左手捏合应点击左手指向的页面');
assert.equal(await page.evaluate(() => document.getElementById('pointerCursor2').classList.contains('visible')), true, '右手光标应保持');

// 右手移动到“控制台”页并 pinch
await sleep(400);
await page.evaluate(() => window.__pointRightAt(0));
await sleep(120);
await page.evaluate(() => window.__pinchRightAt(0));
await sleep(250);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '右手捏合应点击右手指向的页面');

// ---------- 鼠标模式：两只手都能接管系统鼠标 ----------
const page2 = await browser.newPage();
await page2.goto(BASE + '/?bridgeDry=1&preset=mouse', { waitUntil: 'domcontentloaded' });
await page2.waitForFunction('window.__ready === true');
await page2.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
await sleep(400);
await page2.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__demo.state.mouseClickGesture = 'pinch';
  window.__mHand = (key, handedness, screenX, pinch) => {
    const W = window.innerWidth, H = window.innerHeight;
    const vw = 16, vh = 9;
    const scale = Math.max(W / vw, H / vh);
    const dw = vw * scale, dh = vh * scale;
    const ox = (W - dw) / 2;
    let sx = screenX;
    if (window.__demo.state.mirror) sx = 1 - sx;
    const nx = (sx * W - ox) / dw;
    const pointing = pinch >= 0.4;
    return {
      key, source: 'mediapipe', handedness, gesture: pointing ? 'Pointing_Up' : 'None', gestureScore: 0.9,
      landmarks: Array.from({ length: 21 }, (_, i) => ({ x: nx, y: 0.5, z: 0 })),
      palm: { x: nx, y: 0.5 }, vel: { x: 0, y: 0 }, pinch, openness: pointing ? 0.7 : 0.3,
      fingerCount: pointing ? 1 : 0, longCount: pointing ? 1 : 0,
      fingerStates: { index: pointing, middle: false, ring: false, pinky: !pointing, thumb: pinch < 0.5 },
    };
  };
  window.__mSet = (lh, rh) => {
    window.__demo.hands = [lh, rh].filter(Boolean);
    window.__demo.testControls(performance.now());
  };
  window.__mPoint = (leftX, rightX) => window.__mSet(window.__mHand('Left0', 'Left', leftX, 0.9), window.__mHand('Right0', 'Right', rightX, 0.9));
  window.__mLeftPinch = (x) => window.__mSet(window.__mHand('Left0', 'Left', x, 0.15), window.__mHand('Right0', 'Right', 0.72, 0.9));
});
await page2.evaluate(() => window.__mPoint(0.3, 0.7));
await sleep(300);
const leftActive = await page2.evaluate(() => window.__demo.bridge.mouse.slice(-2));
const leftX = leftActive.length ? leftActive[leftActive.length - 1].x : 0;
assert.ok(leftX > 0.18 && leftX < 0.45, `左手应先能控制鼠标（实际 x=${leftX}）`);

await page2.evaluate(() => window.__mPoint(0.3, 0.74));
for (let i = 0; i < 5; i++) { await sleep(35); await page2.evaluate(() => window.__demo.testControls(performance.now())); }
await sleep(120);
const afterRightMove = await page2.evaluate(() => window.__demo.bridge.mouse.slice(-2));
const rightX = afterRightMove.length ? afterRightMove[afterRightMove.length - 1].x : 0;
assert.ok(rightX > 0.6, `右手明显移动后应接管鼠标（实际 x=${rightX}）`);

await page2.evaluate(() => window.__mLeftPinch(0.4));
await sleep(250);
const afterLeftPinch = await page2.evaluate(() => window.__demo.bridge.mouse.slice(-6));
const downIdx = afterLeftPinch.findIndex((m) => m.action === 'down');
assert.ok(downIdx >= 0, '左手捏合也应能按下左键');
const beforeDown = afterLeftPinch.slice(0, downIdx).reverse().find((m) => m.action === 'move');
assert.ok(beforeDown && Math.abs(beforeDown.x - 0.4) < 0.06, '按下前应把光标带到左手食指尖位置');
await page2.evaluate(() => window.__mSet(window.__mHand('Left0', 'Left', 0.4, 0.9), window.__mHand('Right0', 'Right', 0.72, 0.9)));
await sleep(250);
assert.ok((await page2.evaluate(() => window.__demo.bridge.mouse.map((m) => m.action))).includes('up'), '松开后应释放左键');

console.log(JSON.stringify({ both, pointerPages: [1, 0], leftX, rightX, downIdx, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
