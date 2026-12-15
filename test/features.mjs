import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/fusion.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
await page.goto(BASE + '/?autostart=1&bridge=0&mode=hand', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.worker.ready && window.__demo.worker.features.hands', { timeout: 60000 });
const snap = async () => page.evaluate(() => ({
  mode: window.__demo.state.mode,
  page: window.__demo.page,
  worker: window.__demo.worker,
  service: window.__demo.service,
  camera: window.__demo.state.camera,
  faces: window.__demo.faces.length,
  hands: window.__demo.hands.length,
  camOpacity: getComputedStyle(document.getElementById('cam')).opacity,
  videoSrc: !!document.getElementById('cam').srcObject,
}));
const modes = await page.evaluate(() => Array.from(document.querySelectorAll('#modeSwitch button')).map(b => b.dataset.mode));
const out = { modes, hand: await snap() };

await page.click('#modeSwitch button[data-mode="face"]');
await page.waitForFunction('window.__demo.state.mode === "face" && window.__demo.worker.ready && window.__demo.worker.features.face', { timeout: 60000 });
await page.waitForFunction('window.__demo.faces.length > 0', { timeout: 30000 });
out.face = await snap();

// 手势 + 面部同时捕捉：两个模型在同一个独立 Worker 服务里同时工作
await page.click('#modeSwitch button[data-mode="fusion"]');
await page.waitForFunction('window.__demo.state.mode === "fusion" && window.__demo.worker.ready && window.__demo.worker.features.hands && window.__demo.worker.features.face', { timeout: 60000 });
await page.waitForFunction('window.__demo.faces.length > 0 && window.__demo.hands.length > 0', { timeout: 30000 });
out.fusion = await snap();
await sleep(500);
await page.screenshot({ path: 'test/shots/101-fusion.png' });

// 停止捕捉：卸载 Worker 并停止摄像头
await page.click('#stopCapture');
await page.waitForFunction('window.__demo.state.mode === "idle" && !window.__demo.worker.ready', { timeout: 10000 });
await sleep(300);
out.idle = await snap();

await page.click('#modeSwitch button[data-mode="hand"]');
await page.waitForFunction('window.__demo.worker.ready && window.__demo.worker.features.hands', { timeout: 60000 });
out.handAgain = await snap();

// 进入 Live2D 页：手势模式自动升级为“手势+面部”，确保模型跟随且手指翻页仍可用
await page.evaluate(() => window.__demo.applyPage(1, { source: 'test' }));
await page.waitForFunction('window.__demo.state.mode === "fusion" && window.__demo.worker.ready && window.__demo.worker.features.hands && window.__demo.worker.features.face', { timeout: 60000 });
out.live2dAuto = await snap();

const expected = {
  hand: { hands: true, face: false, n: 1 },
  face: { hands: false, face: true, n: 1 },
  fusion: { hands: true, face: true, n: 2 },
  idle: { hands: false, face: false, n: 0 },
};
const active = [out.hand, out.face, out.fusion, out.handAgain, out.live2dAuto];
const featuresMatch = active.every((s) => {
  const e = expected[s.mode];
  const f = s.worker.features;
  return !!e && Number(f.hands) + Number(f.face) === e.n
    && f.hands === e.hands && f.face === e.face;
});
const serviceReady = active.every((s) => s.service.ready && s.service.feature === s.mode && s.service.lastError === '');
const idleOk = out.idle.mode === 'idle' && out.idle.service.feature === '' && out.idle.camera === false && out.idle.worker.ready === false;
const modesOk = JSON.stringify(modes) === JSON.stringify(['hand', 'face', 'fusion']);
console.log(JSON.stringify({ out, featuresMatch, serviceReady, idleOk, modesOk, errors }, null, 1));
await browser.close();
if (!featuresMatch || !serviceReady || !idleOk || !modesOk) process.exit(1);
