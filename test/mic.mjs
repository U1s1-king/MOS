import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const FACE = path.resolve('test/assets/face1.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.mkdirSync('test/shots', { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${FACE}`],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.startsWith('INFO:')) errors.push(t); });
const model = 'test/assets/live2d/haru/haru_greeter_t03.model3.json';
await page.goto(BASE + '/?autostart=1&bridge=0&mode=face&page=1&model=' + encodeURIComponent(model), { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 });
await page.evaluate(() => document.getElementById('micToggle').click());
let enabled = false;
try { await page.waitForFunction('window.__demo.mic.enabled === true', { timeout: 8000 }); enabled = true; } catch {}
let maxLevel = 0;
for (let i = 0; i < 30; i++) {
  await sleep(120);
  const lv = await page.evaluate(() => window.__demo.mic.level);
  if (lv > maxLevel) maxLevel = lv;
}
const out = await page.evaluate(() => ({
  status: document.getElementById('micStatus').textContent,
  mic: window.__demo.mic,
  mouthOpen: window.__demo.live2d.instance?.mappingDebug?.values?.mouthOpen,
  toggle: document.getElementById('micToggle').checked,
}));
await page.evaluate(() => document.getElementById('micToggle').click());
await sleep(300);
const off = await page.evaluate(() => ({ status: document.getElementById('micStatus').textContent, mic: window.__demo.mic, toggle: document.getElementById('micToggle').checked }));
console.log(JSON.stringify({ enabled, maxLevel, out, off, errors: errors.slice(0, 6) }, null, 1));
await browser.close();
