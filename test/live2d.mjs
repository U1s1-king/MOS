import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
fs.mkdirSync('test/shots', { recursive: true });
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !t.startsWith('INFO:') && !t.includes('OpenGL')) errors.push(t); });
await page.goto(BASE + '/?autostart=1&bridge=0&page=1&live2d=demo3', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
let loaded3 = false;
try { await page.waitForFunction('window.__demo.live2d.loaded === true', { timeout: 60000 }); loaded3 = true; } catch {}
await sleep(2500);
await page.screenshot({ path: 'test/shots/90-live2d-moc3.png' });
const s3 = await page.evaluate(() => ({ page: window.__demo.page, loaded: window.__demo.live2d.loaded, status: document.getElementById('live2dStatus').textContent, exprs: document.querySelectorAll('#live2dExprs .btn').length, kind: window.__demo.live2d.instance?.kind }));
// 切换到 moc2 示例
await page.evaluate(() => window.__demo.loadLive2DDemo('moc2'));
let loaded2 = false;
try { await page.waitForFunction(() => window.__demo.live2d.instance?.kind === 2, { timeout: 60000 }); loaded2 = true; } catch {}
await sleep(3000);
await page.screenshot({ path: 'test/shots/91-live2d-moc2.png' });
const s2 = await page.evaluate(() => ({ loaded: window.__demo.live2d.loaded, status: document.getElementById('live2dStatus').textContent, exprs: document.querySelectorAll('#live2dExprs .btn').length, kind: window.__demo.live2d.instance?.kind, model: window.__demo.live2d.instance?.modelName }));
console.log(JSON.stringify({ loaded3, s3, loaded2, s2, errors: errors.slice(0, 12) }, null, 1));
await browser.close();
