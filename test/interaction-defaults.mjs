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

// 默认：应用内“指向 + 悬停单击”（不移动系统光标，不依赖本地桥）；bridgeDry=1 仅记录消息
await page.goto(BASE + '/?bridgeDry=1&autostart=1', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await page.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
await sleep(500);

const initial = await page.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  order: Array.from(document.querySelectorAll('#gesturePresets button')).map(b => b.dataset.preset),
  headSwipe: window.__demo.state.headSwipe,
  headChecked: document.getElementById('headSwipeToggle').checked,
  systemPointer: window.__demo.state.systemPointer,
  systemPointerToggle: document.getElementById('systemPointerToggle')?.checked,
  legend: document.getElementById('gestureLegend').textContent,
  ringStatus: document.getElementById('ringStatus').textContent,
  overlay: window.__demo.overlay,
  page: window.__demo.page,
}));
assert.equal(initial.preset, 'pointer', '默认应为应用内指向（不再默认空气鼠标）');
assert.equal(initial.active, 'pointer');
assert.equal(initial.order[0], 'pointer');
assert.equal(initial.order.length, 6);
assert.equal(initial.systemPointer, false, '系统级指向默认关闭');
assert.equal(initial.systemPointerToggle, false);
assert.equal(initial.headSwipe, false, '头部翻页默认关闭');
assert.equal(initial.headChecked, false);
assert.match(initial.legend, /悬停|应用内/);
assert.match(initial.ringStatus, /应用内指向/);
assert.equal(initial.overlay.shouldShow, false, '应用内指向不应显示系统悬浮圆环');
assert.equal(initial.overlay.globalPointer, false);
assert.equal(initial.overlay.pointerMode, 'app');

await page.evaluate(() => {
  window.__demo.state.mode = 'hand';
  window.__pointerHand = (clientX, clientY, pinch) => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const vw = 16, vh = 9;
    const scale = Math.max(W / vw, H / vh);
    const dw = vw * scale, dh = vh * scale;
    const ox = (W - dw) / 2, oy = (H - dh) / 2;
    let sx = clientX / W;
    const sy = clientY / H;
    if (window.__demo.state.mirror) sx = 1 - sx;
    const nx = (sx * W - ox) / dw;
    const ny = (sy * H - oy) / dh;
    const landmark = (x, y) => ({ x, y, z: 0 });
    return {
      key: 'Right0', source: 'mediapipe', handedness: 'Right', gesture: 'Pointing_Up', gestureScore: 0.9,
      landmarks: Array.from({ length: 21 }, (_, i) => (i === 8 ? landmark(nx, ny) : landmark(nx, ny))),
      palm: { x: nx, y: ny }, vel: { x: 0, y: 0 }, pinch, openness: 0.6,
      fingerCount: 1, longCount: 1,
      fingerStates: { index: true, middle: false, ring: false, pinky: false, thumb: pinch < 0.4 },
    };
  };
  window.__targetCenter = (index) => {
    const el = document.querySelector(`.page-dot[data-page="${index}"]`);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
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

// 1) 默认应用内指向：指向底部导航 Live2D 页（1），悬停高亮，捏合点击；全程不移动系统鼠标
const hover = await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.85)];
  window.__demo.testControls(performance.now());
  const el = document.querySelector('.page-dot[data-page="1"]');
  const ov = window.__demo.overlay;
  return {
    hover: el.classList.contains('pointer-hover'),
    cursorVisible: document.getElementById('pointerCursor').classList.contains('visible'),
    cursorHover: document.getElementById('pointerCursor').classList.contains('hover'),
    pointerMode: ov.pointerMode,
    shouldShow: ov.shouldShow,
    mouse: window.__demo.bridge.mouse.length,
  };
});
assert.deepEqual(
  { hover: hover.hover, cursorVisible: hover.cursorVisible, cursorHover: hover.cursorHover },
  { hover: true, cursorVisible: true, cursorHover: true },
);
assert.equal(hover.pointerMode, 'app');
assert.equal(hover.shouldShow, false);
assert.equal(hover.mouse, 0, '应用内指向不应向桥发送系统鼠标移动');
await page.screenshot({ path: 'test/shots/102-pointer.png' });
await sleep(350);
await page.evaluate(() => {
  const t = window.__targetCenter(1);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.15)];
  window.__demo.testControls(performance.now());
});
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.page), 1, '默认指向捏合应点击页面按钮');
assert.equal((await mouseActions()).length, 0, '默认指向不应产生任何系统鼠标动作');
assert.ok(!(await bridgeActions()).some(a => ['next', 'prev', 'ctrlTab', 'appNext', 'appPrev'].includes(a)));

// 2) 悬停约 0.8 秒自动单击（不捏合）
await sleep(600);
const t0 = await page.evaluate(() => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  const now = performance.now();
  window.__demo.testControls(now);
  return now;
});
await page.evaluate((base) => {
  const t = window.__targetCenter(0);
  window.__demo.hands = [window.__pointerHand(t.x, t.y, 0.9)];
  window.__demo.testControls(base + 950);
}, t0);
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '悬停约 0.8 秒应自动单击');
assert.equal((await mouseActions()).length, 0, '悬停单击也应留在应用内，不驱动系统鼠标');

// 3) 切到标准预设：应用内光标隐藏，头部翻页仍默认关闭
await page.evaluate(() => window.__demo.setGesturePreset('standard'));
await sleep(250);
assert.equal(await page.evaluate(() => document.getElementById('pointerCursor').classList.contains('visible')), false);
assert.equal(await page.evaluate(() => window.__demo.state.headSwipe), false);
const actionsBeforeHead = (await bridgeActions()).length;
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '标准预设下头部默认不翻页');
assert.equal((await bridgeActions()).length, actionsBeforeHead);
await page.evaluate(() => window.__demo.hands = []);

// 4) 打开“头部翻页”后才翻页；关闭后不再翻页
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);
const headOn = await page.evaluate(() => ({
  on: window.__demo.state.headSwipe,
  saved: localStorage.getItem('mocap.headSwipe'),
  checked: document.getElementById('headSwipeToggle').checked,
}));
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

// 5) 空气鼠标仍可显式选择：切到“鼠标”后进入系统鼠标逻辑，头部翻页不生效；系统级指向默认仍关
await page.evaluate(() => window.__demo.setGesturePreset('mouse'));
await sleep(300);
assert.equal(await page.evaluate(() => window.__demo.state.gesturePreset), 'mouse');
assert.ok((await page.evaluate(() => document.getElementById('gestureLegend').textContent)).includes('空气鼠标'));
// 空气鼠标下即使打开头部翻页，也不应切页（鼠标预设只做指针）
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);
assert.equal(await page.evaluate(() => window.__demo.state.headSwipe), true);
await headTurn(1);
assert.equal(await page.evaluate(() => window.__demo.page), 0, '空气鼠标模式不应响应头部翻页');
await page.evaluate(() => document.getElementById('headSwipeToggle').click());
await sleep(200);

// 6) 旧版本持久化的“空气鼠标 / 标准”不覆盖新默认“指向”；新 key 独立保存
await page.evaluate(() => {
  localStorage.removeItem('mocap.gesturePreset3');
  localStorage.removeItem('mocap.headSwipe');
  localStorage.setItem('mocap.gesturePreset2', 'mouse');
  localStorage.setItem('mocap.gesturePreset', 'standard');
});
const page2 = await browser.newPage();
await page2.goto(BASE + '/?bridgeDry=1&autostart=1', { waitUntil: 'domcontentloaded' });
await page2.waitForFunction('window.__ready === true');
await sleep(400);
const migrated = await page2.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  active: document.querySelector('#gesturePresets button.active')?.dataset.preset,
  headSwipe: window.__demo.state.headSwipe,
  saved: localStorage.getItem('mocap.gesturePreset3'),
  oldSaved: localStorage.getItem('mocap.gesturePreset2'),
  systemPointer: window.__demo.state.systemPointer,
  pointerMode: window.__demo.overlay.pointerMode,
}));
assert.equal(migrated.preset, 'pointer', '旧 localStorage 的鼠标 / 标准值应被忽略，默认回到应用内指向');
assert.equal(migrated.active, 'pointer');
assert.equal(migrated.headSwipe, false);
assert.equal(migrated.saved, null);
assert.equal(migrated.systemPointer, false);
assert.equal(migrated.pointerMode, 'app');
await page2.close();

// 7) 显式开启系统级指向（测试用 overlay=1 走系统级逻辑）：使用系统鼠标 + 圆环，而不是应用内光标
const page3 = await browser.newPage();
await page3.goto(BASE + '/?bridgeDry=1&autostart=1&overlay=1&systemPointer=1&preset=pointer', { waitUntil: 'domcontentloaded' });
await page3.waitForFunction('window.__ready === true');
await page3.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
await sleep(400);
const sys = await page3.evaluate(() => ({
  preset: window.__demo.state.gesturePreset,
  systemPointer: window.__demo.state.systemPointer,
  checked: document.getElementById('systemPointerToggle')?.checked,
  overlay: window.__demo.overlay,
  ringStatus: document.getElementById('ringStatus').textContent,
}));
assert.equal(sys.preset, 'pointer');
assert.equal(sys.systemPointer, true);
assert.equal(sys.checked, true);
assert.equal(sys.overlay.globalPointer, true);
assert.equal(sys.overlay.pointerMode, 'system');
assert.equal(sys.overlay.shouldShow, true);
assert.match(sys.ringStatus, /系统级指向已开启|系统级指向/);
await page3.close();

console.log(JSON.stringify({ initial: { preset: initial.preset, order: initial.order, ring: initial.ringStatus }, hover, headOn, migrated, sys: { systemPointer: sys.systemPointer, mode: sys.overlay.pointerMode }, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
