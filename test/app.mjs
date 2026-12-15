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
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
// 不启动摄像头：功能页与键盘 / 侧边栏导航应独立可用
await page.goto(BASE + '/?autostart=1&bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(700);
await page.screenshot({ path: 'test/shots/70-console.png' });
await page.evaluate(() => {
  window.__events = [];
  window.addEventListener('mocap:switch', e => window.__events.push({ i: e.detail.index, source: e.detail.source, dir: e.detail.dir }));
});

// 底部“下一页”按钮
await page.click('#pageNext');
await sleep(400);
const afterNext = await page.evaluate(() => ({ page: window.__demo.page, label: document.getElementById('pageLabel').textContent, events: window.__events.slice(-1) }));

// 底部导航切换功能页
await page.click('.page-dot[data-page="1"]');
await sleep(400);
const afterSidebar = await page.evaluate(() => ({ page: window.__demo.page, active: document.querySelector('.page-dot.active')?.dataset.page, events: window.__events.slice(-1) }));

// 数字键 1 -> 控制台
await page.keyboard.press('1');
await sleep(300);
const afterKey = await page.evaluate(() => ({ page: window.__demo.page, events: window.__events.slice(-1) }));

// 翻到各页面截图（控制台 / Live2D / 粒子库）
const pages = [];
for (const i of [0, 1, 2]) {
  await page.evaluate((k) => window.__demo.applyPage(k, { source: 'test' }), i);
  await sleep(i === 1 ? 1200 : 800);
  await page.evaluate(() => { const el = document.querySelector('.page.active'); if (el) el.scrollTop = 0; });
  await sleep(1200);
  await page.screenshot({ path: `test/shots/7${i + 1}-page-${i}.png` });
  pages.push(await page.evaluate(() => ({ page: window.__demo.page, id: document.body.dataset.page, active: document.querySelector('.page.active')?.dataset.page })));
}
console.log(JSON.stringify({ afterNext, afterSidebar, afterKey, pages, errors }, null, 1));
await browser.close();
