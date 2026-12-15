import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const FACE = path.resolve('test/assets/face1.y4m');
const model = 'test/assets/live2d/haru/haru_greeter_t03.model3.json';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${FACE}`],
  defaultViewport: { width: 1200, height: 800 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:') && !m.text().includes('WebGL')) errors.push(m.text()); });
await page.goto(BASE + '/?autostart=1&bridge=0&mode=face&page=1&model=' + encodeURIComponent(model), { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 });
await page.waitForFunction('window.__demo.faces.length > 0', { timeout: 60000 });
await sleep(600);

// 观察 8 秒（覆盖待机动作的 7 秒定时器）：面部参数应持续等于映射目标，而不是被待机动作覆盖
const run = await page.evaluate(async () => {
  const v = window.__demo.live2d.instance;
  const core = v.model.internalModel.coreModel;
  const roles = Object.keys(v.mappingDebug.values);
  const get = (id) => {
    try { return v.kind === 4 ? core.getParameterValueById(id) : core.getParamFloat(id); } catch { return null; }
  };
  let maxDiff = 0;
  let worstRole = '';
  const samples = [];
  const start = performance.now();
  while (performance.now() - start < 8000) {
    await new Promise((r) => setTimeout(r, 500));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    for (const role of roles) {
      const id = v.mappingDebug.roles[role];
      const mapped = v.mappingDebug.values[role];
      const actual = get(id);
      if (mapped == null || actual == null) continue;
      const diff = Math.abs(mapped - actual);
      if (diff > maxDiff) { maxDiff = diff; worstRole = role; }
      samples.push({ role, mapped, actual, diff });
    }
  }
  // 再确认模型确实在渲染
  const before = v.app.renderer.extract.canvas(v.app.stage).toDataURL('image/png');
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const after = v.app.renderer.extract.canvas(v.app.stage).toDataURL('image/png');
  return {
    mode: window.__demo.state.mode,
    worker: window.__demo.worker,
    ticker: v.app.ticker.started,
    autoUpdate: v.model.autoUpdate,
    mappingAvailable: v.mappingDebug.available,
    checkedSamples: samples.length,
    maxDiff,
    worstRole,
    rendered: before.length > 1000 && after.length > 1000,
  };
});
await page.screenshot({ path: 'test/shots/97-live2d-follow.png' });
console.log(JSON.stringify({ run, followed: run.maxDiff < 0.05, errors }, null, 1));
await browser.close();
