import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
// 不带 bridge=0：默认应启用并自动连接到本地桥
await page.goto(BASE + '/?autostart=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
let connected = false;
try {
  await page.waitForFunction('window.__demo.bridge.enabled === true && window.__demo.bridge.connected === true', { timeout: 8000 });
  connected = true;
} catch {}
const state = await page.evaluate(() => window.__demo.bridge);
const status = await page.evaluate(() => document.getElementById('bridgeStatus').textContent);
console.log(JSON.stringify({ connected, state, status, errors }, null, 1));
await browser.close();
assert.equal(state.enabled, true);
assert.equal(state.connected, true);
assert.ok(connected);
