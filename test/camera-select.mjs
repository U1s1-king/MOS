import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${path.resolve('test/assets/hand2.y4m')}`],
  defaultViewport: { width: 1500, height: 950 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
await page.goto(BASE + '/?bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(700);

// 初始：引导层 + 摄像头请求入口（不自动开摄像头）
const initial = await page.evaluate(() => ({
  onboard: !document.getElementById('onboard').classList.contains('hidden'),
  cam: !!document.getElementById('cam').srcObject,
  refresh: !!document.getElementById('onboardCameraRefresh') && !!document.getElementById('cameraRefresh'),
  chip: document.getElementById('cameraChipText').textContent,
  selectOptions: document.querySelectorAll('#onboardCameraSelect option').length,
  windowControlsHidden: document.getElementById('windowControls').hidden,
}));
assert.equal(initial.onboard, true);
assert.equal(initial.cam, false);
assert.equal(initial.refresh, true);
assert.ok(initial.chip.length > 0);
assert.equal(initial.windowControlsHidden, true);

// 点击“请求并检测摄像头”：授权 + 枚举 + 填充选择器
await page.click('#onboardCameraRefresh');
await page.waitForFunction("document.getElementById('onboardCameraStatus').textContent.includes('已授权') || document.getElementById('onboardCameraStatus').textContent.includes('已发现')", { timeout: 12000 });
const afterRequest = await page.evaluate(() => ({
  options: Array.from(document.getElementById('onboardCameraSelect').options).map(o => ({ value: o.value, label: o.textContent })),
  status: document.getElementById('onboardCameraStatus').textContent,
  panelStatus: document.getElementById('cameraStatus').textContent,
  chip: document.getElementById('cameraChipText').textContent,
}));
assert.ok(afterRequest.options.length >= 2, '授权后应列出至少一个摄像头');
assert.ok(afterRequest.status.includes('摄像头'));
const deviceOption = afterRequest.options.find((o) => o.value && o.value !== '__remote__');
assert.ok(deviceOption, '应有一个可选的本地摄像头设备');

// 选择摄像头并开启捕捉：使用选中的 deviceId，并持久化
await page.select('#onboardCameraSelect', deviceOption.value);
await sleep(300);
assert.equal(await page.evaluate(() => localStorage.getItem('mocap.cameraId')), deviceOption.value);
await page.click('#startCamera');
await page.waitForFunction('window.__demo.state.camera === true && document.getElementById("cam").videoWidth > 0', { timeout: 30000 });
await sleep(800);
const afterStart = await page.evaluate(() => ({
  onboard: !document.getElementById('onboard').classList.contains('hidden'),
  camW: document.getElementById('cam').videoWidth,
  stateCam: window.__demo.state.camera,
  selected: window.__demo.state.cameraId,
  stored: localStorage.getItem('mocap.cameraId'),
  panelValue: document.getElementById('cameraSelect').value,
  status: document.getElementById('cameraStatus').textContent,
  chip: document.getElementById('cameraChipText').textContent,
}));
assert.equal(afterStart.onboard, false);
assert.ok(afterStart.camW > 0);
assert.equal(afterStart.selected, deviceOption.value);
assert.equal(afterStart.stored, deviceOption.value);
assert.equal(afterStart.panelValue, deviceOption.value);
assert.ok(afterStart.chip.length > 0);
await page.screenshot({ path: 'test/shots/103-camera.png' });

// 捕捉中点击“请求 / 刷新”不应打断当前流
await page.click('#cameraRefresh');
await sleep(600);
const afterRefresh = await page.evaluate(() => ({ cam: !!document.getElementById('cam').srcObject, status: document.getElementById('cameraStatus').textContent }));
assert.equal(afterRefresh.cam, true);
assert.ok(afterRefresh.status.includes('已授权') || afterRefresh.status.includes('摄像头'));

// 切换回“默认摄像头”会重新取流，失败时应能恢复
await page.select('#cameraSelect', '');
await sleep(1400);
const afterSwitch = await page.evaluate(() => ({
  cam: !!document.getElementById('cam').srcObject,
  camW: document.getElementById('cam').videoWidth,
  selected: window.__demo.state.cameraId,
  stored: localStorage.getItem('mocap.cameraId'),
}));
assert.equal(afterSwitch.cam, true);
assert.ok(afterSwitch.camW > 0);
assert.equal(afterSwitch.selected, deviceOption.value, '默认摄像头应回填实际设备 ID');
assert.equal(afterSwitch.stored, deviceOption.value);

console.log(JSON.stringify({ initial, afterRequest, afterStart, afterRefresh, afterSwitch, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
