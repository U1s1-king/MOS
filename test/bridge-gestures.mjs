import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
// bridgeDry=1：验证手势 -> 本地桥的真实 WebSocket 链路，但不向系统注入按键
await page.goto(BASE + '/?autostart=1&bridgeDry=1&preset=standard', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.enabled === true && window.__demo.bridge.connected === true', { timeout: 8000 });
await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__mkHand = (x, fc) => ({
    key: 'test', source: 'mediapipe', handedness: 'Right', gesture: 'None', gestureScore: 0,
    landmarks: Array.from({ length: 21 }, (_, i) => ({ x: i === 8 ? x : 0.5, y: 0.5, z: 0 })),
    palm: { x: 0.5, y: 0.5 }, vel: { x: 0, y: 0 }, pinch: 0.5, openness: 1,
    fingerCount: fc, fingerStates: { index: fc >= 1, middle: fc >= 2, ring: fc >= 3, pinky: fc >= 4, thumb: false },
  });
});
async function flick(fc) {
  await page.evaluate((n) => { window.__demo.hands = [window.__mkHand(0.72, n)]; window.__demo.testControls(performance.now()); }, fc);
  await sleep(110);
  await page.evaluate((n) => { window.__demo.hands = [window.__mkHand(0.28, n)]; window.__demo.testControls(performance.now()); }, fc);
  await sleep(250);
}
const startPage = await page.evaluate(() => window.__demo.page);
await flick(1);
await sleep(600);
const afterPage = await page.evaluate(() => window.__demo.page);
await flick(2);
await sleep(600);
await flick(3);
await sleep(500);
const bridge = await page.evaluate(() => window.__demo.bridge);
console.log(JSON.stringify({ startPage, afterPage, bridge, errors }, null, 1));
await browser.close();
assert.equal(afterPage, startPage + 1);
assert.ok(bridge.actions.some((a) => a.action === 'next' && a.sent && a.dryRun));
assert.ok(bridge.actions.some((a) => a.action === 'ctrlTab' && a.sent && a.dryRun));
assert.ok(bridge.actions.some((a) => a.action === 'appNext' && a.sent && a.dryRun));
assert.ok(bridge.acks.some((a) => a.action === 'next' && a.dryRun));
assert.ok(bridge.acks.some((a) => a.action === 'ctrlTab' && a.dryRun));
assert.ok(bridge.acks.some((a) => a.action === 'appNext' && a.dryRun));
