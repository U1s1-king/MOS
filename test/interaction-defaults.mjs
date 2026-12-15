import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1500, height: 950 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

// 不启动摄像头；bridgeDry=1 验证鼠标消息但不真的移动系统鼠标
await page.goto(BASE + '/?bridgeDry=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
await sleep(500);

const initial = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  order: Array.from(document.querySelectorAll('#gesturePresets button')).map(b => b.dataset.preset),
  headSwipe: window.__demo.state.headSwipe,
  headChecked: document.getElementById('headSwipeToggle').checked,
  legend: document.getElementById('gestureLegend').textContent,
  page: window.__demo.page,
}));
assert.equal(initial.preset, 'mouse', '默认应为空气鼠标');
assert.equal(initial.active, 'mouse');
assert.equal(initial.order[0], 'mouse');
assert.equal(initial.order.length, 6);
assert.equal(initial.headSwipe, false, '头部翻页默认关闭');
assert.equal(initial.headChecked, false);
assert.match(initial.legend, /空气鼠标|系统鼠标/);

await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  const mk = (kind, pinch, x) => {
    const states = kind === 'point'
      ? { index: true, middle: false, ring: false, pinky: false, thumb: false }
      : kind === 'pinch'
        ? { index: false, middle: false, ring: false, pinky: true, thumb: false }
        : { index: false, middle: false, ring: false, pinky: false, thumb: false };
    return {
      key: 'Right0', source: 'mediapipe', handedness: 'Right', gesture: kind === 'point' ? 'Pointing_Up' : 'None', gestureScore: 0.9,
      landmarks: Array.from({ length: 21 }, (_, i) => ({ x: i === 8 ? x : 0.5, y: 0.5, z: 0 })),
      palm: { x, y: 0.5 }, vel: { x: 0, y: 0 }, pinch, openness: 0.5,
      fingerCount: states.index ? 1 : 0, longCount: states.index ? 1 : 0, fingerStates: states,
    };
  };
  window.__mk = mk;
  window.__h = (kind, pinch, x) => { window.__demo.hands = [mk(kind, pinch, x)]; window.__demo.testControls(performance.now()); };
  window.__events = [];
  window.addEventListener('mocap:switch', e => window.__events.push({ i: e.detail.index, source: e.detail.source }));
});
const mouseActions = () => page.evaluate(() => window.__demo.bridge.mouse.map(m => m.action));
const bridgeActions = () => page.evaluate(() => window.__demo.bridge.actions.map(a => a.action));
async function headTurn(dir) {
  await page.evaluate((d) => {
    window.__demo.hands = [];
    const n = performance.now();
    window.__demo.testHead(n, 0);
    window.__demo.testHead(n + 10, d * 0.5);
  }, dir);
  await sleep(220);
  await page.evaluate((d) => window.__demo.testHead(performance.now(), d * 0.5), dir);
  await sleep(450);
}

// 1) 默认空气鼠标：食指水平挥动只移动鼠标，不翻页，也不发方向键
await page.evaluate(() => window.__h('point', 0.9, 0.72));
await sleep(120);
await page.evaluate(() => window.__h('point', 0.9, 0.28));
await sleep(350);
let pageNow = await page.evaluate(() => window.__demo.page);
assert.equal(pageNow, 0, '空气鼠标模式下手指移动不应翻页');
assert.ok((await mouseActions()).includes('move'), '空气鼠标模式应发送系统鼠标移动');
assert.ok(!(await bridgeActions()).some(a => ['next', 'prev', 'ctrlTab', 'appNext'].includes(a)));

// 2) 默认空气鼠标：捏合点击发送 down/up，不改页面
await page.evaluate(() => window.__h('point', 0.9, 0.5));
await sleep(160);
await page.evaluate(() => window.__h('pinch', 0.1, 0.5));
await sleep(160);
await page.evaluate(() => window.__h('point', 0.9, 0.5));
await sleep(300);
assert.ok((await mouseActions()).includes('down'), '默认模式捏合应按下左键');
assert.ok((await mouseActions()).includes('up'), '默认模式松手应释放左键');
assert.equal(await page.evaluate(() => window.__demo.page), 0);

// 3) 默认头部翻页关闭：即使做头部动作也不翻页
const actionsBeforeHead = (await bridgeActions()).length;
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '默认头部不应翻页');
assert.equal((await bridgeActions()).length, actionsBeforeHead);
await page.evaluate(() => window.__demo.hands = []);

// 4) 切到标准预设：头部仍默认不翻页
await page.evaluate(() => window.__demo.setGesturePreset('standard'));
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.state.headSwipe), false);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '标准预设下头部默认也不翻页');

// 5) 打开“头部翻页”后才翻页；关闭后不再翻页
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);
const headOn = await page.evaluate(() => ({ on: window.__demo.state.headSwipe, saved: localStorage.getItem('mocap.headSwipe'), checked: document.getElementById('headSwipeToggle').checked }));
assert.deepEqual(headOn, { on: true, saved: '1', checked: true });
await sleep(650);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 1, '打开头部翻页后右扭应翻页');
assert.ok((await bridgeActions()).includes('next'));
await sleep(700);
await headTurn(-1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '打开头部翻页后左扭应回上一页');
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(250);
await sleep(650);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '关闭头部翻页后不应再翻页');

// 6) 空气鼠标模式下即使打开头部翻页，也不应切页（鼠标模式只做指针）
await page.evaluate(() => window.__demo.setGesturePreset('mouse'));
await sleep(250);
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);
assert.equal(await page.evaluate(() => window.__demo.state.headSwipe), true);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '空气鼠标模式不应响应头部翻页');

// 7) 旧版本持久化的“标准”不能覆盖新的空气鼠标默认
await page.evaluate(() => {
  localStorage.removeItem('mocap.gesturePreset2');
  localStorage.removeItem('mocap.headSwipe');
  localStorage.setItem('mocap.gesturePreset', 'standard');
});
const page2 = await browser.newPage();
await page2.goto(BASE + '/?bridgeDry=1', { waitUntil: 'domcontentloaded' });
await page2.waitForFunction('window.__ready === true');
await sleep(400);
const migrated = await page2.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  headSwipe: window.__demo.state.headSwipe,
  saved: localStorage.getItem('mocap.gesturePreset2'),
}));
assert.equal(migrated.preset, 'mouse', '旧 localStorage 标准值应被忽略，默认回到空气鼠标');
assert.equal(migrated.active, 'mouse');
assert.equal(migrated.headSwipe, false);
assert.equal(migrated.saved, null);
await page2.close();

console.log(JSON.stringify({ initial, pages: { final: 0 }, headOn, migrated, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
