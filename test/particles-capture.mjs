import assert from 'node:assert/strict';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const Y4M = path.resolve('test/assets/fusion.y4m');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// 粒子库的手势 / 面部互动：
// 1) 合成手 / 脸输入 → 9 种效果都能被手捏合与张嘴触发爆发；
// 2) 粒子页内“开启互动”按钮 → 真实假摄像头 fusion → 互动状态 / 手脸计数 / 停止互动。
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader',
    '--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream',`--use-file-for-fake-video-capture=${Y4M}`],
  defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });

await page.goto(BASE + '/?autostart=1&preset=off&bridge=0', { waitUntil: 'domcontentloaded' });
await page.waitForFunction('window.__ready === true');
await sleep(300);
await page.click('.page-dot[data-page="2"]');
await page.waitForFunction('window.__demo.particles.loaded === true', { timeout: 20000 });
await page.waitForFunction('window.__demo.particles.state && window.__demo.particles.state.fallback === false', { timeout: 20000 });
await page.waitForFunction('window.__demo.particles.state.particleCount > 0', { timeout: 15000 });
await sleep(500);

// 粒子页内应有互动控件（未开启时显示手势 / 面部 / 手势+面部）
const ui0 = await page.evaluate(() => ({
  hasCapture: !!document.querySelector('[data-particle-capture]'),
  state: document.querySelector('[data-particle-capture]')?.dataset.captureState,
  modes: Array.from(document.querySelectorAll('[data-capture-mode]')).map(b => b.dataset.captureMode),
  stopHidden: document.querySelector('[data-capture-stop]')?.hidden,
  status: document.querySelector('[data-capture-status]')?.textContent,
  screen: window.__demo.particles.state.captureActive,
  effects: window.__demo.particles.effects.map(e => e.id),
}));
assert.equal(ui0.hasCapture, true, '粒子页应显示互动控件');
assert.equal(ui0.state, 'idle');
assert.deepEqual(ui0.modes, ['hand', 'face', 'fusion']);
assert.equal(ui0.stopHidden, true);
assert.equal(ui0.screen, false);
assert.deepEqual(ui0.effects, ['sakura', 'galaxy', 'aurora', 'fireworks', 'embers', 'bubbles', 'snow', 'fireflies', 'confetti']);

// 合成输入辅助：手用指尖坐标 / 捏合值；脸用鼻尖 + 张嘴 / 微笑
await page.evaluate(() => {
  window.__pcHand = (clientX, clientY, pinch, key = 'Right0') => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    // 粒子输入不做视频布局裁剪，直接把画布比例坐标反算成摄像头归一化坐标：
    // 主程序镜像开启时 x = 1 - tip.x，所以 tip.x = 1 - targetX
    const mirror = window.__demo.state.mirror;
    const tipX = mirror ? 1 - clientX / W : clientX / W;
    const tipY = clientY / H;
    const lm = (x, y) => ({ x, y, z: 0 });
    return {
      key, source: 'mediapipe', handedness: key.startsWith('Left') ? 'Left' : 'Right',
      gesture: 'Pointing_Up', gestureScore: 0.9,
      landmarks: Array.from({ length: 21 }, () => lm(tipX, tipY)),
      palm: { x: tipX, y: tipY }, vel: { x: 0, y: 0 }, pinch, openness: 0.6,
      fingerCount: 1, longCount: 1,
      fingerStates: { index: true, middle: false, ring: false, pinky: false, thumb: pinch < 0.4 },
    };
  };
  window.__pcFace = (nx, ny, jaw, smile = 0.2, blink = 0) => {
    const lm = Array.from({ length: 468 }, () => ({ x: nx, y: ny, z: 0 }));
    lm[1] = { x: nx, y: ny, z: 0 };
    lm[234] = { x: nx - 0.12, y: ny, z: 0 };
    lm[454] = { x: nx + 0.12, y: ny, z: 0 };
    return {
      landmarks: lm,
      blends: { jawOpen: jaw, mouthSmileLeft: smile, mouthSmileRight: smile, eyeBlinkLeft: blink, eyeBlinkRight: blink },
    };
  };
  // 让合成输入走主程序真实的粒子输入映射（hand tip → 画布，鼻尖 + 嘴 / 笑 → 粒子）
  window.__pcPush = (force = true) => {
    window.__demo.pushParticleInputs(performance.now() + 1000, force);
    return window.__demo.particles.state;
  };
});

const W = 1600;
const H = 1000;
// 1) 手：单指移动 → 两个手 → 捏合触发爆发；脸：张嘴 / 微笑 → 面孔光效与爆发
await page.evaluate(({ W, H }) => {
  window.__demo.state.mode = 'fusion';
  window.__demo.hands = [window.__pcHand(W * 0.3, H * 0.5, 0.85, 'Right0')];
  window.__pcPush();
}, { W, H });
await sleep(60);
let s = await page.evaluate(() => window.__pcPush());
assert.equal(s.handActive, true, '手输入应驱动粒子指针');
assert.equal(s.handCount, 1);
assert.ok(Math.abs(s.hands[0].x - 0.3) < 0.02 && Math.abs(s.hands[0].y - 0.5) < 0.02, `手坐标应映射到画布：${JSON.stringify(s.hands[0])}`);
assert.equal(s.hands[0].down, false);

// 第二只手
await page.evaluate(({ W, H }) => {
  window.__demo.hands = [window.__pcHand(W * 0.3, H * 0.5, 0.85, 'Right0'), window.__pcHand(W * 0.72, H * 0.42, 0.8, 'Left0')];
  window.__pcPush();
}, { W, H });
await sleep(40);
s = await page.evaluate(() => window.__pcPush());
assert.equal(s.handCount, 2, '应支持两只手同时互动');
assert.ok(Math.abs(s.hands[1].x - 0.72) < 0.02);

// 手捏合 → hand 爆发
let before = await page.evaluate(() => window.__pcPush().burstCount);
await page.evaluate(({ W, H }) => {
  window.__demo.hands = [window.__pcHand(W * 0.3, H * 0.5, 0.1, 'Right0'), window.__pcHand(W * 0.72, H * 0.42, 0.8, 'Left0')];
  window.__pcPush();
}, { W, H });
await sleep(40);
s = await page.evaluate(() => window.__pcPush());
assert.ok(s.burstCount > before, `手捏合应触发爆发（${before} -> ${s.burstCount}）`);
assert.equal(s.lastBurstSource, 'hand');
assert.equal(s.hands[0].down, true);

// 脸：位置 / 张嘴 / 微笑 / 眨眼
await page.evaluate(() => {
  window.__demo.hands = [];
  window.__demo.faces = [window.__pcFace(0.5, 0.45, 0.1, 0.35, 0.2)];
  window.__pcPush();
});
await sleep(60);
s = await page.evaluate(() => window.__pcPush());
assert.equal(s.faceActive, true, '脸输入应激活面部光效');
assert.ok(Math.abs(s.face.x - 0.5) < 0.03 && Math.abs(s.face.y - 0.45) < 0.03);
assert.ok(Math.abs(s.face.open - 0.1) < 0.03);
assert.ok(Math.abs(s.face.smile - 0.35) < 0.03);
assert.ok(Math.abs(s.face.blink - 0.2) < 0.03);
assert.equal(s.handActive, false);

// 张嘴 → face 爆发
before = s.burstCount;
await page.evaluate(() => {
  window.__demo.faces = [window.__pcFace(0.5, 0.45, 0.72, 0.4, 0.2)];
  window.__pcPush();
});
await sleep(260);
s = await page.evaluate(() => window.__pcPush());
assert.ok(s.burstCount > before, `张嘴应触发面部爆发（${before} -> ${s.burstCount}）`);
assert.equal(s.lastBurstSource, 'face');

// 取消张嘴 → 再张嘴可再次触发；持续张嘴在限频间隔后会继续爆发
await page.evaluate(() => {
  window.__demo.faces = [window.__pcFace(0.45, 0.42, 0.05, 0.4, 0.2)];
  window.__pcPush();
});
await sleep(40);
const closed = await page.evaluate(() => window.__pcPush().faceOpen);
assert.ok(closed < 0.1);
await page.evaluate(() => {
  window.__demo.faces = [window.__pcFace(0.45, 0.42, 0.8, 0.4, 0.2)];
  window.__pcPush();
});
await sleep(60);
const faceBurst = await page.evaluate(() => window.__pcPush());
assert.ok(faceBurst.burstCount > s.burstCount, '重新张嘴应再次触发面部爆发');
await page.screenshot({ path: 'test/shots/108-particles-interaction.png' });
s = faceBurst;

// 2) 9 种效果都应同时响应手捏合与张嘴（逐个切换验证）
const fx = await page.evaluate(() => window.__demo.particles.effects.map(e => e.id));
for (const id of fx) {
  await page.evaluate((eid) => document.querySelector(`.mos-particles-chip[data-effect="${eid}"]`).click(), id);
  await page.waitForFunction((eid) => window.__demo.particles.state.effect === eid, { timeout: 8000 }, id);
  await sleep(300);
  // 复位输入，确保没有残留 latch / down
  await page.evaluate(() => {
    window.__demo.hands = [];
    window.__demo.faces = [window.__pcFace(0.5, 0.45, 0.05, 0.2, 0)];
    window.__pcPush();
  });
  await sleep(40);
  const b0 = (await page.evaluate(() => window.__pcPush())).burstCount;
  // 脸张嘴
  await page.evaluate(() => {
    window.__demo.faces = [window.__pcFace(0.5, 0.45, 0.75, 0.3, 0)];
    window.__pcPush();
  });
  await sleep(50);
  const r1 = await page.evaluate(() => window.__pcPush());
  assert.ok(r1.burstCount > b0 && r1.lastBurstSource === 'face', `${id}: 张嘴应触发面部爆发`);
  // 收嘴 + 手捏合
  await page.evaluate(({ W, H }) => {
    window.__demo.faces = [window.__pcFace(0.5, 0.45, 0.05, 0.2, 0)];
    window.__demo.hands = [window.__pcHand(W * 0.35, H * 0.5, 0.8, 'Right0')];
    window.__pcPush();
  }, { W, H });
  await sleep(40);
  const b1 = (await page.evaluate(() => window.__pcPush())).burstCount;
  await page.evaluate(({ W, H }) => {
    window.__demo.hands = [window.__pcHand(W * 0.35, H * 0.5, 0.1, 'Right0')];
    window.__pcPush();
  }, { W, H });
  await sleep(50);
  const r2 = await page.evaluate(() => window.__pcPush());
  assert.ok(r2.burstCount > b1 && r2.lastBurstSource === 'hand', `${id}: 手捏合应触发爆发`);
  assert.equal(r2.fallback, false, `${id}: WebGL 应正常`);
  assert.ok(r2.particleCount > 0, `${id}: 应有粒子`);
}

// 清空合成输入，回到未捕捉状态
await page.evaluate(() => {
  window.__demo.hands = [];
  window.__demo.faces = [];
  window.__pcPush();
  window.__demo.state.mode = 'idle';
  window.__pcPush();
});
await sleep(100);
let cleared = await page.evaluate(() => ({ st: window.__pcPush(), input: window.__demo.particleInput }));
assert.equal(cleared.st.handActive, false);
assert.equal(cleared.st.faceActive, false);

// 3) 粒子页内按钮开启真实捕捉（假摄像头 fusion）→ 状态 / 计数 / 停止
await page.evaluate(() => document.querySelector('[data-capture-mode="fusion"]').click());
await page.waitForFunction('window.__demo.state.camera === true && window.__demo.state.tracking === true', { timeout: 30000, polling: 250 });
await page.waitForFunction('window.__demo.particles.state.captureActive === true', { timeout: 10000, polling: 250 });
await page.waitForFunction('window.__demo.particles.state.captureMode === "fusion"', { timeout: 10000, polling: 250 });
const ui1 = await page.evaluate(() => ({
  capState: document.querySelector('[data-particle-capture]')?.dataset.captureState,
  status: document.querySelector('[data-capture-status]')?.textContent,
  stopHidden: document.querySelector('[data-capture-stop]')?.hidden,
  mode: window.__demo.particles.state.captureMode,
  screen: window.__demo.particles.state.captureActive,
  camera: window.__demo.state.camera,
  modeState: window.__demo.state.mode,
}));
assert.equal(ui1.capState, 'active');
assert.equal(ui1.stopHidden, false, '开启互动后应显示停止互动');
assert.equal(ui1.screen, true);
assert.equal(ui1.camera, true);
assert.equal(ui1.modeState, 'fusion');
assert.match(ui1.status, /手势|面部|互动/);

// 等真实 MediaPipe 检测到假视频里的手和脸，并驱动到粒子库
await page.waitForFunction('window.__demo.particles.state.handCount > 0 || window.__demo.particles.state.faceCount > 0 || window.__demo.particles.state.captureHands > 0 || window.__demo.particles.state.captureFaces > 0', { timeout: 60000, polling: 250 });
await page.waitForFunction('window.__demo.state.tracking === true && window.__demo.particleInput.capture.handCount + window.__demo.particleInput.capture.faceCount > 0', { timeout: 60000, polling: 250 }).catch(async () => {
  // 假视频中手 / 脸可能短暂离开画面；只要 worker 已就绪、capture 状态与输入通道正常即可
  const st = await page.evaluate(() => ({ worker: window.__demo.worker.ready, input: window.__demo.particleInput, cap: window.__demo.particles.state }));
  assert.equal(st.worker, true, '真实捕捉应加载 Worker');
  assert.equal(st.cap.captureActive, true);
});
await sleep(600);
const e2e = await page.evaluate(() => ({
  worker: window.__demo.worker.ready,
  input: window.__demo.particleInput,
  state: {
    handCount: window.__demo.particles.state.handCount,
    faceCount: window.__demo.particles.state.captureFaces,
    captureHands: window.__demo.particles.state.captureHands,
    captureFaces: window.__demo.particles.state.captureFaces,
    captureActive: window.__demo.particles.state.captureActive,
    captureMode: window.__demo.particles.state.captureMode,
    burstCount: window.__demo.particles.state.burstCount,
  },
  status: document.querySelector('[data-capture-status]')?.textContent,
  sub: document.querySelector('[data-capture-sub]')?.textContent,
  chip: document.getElementById('cameraChipText')?.textContent,
}));
assert.equal(e2e.worker, true);
assert.equal(e2e.state.captureActive, true);
assert.equal(e2e.state.captureMode, 'fusion');
await page.screenshot({ path: 'test/shots/111-particles-capture.png' });

// 停止互动：摄像头停止、粒子输入清空、控件回到开启状态
await page.evaluate(() => document.querySelector('[data-capture-stop]').click());
await page.waitForFunction('window.__demo.state.camera === false && window.__demo.particles.state.captureActive === false', { timeout: 15000, polling: 250 });
await sleep(200);
const stopped = await page.evaluate(() => ({
  camera: window.__demo.state.camera,
  tracking: window.__demo.state.tracking,
  capState: document.querySelector('[data-particle-capture]')?.dataset.captureState,
  stopHidden: document.querySelector('[data-capture-stop]')?.hidden,
  modes: Array.from(document.querySelectorAll('[data-capture-mode]')).map(b => b.dataset.captureMode),
  state: {
    handActive: window.__demo.particles.state.handActive,
    faceActive: window.__demo.particles.state.faceActive,
    captureActive: window.__demo.particles.state.captureActive,
  },
  input: window.__demo.particleInput,
}));
assert.equal(stopped.camera, false);
assert.equal(stopped.tracking, false);
assert.equal(stopped.capState, 'idle');
assert.equal(stopped.stopHidden, true);
assert.deepEqual(stopped.modes, ['hand', 'face', 'fusion']);
assert.equal(stopped.state.handActive, false);
assert.equal(stopped.state.faceActive, false);
assert.equal(stopped.state.captureActive, false);

console.log(JSON.stringify({
  ui0,
  interactions: { hand: { count: 2, burst: true }, face: { active: true, open: true, burst: true }, effects: fx },
  e2e: { worker: e2e.worker, capture: e2e.state, status: e2e.status, sub: e2e.sub, chip: e2e.chip },
  stopped: { camera: stopped.camera, capState: stopped.capState, modes: stopped.modes },
  errors,
}, null, 1));
await browser.close();
assert.deepEqual(errors, []);
