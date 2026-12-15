import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/fusion.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1600, height: 1000 } });
async function open(mode, page) {
  const p = await browser.newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
  await p.goto(`${BASE}/?autostart=1&bridge=0&preset=standard&mode=${mode}${page ? '&page=' + page : ''}`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__ready === true');
  return { p, errors };
}

// 手势模式：只有 hand 模型，卡片页也不显示人脸
const handRun = await open('hand');
await handRun.p.waitForFunction('window.__demo.hands.length > 0', { timeout: 60000 });
// 假视频里是一指指向 + 张开手掌：验证改用 3D 关键点几何后的手指数
let fingerGeometry = true;
try {
  await handRun.p.waitForFunction('window.__demo.hands.some((h) => h.longCount === 1) && window.__demo.hands.some((h) => h.longCount >= 4)', { timeout: 20000 });
} catch {
  fingerGeometry = false;
}
await sleep(1000);
await handRun.p.screenshot({ path: 'test/shots/71-console-camera.png' });
const handInfo = await handRun.p.evaluate(() => ({
  mode: window.__demo.state.mode,
  hands: window.__demo.hands.length,
  faces: window.__demo.faces.length,
  worker: window.__demo.worker,
  perf: document.getElementById('perfBackend').textContent,
  camOpacity: getComputedStyle(document.getElementById('cam')).opacity,
  videoToggle: !!document.getElementById('videoToggle'),
  fingers: window.__demo.hands.map((h) => ({ gesture: h.gesture, fingerCount: h.fingerCount, longCount: h.longCount, states: h.fingerStates })),
}));
await handRun.p.close();

// 面部模式：只有 face 模型，隐藏摄像头底图
const faceRun = await open('face');
await faceRun.p.waitForFunction('window.__demo.faces.length > 0', { timeout: 60000 });
await sleep(1000);
await faceRun.p.screenshot({ path: 'test/shots/73-console-face-camera.png' });
const faceInfo = await faceRun.p.evaluate(() => ({
  mode: window.__demo.state.mode,
  faces: window.__demo.faces.length,
  hands: window.__demo.hands.length,
  worker: window.__demo.worker,
  camOpacity: getComputedStyle(document.getElementById('cam')).opacity,
}));
await faceRun.p.close();

console.log(JSON.stringify({ fingerGeometry, handInfo, faceInfo, errors: [...handRun.errors, ...faceRun.errors] }, null, 1));
await browser.close();
assert.equal(fingerGeometry, true);
