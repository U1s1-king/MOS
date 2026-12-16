import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

// 粒子库鼠标跟手 + 新交互回归：
// - 原生鼠标指针隐藏，由统一的光环 + 中心点充当光标；光环中心与真实指针重合；
// - 粒子吸引子与鼠标同帧更新（不再落后一截，解决“鼠标和粒子/光环分离”）；
// - 点击、双击大爆发、右键冲击波、按住拖动撒粒子、滚轮切换效果。

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

await page.goto(BASE + '/?autostart=1&bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.evaluate(() => window.__demo.applyPage(2, { source: 'test' }));
await page.waitForFunction('window.__demo.particles.loaded === true && window.__demo.particles.state && window.__demo.particles.state.fallback === false', { timeout: 20000 });
await page.waitForFunction('window.__demo.particles.state.particleCount > 0 && window.__demo.particles.state.fps > 0', { timeout: 15000 });
await sleep(600);

const geom = await page.evaluate(() => {
  const canvas = document.querySelector('.mos-particles-canvas');
  const cursor = document.querySelector('.mos-particles-cursor:not(.mos-particles-cursor-2)');
  const root = document.querySelector('.mos-particles');
  const r = canvas.getBoundingClientRect();
  const rr = root.getBoundingClientRect();
  return {
    canvas: { left: r.left, top: r.top, width: r.width, height: r.height },
    root: { left: rr.left, top: rr.top },
    cursorStyle: getComputedStyle(canvas).cursor,
    hasCursor: !!cursor,
  };
});
assert.equal(geom.cursorStyle, 'none', '画布应隐藏原生鼠标指针，避免与光环形成两个光标');
assert.equal(geom.hasCursor, true, '应存在统一的自定义指针光环');

const P = { x: Math.round(geom.canvas.left + geom.canvas.width * 0.46), y: Math.round(geom.canvas.top + geom.canvas.height * 0.42) };
const state = () => page.evaluate(() => {
  const s = window.__demo.particles.state;
  const cursor = document.querySelector('.mos-particles-cursor:not(.mos-particles-cursor-2)');
  const rect = cursor.getBoundingClientRect();
  return {
    effect: s.effect, burstCount: s.burstCount, lastBurstSource: s.lastBurstSource, lastBurstAt: s.lastBurstAt,
    pointer: s.pointer,
    cursor: { on: cursor.classList.contains('is-on'), down: cursor.classList.contains('is-down'), cx: rect.left + rect.width / 2, cy: rect.top + rect.height / 2 },
  };
});

// 1) 鼠标移动后：光环中心、粒子吸引子、事件坐标三者重合，且同帧到位（无拖尾延迟）
await page.mouse.move(P.x, P.y);
await sleep(90);
const moved = await state();
const expNx = (P.x - geom.canvas.left) / geom.canvas.width;
const expNy = (P.y - geom.canvas.top) / geom.canvas.height;
const expPx = (expNx * 2 - 1) * (geom.canvas.width / geom.canvas.height);
const expPy = 1 - expNy * 2;
assert.equal(moved.cursor.on, true, '鼠标进入画布后应显示指针光环');
assert.ok(Math.abs(moved.cursor.cx - P.x) <= 1.6 && Math.abs(moved.cursor.cy - P.y) <= 1.6, `光环中心应与真实鼠标重合：${JSON.stringify({ center: moved.cursor, P })}`);
assert.ok(Math.abs(moved.pointer.nx - expNx) < 0.012 && Math.abs(moved.pointer.ny - expNy) < 0.012, `指针归一化坐标应即时跟随：${JSON.stringify({ pointer: moved.pointer, expNx, expNy })}`);
assert.ok(Math.abs(moved.pointer.x - expPx) < 0.035 && Math.abs(moved.pointer.y - expPy) < 0.035, `粒子吸引子应与鼠标同帧到位（不再滞后）：${JSON.stringify({ pointer: moved.pointer, expPx, expPy })}`);
assert.ok(moved.pointer.strength >= 0.95, '鼠标进入后指针强度应立即生效');
await page.screenshot({ path: 'test/shots/112-particles-cursor.png' });

// 快速移动后立刻采样：新位置应已生效（旧实现约 60ms 平滑会明显落后）
const P2 = { x: Math.round(geom.canvas.left + geom.canvas.width * 0.62), y: Math.round(geom.canvas.top + geom.canvas.height * 0.35) };
await page.mouse.move(P2.x, P2.y);
await sleep(70);
const moved2 = await state();
const expNx2 = (P2.x - geom.canvas.left) / geom.canvas.width;
const expNy2 = (P2.y - geom.canvas.top) / geom.canvas.height;
assert.ok(Math.abs(moved2.pointer.nx - expNx2) < 0.012 && Math.abs(moved2.pointer.ny - expNy2) < 0.012, '快速移动时粒子吸引子不应落后于鼠标');
assert.ok(Math.abs(moved2.cursor.cx - P2.x) <= 1.6 && Math.abs(moved2.cursor.cy - P2.y) <= 1.6, '快速移动时光环仍与鼠标重合');
await page.mouse.move(P.x, P.y);
await sleep(80);

// 2) 单击
let s0 = await state();
await page.mouse.click(P.x, P.y);
await sleep(150);
let s1 = await state();
assert.equal(s1.lastBurstSource, 'mouse');
assert.equal(s1.burstCount, s0.burstCount + 1, '单击应触发一次鼠标爆发');

// 3) 双击：第二次按下触发更强“大爆发”
await page.mouse.click(P.x, P.y);
await sleep(90);
await page.mouse.click(P.x, P.y);
await sleep(150);
const s2 = await state();
assert.equal(s2.lastBurstSource, 'double', '快速两次点击应识别为双击大爆发');
assert.ok(s2.burstCount >= s1.burstCount + 2, '双击应包含单击 + 大爆发');

// 4) 右键：冲击波，不应弹出浏览器菜单 / 不应触发 pointerdown 普通点击
const beforeRight = s2.burstCount;
await page.mouse.click(P.x, P.y, { button: 'right' });
await sleep(160);
const s3 = await state();
assert.equal(s3.lastBurstSource, 'right', '右键应触发冲击波');
assert.equal(s3.burstCount, beforeRight + 1, '右键只触发一次冲击波');

// 5) 按住拖动：拖动过程中持续沿轨迹撒粒子；松开后停止
await page.mouse.move(P.x, P.y);
await page.mouse.down();
await sleep(60);
const downState = await state();
assert.equal(downState.pointer.down, true, '按下时 pointer.down 应为 true');
assert.equal(downState.cursor.down, true, '按下时光环应有按压态');
await page.mouse.move(P.x + 45, P.y - 18, { steps: 4 });
await sleep(120);
await page.mouse.move(P.x + 90, P.y - 36, { steps: 4 });
await sleep(130);
await page.mouse.move(P.x + 135, P.y - 54, { steps: 4 });
await sleep(140);
const dragState = await state();
assert.equal(dragState.lastBurstSource, 'drag', '按住拖动应沿轨迹触发小爆发');
assert.ok(dragState.burstCount > s3.burstCount + 1, '拖动应持续产生轨迹粒子');
await page.mouse.up();
await sleep(120);
const upState = await state();
assert.equal(upState.pointer.down, false);
assert.equal(upState.cursor.down, false, '松开后光环按压态应解除');

// 6) 滚轮切换效果（向下下一个、向上上一个；节流）
await page.mouse.move(P.x, P.y);
await sleep(80);
const beforeWheel = await state();
const order = await page.evaluate(() => window.__demo.particles.effects.map((e) => e.id));
const idx = order.indexOf(beforeWheel.effect);
await page.mouse.wheel({ deltaY: 120 });
await sleep(560);
const afterWheel = await state();
assert.equal(afterWheel.effect, order[(idx + 1) % order.length], '滚轮向下应切到下一个效果');
await page.mouse.wheel({ deltaY: -120 });
await sleep(560);
const backWheel = await state();
assert.equal(backWheel.effect, beforeWheel.effect, '滚轮向上应切回上一个效果');

console.log(JSON.stringify({
  cursor: { hidden: geom.cursorStyle, centerDelta: [Math.round((moved.cursor.cx - P.x) * 10) / 10, Math.round((moved.cursor.cy - P.y) * 10) / 10] },
  pointer: moved.pointer,
  bursts: { click: s1.burstCount, double: s2.burstCount, right: s3.burstCount, drag: dragState.burstCount },
  wheel: { from: beforeWheel.effect, to: afterWheel.effect, back: backWheel.effect },
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
