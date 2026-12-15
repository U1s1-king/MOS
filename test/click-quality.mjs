import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true,
  args: ['--no-sandbox','--autoplay-policy=no-user-gesture-required','--use-angle=swiftshader','--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1500, height: 950 } });
const errors = [];
async function openMouse() {
  const p = await browser.newPage();
  p.on('pageerror', e => errors.push(e.message));
  p.on('console', m => { if (m.type() === 'error' && !m.text().startsWith('INFO:')) errors.push(m.text()); });
  await p.goto(BASE + '/?bridgeDry=1&preset=mouse', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction('window.__ready === true');
  await p.waitForFunction('window.__demo.bridge.connected === true', { timeout: 8000 });
  await sleep(400);
  await p.evaluate(() => {
    window.__demo.state.mode = 'hand';
    window.__demo.state.mouseClickGesture = 'pinch';
    window.__mouseAt = (screenX, pinch) => {
      const W = window.innerWidth, H = window.innerHeight;
      const vw = 16, vh = 9;
      const scale = Math.max(W / vw, H / vh);
      const dw = vw * scale, dh = vh * scale;
      const ox = (W - dw) / 2;
      let sx = screenX;
      if (window.__demo.state.mirror) sx = 1 - sx;
      const nx = (sx * W - ox) / dw;
      const pointing = pinch >= 0.4;
      return {
        key: 'Right0', source: 'mediapipe', handedness: 'Right',
        gesture: pointing ? 'Pointing_Up' : 'None', gestureScore: 0.9,
        landmarks: Array.from({ length: 21 }, (_, i) => ({ x: nx, y: 0.5, z: 0 })),
        palm: { x: nx, y: 0.5 }, vel: { x: 0, y: 0 }, pinch, openness: pointing ? 0.7 : 0.3,
        fingerCount: pointing ? 1 : 0, longCount: pointing ? 1 : 0,
        fingerStates: { index: pointing, middle: false, ring: false, pinky: !pointing, thumb: pinch < 0.5 },
      };
    };
    window.__m = (x, pinch) => {
      window.__demo.hands = [window.__mouseAt(x, pinch)];
      window.__demo.testControls(performance.now());
    };
    window.__ms = () => window.__demo.bridge.mouse;
  });
  return p;
}
const downs = (msgs) => msgs.filter((m) => m.action === 'down').length;
const ups = (msgs) => msgs.filter((m) => m.action === 'up').length;

// ---------- 1) 捏合抖动 / 回弹不产生多余点击 ----------
const page = await openMouse();
await page.evaluate(() => window.__m(0.5, 0.9));
await sleep(60);
await page.evaluate(() => window.__m(0.5, 0.23));
await sleep(5);
await page.evaluate(() => window.__m(0.5, 0.5)); // 5ms 内回弹：应被稳定窗口忽略
await sleep(5);
await page.evaluate(() => window.__m(0.5, 0.23)); // 仍在按住
await sleep(5);
await page.evaluate(() => window.__m(0.5, 0.9)); // 5ms 内松开：忽略
await sleep(35);
await page.evaluate(() => window.__m(0.5, 0.9)); // 下一次稳定帧才真正松开
await sleep(250);
let msgs = await page.evaluate(() => window.__ms());
assert.equal(downs(msgs), 1, '一次捏合只应产生一次按下');
assert.equal(ups(msgs), 1, '一次捏合只应产生一次松开');

// ---------- 2) 按住时小抖动不移动、不把单击变成拖动 ----------
await sleep(500);
await page.evaluate(() => window.__m(0.5, 0.9));
await sleep(70);
await page.evaluate(() => window.__m(0.5, 0.23));
await sleep(50);
const beforeJitter = (await page.evaluate(() => window.__ms())).length;
await page.evaluate(() => window.__m(0.501, 0.23)); // ~1.5px 抖动
await sleep(35);
await page.evaluate(() => window.__m(0.501, 0.23));
await sleep(35);
await page.evaluate(() => window.__m(0.5, 0.9));
await sleep(200);
msgs = await page.evaluate(() => window.__ms());
const jitterSection = msgs.slice(beforeJitter < 0 ? 0 : 0);
const downJ = jitterSection.map((m) => m.action).lastIndexOf('down');
const upJ = jitterSection.map((m) => m.action).lastIndexOf('up');
const movesDuringClick = jitterSection.slice(downJ + 1, upJ).filter((m) => m.action === 'move');
assert.equal(movesDuringClick.length, 0, '按住时的小抖动不应发送拖动 move');

// ---------- 3) 真正拖动：超过死区应发送 move 并正常松开 ----------
await sleep(500);
await page.evaluate(() => window.__m(0.5, 0.9));
await sleep(70);
await page.evaluate(() => window.__m(0.5, 0.23));
await sleep(50);
await page.evaluate(() => window.__m(0.54, 0.23));
await sleep(40);
await page.evaluate(() => window.__m(0.54, 0.23));
await sleep(60);
await page.evaluate(() => window.__m(0.54, 0.9));
await sleep(250);
msgs = await page.evaluate(() => window.__ms());
const downD = msgs.map((m) => m.action).lastIndexOf('down');
const upD = msgs.map((m) => m.action).lastIndexOf('up');
const dragMoves = msgs.slice(downD + 1, upD).filter((m) => m.action === 'move');
assert.ok(dragMoves.length > 0, '拖动应发送 move');
assert.ok(dragMoves.some((m) => m.x > 0.5), '拖动应跟随手掌移动');
assert.ok(upD > downD);

// ---------- 4) 双击漂移吸附：第二次按下前光标应回到第一次点击位置 ----------
const page2 = await openMouse();
await page2.evaluate(() => window.__m(0.5, 0.9));
await sleep(70);
await page2.evaluate(() => window.__m(0.5, 0.23));
await sleep(70);
await page2.evaluate(() => window.__m(0.5, 0.9));
await sleep(70);
let snapLog = await page2.evaluate(() => window.__ms());
const firstDown = snapLog.findIndex((m) => m.action === 'down');
assert.ok(firstDown >= 0, '第一次点击应按下');
const firstPos = snapLog.slice(0, firstDown).reverse().find((m) => m.action === 'move');
const firstX = firstPos ? firstPos.x : 0.5;

await page2.evaluate(() => window.__m(0.515, 0.9)); // 手往右漂 ~24px
await sleep(70);
await page2.evaluate(() => window.__m(0.515, 0.23)); // 第二次按下：应吸附回第一次位置
await sleep(70);
await page2.evaluate(() => window.__m(0.515, 0.9));
await sleep(250);
snapLog = await page2.evaluate(() => window.__ms());
const downList = snapLog.map((m, i) => (m.action === 'down' ? i : -1)).filter((i) => i >= 0);
assert.equal(downList.length, 2, '两次捏合应产生两次按下');
const secondDown = downList[1];
const secondMove = snapLog.slice(0, secondDown).reverse().find((m) => m.action === 'move');
assert.ok(secondMove, '第二次按下前应有 move');
assert.ok(Math.abs(secondMove.x - firstX) < 0.012, `第二次按下前应吸附回第一次点击位置（第一次 ${firstX}，第二次 ${secondMove.x}）`);

console.log(JSON.stringify({ jitterDowns: 1, dragMoves: dragMoves.length, firstX, secondMoveX: secondMove.x, errors }, null, 1));
await browser.close();
assert.deepEqual(errors, []);
