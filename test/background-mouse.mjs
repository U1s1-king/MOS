import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/hand2.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

// 空气鼠标预设（显式选择；默认预设已改为应用内指向）；bridgeDry 只记录鼠标消息，不真实移动系统鼠标
await page.goto(BASE + '/?autostart=1&mode=hand&bridgeDry=1&preset=mouse', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.worker.ready === true', { timeout: 60000 });
await page.waitForFunction('window.__demo.detect.trackActive === true', { timeout: 20000 });
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
await page.waitForFunction('window.__demo.detect.resultCount >= 2', { timeout: 60000 });
await sleep(600);
const before = await page.evaluate(() => ({
  visibility: document.visibilityState,
  resultCount: window.__demo.detect.resultCount,
  trackActive: window.__demo.detect.trackActive,
  mouseMoves: window.__demo.bridge.mouse.filter((m) => m.action === 'move').length,
  page: window.__demo.page,
  preset: window.__demo.state.gesturePreset,
}));
assert.equal(before.visibility, 'visible');
assert.equal(before.trackActive, true);
assert.equal(before.preset, 'mouse');

// 切到另一个标签页：页面进入 hidden，rAF 停止；轨道泵应继续检测并发送鼠标移动
const other = await browser.newPage();
await other.goto('about:blank');
await other.bringToFront();
await sleep(2500);
const hidden1 = await page.evaluate(() => ({
  visibility: document.visibilityState,
  resultCount: window.__demo.detect.resultCount,
  mouseMoves: window.__demo.bridge.mouse.filter((m) => m.action === 'move').length,
  status: document.getElementById('statusText').textContent,
}));
assert.equal(hidden1.visibility, 'hidden', '切到其他标签页后页面应进入 hidden');
await sleep(8000);
const hidden2 = await page.evaluate(() => ({
  visibility: document.visibilityState,
  resultCount: window.__demo.detect.resultCount,
  trackActive: window.__demo.detect.trackActive,
  mouseMoves: window.__demo.bridge.mouse.filter((m) => m.action === 'move').length,
  status: document.getElementById('statusText').textContent,
  page: window.__demo.page,
}));
assert.equal(hidden2.visibility, 'hidden');
assert.equal(hidden2.trackActive, true, 'hidden 时轨道泵应继续运行');
assert.ok(hidden2.resultCount > before.resultCount + 2, 'hidden 时检测结果应继续增加');
assert.ok(hidden2.mouseMoves > before.mouseMoves, 'hidden 时空气鼠标应继续发送 move');
assert.equal(hidden2.page, 0, '默认空气鼠标不应切页');
assert.ok(!hidden2.status.includes('检测已暂停'), '轨道泵运行时不应提示检测已暂停');
assert.ok(hidden2.status.includes('后台') || hidden2.status.includes('空气鼠标'), '后台状态应提示仍可控制鼠标');

// 恢复标签页后继续正常工作
await page.bringToFront();
await sleep(1800);
const back = await page.evaluate(() => ({ visibility: document.visibilityState, resultCount: window.__demo.detect.resultCount, trackActive: window.__demo.detect.trackActive }));
assert.equal(back.visibility, 'visible');
assert.equal(back.trackActive, true);

console.log(JSON.stringify({ before, hidden1, hidden2, back, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
