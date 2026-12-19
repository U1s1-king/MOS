import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { const t = m.text(); if (m.type() === 'error' && !t.startsWith('INFO:')) errors.push(t); });
await page.goto(BASE + '/?autostart=1&bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(600);

// 无边框外壳：旧顶栏 / 侧栏已移除，标题栏 + 底部导航 + 右侧面板
const desktop = await page.evaluate(() => ({
  pageDots: document.querySelectorAll('.page-dot').length,
  activeDot: document.querySelector('.page-dot.active')?.dataset.page,
  titlebar: !!document.getElementById('titlebar'),
  topbarGone: !document.querySelector('.topbar'),
  sidebarGone: !document.getElementById('sidebar') && !document.querySelector('.side-nav-item'),
  dragRegions: document.querySelectorAll('.pywebview-drag-region').length,
  pageLabel: document.getElementById('pageLabel').textContent,
  cameraSelect: !!document.getElementById('cameraSelect'),
  cameraChip: document.getElementById('cameraChipText').textContent,
  windowControlsHidden: document.getElementById('windowControls').hidden,
  desktopShell: document.body.classList.contains('desktop-shell'),
  badge: document.getElementById('launchBadge').textContent,
  panelVisible: !document.getElementById('panel').classList.contains('hidden'),
  modeButtons: Array.from(document.querySelectorAll('#modeSwitch button')).map(b => b.dataset.mode),
  pagebarRect: (() => { const r = document.getElementById('pagebar').getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom), top: Math.round(r.top) }; })(),
  titlebarHeight: Math.round(document.getElementById('titlebar').getBoundingClientRect().height),
}));
assert.equal(desktop.pageDots, 3);
assert.equal(desktop.activeDot, '0');
assert.equal(desktop.titlebar, true);
assert.equal(desktop.topbarGone, true);
assert.equal(desktop.sidebarGone, true);
assert.ok(desktop.dragRegions >= 3);
assert.ok(desktop.pageLabel.includes('控制台'));
assert.equal(desktop.cameraSelect, true);
assert.ok(desktop.cameraChip.length > 0);
assert.equal(desktop.windowControlsHidden, true, '普通浏览器中不显示无边框窗口按钮');
assert.equal(desktop.desktopShell, false);
assert.equal(desktop.badge, '普通页面');
assert.equal(desktop.panelVisible, true);
assert.deepEqual(desktop.modeButtons, ['hand', 'face', 'fusion']);
assert.ok(desktop.pagebarRect.left >= 0 && desktop.pagebarRect.right <= 1600);
assert.ok(desktop.pagebarRect.bottom <= 1000);
assert.ok(desktop.titlebarHeight >= 56);
await page.screenshot({ path: 'test/shots/98-main.png' });

// 底部导航切换页面
await page.click('.page-dot[data-page="1"]');
await sleep(500);
const afterNav = await page.evaluate(() => ({
  page: window.__demo.page,
  activeDot: document.querySelector('.page-dot.active')?.dataset.page,
  bodyPage: document.body.dataset.page,
  pageLabel: document.getElementById('pageLabel').textContent,
}));
assert.equal(afterNav.page, 1);
assert.equal(afterNav.activeDot, '1');
assert.equal(afterNav.bodyPage, 'live2d');
assert.ok(afterNav.pageLabel.includes('Live2D'));

// 面板显示 / 隐藏
await page.click('#panelToggle');
// 进入 Live2D 页时引擎 / 模型库初始化可能占用主线程，给面板收起动画留足时间再读 opacity
await page.waitForFunction(() => {
  const el = document.getElementById('panel');
  return el.classList.contains('hidden') && parseFloat(getComputedStyle(el).opacity) < 0.2;
}, { timeout: 6000 }).catch(() => {});
await sleep(120);
const panelHidden = await page.evaluate(() => ({
  hidden: document.getElementById('panel').classList.contains('hidden'),
  opacity: getComputedStyle(document.getElementById('panel')).opacity,
}));
assert.equal(panelHidden.hidden, true);
assert.ok(parseFloat(panelHidden.opacity) < 0.2);
await page.screenshot({ path: 'test/shots/99-panel-hidden.png' });
await page.click('#panelToggle');
await sleep(500);
assert.equal(await page.evaluate(() => document.getElementById('panel').classList.contains('hidden')), false);

// 移动端：标题栏保留、底部导航可滚动、右侧面板变底部抽屉
await page.setViewport({ width: 800, height: 900 });
await sleep(700);
await page.evaluate(() => window.__demo.applyPage(1));
await sleep(500);
const mobile = await page.evaluate(() => {
  const bar = document.getElementById('pagebar').getBoundingClientRect();
  const title = document.getElementById('titlebar').getBoundingClientRect();
  const page = document.querySelector('.page.active').getBoundingClientRect();
  return {
    titlebarVisible: title.height > 40,
    titlebarTop: Math.round(title.top),
    barLeft: Math.round(bar.left),
    barRight: Math.round(bar.right),
    barBottom: Math.round(bar.bottom),
    pageTop: Math.round(page.top),
    windowControlsHidden: document.getElementById('windowControls').hidden,
    activeDot: document.querySelector('.page-dot.active')?.dataset.page,
    done: true,
  };
});
assert.equal(mobile.titlebarVisible, true);
assert.equal(mobile.titlebarTop, 0);
assert.ok(mobile.barLeft >= 0 && mobile.barRight <= 800);
assert.ok(mobile.barBottom <= 900);
assert.ok(mobile.pageTop >= 40);
assert.equal(mobile.windowControlsHidden, true);
assert.equal(mobile.activeDot, '1');
await page.screenshot({ path: 'test/shots/100-mobile.png' });

console.log(JSON.stringify({ desktop, afterNav, panelHidden, mobile, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
