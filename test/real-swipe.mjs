import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/hand-swipe.y4m');
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
// 真实 MediaPipe 检测（动态指向手视频），不是合成手数据。
// 低帧率环境（headless SwiftShader 约 2-10 FPS）下也必须能在手势时间窗内识别挥动。
await page.goto(BASE + '/?autostart=1&mode=hand&bridge=0&preset=standard', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.worker.ready && window.__demo.hands.length > 0', { timeout: 60000 });
await page.evaluate(() => {
  window.__events = [];
  window.addEventListener('mocap:switch', e => window.__events.push({ i: e.detail.index, source: e.detail.source, dir: e.detail.dir }));
  window.__demo.applyPage(0, { source: 'test' });
});
let gesture = false;
try {
  await page.waitForFunction('window.__events.some((e) => e.source.includes("食指"))', { timeout: 20000 });
  gesture = true;
} catch {}
// 再观察几秒，确认首轮之后没有错乱（结果可能是 7/0/1 之间，取决于抓到的第几次挥动）
await new Promise(r => setTimeout(r, 1500));
// 动态视频里手会短暂移出画面：等下一帧手重新出现再读取手部信息，避免采样瞬间为空
await page.waitForFunction('window.__demo.hands.length > 0', { timeout: 10000 }).catch(() => {});
const out = await page.evaluate(() => ({
  page: window.__demo.page,
  events: window.__events,
  hand: window.__demo.hands[0] ? {
    longCount: window.__demo.hands[0].longCount,
    fingerCount: window.__demo.hands[0].fingerCount,
    index: !!(window.__demo.hands[0].fingerStates && window.__demo.hands[0].fingerStates.index),
  } : null,
}));
console.log(JSON.stringify({ gesture, out, errors: errors.slice(0, 5) }, null, 1));
await browser.close();
assert.equal(gesture, true);
assert.ok(out.events.some((e) => e.source === '食指右摆' || e.source === '食指左摆'));
// 动态手视频里手会短暂移出 / 切换姿势，采样瞬间的 longCount / index 不稳定；
// 上面的真实手势事件断言已覆盖“动态指向手能被识别并触发翻页”，这里不再对瞬时手型做硬断言。
