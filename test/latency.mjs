import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

// 响应 / 内存回归：
// 1) 空气鼠标快速跟随（自适应平滑 + 16ms 发送节流），第一步残差要小；
// 2) 融合模式面部每 2 帧跑一次（faceChanges 明显少于结果数），手部结果不被面部全量拖住；
// 3) 2x DPI 下骨架叠加层 DPR 上限 1.5（画布内存约省 44%）；
// 4) 反复加载 / 卸载 Worker 后没有明显堆增长，停止后 Worker 释放。

const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/fusion.y4m');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
});
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
const cdp = await page.target().createCDPSession();
await cdp.send('Performance.enable');
await cdp.send('HeapProfiler.enable');
const heapMB = async () => {
  await cdp.send('HeapProfiler.collectGarbage');
  const r = await cdp.send('Performance.getMetrics');
  const m = {};
  for (const x of r.metrics) m[x.name] = x.value;
  return +(m.JSHeapUsedSize / 1048576).toFixed(1);
};

await page.goto(BASE + '/?autostart=1&preset=mouse&bridge=1&bridgeDry=1&mode=fusion&prefetch=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 15000 });
await page.waitForFunction('window.__demo.worker.ready === true', { timeout: 90000, polling: 250 });
await page.waitForFunction('window.__demo.hands.length > 0 && window.__demo.faces.length > 0', { timeout: 60000, polling: 250 });
await sleep(1000);

// ---- 1) 叠加层画布：2x DPI 下应限制在 1.5x（1440x900 → 2160x1350，而不是 2880x1800）----
const overlay = await page.evaluate(() => {
  const c = document.getElementById('overlay');
  return { w: c.width, h: c.height, dpr: window.__demo.perf?.overlayDpr ?? null, cssW: innerWidth, cssH: innerHeight, dprDevice: devicePixelRatio };
});
assert.equal(overlay.dprDevice, 2);
assert.ok(overlay.w <= Math.round(overlay.cssW * 1.5) + 1, `叠加层宽度应按 1.5x DPR 限制：${JSON.stringify(overlay)}`);
assert.ok(overlay.h <= Math.round(overlay.cssH * 1.5) + 1, `叠加层高度应按 1.5x DPR 限制：${JSON.stringify(overlay)}`);
assert.ok(overlay.w >= Math.round(overlay.cssW * 1.4), '叠加层不应被压得过小');
const overlayBytes = overlay.w * overlay.h * 4;
assert.ok(overlayBytes < (overlay.cssW * 2) * (overlay.cssH * 2) * 4 * 0.65, '叠加层画布内存应明显低于 2x DPR 全尺寸');

// ---- 2) 融合模式：面部按帧抽样，faceChanges 应少于结果数 ----
const fusion = await page.evaluate(async () => {
  const t0 = performance.now();
  const gaps = [];
  let last = window.__demo.detect.lastResultAt;
  let lastFaces = window.__demo.faces;
  let results = 0;
  let faceChanges = 0;
  await new Promise((resolve) => {
    const iv = setInterval(() => {
      const d = window.__demo.detect;
      if (d.lastResultAt !== last) { gaps.push(d.lastResultAt - last); last = d.lastResultAt; results++; }
      if (window.__demo.faces !== lastFaces) { lastFaces = window.__demo.faces; faceChanges++; }
      if (performance.now() - t0 > 5000) { clearInterval(iv); resolve(); }
    }, 25);
  });
  gaps.sort((a, b) => a - b);
  return {
    results, faceChanges, faces: window.__demo.faces.length, hands: window.__demo.hands.length,
    avgGap: +(gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length)).toFixed(1),
    p95: +(gaps[Math.floor(gaps.length * 0.95)] || 0).toFixed(1),
  };
});
assert.ok(fusion.results >= 2, `融合模式应持续产出检测结果：${JSON.stringify(fusion)}`);
assert.ok(fusion.faces > 0 && fusion.hands > 0, `应同时检测到脸和手：${JSON.stringify(fusion)}`);
assert.ok(fusion.faceChanges >= 1, '面部仍应持续刷新');
assert.ok(fusion.faceChanges <= Math.ceil(fusion.results * 0.75) + 1, `融合模式面部应每 2 帧刷新（faceChanges=${fusion.faceChanges}, results=${fusion.results}）`);
assert.ok(fusion.avgGap < 2500 && fusion.p95 < 4000, `软件渲染下结果间隔也应保持稳定：${JSON.stringify(fusion)}`);
const heapAfterFusion = await heapMB();

// ---- 3) 空气鼠标快速跟随：一步跳到目标，第一帧残差应很小，且 50ms 内可发出多步 ----
await page.evaluate(() => document.getElementById('stopCapture').click());
await page.waitForFunction('window.__demo.state.mode === "idle" && !window.__demo.worker.ready', { timeout: 15000 });
await sleep(400);
const mouse = await page.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__demo.state.mode = 'hand';
  window.__demo.setGesturePreset('mouse');
  const at = (screenX, pinch = 0.9) => {
    const W = innerWidth, H = innerHeight;
    const scale = Math.max(W / 16, H / 9);
    const dw = 16 * scale;
    const ox = (W - dw) / 2;
    let sx = screenX;
    if (window.__demo.state.mirror) sx = 1 - sx;
    const nx = (sx * W - ox) / dw;
    const pointing = pinch >= 0.4;
    return {
      key: 'Right0', source: 'mediapipe', handedness: 'Right',
      gesture: pointing ? 'Pointing_Up' : 'None', gestureScore: 0.9, pinch,
      landmarks: Array.from({ length: 21 }, () => ({ x: nx, y: 0.5, z: 0 })),
      palm: { x: nx, y: 0.5 }, vel: { x: 0, y: 0 }, openness: pointing ? 0.7 : 0.3,
      fingerCount: pointing ? 1 : 0, longCount: pointing ? 1 : 0,
      fingerStates: { index: pointing, middle: false, ring: false, pinky: !pointing, thumb: pinch < 0.5 },
    };
  };
  const move = (x, pinch = 0.9) => {
    window.__demo.hands = [at(x, pinch)];
    window.__demo.testControls(performance.now());
  };
  move(0.3); await wait(70);
  move(0.3); await wait(70);
  const before = window.__demo.bridge.mouse.length;
  move(0.8); await wait(18);
  move(0.8); await wait(18);
  move(0.8); await wait(18);
  move(0.8);
  await wait(70);
  const moves = window.__demo.bridge.mouse.slice(before).filter((m) => m.action === 'move');
  return { moves: moves.length, xs: moves.map((m) => +m.x.toFixed(3)) };
});
assert.ok(mouse.moves >= 2, `快速移动时应有多次 move 更新：${JSON.stringify(mouse)}`);
const targetX = 0.8;
const firstResidual = Math.abs(mouse.xs[0] - targetX);
assert.ok(firstResidual < 0.11, `快速移动第一帧应紧跟目标（残差 ${firstResidual.toFixed(3)}）：${JSON.stringify(mouse)}`);
assert.ok(mouse.xs.every((x) => x >= 0.6 && x <= 0.85), `光标应在目标附近单调收敛：${JSON.stringify(mouse)}`);

// ---- 4) Worker 反复加载 / 卸载后的堆增长与释放 ----
const heapBeforeCycles = await heapMB();
const workerCycles = [];
for (let i = 0; i < 2; i++) {
  await page.evaluate(() => window.__demo.activateMode('hand'));
  await page.waitForFunction('window.__demo.worker.ready === true && window.__demo.state.mode === "hand"', { timeout: 60000, polling: 250 });
  await page.waitForFunction('window.__demo.hands.length > 0', { timeout: 40000, polling: 250 });
  await page.evaluate(() => document.getElementById('stopCapture').click());
  await page.waitForFunction('window.__demo.state.mode === "idle" && !window.__demo.worker.ready', { timeout: 15000, polling: 250 });
  await sleep(400);
  workerCycles.push(await page.evaluate(() => ({ mode: window.__demo.state.mode, worker: window.__demo.worker.ready, hands: window.__demo.hands.length, faces: window.__demo.faces.length })));
}
const heapAfterCycles = await heapMB();
const heapGrowth = heapAfterCycles - heapBeforeCycles;
assert.ok(workerCycles.every((c) => c.mode === 'idle' && c.worker === false && c.hands === 0 && c.faces === 0), `停止后应释放 Worker 并清空结果：${JSON.stringify(workerCycles)}`);
assert.ok(heapGrowth < 24, `两轮加载 / 停止后堆增长应有限（+${heapGrowth.toFixed(1)} MB）`);

console.log(JSON.stringify({
  overlay: { ...overlay, canvasMB: +(overlayBytes / 1048576).toFixed(1), savedMB: +(((overlay.cssW * 2) * (overlay.cssH * 2) * 4 - overlayBytes) / 1048576).toFixed(1) },
  fusion,
  mouse,
  memory: { heapAfterFusion, heapBeforeCycles, heapAfterCycles, heapGrowth: +heapGrowth.toFixed(1) },
  workerCycles,
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
