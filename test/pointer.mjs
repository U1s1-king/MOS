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
await page.goto(BASE + '/?autostart=1&preset=pointer&bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(500);
const presetUi = await page.evaluate(() => ({
  count: document.querySelectorAll('#gesturePresets button').length,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
}));
assert.deepEqual(presetUi, { count: 8, active: 'pointer' });

await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  // 由页面提供逆映射（含镜像 + 边缘扩展），测试与真实指向共用同一套坐标映射
  window.__pointerHand = (clientX, clientY, pinch) => window.__demo.pointerHandAt(clientX, clientY, pinch);
  window.__targetCenter = (index) => {
    const el = document.querySelector(`.page-dot[data-page="${index}"]`);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, el };
  };
});

// 1) 指向底部导航的 Live2D 页（1）：悬停高亮，然后捏合点击
const hover = await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.85)];
  window.__demo.testControls(performance.now());
  return {
    hover: t.el.classList.contains('pointer-hover'),
    cursorVisible: document.getElementById('pointerCursor').classList.contains('visible'),
    cursorHover: document.getElementById('pointerCursor').classList.contains('hover'),
  };
});
assert.deepEqual(hover, { hover: true, cursorVisible: true, cursorHover: true });
await page.screenshot({ path: 'test/shots/102-pointer.png' });
await sleep(350);
await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.15)];
  window.__demo.testControls(performance.now());
});
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.page), 1);
const afterPinch = await page.evaluate(() => ({
  page: window.__demo.page,
  cursorVisible: document.getElementById('pointerCursor').classList.contains('visible'),
}));
assert.equal(afterPinch.page, 1);

// 2) 指向“控制台”页（0）：不捏合，停留超过 0.8 秒自动点击
await sleep(600);
const t0 = await page.evaluate(() => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  const now = performance.now();
  window.__demo.testControls(now);
  return now;
});
await page.evaluate((base) => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(base + 950);
}, t0);
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.page), 0);

// 2.5) 边缘扩展：右侧靠近屏幕边缘的按钮，手在摄像头画面内（归一化 < 0.9）即可悬停到
const edge = await page.evaluate(() => {
  const el = document.getElementById('cameraRefresh');
  const r = el.getBoundingClientRect();
  const t = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  const h = window.__demo.pointerHandAt(t.x, t.y, 0.9);
  const tip = h.landmarks[8];
  window.__demo.hands = [h];
  window.__demo.testControls(performance.now());
  return {
    t, nx: +tip.x.toFixed(3), ny: +tip.y.toFixed(3),
    screenX: +(t.x / innerWidth).toFixed(3),
    reach: window.__demo.overlay.pointerReach,
    hover: el.classList.contains('pointer-hover'),
  };
});
assert.equal(edge.reach.enabled, true, '默认应开启指向边缘扩展');
assert.equal(edge.reach.margin, 0.12);
assert.ok(edge.screenX > 0.8, `测试目标应在屏幕右侧：${JSON.stringify(edge)}`);
assert.ok(edge.nx < 0.9, `屏幕右侧目标对应的手部归一化坐标应落在摄像头画面内：${JSON.stringify(edge)}`);
assert.equal(edge.hover, true, '边缘扩展应让手无需贴到画面最边也能悬停右侧按钮');

// 3) 切换回标准预设后，指向光标应隐藏
await page.evaluate(() => window.__demo.setGesturePreset('standard'));
assert.equal(await page.evaluate(() => document.getElementById('pointerCursor').classList.contains('visible')), false);

console.log(JSON.stringify({ hover, afterPinch, pageAfterDwell: 0, errors }, null, 1));
await browser.close();
