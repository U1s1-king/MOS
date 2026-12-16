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
const requests = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
page.on('request', r => { const u = r.url(); if (u.includes('particles.')) requests.push(u.split('/').pop()); });

await page.goto(BASE + '/?autostart=1&bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(500);

// 1) 初始不加载粒子模块、不创建 canvas（按需拆开）
const initial = await page.evaluate(() => ({
  page: window.__demo.page,
  particles: window.__demo.particles,
  canvas: !!document.querySelector('.mos-particles-canvas'),
  rootChildren: document.getElementById('particleRoot').childElementCount,
}));
assert.equal(initial.page, 0);
assert.equal(initial.particles.loaded, false);
assert.equal(initial.canvas, false);
assert.equal(initial.rootChildren, 0);
assert.deepEqual(requests, [], '未进入粒子库不应请求粒子模块');

// 2) 进入粒子库：动态 import、挂载 WebGL、9 种效果
await page.click('.page-dot[data-page="2"]');
await page.waitForFunction('window.__demo.particles.loaded === true', { timeout: 20000 });
await page.waitForFunction('window.__demo.particles.state && window.__demo.particles.state.fallback === false', { timeout: 20000 });
await page.waitForFunction('window.__demo.particles.state.particleCount > 0', { timeout: 15000 });
await page.waitForFunction('window.__demo.particles.state.fps > 0', { timeout: 15000 });
await sleep(700);
const mounted = await page.evaluate(() => ({
  page: window.__demo.page,
  particles: window.__demo.particles,
  canvas: !!document.querySelector('.mos-particles-canvas'),
  canvases: document.querySelectorAll('canvas').length,
  chips: Array.from(document.querySelectorAll('.mos-particles-chip')).map(b => b.dataset.effect),
  title: document.querySelector('.mos-particles-title')?.textContent,
  rootChildren: document.getElementById('particleRoot').childElementCount,
  inDom: !!document.querySelector('.mos-particles'),
}));
assert.equal(mounted.page, 2);
assert.equal(mounted.particles.loaded, true);
assert.equal(mounted.particles.state.effect, 'sakura');
assert.equal(mounted.particles.state.fallback, false, 'WebGL 应正常初始化');
assert.deepEqual(mounted.chips, ['sakura', 'galaxy', 'aurora', 'fireworks', 'embers', 'bubbles', 'snow', 'fireflies', 'confetti']);
assert.equal(mounted.canvas, true);
assert.ok(mounted.canvases >= 2, 'Live2D 画布 + 粒子画布都应存在');
assert.equal(mounted.title, '樱花');
assert.ok(requests.includes('particles.js') && requests.includes('particles.css'), '进入页面才加载模块与样式');
await page.screenshot({ path: 'test/shots/105-particles-sakura.png' });

// 3) 逐个切换效果：每个效果都应在 headless WebGL 下正常渲染
for (const id of ['galaxy', 'aurora', 'fireworks', 'embers', 'bubbles', 'snow', 'fireflies', 'confetti']) {
  await page.evaluate((eid) => document.querySelector(`.mos-particles-chip[data-effect="${eid}"]`).click(), id);
  await page.waitForFunction((eid) => window.__demo.particles.state.effect === eid && window.__demo.particles.state.fallback === false, { timeout: 10000 }, id);
  await page.waitForFunction('window.__demo.particles.state.particleCount > 0', { timeout: 10000 });
  await sleep(350);
}
const afterEffects = await page.evaluate(() => ({ state: window.__demo.particles.state, title: document.querySelector('.mos-particles-title')?.textContent }));
assert.equal(afterEffects.state.effect, 'confetti');
assert.equal(afterEffects.state.fallback, false);
assert.ok(afterEffects.state.particleCount > 0);
await page.screenshot({ path: 'test/shots/106-particles-bubbles.png' });

// 4) 密度 / 暂停 / 继续
await page.evaluate(() => { window.__demo.particles.state; document.querySelector('.mos-particles-chip[data-effect="fireworks"]').click(); });
await sleep(350);
await page.evaluate(() => document.querySelector('.mos-particles-seg [data-density="low"]').click());
await sleep(400);
const low = await page.evaluate(() => window.__demo.particles.state);
await page.evaluate(() => document.querySelector('.mos-particles-seg [data-density="high"]').click());
await sleep(500);
const high = await page.evaluate(() => window.__demo.particles.state);
assert.equal(low.density, 'low');
assert.equal(high.density, 'high');
assert.ok(high.particleCount >= low.particleCount, '高密度粒子数应不低于低密度');
await page.screenshot({ path: 'test/shots/107-particles-fireworks.png' });
await page.evaluate(() => document.querySelector('.mos-particles-pause').click());
await sleep(400);
const paused = await page.evaluate(() => window.__demo.particles.state);
assert.equal(paused.paused, true);
await page.evaluate(() => document.querySelector('.mos-particles-pause').click());
await sleep(400);
assert.equal(await page.evaluate(() => window.__demo.particles.state.paused), false);

// 5) 离开页面：模块 destroy、DOM / WebGL 资源释放；再次进入可重新挂载
await page.evaluate(() => window.__demo.applyPage(0, { source: 'test' }));
await sleep(600);
const left = await page.evaluate(() => ({
  page: window.__demo.page,
  particles: window.__demo.particles,
  canvases: document.querySelectorAll('.mos-particles-canvas').length,
  moduleDom: document.querySelectorAll('.mos-particles').length,
  rootChildren: document.getElementById('particleRoot').childElementCount,
}));
assert.equal(left.page, 0);
assert.equal(left.particles.loaded, false);
assert.equal(left.particles.state, null);
assert.equal(left.canvases, 0);
assert.equal(left.moduleDom, 0);
assert.equal(left.rootChildren, 0);
const reqCountAfterLeave = requests.length;
assert.ok(reqCountAfterLeave >= 2);

await page.evaluate(() => window.__demo.applyPage(2, { source: 'test' }));
await page.waitForFunction('window.__demo.particles.loaded === true && window.__demo.particles.state && window.__demo.particles.state.fallback === false', { timeout: 20000 });
await page.waitForFunction('window.__demo.particles.state.particleCount > 0', { timeout: 15000 });
await page.evaluate(() => window.__demo.applyPage(0, { source: 'test' }));
await sleep(600);
assert.equal(await page.evaluate(() => window.__demo.particles.loaded), false);

console.log(JSON.stringify({ initial: { loaded: false }, mounted: { effect: mounted.particles.state.effect, particleCount: mounted.particles.state.particleCount, fps: Math.round(mounted.particles.state.fps), chips: mounted.chips }, lowCount: low.particleCount, highCount: high.particleCount, left, requestCount: requests.length, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
