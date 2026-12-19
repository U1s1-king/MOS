import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';

// Live2D 舞台缩放 / 高分屏清晰度回归（moc2 + moc3 都验证）：
// - 画布按屏幕 DPR 渲染（最高 2.5 倍），1.5 倍屏下 backing store / CSS 尺寸 ≈ 1.5，避免发虚；
// - 滚轮以指针为锚点缩放、+ / - 按钮、滑条、键盘 + / - / 0、双击 / “适应”复位；
// - 缩放范围 50%–600%，拖动仍可移动模型，切换模型 / 刷新后回到 100%；
// - 使用本地官方示例模型（Haru / Shizuku），不引用私有模型。

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1500, height: 950, deviceScaleFactor: 1.5 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text().slice(0, 200)); });

await page.goto(BASE + '/?autostart=1&bridge=0&page=1&live2d=demo3', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 });
await sleep(900);
await page.evaluate(() => window.__demo.setLive2DAuto(false));
await sleep(250);

const state = () => page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  const canvas = document.getElementById('live2dCanvas');
  const r = canvas.getBoundingClientRect();
  return {
    dpr: window.devicePixelRatio,
    resolution: v.app.renderer.resolution,
    backing: { w: canvas.width, h: canvas.height, cw: r.width, ch: r.height },
    zoom: v.zoom,
    baseScale: v._baseScale,
    scale: v.model.scale.x,
    x: v.model.x,
    y: v.model.y,
    stage: { w: v.stageSize.w, h: v.stageSize.h },
    canvas: { x: r.left, y: r.top, w: r.width, h: r.height },
    slider: Number(document.getElementById('live2dZoomRange').value),
    label: document.getElementById('live2dZoomValue').textContent,
    kind: v.kind,
    model: v.modelName,
  };
});
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg}：${a} vs ${b}（±${eps}）`);

// ---------- 1) 高分屏渲染：1.5 倍 DPR → 画布 backing store 也按 1.5 倍 ----------
let s = await state();
near(s.dpr, 1.5, 0.02, 'devicePixelRatio 应为 1.5');
near(s.resolution, 1.5, 0.02, 'PIXI 渲染分辨率应跟随 DPR');
near(s.backing.w / s.backing.cw, 1.5, 0.03, '画布宽度 backing / CSS 应为 1.5');
near(s.backing.h / s.backing.ch, 1.5, 0.03, '画布高度 backing / CSS 应为 1.5');
assert.ok(s.backing.w > s.backing.cw * 1.4, '1.5 倍屏下画布不能仍按 1x 渲染');
near(s.zoom, 1, 0.001, '初始缩放应为 100%');
assert.equal(s.label, '100%');
assert.equal(s.slider, 100);
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.live2d-viewbar')).display !== 'none'), true, '有模型时显示缩放条');

const center = { x: s.canvas.x + s.x, y: s.canvas.y + s.y };
const baseScale = s.baseScale;

// ---------- 2) 滚轮以指针为锚点放大 / 缩小 ----------
await page.mouse.move(center.x, center.y);
await page.mouse.wheel({ deltaY: -120 });
await sleep(250);
let z1 = await state();
assert.ok(z1.zoom > 1.05 && z1.zoom < 1.6, `滚轮向上应放大：${z1.zoom}`);
near(z1.scale, baseScale * z1.zoom, 0.001, '模型 scale 应随 zoom 变化');
assert.equal(z1.label, `${Math.round(z1.zoom * 100)}%`);
near(z1.slider, Math.round(z1.zoom * 100), 1, '滑条应同步');
// 指针锚点：缩放后指针下的点仍大致在原处（允许 clamp 影响）
const anchor = await page.evaluate(({ cx, cy }) => {
  const v = window.__demo.live2d.instance;
  // 指针相对模型中心的屏幕像素偏移；以指针为锚点缩放后应基本不变
  const r = v.canvas.getBoundingClientRect();
  return { dx: cx - (r.left + v.model.x), dy: cy - (r.top + v.model.y) };
}, { cx: center.x, cy: center.y });
near(anchor.dx, 0, 3, '以指针为锚点缩放后，指针相对模型 X 应基本不变（px）');
near(anchor.dy, 0, 3, '以指针为锚点缩放后，指针相对模型 Y 应基本不变（px）');

await page.mouse.wheel({ deltaY: 120 });
await sleep(250);
let z2 = await state();
assert.ok(z2.zoom < z1.zoom && z2.zoom > 0.9, `滚轮向下应缩小：${z2.zoom}`);

// ---------- 3) 缩放范围 50%–600% ----------
for (let i = 0; i < 6; i++) { await page.mouse.wheel({ deltaY: 300 }); await sleep(70); }
await sleep(200);
let zMin = await state();
near(zMin.zoom, 0.5, 0.01, '最小缩放应限制在 50%');
assert.equal(zMin.label, '50%');
assert.equal(zMin.slider, 50);
for (let i = 0; i < 10; i++) { await page.mouse.wheel({ deltaY: -300 }); await sleep(70); }
await sleep(200);
let zMax = await state();
near(zMax.zoom, 6, 0.01, '最大缩放应限制在 600%');
assert.equal(zMax.label, '600%');
assert.equal(zMax.slider, 600);

// ---------- 4) “适应” / 复位回到 100% 与舞台中心 ----------
await page.click('#live2dZoomFit');
await sleep(350);
let zr = await state();
near(zr.zoom, 1, 0.001, '“适应”应回到 100%');
near(zr.x, zr.stage.w * 0.5, 0.5, '复位后模型 X 应回到舞台中心');
near(zr.y, zr.stage.h * 0.52, 0.5, '复位后模型 Y 应回到舞台中心');
assert.equal(zr.label, '100%');
near(zr.scale, baseScale, 0.001, '复位后 scale 应回到适应舞台的基准');

// ---------- 5) + / - 按钮、滑条 ----------
await page.click('#live2dZoomIn');
await sleep(200);
let zi = await state();
assert.ok(zi.zoom > 1.15 && zi.zoom < 1.3, `+ 按钮应放大 1.2 倍：${zi.zoom}`);
await page.click('#live2dZoomOut');
await sleep(200);
let zo = await state();
near(zo.zoom, 1, 0.02, '− 按钮应回到约 100%');
await page.evaluate(() => {
  const el = document.getElementById('live2dZoomRange');
  el.value = '200';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(250);
let zs = await state();
near(zs.zoom, 2, 0.001, '滑条 200% 应把模型放大到 2 倍');
assert.equal(zs.label, '200%');
near(zs.scale, baseScale * 2, 0.002, '滑条缩放应作用于模型 scale');

// ---------- 6) 放大后仍可拖动；双击复位缩放与位置 ----------
const preDrag = await state();
const cx = preDrag.canvas.x + preDrag.x;
const cy = preDrag.canvas.y + preDrag.y;
await page.mouse.move(cx, cy);
await page.mouse.down();
await page.mouse.move(cx + 70, cy + 36, { steps: 6 });
await page.mouse.up();
await sleep(300);
const postDrag = await state();
assert.ok(postDrag.x > preDrag.x + 30, `放大后拖动应移动模型 X：${preDrag.x} → ${postDrag.x}`);
assert.ok(postDrag.y > preDrag.y + 15, `放大后拖动应移动模型 Y：${preDrag.y} → ${postDrag.y}`);
near(postDrag.zoom, 2, 0.001, '拖动不应改变缩放');
// 双击复位
const doublePt = { x: postDrag.canvas.x + postDrag.x, y: postDrag.canvas.y + postDrag.y };
await page.mouse.click(doublePt.x, doublePt.y);
await sleep(90);
await page.mouse.click(doublePt.x, doublePt.y);
await sleep(450);
const postDbl = await state();
near(postDbl.zoom, 1, 0.001, '双击应复位缩放');
near(postDbl.x, postDbl.stage.w * 0.5, 0.5, '双击应复位模型 X');
assert.match(await page.evaluate(() => document.getElementById('live2dStatus').textContent), /复位/);

// ---------- 7) 键盘 + / - / 0 ----------
await page.mouse.move(10, 500); // 焦点移出输入框 / 滑条
await page.keyboard.press('Equal');
await sleep(200);
let zk = await state();
assert.ok(zk.zoom > 1.15 && zk.zoom < 1.3, `按 + 应放大：${zk.zoom}`);
await page.keyboard.press('Minus');
await sleep(200);
let zk2 = await state();
near(zk2.zoom, 1, 0.02, '按 - 应缩小回约 100%');
await page.keyboard.press('Equal');
await sleep(180);
await page.keyboard.press('Digit0');
await sleep(300);
let zk0 = await state();
near(zk0.zoom, 1, 0.001, '按 0 应复位缩放');
near(zk0.x, zk0.stage.w * 0.5, 0.5, '按 0 应复位位置');

// ---------- 8) moc2（Shizuku）同样可缩放，且切模型后回到 100% ----------
await page.evaluate(() => window.__demo.loadLive2DDemo('moc2'));
await page.waitForFunction('window.__demo.live2d.loaded === true && window.__demo.live2d.instance?.kind === 2', { timeout: 60000 });
await sleep(900);
let s2 = await state();
assert.equal(s2.kind, 2);
assert.equal(s2.model, 'shizuku');
near(s2.zoom, 1, 0.001, '切换模型后缩放应回到 100%');
near(s2.resolution, 1.5, 0.02, 'moc2 下渲染分辨率仍应跟随 DPR');
near(s2.backing.w / s2.backing.cw, 1.5, 0.03, 'moc2 下画布仍按 1.5 倍 DPR 渲染');
const c2 = { x: s2.canvas.x + s2.x, y: s2.canvas.y + s2.y };
await page.mouse.move(c2.x, c2.y);
await page.mouse.wheel({ deltaY: -120 });
await sleep(250);
let s2z = await state();
assert.ok(s2z.zoom > 1.05, `moc2 滚轮应放大：${s2z.zoom}`);
const s2Base = s2.baseScale;
near(s2z.scale, s2Base * s2z.zoom, 0.002, 'moc2 模型 scale 应随 zoom 变化');
await page.click('#live2dZoomFit');
await sleep(300);
let s2r = await state();
near(s2r.zoom, 1, 0.001, 'moc2 “适应”应复位');

// 截图供人工检查（只含官方示例）
await page.screenshot({ path: 'test/shots/97-live2d-zoom.png' });

console.log(JSON.stringify({
  dpr: s.dpr,
  resolution: s.resolution,
  backing: s.backing,
  wheel: { in: z1.zoom, out: z2.zoom, min: zMin.zoom, max: zMax.zoom },
  controls: { slider: zs.zoom, drag: { dx: Math.round(postDrag.x - preDrag.x), dy: Math.round(postDrag.y - preDrag.y) }, dblReset: postDbl.zoom, keyReset: zk0.zoom },
  moc2: { kind: s2.kind, model: s2.model, zoom: s2z.zoom, reset: s2r.zoom },
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
