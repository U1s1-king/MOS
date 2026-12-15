import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/twofaces.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
await page.goto(BASE + '/?autostart=1&bridge=0&mode=face', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
let detected = false;
try { await page.waitForFunction('window.__demo.faces.length >= 2', { timeout: 90000 }); detected = true; } catch {}
await sleep(1500);
await page.screenshot({ path: 'test/shots/75-twofaces.png' });
const out = await page.evaluate(() => ({
  faces: window.__demo.faces.length,
  count: document.getElementById('faceCount').textContent,
  perf: document.getElementById('perfBackend').textContent,
  worker: window.__demo.worker.ready,
}));
console.log(JSON.stringify({ detected, out, errors }, null, 1));
await browser.close();
