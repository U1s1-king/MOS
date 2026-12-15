import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const FACE = path.resolve('test/assets/face1.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.mkdirSync('test/shots', { recursive: true });

function listFiles(dir, baseDir = dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const st = fs.statSync(full);
    if (st.isDirectory()) listFiles(full, baseDir, out);
    else out.push(path.relative(baseDir, full).replace(/\\/g, '/'));
  }
  return out;
}

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${FACE}`],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.startsWith('INFO:') && !t.includes('OpenGL') && !t.includes('WebGL') && !t.includes('ERR_FILE_NOT_FOUND')) errors.push(t); });

const modelUrl = 'test/assets/live2d/haru/haru_greeter_t03.model3.json';
await page.goto(BASE + '/?autostart=1&bridge=0&mode=face&page=1&model=' + encodeURIComponent(modelUrl), { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 });
await page.waitForFunction('window.__demo.faces.length > 0', { timeout: 60000 });
await sleep(800);
const onPage = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { tickerStarted: v.app.ticker.started, autoUpdate: v.model.autoUpdate, idle: !!v.idleTimer, mapping: v.mappingDebug.available };
});
await page.evaluate(() => window.__demo.applyPage(0, { source: 'test' }));
await sleep(700);
const offPage = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { tickerStarted: v.app.ticker.started, idle: !!v.idleTimer };
});
await page.evaluate(() => window.__demo.applyPage(1, { source: 'test' }));
await sleep(500);
const backPage = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  return { tickerStarted: v.app.ticker.started, idle: !!v.idleTimer };
});

// 文件夹加载：创建 Blob URL，再切换模型，验证旧 URL 被回收（fetch 失败）
const files = listFiles('test/assets/live2d/haru');
await page.evaluate(async (rels) => {
  const out = [];
  for (const rel of rels) {
    const blob = await (await fetch('/test/assets/live2d/haru/' + rel)).blob();
    const f = new File([blob], rel.split('/').pop(), { type: blob.type || 'application/octet-stream' });
    f.relPath = 'haru/' + rel;
    out.push(f);
  }
  window.__files = out;
}, files);
await page.evaluate(() => window.__demo.loadLive2DFiles(window.__files));
await page.waitForFunction(() => document.getElementById('live2dStatus').textContent.includes('haru') || window.__demo.live2d.instance?.modelName?.includes('haru'), { timeout: 60000 }).catch(() => {});
await sleep(500);
const beforeSwitch = await page.evaluate(() => {
  const v = window.__demo.live2d.instance;
  const settings = v.model.internalModel && v.model.internalModel.settings;
  const urls = [];
  if (settings) {
    if (settings._objectURL) urls.push(settings._objectURL);
    try { for (const f of settings.getDefinedFiles()) urls.push(settings.resolveURL(f)); } catch {}
  }
  window.__oldBlobUrls = urls;
  return { blobUrls: urls.length, status: document.getElementById('live2dStatus').textContent.slice(0, 60) };
});
await page.evaluate(() => window.__demo.loadLive2DModelUrl('test/assets/live2d/shizuku/shizuku.model.json'));
await sleep(2500);
const afterSwitch = await page.evaluate(async () => {
  const v = window.__demo.live2d.instance;
  let oldRevoked = false;
  if (window.__oldBlobUrls && window.__oldBlobUrls.length) {
    try {
      const r = await fetch(window.__oldBlobUrls[0]);
      oldRevoked = !r.ok;
    } catch {
      oldRevoked = true;
    }
  }
  return { oldCount: (window.__oldBlobUrls || []).length, oldRevoked, modelName: v.modelName };
});

console.log(JSON.stringify({ onPage, offPage, backPage, beforeSwitch, afterSwitch, errors: errors.slice(0, 8) }, null, 1));
await browser.close();
