import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/fusion.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1440, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.startsWith('INFO:')) errors.push(t); });
await page.goto(BASE + '/?autostart=1&bridge=0&mode=face', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.faces.length > 0', { timeout: 60000 });
await page.evaluate(() => document.getElementById('bridgeToggle').click());
let connected = false;
try { await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 6000 }); connected = true; } catch {}
await page.evaluate(() => document.getElementById('vmcToggle').click());
await sleep(2500);
const state = await page.evaluate(() => ({
  bridge: window.__demo.bridge,
  bridgeStatus: document.getElementById('bridgeStatus').textContent,
  vmcChecked: document.getElementById('vmcToggle').checked,
  faces: window.__demo.faces.length,
}));
console.log(JSON.stringify({ connected, state, errors }, null, 1));
await browser.close();
