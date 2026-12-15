import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1440, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.startsWith('INFO:') && !t.includes('WebSocket connection')) errors.push(t); });
await page.goto(BASE + '/?autostart=1&bridge=0&preset=standard', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(500);
await page.evaluate(() => {
  window.__events = [];
  window.addEventListener('mocap:switch', e => window.__events.push({ i: e.detail.index, source: e.detail.source, dir: e.detail.dir }));
  window.__demo.state.mode = 'hand';
  window.__demo.state.demo = false;
  window.__mkHand = (x, fc, thumb = false) => ({
    key: 'test', source: 'mediapipe', handedness: 'Right', gesture: 'None', gestureScore: 0,
    landmarks: Array.from({ length: 21 }, (_, i) => ({ x: i === 8 ? x : 0.5, y: 0.5, z: 0 })),
    palm: { x, y: 0.5 }, vel: { x: 0, y: 0 }, pinch: 0.5, openness: 1,
    fingerCount: fc + (thumb ? 1 : 0),
    fingerStates: { index: fc >= 1, middle: fc >= 2, ring: fc >= 3, pinky: fc >= 4, thumb },
  });
});

// 1 指 -> 本应用翻页（并尝试发方向键）；2 指 -> 浏览器标签页；3 指 -> 切换程序
async function flick(fc, thumb = false) {
  await page.evaluate(({ n, thumb }) => { window.__demo.hands = [window.__mkHand(0.72, n, thumb)]; window.__demo.testControls(performance.now()); }, { n: fc, thumb });
  await sleep(110);
  await page.evaluate(({ n, thumb }) => { window.__demo.hands = [window.__mkHand(0.28, n, thumb)]; window.__demo.testControls(performance.now()); }, { n: fc, thumb });
  await sleep(180);
}

const startPage = await page.evaluate(() => window.__demo.page);
await flick(1);
const afterOne = await page.evaluate(() => ({ page: window.__demo.page, src: document.getElementById('toastSource').textContent, events: window.__events.slice(-1) }));
await sleep(750);
await flick(2);
const afterTwo = await page.evaluate(() => ({
  page: window.__demo.page,
  mode: window.__demo.state.mode,
  toast: document.getElementById('toastName').textContent,
  toastIndex: document.getElementById('toastIndex').textContent,
  src: document.getElementById('toastSource').textContent,
  events: window.__events.slice(-1),
}));
await sleep(750);
await flick(3);
const afterThree = await page.evaluate(() => ({
  page: window.__demo.page,
  mode: window.__demo.state.mode,
  toast: document.getElementById('toastName').textContent,
  toastIndex: document.getElementById('toastIndex').textContent,
  src: document.getElementById('toastSource').textContent,
  events: window.__events.slice(-1),
}));
const gestureActions = await page.evaluate(() => window.__demo.bridge.actions.map((a) => ({ action: a.action, sent: a.sent })));

// 4 指伸直但拇指没伸开：不是张开手掌，不应翻页（避免三指小指抖动误触）
const pageBeforePalmTest = await page.evaluate(() => window.__demo.page);
await sleep(800);
await flick(4, false);
await sleep(250);
const afterFourNoThumb = await page.evaluate(() => ({ page: window.__demo.page }));
// 拇指 + 四指全部张开 = 手掌翻页
await sleep(800);
await flick(5, true);
await sleep(250);
const afterPalm = await page.evaluate(() => ({ page: window.__demo.page, src: document.getElementById('toastSource').textContent }));

// 本地桥连接测试（只发一个无副作用的未知动作，不实际按键）
await page.evaluate(() => window.__demo.setBridgeEnabled(true));
let bridgeConnected = false;
try { await page.waitForFunction(() => window.__demo.bridge.connected === true, { timeout: 5000 }); bridgeConnected = true; } catch {}
const noopSent = await page.evaluate(() => window.__demo.bridgeSend('noop'));
await page.evaluate(() => window.__demo.setBridgeEnabled(false));

const ui = await page.evaluate(() => ({
  count: document.querySelectorAll('.page-dot').length,
  live2d: !!document.querySelector('.page-live2d'),
  particles: !!document.querySelector('.page-particles'),
  particlesPage: !!document.getElementById('particleRoot'),
  removedPagesGone: !document.querySelector('.page-slide, .page-face, .page-multi, .page-avatar, .page-offline, .page-oss'),
  modes: Array.from(document.querySelectorAll('#modeSwitch button')).map(b => b.dataset.mode),
  videoToggle: !!document.getElementById('videoToggle'),
  swipes: document.querySelectorAll('#pageDots .page-dot').length,
}));

console.log(JSON.stringify({ startPage, afterOne, afterTwo, afterThree, afterFourNoThumb, afterPalm, gestureActions, bridgeConnected, noopSent, ui, errors }, null, 1));
await browser.close();
assert.equal(afterOne.page, startPage + 1);
assert.equal(afterTwo.page, afterOne.page);
assert.equal(afterThree.page, afterOne.page);
assert.equal(afterTwo.toastIndex, '切换标签页');
assert.equal(afterThree.toastIndex, '切换程序');
assert.equal(afterTwo.toast, '本地桥未连接');
assert.equal(afterThree.toast, '本地桥未连接');
assert.equal(afterFourNoThumb.page, pageBeforePalmTest, '四指无拇指不应触发手掌翻页');
assert.equal(afterPalm.page, pageBeforePalmTest + 1, '拇指+四指张开应触发手掌翻页');
assert.ok(afterPalm.src.includes('手掌右滑'));
assert.ok(gestureActions.some((a) => a.action === 'ctrlTab'));
assert.ok(gestureActions.some((a) => a.action === 'appNext'));
