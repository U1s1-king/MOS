import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const FACE = path.resolve('test/assets/face1.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${FACE}`],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.startsWith('INFO:') && !t.includes('OpenGL') && !t.includes('WebGL')) errors.push(t); });

const modelUrl = 'test/assets/live2d/haru/haru_greeter_t03.model3.json';
await page.goto(BASE + '/?autostart=1&bridge=0&mode=face&page=1&model=' + encodeURIComponent(modelUrl), { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 });
await page.waitForFunction('window.__demo.faces.length > 0', { timeout: 60000 });
await sleep(2200);
const l2d = await page.evaluate(() => {
  const inst = window.__demo.live2d.instance;
  const map = inst.mappingDebug;
  const core = inst.model.internalModel.coreModel;
  const read = {};
  for (const role of Object.keys(map.roles)) {
    const id = map.roles[role];
    if (!id) continue;
    try {
      read[role] = typeof core.getParameterValueById === 'function' ? core.getParameterValueById(id) : null;
    } catch {}
  }
  return {
    status: document.getElementById('live2dStatus').textContent,
    available: map.available,
    roles: map.roles,
    values: map.values,
    readMouthForm: read.mouthForm,
    readMouthOpen: read.mouthOpen,
    readEyeSmile: read.eyeLSmile,
    readBrowY: read.browLY,
    faceBlends: window.__demo.faces[0]?.blends ? { smile: window.__demo.faces[0].blends.mouthSmileLeft, jaw: window.__demo.faces[0].blends.jawOpen, blink: window.__demo.faces[0].blends.eyeBlinkLeft } : null,
  };
});
await page.evaluate(() => { const el = document.querySelector('.page.active'); if (el) el.scrollTop = 0; });
await page.screenshot({ path: 'test/shots/95-live2d-automap.png' });

// 切换到 moc2 用户模型，验证自动映射同样生效（无 cdi3，使用标准 PARAM_* 名）
await page.evaluate(() => window.__demo.loadLive2DModelUrl('test/assets/live2d/shizuku/shizuku.model.json'));
let moc2 = null;
try {
  await page.waitForFunction(() => window.__demo.live2d.instance?.kind === 2, { timeout: 60000 });
  await sleep(1800);
  moc2 = await page.evaluate(() => {
    const inst = window.__demo.live2d.instance;
    return { kind: inst.kind, available: inst.mappingDebug.available, roles: inst.mappingDebug.roles, values: inst.mappingDebug.values };
  });
} catch (err) { errors.push('moc2 wait: ' + err.message); }

console.log(JSON.stringify({ l2d, moc2, errors: errors.slice(0, 8) }, null, 1));
await browser.close();
