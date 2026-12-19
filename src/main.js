// MOS：摄像头 → 手势 / 多脸 → 空气鼠标 + 页面翻页 + Live2D + 粒子库
import { HandTracker, FaceTracker, HAND_CONNECTIONS } from './tracking.js';
import { PAGES, LIVE2D_PAGE, PARTICLES_PAGE } from './pages.js';
import { FEATURE_ORDER, FEATURE_SERVICES, featureMeta, IDLE_MODE } from './services/feature-services.js';
import { createVisionService } from './services/vision-service.js';
import { GESTURE_PRESET_ORDER, GESTURE_PRESETS } from './services/gesture-presets.js';
import { WAKE_GESTURE, detectSystemWakeGesture } from './services/wake-gesture.js';
import { REMOTE_CAMERA_ID, REMOTE_CAMERA_LABEL, REMOTE_CAMERA_STATES, createRemoteCamera } from './remote-camera.js';
import { initAccessibility } from './accessibility.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const pad2 = (n) => String(n).padStart(2, '0');

const lastText = new Map();
const lastDisplay = new Map();
const lastWidth = new Map();

function setText(id, text) {
  const value = String(text);
  if (lastText.get(id) === value) return;
  lastText.set(id, value);
  const el = $(id);
  if (el) el.textContent = value;
}

function setDisplay(id, value) {
  if (lastDisplay.get(id) === value) return;
  lastDisplay.set(id, value);
  const el = $(id);
  if (el) el.style.display = value;
}

function setBarWidth(id, pct) {
  const value = `${pct}%`;
  if (lastWidth.get(id) === value) return;
  lastWidth.set(id, value);
  const el = $(id);
  if (el) el.style.width = value;
}

const GESTURE_LABEL = {
  None: '未识别',
  Closed_Fist: '握拳',
  Open_Palm: '张开手掌',
  Pointing_Up: '食指指向',
  Thumb_Down: '拇指下压',
  Thumb_Up: '点赞',
  Victory: '胜利',
  ILoveYou: '爱你',
};

// 底部 Dock 功能页图标（内联 SVG）
const PAGE_ICONS = {
  console: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  live2d: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 18l5-5 3 3 3-3 5 5"/>',
  particles: '<path d="M12 3l1.7 5.1L19 10l-5.3 1.9L12 17l-1.7-5.1L5 10l5.3-1.9L12 3z"/><path d="M18.5 15.5l.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7.7-2.1z"/>',
};

const MODE_LABEL = Object.fromEntries(FEATURE_ORDER.map((id) => [id, FEATURE_SERVICES[id].label]));
MODE_LABEL[IDLE_MODE] = '未开启';

const params = new URLSearchParams(location.search);
const mouseGestureConfig = (() => {
  let click = params.get('click');
  if (click !== 'fist' && click !== 'pinch') {
    click = null;
    try {
      const saved = localStorage.getItem('mocap.mouseClickGesture');
      if (saved === 'fist' || saved === 'pinch') click = saved;
    } catch {}
    if (!click) click = 'pinch';
  }
  return { click };
})();
const state = {
  mode: (() => {
    const m = params.get('mode');
    if (m === 'pointer' || m === 'idle' || !m) return IDLE_MODE;
    return FEATURE_ORDER.includes(m) ? m : IDLE_MODE;
  })(),
  page: clamp(parseInt(params.get('page') || '0', 10) || 0, 0, PAGES.length - 1),
  mirror: params.get('mirror') !== '0',
  skeleton: params.get('skeleton') !== '0',
  video: false,
  gesturePreset: (() => {
    const p = params.get('preset');
    if (GESTURE_PRESET_ORDER.includes(p)) return p;
    try {
      // 新 key：默认“指向 + 悬停单击”（应用内，不移动系统光标）；旧 key 不再沿用，避免旧默认“鼠标”粘住
      const saved = localStorage.getItem('mocap.gesturePreset3');
      if (saved && saved !== 'off' && GESTURE_PRESET_ORDER.includes(saved)) return saved;
    } catch {}
    return 'pointer';
  })(),
  headSwipe: params.get('head') === '1' ? true : (() => {
    try { return localStorage.getItem('mocap.headSwipe') === '1'; } catch { return false; }
  })(),
  flipHands: params.get('flipHands') === '1' ? true : (() => {
    try { return localStorage.getItem('mocap.flipHands') === '1'; } catch { return false; }
  })(),
  mouseClickGesture: mouseGestureConfig.click,
  obs: params.get('obs') === '1',
  // 全局指向环：屏幕级悬浮圆环（需本地桥 + Python 悬浮窗）；默认开启
  globalRing: params.get('ring') === '0' ? false : (() => {
    try { return localStorage.getItem('mocap.globalRing') !== '0'; } catch { return true; }
  })(),
  // 指向边缘扩展：默认开启，把摄像头有效区 [12%, 88%] 映射到屏幕 [0,1]，手不必到画面最边也能点到屏幕边缘
  pointerReach: params.get('reach') === '0' ? false : (() => {
    try { return localStorage.getItem('mocap.pointerReach') !== '0'; } catch { return true; }
  })(),
  // 系统唤醒手势：张掌 + 另手食指下指点向掌心；触发后切到“系统”预设（默认开启）
  wakeGesture: params.get('wake') === '0' ? false : (() => {
    try { return localStorage.getItem('mocap.wakeGesture') !== '0'; } catch { return true; }
  })(),
  cameraId: (() => {
    try { return localStorage.getItem('mocap.cameraId') || ''; } catch { return ''; }
  })(),
  cameraDevices: [],
  cameraPermission: 'unknown',
  camera: false,
  tracking: false,
};

const video = $('cam');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
const flashEl = $('flash');
const onboard = $('onboard');
const onboardStatus = $('onboardStatus');
const statusDot = $('statusDot');
const statusText = $('statusText');
const pointerCursorEls = [$('pointerCursor'), $('pointerCursor2')].filter(Boolean);

let tracker = null;
let faceTracker = null;
let stream = null;

let activeHands = [];
let activeFaces = [];
let prevGestures = new Map();

let pageIndex = state.page;
let toastHideTimer = 0;
let lastSwitchAt = 0;
let lastAppSwitch = 0;
let lastTabSwitch = 0;
let headArmed = true;
let headTurnSince = 0;

let workOff = null;
let workCtx = null;
let workCanvas = null;
let workW = 455;
let workH = 256;

let lastDetect = 0;
let lastFaceSeen = 0;
let resultInterval = 16;
let lastAdaptAt = 0;
let adaptCandidate = 0;
let adaptCount = 0;
// 主线程 MediaStreamTrackProcessor 泵：直接读摄像头轨道，不依赖页面 rAF。
// Chrome/WebView2 不允许把 MediaStreamTrack 传给 Worker，所以泵在主线程、推理仍在 Worker。
let trackPump = null;
let trackPumpGen = 0;
let trackPumpActive = false;
let featureGeneration = 0;
let featureLoadSeq = 0;
let featureLoadPromise = null;
let featureLoadTarget = '';
let lastResultAt = 0;
let lastVisionResultAt = 0;
let visionResultGap = 33;
let captureStartedAt = 0;
let resultSeen = false;
let visionStallWarned = false;
let visionResultCount = 0;
const fingerHist = new Map();
const palmHist = new Map();
// 指向模式支持两只手同时指向：每个手一个独立光标 + 独立悬停 / 停留 / 捏合点击状态
const pointerSlots = pointerCursorEls.map((el) => ({
  el, handKey: '', target: null, hover: null, dwellStart: 0, dwellArmed: true,
  pinchArmed: true, lastClickAt: 0, shown: false, lastPointAt: 0, lastSp: null,
}));
const systemMouse = {
  x: 0.5, y: 0.5, hasPos: false, lastMoveAt: 0, handKey: '', warned: false,
  buttonHeld: false, dragAnchor: null,
  rawHeld: false, rawSince: 0,
  pressAt: 0, pressX: 0, pressY: 0, moved: 0, dragging: false,
  lastTapAt: 0, lastTapX: 0, lastTapY: 0, tapValid: false,
  tips: new Map(),
};
// 全局指向环：屏幕级悬浮层（scripts/pointer_overlay.py），由 bridge 转发 UDP 状态
const ringOverlay = {
  visible: false, pressed: false, hover: false, moving: false,
  style: 'pointer', clickSeq: 0, lastSentAt: 0, lastMoveAt: 0, sentVisible: false, dwell: 0, log: [],
};
// 指向预设的系统级模式：有本地桥且开启全局指向环时，驱动系统鼠标 + 全局圆环；
// 无桥 / 关闭圆环时回退到应用内双光标（原行为，也用于无桥环境的测试）。
const pointerGlobal = {
  active: false, x: 0.5, y: 0.5, hasPos: false, handKey: '', tips: new Map(),
  buttonHeld: false, rawHeld: false, rawSince: 0, pressAt: 0, pressX: 0, pressY: 0, moved: 0,
  lastMoveAt: 0, lastClickAt: 0, lastPointAt: 0, target: null, hover: null,
  dwellStart: 0, dwellArmed: true, pinchArmed: true, warned: false,
  osDwellStart: 0, osDwellArmed: true, osDwellX: 0, osDwellY: 0, osDwellHas: false,
};
// 系统唤醒手势的驻留 / 防重复触发状态
const wakeGesture = {
  candidate: '', since: 0, armed: true, wasPresent: false, absentSince: 0,
  lastAt: 0, triggers: 0, lastKeys: '',
};
// 影音预设：标准手势 → 媒体 / 音量动作（经本地桥白名单执行，dry-run 只校验）
const MEDIA_GESTURE_ACTIONS = {
  Closed_Fist: { action: 'media', command: 'playpause', label: '播放 / 暂停' },
  Victory: { action: 'media', command: 'next', label: '下一首' },
  Pointing_Up: { action: 'media', command: 'prev', label: '上一首' },
  Open_Palm: { action: 'volume', direction: 'mute', label: '静音' },
  Thumb_Up: { action: 'volume', direction: 'up', label: '音量 +' },
  Thumb_Down: { action: 'volume', direction: 'down', label: '音量 −' },
  ILoveYou: { action: 'media', command: 'stop', label: '停止' },
};
// 影音对照的可视化文案（侧栏只显示“做什么手势 → 发生什么”，不堆技术术语）
const MEDIA_GESTURE_UI = {
  // fingers: [拇指, 食指, 中指, 无名指, 小指]，1 = 伸出、0 = 收起；用于画手势小图
  Closed_Fist: { hand: '握拳', icon: 'playpause', fingers: [0, 0, 0, 0, 0] },
  Victory: { hand: '剪刀手', icon: 'next', fingers: [0, 1, 1, 0, 0] },
  Pointing_Up: { hand: '食指向上', icon: 'prev', fingers: [0, 1, 0, 0, 0] },
  Open_Palm: { hand: '张开手掌', icon: 'mute', fingers: [1, 1, 1, 1, 1] },
  Thumb_Up: { hand: '竖大拇指', icon: 'volup', fingers: [1, 0, 0, 0, 0] },
  Thumb_Down: { hand: '倒大拇指', icon: 'voldown', fingers: [1, 0, 0, 0, 0], flip: true },
  ILoveYou: {
    hand: '拇指+食指+小指（我爱你）', icon: 'stop', fingers: [1, 1, 0, 0, 1],
    tip: '拇指、食指、小指伸出，中指和无名指收起；就是 MediaPipe 的 ILoveYou 手势（美国手语“我爱你”，也像摇滚手势）',
  },
};
const MEDIA_ICON_SVG = {
  playpause: '<path d="M7 5.5v13l8-6.5z" fill="currentColor" stroke="none"/><path d="M17.5 5.5v13M20.5 5.5v13"/>',
  next: '<path d="M6 5.5v13l9-6.5z" fill="currentColor" stroke="none"/><path d="M18.5 5.5v13"/>',
  prev: '<path d="M18 5.5v13L9 12z" fill="currentColor" stroke="none"/><path d="M5.5 5.5v13"/>',
  mute: '<path d="M4 9.5h3.6L12 6v12l-4.4-3.5H4z" fill="currentColor" stroke="none"/><path d="M15.5 9.5l4.5 5M20 9.5l-4.5 5"/>',
  volup: '<path d="M4 9.5h3.6L12 6v12l-4.4-3.5H4z" fill="currentColor" stroke="none"/><path d="M15.5 9h4M17.5 7v4"/>',
  voldown: '<path d="M4 9.5h3.6L12 6v12l-4.4-3.5H4z" fill="currentColor" stroke="none"/><path d="M15.5 9h4"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none"/>',
};
function mediaGuideHTML() {
  const tiles = Object.keys(MEDIA_GESTURE_ACTIONS).map((gesture) => {
    const ui = MEDIA_GESTURE_UI[gesture] || { hand: gesture, icon: 'playpause' };
    const map = MEDIA_GESTURE_ACTIONS[gesture];
    return '<div class="media-tile" title="' + (ui.tip || ui.hand) + '">' +
      '<span class="media-hand-icon" aria-hidden="true">' + mediaHandSVG(ui) + '</span>' +
      '<span class="media-hand">' + ui.hand + '</span>' +
      '<span class="media-arrow" aria-hidden="true">→</span>' +
      '<span class="media-action"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (MEDIA_ICON_SVG[ui.icon] || '') + '</svg>' + map.label + '</span>' +
      '</div>';
  }).join('');
  return '<div class="media-guide-head"><b>做什么手势 → 发生什么</b><span>停稳约 0.1 秒 · 不连发</span></div>' +
    '<div class="media-grid" role="list">' + tiles + '</div>' +
    '<div class="media-guide-foot">手移开或换手势后可再次触发 · 需要本地桥</div>';
}
// 用 5 根手指的伸出 / 收起状态画一个极简手势图，避免“我爱你手势”这种只有名字看不懂的情况
function mediaHandSVG(ui) {
  const f = (ui && ui.fingers) || [0, 0, 0, 0, 0];
  const xs = [20.2, 17.3, 14.4, 11.5]; // 食指、中指、无名指、小指
  const extY = [3.8, 3.4, 4.0, 6.6];
  const curlY = 11.8;
  const finger = (x, y2, w) => {
    // 先画深色描边、再画浅色填充，形成圆润的“手指胶囊”
    return '<line x1="' + x + '" y1="15.6" x2="' + x + '" y2="' + y2 + '" stroke="currentColor" stroke-width="' + (w + 1.8) + '"/>' +
      '<line x1="' + x + '" y1="15.6" x2="' + x + '" y2="' + y2 + '" stroke="var(--hand-fill, #ffe4ee)" stroke-width="' + w + '"/>';
  };
  const fingers = f.slice(1).map((up, i) => finger(xs[i], up ? extY[i] : curlY, 2.5)).join('');
  const thumb = f[0]
    ? '<line x1="10.4" y1="21.2" x2="4.4" y2="11.0" stroke="currentColor" stroke-width="5.6"/><line x1="10.4" y1="21.2" x2="4.4" y2="11.0" stroke="var(--hand-fill, #ffe4ee)" stroke-width="3.6"/>'
    : '<line x1="10.4" y1="20.4" x2="6.8" y2="16.2" stroke="currentColor" stroke-width="5.2"/><line x1="10.4" y1="20.4" x2="6.8" y2="16.2" stroke="var(--hand-fill, #ffe4ee)" stroke-width="3.3"/>';
  const palm = '<path d="M10.4 14.8 Q9.2 14.8 9.1 16.4 L8.9 21.0 Q8.8 26.4 13.6 26.8 L19.0 26.8 Q23.9 26.4 23.8 21.0 L23.8 16.4 Q23.7 14.8 22.4 14.8 Z" fill="var(--hand-fill, #ffe4ee)" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>';
  const cuff = '<rect x="10.8" y="26.2" width="11.8" height="4.6" rx="2.3" fill="#f2a8c1" stroke="currentColor" stroke-width="1.2"/>';
  const inner = fingers + palm + cuff + thumb;
  const rot = ui && ui.flip ? ' transform="rotate(180 16 16)"' : '';
  return '<svg viewBox="0 0 32 32" width="26" height="26" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g' + rot + '>' + inner + '</g></svg>';
}
const mediaPreset = { candidate: '', since: 0, lastGesture: '', lastAt: 0, log: [] };
// 手机无线摄像头（局域网）：配对弹窗 + WebRTC 会话
const remoteUI = {
  instance: null, pairing: null, state: REMOTE_CAMERA_STATES.IDLE, error: '',
  modalOpen: false, hideTimer: 0,
  host: '', qrByHost: {}, qrFetching: '',
};

let renderFps = 60;
let fpsAcc = 0;
let fpsN = 0;
let lastFrame = performance.now();
let firstFrameDone = false;
let lastHud = 0;
let lastPanels = 0;
let lastHtml = {};

let live2dView = null;
let live2dInitPromise = null;
let live2dLoaded = false;
let live2dLoadSeq = 0;
let live2dLib = null;
let live2dLibPromise = null;
let live2dPickerBroken = false;
// Live2D 模型库：一个文件夹 → 扫描出里面所有模型；支持目录句柄持久化与多模型切换
const live2dLibrary = {
  ready: false,
  roots: [],
  activeKey: '',
  loadingKey: '',
  query: '',
  lastError: '',
  restored: false,
  scrolledKey: '',
  listDirty: false,
  localApi: null,
};
// 应用内本机文件夹浏览器（不弹系统原生权限 / 文件夹窗口）
const localFolderUI = { open: false, path: '', parent: null, dirs: [], shortcuts: [], loading: false, error: '', truncated: false };
// Live2D 待机表演（自动待机动作 / 眼神跟随指针 / 随机表情）；默认开启，本机记忆
let live2dAuto = params.get('live2dAuto') === '0' ? false : (() => {
  try { return localStorage.getItem('mocap.live2dAuto') !== '0'; } catch { return true; }
})();
// 粒子库：独立模块 + 独立页面，进入时才动态 import；离开页面立即 destroy 释放 WebGL/监听器
let particleLib = null;
let particleLoadPromise = null;
let particleToken = 0;
let a11y = null;
// 粒子互动输入：手势 / 面部 → 粒子库；capture 状态给粒子页的“开启互动”控件
const particleInput = {
  hands: [], face: null, capture: { active: false, mode: IDLE_MODE, handCount: 0, faceCount: 0 },
  down: new Map(), lastPushAt: 0,
};

// 跨程序按键桥默认开启：静态服务会自动拉起 bridge/server.mjs；用 ?bridge=0 可关闭
const bridge = { enabled: params.get('bridge') !== '0', connected: false, ws: null, timer: 0, retries: 0 };
const lastBridgeActions = [];
const bridgeAcks = [];
const mouseLog = [];
let vmcEnabled = false;
let lastVmcAt = 0;
let keyGuardUntil = 0;
let micEnabled = false;
let micStream = null;
let micCtx = null;
let micAnalyser = null;
let micData = null;
let audioLevel = 0;

const cssSize = { w: window.innerWidth, h: window.innerHeight, dpr: Math.min(2, window.devicePixelRatio || 1) };
// 叠加层只画骨架：DPR 上限 1.5、约 36fps 重绘，并隐藏时释放画布内存
const OVERLAY_MAX_DPR = 1.5;
const OVERLAY_DRAW_MS = 28;
let overlayDpr = Math.min(OVERLAY_MAX_DPR, cssSize.dpr);
let overlayLastDrawAt = 0;
let overlayHasContent = false;

// 指针 / 圆环发送节流：从 28ms / 33ms 收紧到约 60Hz / 50Hz，减少空气鼠标“拖尾”
const CURSOR_MOVE_INTERVAL_MS = 8;
const OVERLAY_PUSH_INTERVAL_MS = 12;
// 系统级“悬停点击”：指向任意软件时，食指稳定悬停约 1.6 秒即发送一次系统点击（应用内按钮仍为 0.8 秒）
const OS_DWELL_MS = 1600;
const OS_DWELL_MOVE_PX = 7;
// 手停在原地时更强平滑抑制抖动；快速移动时快速跟随（减少一帧以上的跟随延迟）
function cursorSmoothAlpha(motionPx) {
  if (motionPx > 8) return 1;
  if (motionPx > 2) return 0.94;
  if (motionPx > 0.8) return 0.86;
  return 0.72;
}
// 指向边缘扩展：摄像头有效区 [margin, 1-margin] 映射到屏幕 [0,1]；手不必到画面最边就能点到屏幕边缘
const POINTER_REACH_MARGIN = 0.12;
const POINTER_REACH_EDGE = 0.2;
function expandPointerAxis(n) {
  const m = POINTER_REACH_MARGIN;
  const e = POINTER_REACH_EDGE;
  if (n < e) return clamp(((n - m) / (e - m)) * e, 0, 1);
  if (n > 1 - e) return 1 - clamp(((1 - n - m) / (e - m)) * e, 0, 1);
  return n;
}
function unexpandPointerAxis(s) {
  const m = POINTER_REACH_MARGIN;
  const e = POINTER_REACH_EDGE;
  if (s < e) return m + (s / e) * (e - m);
  if (s > 1 - e) return 1 - (m + ((1 - s) / e) * (e - m));
  return s;
}

/* ============================================================
 *  UI 构建
 * ============================================================ */

function buildUI() {
  initCameraUI();
  pollDesktopShell();
  const desktopLaunch = params.get('desktop') === '1';
  const globalLaunch = params.get('global') === '1' || desktopLaunch;
  const launchBadge = $('launchBadge');
  if (launchBadge) {
    launchBadge.hidden = false;
    launchBadge.textContent = desktopLaunch ? '桌面模式' : globalLaunch ? '跨程序模式' : '普通页面';
    launchBadge.classList.toggle('plain', !globalLaunch);
    launchBadge.title = desktopLaunch
      ? '无边框桌面窗口；最小化或被其他程序覆盖时仍可后台检测与控制鼠标'
      : globalLaunch
        ? '独立应用窗口；可被 PPT 等覆盖，最小化后仍可后台检测'
        : '跨程序控制请用 start-global.bat 或 npm run global 启动桌面窗口';
  }
  const crossAppHint = $('crossAppHint');
  if (crossAppHint) {
    crossAppHint.textContent = desktopLaunch
      ? '桌面模式：无边框窗口可最小化或被其他程序覆盖，手保持在摄像头画面内即可继续控制前台；方向键、鼠标由本地桥注入。'
      : globalLaunch
        ? '跨程序模式：窗口可最小化或被其他程序覆盖，手保持在摄像头画面内即可继续控制前台；方向键、鼠标由本地桥注入。'
        : '当前是普通页面：切到其他标签页时轨道泵仍会继续检测，但系统鼠标控制建议用 start-global.bat 的桌面窗口。';
  }

  // 底部页面导航（旧顶栏 / 侧栏已移除，窗口按钮与页面标题整合进无边框标题栏）
  const dots = $('pageDots');
  PAGES.forEach((p, i) => {
    const b = document.createElement('button');
    b.className = 'page-dot';
    b.dataset.page = String(i);
    b.innerHTML = `<span class="page-dot-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${PAGE_ICONS[p.id] || ''}</svg></span><em>${pad2(i + 1)}</em><span>${p.name}</span><small>${p.sub}</small>`;
    b.addEventListener('click', () => applyPage(i, { source: '底部导航' }));
    dots.appendChild(b);
  });
  $('pagePrev').addEventListener('click', () => applyPage(pageIndex - 1, { source: '上一页按钮', dir: -1 }));
  $('pageNext').addEventListener('click', () => applyPage(pageIndex + 1, { source: '下一页按钮', dir: 1 }));

  // 驱动方式：按钮从功能服务注册表生成
  const modeSwitch = $('modeSwitch');
  if (modeSwitch) {
    modeSwitch.innerHTML = FEATURE_ORDER.map((id) =>
      `<button type="button" data-mode="${id}">${FEATURE_SERVICES[id].label}</button>`).join('');
    modeSwitch.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => setMode(btn.dataset.mode));
    });
  }
  const presetWrap = $('gesturePresets');
  if (presetWrap) {
    presetWrap.innerHTML = GESTURE_PRESET_ORDER.map((id) =>
      `<button type="button" data-preset="${id}">${GESTURE_PRESETS[id].label}</button>`).join('');
    presetWrap.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => setGesturePreset(btn.dataset.preset));
    });
  }
  const headToggle = $('headSwipeToggle');
  if (headToggle) {
    headToggle.checked = state.headSwipe;
    headToggle.addEventListener('change', () => {
      state.headSwipe = headToggle.checked;
      try { localStorage.setItem('mocap.headSwipe', state.headSwipe ? '1' : '0'); } catch {}
      headArmed = true;
      headTurnSince = 0;
      setStatus(state.headSwipe
        ? `头部翻页：${['standard', 'hands', 'pageOnly'].includes(state.gesturePreset) ? '已开启' : '已开启（提示：当前预设不响应头部，请切到标准 / 左右手 / 仅翻页）'}`
        : '头部翻页已关闭：头部只驱动面部模型');
    });
  }
  const flipToggle = $('flipHandsToggle');
  if (flipToggle) {
    flipToggle.checked = state.flipHands;
    flipToggle.addEventListener('change', () => {
      state.flipHands = flipToggle.checked;
      try { localStorage.setItem('mocap.flipHands', state.flipHands ? '1' : '0'); } catch {}
      activeHands = flipHandSet(activeHands);
      fingerHist.clear();
      palmHist.clear();
      headArmed = true;
      headTurnSince = 0;
      setStatus(`左右手判定：${state.flipHands ? '已反向（模型与手势）' : '默认'}`);
    });
  }
  const clickSel = $('mouseClickGesture');
  if (clickSel) {
    clickSel.value = state.mouseClickGesture;
    clickSel.addEventListener('change', () => {
      state.mouseClickGesture = clickSel.value === 'pinch' ? 'pinch' : 'fist';
      try { localStorage.setItem('mocap.mouseClickGesture', state.mouseClickGesture); } catch {}
      resetSystemMouse();
      setStatus(`系统鼠标左键手势：${state.mouseClickGesture === 'pinch' ? '拇指+食指捏合（按住可拖动）' : '握拳（按住可拖动）'}`);
    });
  }
  syncGesturePresetUI();

  // 显示开关
  const skel = $('skeletonToggle');
  skel.checked = state.skeleton;
  skel.addEventListener('change', () => { state.skeleton = skel.checked; });
  const mirror = $('mirrorToggle');
  mirror.checked = state.mirror;
  mirror.addEventListener('change', () => {
    state.mirror = mirror.checked;
    video.classList.toggle('unmirrored', !state.mirror);
  });
  const ringToggle = $('globalRingToggle');
  if (ringToggle) {
    ringToggle.checked = state.globalRing;
    ringToggle.addEventListener('change', () => setGlobalRing(ringToggle.checked));
  }
  const reachToggle = $('pointerReachToggle');
  if (reachToggle) {
    reachToggle.checked = !!state.pointerReach;
    reachToggle.addEventListener('change', () => setPointerReach(reachToggle.checked));
  }
  const wakeToggle = $('wakeGestureToggle');
  if (wakeToggle) {
    wakeToggle.checked = !!state.wakeGesture;
    wakeToggle.addEventListener('change', () => setWakeGesture(wakeToggle.checked));
  }
  syncGlobalRingUI();
  video.classList.toggle('unmirrored', !state.mirror);
  // OBS 透明 / 本地桥 / VMC
  const obs = $('obsToggle');
  if (obs) {
    obs.checked = state.obs;
    obs.addEventListener('change', () => { state.obs = obs.checked; applyObs(); });
  }
  const btg = $('bridgeToggle');
  if (btg) btg.addEventListener('change', () => setBridgeEnabled(btg.checked));
  const vmc = $('vmcToggle');
  if (vmc) vmc.addEventListener('change', () => { vmcEnabled = vmc.checked; updateOutputUI(); });
  applyObs();
  updateOutputUI();

  // Live2D
  const l2dPick = $('live2dPick');
  if (l2dPick) l2dPick.addEventListener('click', () => { pickLive2DFolder().catch(() => {}); });
  const localFolderModal = $('localFolderModal');
  if (localFolderModal) {
    const closeBtn = $('localFolderClose');
    if (closeBtn) closeBtn.addEventListener('click', closeLocalFolderModal);
    const cancelBtn = $('localFolderCancel');
    if (cancelBtn) cancelBtn.addEventListener('click', closeLocalFolderModal);
    const upBtn = $('localFolderUp');
    if (upBtn) upBtn.addEventListener('click', () => {
      if (localFolderUI.parent) localFolderNavigate(localFolderUI.parent).catch(() => {});
    });
    const pathInput = $('localFolderPath');
    const goBtn = $('localFolderGo');
    if (goBtn) goBtn.addEventListener('click', () => {
      if (pathInput) localFolderNavigate(pathInput.value.trim()).catch(() => {});
    });
    if (pathInput) pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        localFolderNavigate(pathInput.value.trim()).catch(() => {});
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeLocalFolderModal();
      }
    });
    const chooseBtn = $('localFolderChoose');
    if (chooseBtn) chooseBtn.addEventListener('click', () => { localFolderChoose().catch(() => {}); });
    const nativeBtn = $('localFolderNative');
    if (nativeBtn) nativeBtn.addEventListener('click', () => {
      closeLocalFolderModal();
      pickLive2DFolderNative().catch(() => {});
    });
    const shortcutsEl = $('localFolderShortcuts');
    if (shortcutsEl) shortcutsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-local-shortcut]');
      if (btn) localFolderNavigate(btn.dataset.localShortcut).catch(() => {});
    });
    const folderListEl = $('localFolderList');
    if (folderListEl) folderListEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-local-dir]');
      if (btn) localFolderNavigate(btn.dataset.localDir).catch(() => {});
    });
    localFolderModal.addEventListener('click', (e) => {
      if (e.target === localFolderModal) closeLocalFolderModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && localFolderUI.open) closeLocalFolderModal();
    });
  }
  const l2dFolder = $('live2dFolder');
  if (l2dFolder) l2dFolder.addEventListener('change', () => {
    const files = Array.from(l2dFolder.files || []);
    l2dFolder.value = '';
    if (files.length) addLive2DFilesFromUi(files).catch(() => {});
  });
  const l2d2 = $('live2dDemoMoc2');
  if (l2d2) l2d2.addEventListener('click', () => { loadLive2DDemo('moc2').catch(() => {}); });
  const l2d3 = $('live2dDemoMoc3');
  if (l2d3) l2d3.addEventListener('click', () => { loadLive2DDemo('moc3').catch(() => {}); });
  const l2dRescanAll = $('live2dRescanAll');
  if (l2dRescanAll) l2dRescanAll.addEventListener('click', () => { rescanAllLive2DRoots().catch(() => {}); });
  const l2dSearch = $('live2dSearch');
  if (l2dSearch) l2dSearch.addEventListener('input', () => {
    live2dLibrary.query = l2dSearch.value || '';
    renderLive2DLibrary();
  });
  const l2dModelList = $('live2dModelList');
  if (l2dModelList) l2dModelList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-model-key]');
    if (!btn) return;
    loadLive2DEntryByKey(btn.dataset.modelKey).catch(() => {});
  });
  const l2dRoots = $('live2dRoots');
  if (l2dRoots) l2dRoots.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-root-action]');
    if (!btn) return;
    const row = btn.closest('[data-root-id]');
    const root = live2dLibrary.roots.find((r) => r.id === row?.dataset.rootId);
    if (!root) return;
    handleLive2DRootAction(root, btn.dataset.rootAction).catch(() => {});
  });
  const l2dPlay = $('live2dPlay');
  if (l2dPlay) l2dPlay.addEventListener('click', () => {
    const group = $('live2dMotion')?.value;
    if (live2dView && group) live2dView.playMotion(group);
  });
  const l2dAuto = $('live2dAutoToggle');
  if (l2dAuto) {
    l2dAuto.checked = live2dAuto;
    l2dAuto.addEventListener('change', () => setLive2DAuto(l2dAuto.checked));
  }
  const l2dReset = $('live2dResetPos');
  if (l2dReset) l2dReset.addEventListener('click', () => { if (live2dView && live2dView.model) live2dView.resetStage(); });
  const l2dZoomIn = $('live2dZoomIn');
  if (l2dZoomIn) l2dZoomIn.addEventListener('click', () => { if (live2dView && live2dView.model) live2dView.zoomBy(1.2); });
  const l2dZoomOut = $('live2dZoomOut');
  if (l2dZoomOut) l2dZoomOut.addEventListener('click', () => { if (live2dView && live2dView.model) live2dView.zoomBy(1 / 1.2); });
  const l2dZoomFit = $('live2dZoomFit');
  if (l2dZoomFit) l2dZoomFit.addEventListener('click', () => { if (live2dView && live2dView.model) live2dView.resetStage(); });
  const l2dZoomRange = $('live2dZoomRange');
  if (l2dZoomRange) {
    l2dZoomRange.addEventListener('input', () => {
      if (live2dView && live2dView.model) live2dView.setZoom(Number(l2dZoomRange.value) / 100);
    });
  }
  const l2dPage = document.querySelector('.page-live2d');
  if (l2dPage) {
    l2dPage.addEventListener('dragover', (e) => { e.preventDefault(); l2dPage.classList.add('dragging'); });
    l2dPage.addEventListener('dragleave', (e) => { if (e.target === l2dPage) l2dPage.classList.remove('dragging'); });
    l2dPage.addEventListener('drop', async (e) => {
      e.preventDefault();
      l2dPage.classList.remove('dragging');
      const files = await collectDropFiles(e.dataTransfer);
      if (files.length) addLive2DFilesFromUi(files).catch(() => {});
    });
  }

  // 麦克风口型
  const micToggle = $('micToggle');
  if (micToggle) micToggle.addEventListener('change', () => setMicEnabled(micToggle.checked));
  setMicStatus('麦克风口型未启用');

  $('snapBtn').addEventListener('click', snapshot);
  $('fullBtn').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.();
  });
  $('panelToggle').addEventListener('click', () => $('panel').classList.toggle('hidden'));

  const bindStart = (id, mode) => {
    const el = $(id);
    if (el) el.addEventListener('click', () => startCamera(mode).catch(() => fallbackToIdle()));
  };
  bindStart('startCamera', 'hand');
  bindStart('startFace', 'face');
  bindStart('startFusion', 'fusion');
  const stopBtn = $('stopCapture');
  if (stopBtn) stopBtn.addEventListener('click', () => stopCapture(false));
}

function syncGesturePresetUI() {
  const preset = GESTURE_PRESETS[state.gesturePreset] || GESTURE_PRESETS.standard;
  document.querySelectorAll('#gesturePresets button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === preset.id);
  });
  setText('gesturePresetHint', preset.title);
  renderGestureLegend(preset);
  const flip = $('flipHandsToggle');
  if (flip) flip.checked = state.flipHands;
  const clickSel = $('mouseClickGesture');
  if (clickSel) clickSel.value = state.mouseClickGesture;
  const headToggle = $('headSwipeToggle');
  if (headToggle) headToggle.checked = state.headSwipe;
  const reachToggle = $('pointerReachToggle');
  if (reachToggle) reachToggle.checked = !!state.pointerReach;
  const wakeToggle = $('wakeGestureToggle');
  if (wakeToggle) wakeToggle.checked = !!state.wakeGesture;
}

// 影音预设的说明改成“手势 → 动作”对照卡；其它预设仍用一句话说明。
function renderGestureLegend(preset) {
  const el = $('gestureLegend');
  if (!el) return;
  if (preset && preset.id === 'media') {
    el.classList.add('media-guide');
    el.innerHTML = mediaGuideHTML();
    el.title = '经本地桥白名单发送系统媒体键；不执行脚本、不启动额外程序';
  } else {
    el.classList.remove('media-guide');
    el.removeAttribute('title');
    el.textContent = (preset && preset.legend) || '';
  }
}

// 指针助手 / 悬浮圆环进程的按需预热与释放：
// - 使用“系统 / 鼠标 / 影音”时提前拉起（首帧不冷启动），离开这些预设立即释放 PowerShell / Python 进程，省内存；
// - 测试 / dryRun 下只发消息不真正拉起进程。
function bridgeSocketReady() {
  return !!(bridge.connected && bridge.ws && bridge.ws.readyState === 1);
}

function warmMouseHelper() {
  if (!bridgeSocketReady()) return;
  bridgeSendMouse({ action: 'warm' });
}

function releaseMouseHelper() {
  if (!bridgeSocketReady()) return;
  try { bridge.ws.send(JSON.stringify({ type: 'mouse', action: 'release', dryRun: params.get('bridgeDry') === '1' })); } catch {}
}

function warmOverlayHelper() {
  if (!bridgeSocketReady()) return;
  try { bridge.ws.send(JSON.stringify({ type: 'overlay', action: 'warm', dryRun: params.get('bridgeDry') === '1' })); } catch {}
}

function releaseOverlayHelper() {
  if (!bridgeSocketReady()) return;
  try { bridge.ws.send(JSON.stringify({ type: 'overlay', action: 'shutdown', dryRun: params.get('bridgeDry') === '1' })); } catch {}
}

function pointerHelperNeeds(which) {
  const preset = state.gesturePreset;
  if (which === 'overlay') return !!state.globalRing && (preset === 'system' || preset === 'mouse');
  if (preset === 'media' || preset === 'mouse') return true;
  if (preset === 'system') return !!state.globalRing;
  return false;
}

function setGesturePreset(id) {
  if (!GESTURE_PRESETS[id]) return;
  const prevPreset = state.gesturePreset;
  const prevMouse = pointerHelperNeeds('mouse');
  const prevOverlay = pointerHelperNeeds('overlay');
  state.gesturePreset = id;
  try {
    localStorage.setItem('mocap.gesturePreset3', id);
    // 清理旧版本持久化的预设（旧默认“鼠标” / “标准”），避免干扰新默认“指向”
    localStorage.removeItem('mocap.gesturePreset2');
    localStorage.removeItem('mocap.gesturePreset');
  } catch {}
  fingerHist.clear();
  palmHist.clear();
  headArmed = true;
  headTurnSince = 0;
  lastSwitchAt = 0;
  lastAppSwitch = 0;
  lastTabSwitch = 0;
  mediaPreset.candidate = '';
  mediaPreset.since = 0;
  mediaPreset.lastGesture = '';
  hidePointerInteraction();
  resetPointerGlobalState();
  pointerGlobal.active = false;
  overlayHide();
  resetSystemMouse();
  syncGesturePresetUI();
  setStatus(`预设手势：${GESTURE_PRESETS[id].title}`);
  // 按需预热 / 释放系统助手与悬浮圆环：进入相关预设提前拉起，离开立即释放内存
  const nextMouse = pointerHelperNeeds('mouse');
  const nextOverlay = pointerHelperNeeds('overlay');
  if (prevMouse && !nextMouse) releaseMouseHelper();
  if (prevOverlay && !nextOverlay) releaseOverlayHelper();
  if (!prevMouse && nextMouse) warmMouseHelper();
  if (!prevOverlay && nextOverlay) warmOverlayHelper();
  syncGlobalRingUI();
}

function syncModeUI() {
  document.querySelectorAll('#modeSwitch button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === state.mode);
  });
  const modeHint = $('modeHint');
  if (modeHint) modeHint.textContent = featureMeta(state.mode).hint;
  updateCameraChip();
}

function setStatus(text, kind = 'ok') {
  statusText.textContent = text;
  statusDot.className = 'dot' + (kind === 'busy' ? ' busy' : kind === 'error' ? ' error' : '');
}
function setOnboardStatus(text, isError = false) {
  onboardStatus.textContent = text;
  onboardStatus.classList.toggle('error', isError);
}
function flash(strength = 0.12) {
  flashEl.style.opacity = String(strength);
  flashEl.classList.add('on');
  requestAnimationFrame(() => {
    flashEl.classList.remove('on');
    flashEl.style.opacity = '0';
  });
}
function toast(msg) {
  setStatus(msg);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (state.tracking) setStatus(`${labelOfMode(state.mode)} · ${delegateLabel(state.mode)}`);
    else setStatus('准备就绪');
  }, 2200);
}
let toastTimer = 0;
function labelOfMode(mode) {
  return featureMeta(mode).capture;
}

/* ============================================================
 *  视觉推理服务（独立 Worker，单功能）
 * ============================================================ */
const vision = createVisionService({
  workerUrl: new URL('./vision-worker.js', import.meta.url),
  wasmBase: new URL('../vendor/tasks-vision/wasm', import.meta.url).href,
  models: {
    hand: new URL('../models/gesture_recognizer.task', import.meta.url).href,
    face: new URL('../models/face_landmarker.task', import.meta.url).href,
  },
  getWorkSize: () => ({ w: workW, h: workH }),
  onStatus: (text) => {
    setOnboardStatus(text);
    setStatus(text, 'busy');
  },
  onResult: (msg) => onVisionResult(msg),
  onError: (err) => console.warn('[vision] service error', err && (err.message || err)),
});

// 首次进入页面时在浏览器空闲阶段预取 wasm / 模型，回车后不阻塞；第二次之后直接命中的是 HTTP 缓存
function prefetchVisionAssets() {
  if (navigator.webdriver || params.get('prefetch') === '0' || navigator.connection?.saveData) return;
  const urls = [
    new URL('../vendor/tasks-vision/wasm/vision_wasm_internal.js', import.meta.url).href,
    new URL('../vendor/tasks-vision/wasm/vision_wasm_internal.wasm', import.meta.url).href,
    new URL('../models/gesture_recognizer.task', import.meta.url).href,
    new URL('../models/face_landmarker.task', import.meta.url).href,
  ];
  const run = () => {
    for (const url of urls) {
      fetch(url, { priority: 'low' }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => {});
    }
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 1000);
}

function visionFlags() {
  const mode = state.mode;
  const cameraOn = state.camera && mode !== IDLE_MODE;
  const wantsHands = mode === 'hand' || mode === 'fusion';
  const wantsFace = mode === 'face' || mode === 'fusion';
  return {
    doHands: cameraOn && wantsHands,
    doFace: cameraOn && wantsFace,
    // 融合模式面部每 2 帧跑一次；纯面部模式仍每帧（Live2D / 多脸不受影响）
    faceEvery: mode === 'fusion' ? 2 : 1,
    interval: resultInterval,
  };
}

function pushVisionConfig() {
  vision.configure(visionFlags());
}

function adaptInterval(now, msg) {
  if (now - lastAdaptAt < 1500 || !msg.ts) return;
  lastAdaptAt = now;
  const rtt = Math.max(0, now - msg.ts);
  const next = rtt < 22 ? 16 : rtt < 38 ? 24 : rtt < 70 ? 33 : 50;
  if (next === resultInterval) {
    adaptCandidate = 0;
    adaptCount = 0;
    return;
  }
  // 需要连续两次得到同一档位才切换，避免延迟在阈值附近反复抖动
  if (next === adaptCandidate) adaptCount++;
  else {
    adaptCandidate = next;
    adaptCount = 1;
  }
  if (adaptCount >= 2) {
    resultInterval = next;
    adaptCandidate = 0;
    adaptCount = 0;
    pushVisionConfig();
  }
}

function delegateLabel(mode) {
  if (vision.ready) {
    if (mode === 'hand') return vision.delegates.hands || 'CPU';
    if (mode === 'face') return vision.delegates.face || 'CPU';
    if (mode === 'fusion') return [vision.delegates.hands, vision.delegates.face].filter(Boolean).join('+') || 'CPU';
    return '—';
  }
  if (mode === 'hand') return tracker?.delegate || 'GPU';
  if (mode === 'face') return faceTracker?.delegate || 'GPU';
  if (mode === 'fusion') return [tracker?.delegate, faceTracker?.delegate].filter(Boolean).join('+') || 'GPU';
  return '—';
}

function setupWorkCanvas() {
  const vw = video.videoWidth || 960;
  const vh = video.videoHeight || 540;
  workH = 256;
  workW = Math.max(256, Math.round((workH * vw) / vh));
  if (typeof OffscreenCanvas !== 'undefined') {
    if (!workOff || workOff.width !== workW || workOff.height !== workH) {
      workOff = new OffscreenCanvas(workW, workH);
      workCtx = workOff.getContext('2d');
    }
  } else {
    workCanvas = document.createElement('canvas');
    workCanvas.width = workW;
    workCanvas.height = workH;
    workCtx = workCanvas.getContext('2d');
  }
}

async function sendVisionFrame(now, mode, doHands, doFace) {
  if (!vision.ready || vision.busy || !workCtx) return;
  try {
    workCtx.drawImage(video, 0, 0, workW, workH);
    let bitmap;
    if (workOff) bitmap = workOff.transferToImageBitmap();
    else bitmap = await createImageBitmap(workCanvas);
    if (!vision.ready || vision.busy || state.mode !== mode) {
      try { bitmap.close(); } catch {}
      return;
    }
    if (!vision.detect({ bitmap, ts: now, doHands, doFace })) {
      try { bitmap.close(); } catch {}
    }
  } catch (err) {
    console.warn('[vision] frame send failed', err);
  }
}

function onVisionResult(msg) {
  if (msg.error) console.warn('[vision]', msg.error);
  if (Array.isArray(msg.hands) && (state.mode === 'hand' || state.mode === 'fusion')) {
    activeHands = normalizeHands(msg.hands);
    if (!msg.hands.length) prevGestures.clear();
  }
  if (Array.isArray(msg.faces) && (state.mode === 'face' || state.mode === 'fusion')) {
    activeFaces = msg.faces;
    if (msg.faces.length) lastFaceSeen = performance.now();
  }
  if (!msg.error) {
    const nowMs = performance.now();
    if (lastVisionResultAt) {
      // 检测变慢（低端 GPU / CPU 回退）时放宽手势时间窗，避免一次挥动跨不到第二次结果
      const gap = clamp(nowMs - lastVisionResultAt, 1, 2000);
      visionResultGap = visionResultGap * 0.75 + gap * 0.25;
    }
    lastVisionResultAt = nowMs;
    lastResultAt = nowMs;
    resultSeen = true;
    visionResultCount++;
    processControls(lastResultAt);
    if (pageIndex === PARTICLES_PAGE) pushParticleInputs(lastResultAt);
    a11y?.update(activeHands, activeFaces, lastResultAt);
    adaptInterval(lastResultAt, msg);
  }
}

function gestureWindowMs() {
  return clamp(visionResultGap * 2.2, 320, 1400);
}

async function ensureHandTracker() {
  if (tracker) return tracker;
  tracker = new HandTracker();
  setStatus('加载手势模型…', 'busy');
  await tracker.init({
    onStatus: (msg) => { setOnboardStatus(msg); setStatus(msg, 'busy'); },
  });
  return tracker;
}
async function ensureFaceTracker() {
  if (faceTracker) return faceTracker;
  faceTracker = new FaceTracker();
  setStatus('加载面部模型…', 'busy');
  await faceTracker.init({
    onStatus: (msg) => { setOnboardStatus(msg); setStatus(msg, 'busy'); },
  });
  return faceTracker;
}
/* ============================================================
 *  摄像头与模式
 * ============================================================ */
/* ============================================================
 *  摄像头授权 / 设备选择
 * ============================================================ */
function cameraErrorText(err) {
  const name = (err && err.name) || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '摄像头权限被拒绝：请在浏览器地址栏或系统隐私设置中允许摄像头，再点“刷新摄像头”';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有检测到摄像头：请连接摄像头后点“刷新摄像头”';
  if (name === 'NotReadableError' || name === 'TrackStartError') return '摄像头被其他程序占用或无法启动：请关闭占用摄像头的程序后重试';
  if (name === 'OverconstrainedError') return '所选摄像头不可用，请重新选择';
  return '摄像头启动失败：' + ((err && err.message) || name || '未知错误');
}

function saveCameraId() {
  try { localStorage.setItem('mocap.cameraId', state.cameraId || ''); } catch {}
}

function setCameraStatus(text, isError = false) {
  for (const id of ['cameraStatus', 'onboardCameraStatus']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = text;
    el.classList.toggle('error', !!isError);
  }
  updateCameraChip();
}

function currentCameraLabel() {
  if (remoteIsSelected()) {
    if (state.camera) return '手机无线摄像头（局域网）';
    if (remoteUI.state === REMOTE_CAMERA_STATES.WAITING || remoteUI.state === REMOTE_CAMERA_STATES.CONNECTING) return '手机无线摄像头（等待配对）';
    return '手机无线摄像头（局域网）';
  }
  const cam = state.cameraId ? state.cameraDevices.find((d) => d.deviceId === state.cameraId) : null;
  if (cam) return cam.label || '已选择摄像头';
  if (state.camera) {
    const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
    const settings = track && track.getSettings ? track.getSettings() : null;
    const live = settings && state.cameraDevices.find((d) => d.deviceId === settings.deviceId);
    return (live && live.label) || '摄像头已连接';
  }
  if (state.cameraId) return '已保存的摄像头';
  if (state.cameraDevices.length) return `摄像头（${state.cameraDevices.length}）`;
  return state.cameraPermission === 'denied' ? '摄像头被拒绝' : '检测摄像头';
}

function updateCameraChip() {
  const text = $('cameraChipText');
  const dot = $('cameraChipDot');
  const chip = $('cameraChip');
  const hint = $('cameraStatusHint');
  const label = currentCameraLabel();
  if (text) text.textContent = label;
  if (chip) chip.title = state.camera ? `当前摄像头：${label}（点击选择 / 切换）` : '选择摄像头 / 检测摄像头权限';
  if (dot) {
    const remoteIssue = remoteIsSelected() && (remoteUI.state === REMOTE_CAMERA_STATES.ERROR || remoteUI.state === REMOTE_CAMERA_STATES.DISCONNECTED);
    dot.className = 'camera-chip-dot'
      + (state.camera ? ' on' : (state.cameraPermission === 'denied' || state.cameraPermission === 'error' || remoteIssue) ? ' error' : '');
  }
  if (hint) {
    if (remoteIsSelected()) {
      hint.textContent = state.camera ? '已连接'
        : remoteUI.state === REMOTE_CAMERA_STATES.ERROR || remoteUI.state === REMOTE_CAMERA_STATES.DISCONNECTED ? '配对失败'
          : remoteUI.state === REMOTE_CAMERA_STATES.WAITING || remoteUI.state === REMOTE_CAMERA_STATES.CONNECTING ? '扫码配对'
            : '局域网';
    } else {
      hint.textContent = state.camera ? '已连接'
        : state.cameraPermission === 'denied' || state.cameraPermission === 'error' ? '未授权'
          : state.cameraDevices.length ? `${state.cameraDevices.length} 个` : '未授权';
    }
  }
}

function syncCameraSelects() {
  const cams = state.cameraDevices || [];
  const options = [
    { value: '', label: '默认摄像头' + (cams.length ? '' : '（未检测）') },
    { value: REMOTE_CAMERA_ID, label: REMOTE_CAMERA_LABEL },
  ];
  cams.forEach((d, i) => options.push({ value: d.deviceId, label: d.label || `摄像头 ${i + 1}` }));
  if (state.cameraId && state.cameraId !== REMOTE_CAMERA_ID && !cams.some((d) => d.deviceId === state.cameraId)) {
    options.push({ value: state.cameraId, label: '已保存的摄像头（当前不可用）' });
  }
  for (const id of ['cameraSelect', 'onboardCameraSelect']) {
    const sel = $(id);
    if (!sel) continue;
    sel.innerHTML = '';
    for (const o of options) {
      const el = document.createElement('option');
      el.value = o.value;
      el.textContent = o.label;
      sel.appendChild(el);
    }
    sel.value = options.some((o) => o.value === state.cameraId) ? state.cameraId : '';
  }
  const isRemote = remoteIsSelected();
  const cameraRefresh = $('cameraRefresh');
  if (cameraRefresh) cameraRefresh.textContent = isRemote ? '显示配对二维码' : '刷新摄像头';
  const onboardRefresh = $('onboardCameraRefresh');
  if (onboardRefresh) onboardRefresh.textContent = isRemote ? '显示配对二维码' : '检测摄像头';
  updateCameraChip();
}

async function refreshCameraDevices(announce = false) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    state.cameraDevices = [];
    syncCameraSelects();
    if (announce) setCameraStatus('当前环境不支持摄像头枚举', true);
    return;
  }
  try {
    const list = await navigator.mediaDevices.enumerateDevices();
    state.cameraDevices = list.filter((d) => d.kind === 'videoinput');
  } catch {
    state.cameraDevices = [];
  }
  // 已在捕捉但之前没保存设备 ID 时，把正在用的设备记为选择
  if (state.camera && !state.cameraId) {
    const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
    const id = track && track.getSettings ? track.getSettings().deviceId : '';
    if (id) { state.cameraId = id; saveCameraId(); }
  }
  syncCameraSelects();
  if (announce) {
    setCameraStatus(state.cameraDevices.length
      ? `已发现 ${state.cameraDevices.length} 个摄像头，请选择要使用的设备`
      : '未发现摄像头：请检查摄像头连接和系统隐私权限', state.cameraDevices.length === 0);
  }
}

async function requestCameraPermission() {
  if (remoteIsSelected()) {
    if (state.camera && remoteUI.state === REMOTE_CAMERA_STATES.CONNECTED) {
      showRemoteModal();
      setCameraStatus('手机无线摄像头已连接');
      return true;
    }
    try {
      await beginRemotePairing(true);
      return true;
    } catch {
      return false;
    }
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setCameraStatus('当前环境不支持摄像头（需要 localhost / HTTPS）', true);
    return false;
  }
  if (state.camera || state.cameraPermission === 'granted') {
    await refreshCameraDevices();
    setCameraStatus(state.cameraDevices.length
      ? `已授权，发现 ${state.cameraDevices.length} 个摄像头`
      : '已授权，但未发现摄像头', state.cameraDevices.length === 0);
    return state.cameraDevices.length > 0;
  }
  setCameraStatus('正在请求摄像头权限…');
  try {
    const probe = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 360 } }, audio: false });
    probe.getTracks().forEach((t) => t.stop());
    state.cameraPermission = 'granted';
    await refreshCameraDevices();
    setCameraStatus(state.cameraDevices.length
      ? `已授权，发现 ${state.cameraDevices.length} 个摄像头，请选择后开始捕捉`
      : '已授权，但未发现摄像头', state.cameraDevices.length === 0);
    return state.cameraDevices.length > 0;
  } catch (err) {
    state.cameraPermission = (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) ? 'denied' : 'error';
    await refreshCameraDevices();
    setCameraStatus(cameraErrorText(err), true);
    return false;
  }
}

function cameraBaseVideo() {
  return { width: { ideal: 640 }, height: { ideal: 360 }, facingMode: 'user' };
}

async function openCameraStream() {
  if (remoteIsSelected()) {
    throw new Error('手机无线摄像头通过二维码配对连接，请使用配对弹窗');
  }
  if (state.cameraId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: { ...cameraBaseVideo(), deviceId: { exact: state.cameraId } }, audio: false,
      });
    } catch (err) {
      if (['OverconstrainedError', 'NotFoundError', 'NotReadableError'].includes(err && err.name)) {
        state.cameraId = '';
        saveCameraId();
        await refreshCameraDevices();
      } else {
        throw err;
      }
    }
  }
  return navigator.mediaDevices.getUserMedia({ video: cameraBaseVideo(), audio: false });
}

function rememberActiveCamera() {
  if (remoteIsSelected()) {
    void refreshCameraDevices();
    return;
  }
  const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
  const id = track && track.getSettings ? track.getSettings().deviceId : '';
  if (id && id !== state.cameraId) {
    state.cameraId = id;
    saveCameraId();
  }
  void refreshCameraDevices();
}

/* ============================================================
 *  手机无线摄像头（局域网）：WebRTC 配对 + 二维码弹窗
 * ============================================================ */
function remoteIsSelected() {
  return state.cameraId === REMOTE_CAMERA_ID;
}

function remoteInstance() {
  if (!remoteUI.instance) {
    remoteUI.instance = createRemoteCamera({
      onState: onRemoteState,
      onError: onRemoteError,
    });
  }
  return remoteUI.instance;
}

function showRemoteModal() {
  const modal = $('remoteModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  remoteUI.modalOpen = true;
  renderRemoteModal();
}

function hideRemoteModal() {
  const modal = $('remoteModal');
  if (modal) modal.classList.add('hidden');
  remoteUI.modalOpen = false;
}

function renderRemoteModal() {
  const modal = $('remoteModal');
  if (!modal) return;
  const pairing = remoteUI.pairing;
  const st = remoteUI.state;
  const qr = $('remoteQr');
  const wrap = qr ? qr.closest('.remote-qr-wrap') : null;
  const placeholder = $('remoteQrPlaceholder');
  const statusEl = $('remoteStatus');
  const dot = $('remoteDot');
  const hint = $('remoteHint');
  const urlInput = $('remoteUrl');
  const copyBtn = $('remoteCopy');
  const retry = $('remoteRetry');
  const hostRow = $('remoteHostRow');
  const hostSelect = $('remoteHostSelect');
  let hasQr = false;
  if (pairing) {
    const hosts = Array.isArray(pairing.hosts) && pairing.hosts.length ? pairing.hosts : (pairing.host ? [pairing.host] : []);
    if (!remoteUI.host || !hosts.includes(remoteUI.host)) {
      let preferred = '';
      try { preferred = localStorage.getItem('mocap.remoteHost') || ''; } catch {}
      remoteUI.host = hosts.includes(preferred) ? preferred : (pairing.host || hosts[0] || '');
    }
    const picked = (pairing.urls || []).find((u) => u.host === remoteUI.host);
    const selectedUrl = (picked && picked.url) || pairing.url;
    if (urlInput && urlInput.value !== selectedUrl) urlInput.value = selectedUrl;
    const qrSrc = remoteUI.host && remoteUI.host !== pairing.host
      ? (remoteUI.qrByHost[remoteUI.host] || '')
      : pairing.qrDataUrl;
    hasQr = !!qrSrc;
    if (qr && qrSrc && qr.getAttribute('src') !== qrSrc) qr.src = qrSrc;
    else if (qr && !qrSrc) qr.removeAttribute('src');
    if (copyBtn) copyBtn.disabled = !selectedUrl;
    if (hostRow && hostSelect) {
      const many = hosts.length > 1;
      hostRow.classList.toggle('hidden', !many);
      if (many) {
        const sig = hosts.join('|');
        if (hostSelect.dataset.sig !== sig) {
          hostSelect.dataset.sig = sig;
          hostSelect.textContent = '';
          for (const h of hosts) {
            const opt = document.createElement('option');
            opt.value = h;
            opt.textContent = `${h}（${pairing.url.includes(`//${h}:`) ? '当前推荐' : '备用网卡'}）`;
            hostSelect.appendChild(opt);
          }
        }
        if (hostSelect.value !== remoteUI.host) hostSelect.value = remoteUI.host;
      }
    }
    if (!qrSrc && remoteUI.host && remoteUI.host !== pairing.host) void ensureRemoteHostQr(remoteUI.host);
  } else {
    if (qr) qr.removeAttribute('src');
    if (urlInput) urlInput.value = '';
    if (copyBtn) copyBtn.disabled = true;
    if (hostRow) hostRow.classList.add('hidden');
    remoteUI.host = '';
    remoteUI.qrByHost = {};
  }
  if (wrap) {
    wrap.classList.toggle('is-loading', !pairing || !hasQr);
    wrap.classList.toggle('is-connected', st === REMOTE_CAMERA_STATES.CONNECTED);
  }
  let text = '正在准备配对…';
  let dotCls = '';
  let hintText = (pairing && pairing.hints && pairing.hints.firewall) || '若手机打不开页面：检查 Windows 防火墙是否允许 Node.js 访问专用网络，或确认当前 Wi-Fi 未开启“AP 隔离”。';
  let hintCls = '';
  if (st === REMOTE_CAMERA_STATES.WAITING) {
    text = '等待手机扫码连接…';
    dotCls = 'waiting';
    const cert = pairing && pairing.hints && pairing.hints.cert;
    const firewall = pairing && pairing.hints && pairing.hints.firewall;
    hintText = [cert, firewall].filter(Boolean).join(' ') || hintText;
  } else if (st === REMOTE_CAMERA_STATES.CONNECTING) {
    text = '手机已扫码，正在建立视频连接…';
    dotCls = 'waiting';
    hintText = (pairing && pairing.hints && pairing.hints.privacy) || 'WebRTC 点对点直连，画面不经过云端。';
  } else if (st === REMOTE_CAMERA_STATES.CONNECTED) {
    text = '已连接：手机画面正在传输';
    dotCls = 'connected';
    hintCls = 'ok';
    hintText = '已连接。可以关闭此窗口，然后开始手势 / 面部捕捉；手机端切到后台或锁屏可能会中断画面。';
  } else if (st === REMOTE_CAMERA_STATES.DISCONNECTED) {
    text = '手机连接已断开，等待重连…';
    dotCls = 'error';
    hintCls = 'error';
    hintText = '检查手机页面是否仍在前台、手机与电脑 Wi-Fi 是否正常；如无法恢复，点“重新生成二维码”。';
  } else if (st === REMOTE_CAMERA_STATES.ERROR) {
    text = remoteUI.error || '手机摄像头配对失败';
    dotCls = 'error';
    hintCls = 'error';
    hintText = remoteUI.error || hintText;
  } else if (st === REMOTE_CAMERA_STATES.CLOSED) {
    text = '配对已关闭';
  }
  if (statusEl) statusEl.textContent = text;
  if (dot) dot.className = 'remote-dot' + (dotCls ? ' ' + dotCls : '');
  if (hint) {
    hint.textContent = hintText;
    hint.className = 'remote-hint' + (hintCls ? ' ' + hintCls : '');
  }
  if (placeholder) {
    placeholder.textContent = st === REMOTE_CAMERA_STATES.WAITING ? '等待手机扫码…'
      : st === REMOTE_CAMERA_STATES.ERROR ? '二维码不可用'
        : st === REMOTE_CAMERA_STATES.CONNECTED ? '已连接' : '正在生成二维码…';
  }
  if (retry) retry.disabled = st === REMOTE_CAMERA_STATES.CONNECTING;
}

async function ensureRemoteHostQr(host) {
  const pairing = remoteUI.pairing;
  if (!pairing || !host || host === pairing.host) return;
  if (remoteUI.qrByHost[host] || remoteUI.qrFetching === host) return;
  const entry = (pairing.urls || []).find((u) => u.host === host);
  if (!entry || !entry.url) return;
  remoteUI.qrFetching = host;
  try {
    const res = await fetch(`/remote-qr?url=${encodeURIComponent(entry.url)}&format=json`, { cache: 'no-store' });
    const data = await res.json().catch(() => null);
    const dataUrl = data && (data.dataUrl || data.qrDataUrl);
    if (dataUrl) remoteUI.qrByHost[host] = dataUrl;
  } catch {}
  if (remoteUI.qrFetching === host) remoteUI.qrFetching = '';
  if (remoteUI.modalOpen) renderRemoteModal();
}

function onRemoteState(nextState, detail) {
  remoteUI.state = nextState;
  if (detail && detail.pairing) {
    if (remoteUI.pairing !== detail.pairing) {
      remoteUI.qrByHost = {};
      remoteUI.host = '';
    }
    remoteUI.pairing = detail.pairing;
  }
  clearTimeout(remoteUI.hideTimer);
  if (nextState === REMOTE_CAMERA_STATES.WAITING) {
    remoteUI.error = '';
    setCameraStatus('手机无线摄像头：等待手机扫码连接');
  } else if (nextState === REMOTE_CAMERA_STATES.CONNECTING) {
    setCameraStatus('手机已扫码，正在建立视频连接…');
  } else if (nextState === REMOTE_CAMERA_STATES.CONNECTED) {
    remoteUI.error = '';
    setCameraStatus('手机无线摄像头已连接');
    if (remoteIsSelected()) {
      remoteUI.hideTimer = setTimeout(() => {
        if (remoteUI.state === REMOTE_CAMERA_STATES.CONNECTED) hideRemoteModal();
      }, state.camera ? 320 : 900);
    }
  } else if (nextState === REMOTE_CAMERA_STATES.DISCONNECTED) {
    setCameraStatus('手机摄像头连接断开，等待重连…', true);
  } else if (nextState === REMOTE_CAMERA_STATES.CLOSED) {
    hideRemoteModal();
  }
  if (remoteUI.modalOpen) renderRemoteModal();
  updateCameraChip();
}

function onRemoteError(err) {
  const message = (err && err.message) || '手机摄像头连接失败';
  remoteUI.error = message;
  remoteUI.state = REMOTE_CAMERA_STATES.ERROR;
  clearTimeout(remoteUI.hideTimer);
  if (state.camera && remoteIsSelected()) {
    // 已连接后断开 / 错误：停止当前捕捉，保留错误弹窗供重试
    stopCapture(false);
    remoteUI.error = message;
    remoteUI.state = REMOTE_CAMERA_STATES.ERROR;
  }
  showRemoteModal();
  renderRemoteModal();
  setCameraStatus(message, true);
  setStatus(message, 'error');
}

async function beginRemotePairing(force = false) {
  const inst = remoteInstance();
  const live = [REMOTE_CAMERA_STATES.WAITING, REMOTE_CAMERA_STATES.CONNECTING, REMOTE_CAMERA_STATES.CONNECTED].includes(inst.state);
  if (!force && live && remoteUI.pairing) {
    showRemoteModal();
    return remoteUI.pairing;
  }
  clearTimeout(remoteUI.hideTimer);
  remoteUI.error = '';
  remoteUI.pairing = null;
  remoteUI.state = REMOTE_CAMERA_STATES.WAITING;
  showRemoteModal();
  setCameraStatus('手机无线摄像头：正在生成配对二维码…');
  try {
    const pairing = await inst.startPairing();
    remoteUI.pairing = pairing;
    remoteUI.qrByHost = {};
    remoteUI.host = '';
    remoteUI.state = inst.state;
    if (remoteUI.modalOpen) renderRemoteModal();
    if (remoteUI.state === REMOTE_CAMERA_STATES.WAITING) setCameraStatus('手机无线摄像头：等待手机扫码连接');
    return pairing;
  } catch (err) {
    if (err && err.code === 'cancelled') return null;
    remoteUI.error = (err && err.message) || '无法生成配对二维码';
    remoteUI.state = REMOTE_CAMERA_STATES.ERROR;
    showRemoteModal();
    setCameraStatus(remoteUI.error, true);
    throw err;
  }
}

async function waitRemoteStream(timeoutMs = 120000) {
  const inst = remoteInstance();
  const live = [REMOTE_CAMERA_STATES.WAITING, REMOTE_CAMERA_STATES.CONNECTING, REMOTE_CAMERA_STATES.CONNECTED].includes(inst.state);
  if (!live || !remoteUI.pairing) await beginRemotePairing();
  showRemoteModal();
  return inst.waitForStream(timeoutMs);
}

function stopRemoteSession() {
  clearTimeout(remoteUI.hideTimer);
  if (remoteUI.instance) {
    try { remoteUI.instance.stop(); } catch {}
  }
  remoteUI.pairing = null;
  remoteUI.error = '';
  remoteUI.state = REMOTE_CAMERA_STATES.IDLE;
  hideRemoteModal();
  updateCameraChip();
}

function cancelRemotePairing() {
  const wasCapturing = state.camera && remoteIsSelected();
  stopRemoteSession();
  if (wasCapturing) stopCapture(false);
  if (remoteIsSelected()) {
    state.cameraId = '';
    saveCameraId();
    syncCameraSelects();
  }
  setCameraStatus('已取消手机无线摄像头配对');
  setStatus('已取消手机摄像头配对');
  updateCameraChip();
}

async function retryRemotePairing() {
  if (state.camera && remoteIsSelected()) stopCapture(false);
  remoteUI.error = '';
  try {
    await beginRemotePairing(true);
  } catch {}
}

async function copyRemoteUrl() {
  const input = $('remoteUrl');
  const url = (input && input.value) || (remoteUI.pairing && remoteUI.pairing.url) || '';
  if (!url) return;
  let ok = false;
  try {
    await navigator.clipboard.writeText(url);
    ok = true;
  } catch {
    try {
      input.focus();
      input.select();
      ok = document.execCommand('copy');
    } catch {}
  }
  const btn = $('remoteCopy');
  if (btn) {
    const old = btn.textContent;
    btn.textContent = ok ? '已复制' : '请手动复制';
    setTimeout(() => { btn.textContent = old; }, 1400);
  }
}

function initRemoteUI() {
  const close = $('remoteClose');
  if (close) close.addEventListener('click', () => hideRemoteModal());
  const retry = $('remoteRetry');
  if (retry) retry.addEventListener('click', () => { void retryRemotePairing(); });
  const cancel = $('remoteCancel');
  if (cancel) cancel.addEventListener('click', cancelRemotePairing);
  const copy = $('remoteCopy');
  if (copy) copy.addEventListener('click', () => { void copyRemoteUrl(); });
  const url = $('remoteUrl');
  if (url) url.addEventListener('focus', () => url.select());
  const hostSelect = $('remoteHostSelect');
  if (hostSelect) {
    hostSelect.addEventListener('change', () => {
      remoteUI.host = hostSelect.value;
      try { localStorage.setItem('mocap.remoteHost', remoteUI.host); } catch {}
      renderRemoteModal();
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && remoteUI.modalOpen) {
      hideRemoteModal();
      event.stopPropagation();
    }
  });
  renderRemoteModal();
}

async function applyCameraSelection(deviceId) {
  const target = deviceId || '';
  const prevId = state.cameraId;
  const wasRemote = prevId === REMOTE_CAMERA_ID;
  const nowRemote = target === REMOTE_CAMERA_ID;
  if (nowRemote) {
    state.cameraId = REMOTE_CAMERA_ID;
    saveCameraId();
    syncCameraSelects();
    if (!state.camera) {
      setCameraStatus('手机无线摄像头：扫描二维码连接手机');
      try { await beginRemotePairing(true); } catch {}
      return;
    }
    setCameraStatus('正在切换到手机无线摄像头…');
    const prev = stream;
    if (prev) {
      try { prev.getTracks().forEach((t) => t.stop()); } catch {}
      stream = null;
    }
    try {
      const next = await waitRemoteStream();
      stream = next;
      video.srcObject = next;
      await video.play();
      state.camera = true;
      state.cameraPermission = 'granted';
      restartTrackPump();
      hideRemoteModal();
      setCameraStatus('已切换到手机无线摄像头');
      setStatus(`手机摄像头已连接 · ${MODE_LABEL[state.mode] || '捕捉中'}`);
      updateCameraChip();
    } catch (err) {
      if (err && err.code === 'cancelled') {
        setCameraStatus('已取消手机无线摄像头切换');
        return;
      }
      remoteUI.error = (err && err.message) || '手机摄像头连接失败';
      remoteUI.state = REMOTE_CAMERA_STATES.ERROR;
      setCameraStatus(remoteUI.error, true);
      // 优先恢复原摄像头；原摄像头本来就是手机时无法恢复
      state.cameraId = prevId;
      saveCameraId();
      syncCameraSelects();
      if (prevId !== REMOTE_CAMERA_ID) {
        try {
          const back = await openCameraStream();
          stream = back;
          video.srcObject = back;
          await video.play();
          state.camera = true;
          restartTrackPump();
          setCameraStatus('切换失败，已恢复原摄像头：' + cameraErrorText(err), true);
          hideRemoteModal();
          return;
        } catch {}
      }
      state.camera = false;
      stream = null;
      stopTrackPump();
      showRemoteModal();
      setCameraStatus(remoteUI.error, true);
    }
    return;
  }
  // 切回本地摄像头
  if (wasRemote) {
    if (remoteUI.instance) { try { remoteUI.instance.stop(); } catch {} }
    remoteUI.pairing = null;
    remoteUI.error = '';
    remoteUI.state = REMOTE_CAMERA_STATES.IDLE;
    clearTimeout(remoteUI.hideTimer);
    hideRemoteModal();
  }
  state.cameraId = target;
  saveCameraId();
  syncCameraSelects();
  if (!state.camera) {
    setCameraStatus(target ? '已选择摄像头；开始捕捉后生效' : '使用默认摄像头；开始捕捉后生效');
    return;
  }
  const prev = stream;
  setCameraStatus('正在切换摄像头…');
  if (prev) {
    try { prev.getTracks().forEach((t) => t.stop()); } catch {}
    stream = null;
  }
  try {
    const next = await openCameraStream();
    stream = next;
    video.srcObject = next;
    await video.play();
    state.camera = true;
    state.cameraPermission = 'granted';
    rememberActiveCamera();
    restartTrackPump();
    setCameraStatus('摄像头已切换');
  } catch (err) {
    // 切新摄像头失败时尝试恢复旧设备，避免黑屏
    state.cameraId = prevId;
    saveCameraId();
    syncCameraSelects();
    if (prevId !== REMOTE_CAMERA_ID) {
      try {
        const back = await openCameraStream();
        stream = back;
        video.srcObject = back;
        await video.play();
        state.camera = true;
        restartTrackPump();
        setCameraStatus('切换失败，已恢复原摄像头：' + cameraErrorText(err), true);
        return;
      } catch {}
    }
    state.camera = false;
    stream = null;
    stopTrackPump();
    setCameraStatus(cameraErrorText(err), true);
    setStatus('摄像头切换失败：请重新点“检测摄像头”授权', 'error');
  }
}

function initCameraUI() {
  initRemoteUI();
  for (const id of ['cameraSelect', 'onboardCameraSelect']) {
    const sel = $(id);
    if (sel) sel.addEventListener('change', () => { void applyCameraSelection(sel.value); });
  }
  for (const id of ['cameraRefresh', 'onboardCameraRefresh']) {
    const btn = $(id);
    if (btn) btn.addEventListener('click', () => { void requestCameraPermission(); });
  }
  const chip = $('cameraChip');
  if (chip) chip.addEventListener('click', () => {
    const panel = $('panel');
    if (panel && panel.classList.contains('hidden')) panel.classList.remove('hidden');
    const block = $('cameraBlock');
    if (block && block.scrollIntoView) block.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (remoteIsSelected()) {
      if (remoteUI.modalOpen) return;
      if (remoteUI.state === REMOTE_CAMERA_STATES.ERROR || remoteUI.state === REMOTE_CAMERA_STATES.IDLE || !remoteUI.pairing) {
        void beginRemotePairing().catch(() => {});
      } else {
        showRemoteModal();
      }
      return;
    }
    if (!state.camera && state.cameraDevices.length === 0) void requestCameraPermission();
  });
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => { void refreshCameraDevices(); });
  }
  void refreshCameraDevices();
}

/* ============================================================
 *  无边框桌面外壳（pywebview / WebView2）
 * ============================================================ */
let desktopApi = null;
let shellMaximized = false;

function setShellMaximized(value) {
  shellMaximized = !!value;
  const btn = $('winMax');
  if (!btn) return;
  btn.title = shellMaximized ? '还原' : '最大化';
  btn.setAttribute('aria-label', btn.title);
  btn.classList.toggle('is-max', shellMaximized);
  btn.innerHTML = shellMaximized
    ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="8" y="8" width="10" height="10" rx="1.4"/><path d="M6 15V7.5A1.5 1.5 0 0 1 7.5 6H15"/></svg>'
    : '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="1.6"/></svg>';
}

function initDesktopShell() {
  const api = window.pywebview && window.pywebview.api;
  if (!api || desktopApi) return;
  desktopApi = api;
  document.body.classList.add('desktop-shell');
  const controls = $('windowControls');
  if (controls) controls.hidden = false;
  const min = $('winMin');
  if (min) min.addEventListener('click', () => { api.minimize && api.minimize(); });
  const max = $('winMax');
  if (max) max.addEventListener('click', () => {
    if (api.toggle_maximize) api.toggle_maximize();
    setTimeout(async () => {
      try { if (api.is_maximized) setShellMaximized(await api.is_maximized()); } catch {}
    }, 220);
  });
  const close = $('winClose');
  if (close) close.addEventListener('click', () => { api.close_window && api.close_window(); });
  if (api.is_maximized) api.is_maximized().then(setShellMaximized).catch(() => {});
  const titlebar = $('titlebar');
  if (titlebar) titlebar.addEventListener('dblclick', (event) => {
    if (!desktopApi) return;
    if (event.target.closest('button, select, input, a, .status, .camera-chip')) return;
    if (desktopApi.toggle_maximize) desktopApi.toggle_maximize();
    setTimeout(async () => {
      try { if (desktopApi.is_maximized) setShellMaximized(await desktopApi.is_maximized()); } catch {}
    }, 220);
  });
  updateCameraChip();
}

window.__mocapDesktopState = setShellMaximized;
window.addEventListener('pywebviewready', initDesktopShell);

// pywebview 的 API 注入时机可能早于模块脚本注册监听，补一个短轮询
function pollDesktopShell(attempts = 0) {
  initDesktopShell();
  if (desktopApi || attempts > 120) return;
  setTimeout(() => pollDesktopShell(attempts + 1), 120);
}

// 无障碍工作台：按需把现有捕捉切到所需模态（已有 fusion 时保留手 + 脸；否则补上另一种）
async function a11yEnsureCapture(need) {
  const hasHand = state.mode === 'hand' || state.mode === 'fusion';
  const hasFace = state.mode === 'face' || state.mode === 'fusion';
  if (state.camera) {
    if ((need === 'hand' && hasHand) || (need === 'face' && hasFace)) return true;
    await activateMode('fusion');
    return true;
  }
  await startCamera(need === 'hand' ? 'hand' : 'face');
  return true;
}

async function startCamera(targetMode = 'hand') {
  if (targetMode === 'pointer' || targetMode === IDLE_MODE) {
    stopCapture(false);
    return;
  }
  const useRemote = remoteIsSelected();
  if (!useRemote && !navigator.mediaDevices?.getUserMedia) {
    throw new Error('当前环境不支持摄像头（需要 https 或 localhost）');
  }
  if (state.camera) { await activateMode(targetMode); return; }
  setStatus('连接摄像头…', 'busy');
  setOnboardStatus('正在请求摄像头权限…');
  setCameraStatus('正在连接摄像头…');
  // 冷启动优化：等待摄像头权限的同时开始加载所选功能的模型 / wasm
  const featureWarm = targetMode === IDLE_MODE ? null : loadFeature(targetMode);
  if (useRemote) {
    try {
      stream = await waitRemoteStream(120000);
      video.srcObject = stream;
      await video.play();
      state.camera = true;
      state.cameraPermission = 'granted';
      setupWorkCanvas();
      hideOnboard();
      hideRemoteModal();
      updateCameraChip();
      setCameraStatus('手机无线摄像头已连接');
      if (featureWarm) await featureWarm.catch(() => {});
      await activateMode(targetMode);
    } catch (err) {
      if (err && err.code === 'cancelled') {
        setCameraStatus('已取消手机无线摄像头连接');
        setStatus('已取消手机摄像头连接');
        return;
      }
      const message = (err && err.message) || '手机摄像头连接失败';
      remoteUI.error = message;
      remoteUI.state = REMOTE_CAMERA_STATES.ERROR;
      setCameraStatus(message, true);
      setStatus(message, 'error');
      setOnboardStatus('手机摄像头没有连接成功：请查看配对窗口中的提示后重试。', true);
      showRemoteModal();
      renderRemoteModal();
    }
    return;
  }
  try {
    stream = await openCameraStream();
  } catch (err) {
    state.cameraPermission = (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) ? 'denied' : 'error';
    setCameraStatus(cameraErrorText(err), true);
    throw err;
  }
  video.srcObject = stream;
  await video.play();
  state.camera = true;
  state.cameraPermission = 'granted';
  setupWorkCanvas();
  hideOnboard();
  rememberActiveCamera();
  setCameraStatus('摄像头已连接');
  if (featureWarm) await featureWarm.catch(() => {});
  await activateMode(targetMode);
}

// 释放旧 Worker（模型、GPU 资源、缓存），实现“一次只加载一个功能”
function terminateVisionWorker() {
  featureLoadSeq++;
  featureLoadPromise = null;
  featureLoadTarget = '';
  vision.unload();
}

async function loadFeature(mode) {
  if (vision.ready && vision.feature === mode) return;
  if (featureLoadPromise && featureLoadTarget === mode) {
    await featureLoadPromise;
    return;
  }
  const seq = ++featureLoadSeq;
  vision.unload();
  featureGeneration++;
  if (mode === IDLE_MODE) return;
  // 释放不再使用的回退跟踪器
  const wantsHands = mode === 'hand' || mode === 'fusion';
  const wantsFace = mode === 'face' || mode === 'fusion';
  if (!wantsHands) tracker = null;
  if (!wantsFace) faceTracker = null;
  const need = { hands: wantsHands, face: wantsFace };
  const run = (async () => {
    try {
      setupWorkCanvas();
      await vision.load(mode);
      if (seq !== featureLoadSeq) return;
      resultInterval = 16;
      lastAdaptAt = 0;
      adaptCandidate = 0;
      adaptCount = 0;
      lastDetect = 0;
      pushVisionConfig();
    } catch (err) {
      if (seq !== featureLoadSeq) return;
      console.warn('[vision] Worker 推理不可用，回退主线程', err);
      if (need.hands) await ensureHandTracker();
      if (need.face) await ensureFaceTracker();
    }
  })();
  featureLoadTarget = mode;
  featureLoadPromise = run;
  try {
    await run;
  } finally {
    if (featureLoadPromise === run) {
      featureLoadPromise = null;
      featureLoadTarget = '';
    }
  }
}

function stopTrackPump() {
  trackPumpGen++;
  trackPumpActive = false;
  const p = trackPump;
  trackPump = null;
  try { if (p && p.reader) p.reader.cancel(); } catch {}
  try { if (p && p.reader && p.reader.releaseLock) p.reader.releaseLock(); } catch {}
}

function startTrackPump() {
  if (!state.tracking || !state.camera || !stream || typeof MediaStreamTrackProcessor === 'undefined') return false;
  const track = stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
  if (!track) return false;
  if (trackPumpActive && trackPump && trackPump.track === track) return true;
  stopTrackPump();
  let reader;
  try {
    const processor = new MediaStreamTrackProcessor({ track });
    reader = processor.readable.getReader();
  } catch (err) {
    console.warn('[track] MediaStreamTrackProcessor 不可用，回退 rAF 抓帧', err);
    return false;
  }
  const gen = ++trackPumpGen;
  trackPump = { reader, track, gen };
  trackPumpActive = true;
  (async () => {
    let last = 0;
    try {
      while (gen === trackPumpGen) {
        const { value: frame, done } = await reader.read();
        if (done || gen !== trackPumpGen) {
          try { if (frame) frame.close(); } catch {}
          break;
        }
        try {
          const now = performance.now();
          if (state.tracking && state.camera && vision.ready && state.mode !== IDLE_MODE && !vision.busy && now - last >= resultInterval) {
            last = now;
            if (!workCtx) setupWorkCanvas();
            try {
              workCtx.drawImage(frame, 0, 0, workW, workH);
              let bitmap;
              if (workOff) bitmap = workOff.transferToImageBitmap();
              else bitmap = await createImageBitmap(workCanvas);
              if (!vision.ready || vision.busy || state.mode === IDLE_MODE) {
                try { bitmap.close(); } catch {}
              } else {
                const flags = visionFlags();
                if (!vision.detect({ bitmap, ts: now, doHands: flags.doHands, doFace: flags.doFace })) {
                  try { bitmap.close(); } catch {}
                }
              }
            } catch (err) {
              console.warn('[track] frame failed', err);
            }
          }
        } finally {
          try { frame.close(); } catch {}
        }
      }
    } catch (err) {
      if (gen === trackPumpGen) console.warn('[track] pump stopped', err);
    } finally {
      if (gen === trackPumpGen) {
        trackPumpActive = false;
        trackPump = null;
      }
    }
  })();
  return true;
}

function restartTrackPump() {
  stopTrackPump();
  return startTrackPump();
}

async function activateMode(mode) {
  if (mode === 'pointer' || mode === IDLE_MODE) { stopCapture(false); return; }
  if (!FEATURE_SERVICES[mode]) { stopCapture(false); return; }
  if (!state.camera) { await startCamera(mode); return; }
  activeHands = [];
  activeFaces = [];
  prevGestures.clear();
  fingerHist.clear();
  palmHist.clear();
  hidePointerInteraction();
  resetSystemMouse();
  state.mode = mode;
  state.tracking = true;
  captureStartedAt = performance.now();
  resultSeen = false;
  visionStallWarned = false;
  syncModeUI();
  syncVideoClass();
  pushParticleInputs(performance.now(), true);
  a11y?.update(activeHands, activeFaces, performance.now());
  hideOnboard();
  setStatus(`正在加载${MODE_LABEL[mode]}模型…`, 'busy');
  await loadFeature(mode);
  if (state.mode !== mode) return;
  // 预热路径可能先于 camera / mode 就绪完成，这里再下发一次最新开关
  pushVisionConfig();
  // 首选摄像头轨道泵：页面隐藏 / 最小化 / 被遮挡时仍持续检测与鼠标控制
  startTrackPump();
  setStatus(`${labelOfMode(mode)} · ${delegateLabel(mode)}`, 'ok');
  setOnboardStatus('模型就绪');
  flash(0.06);
  if (state.page === LIVE2D_PAGE) {
    const hasFace = mode === 'face' || mode === 'fusion';
    if (hasFace) ensureLive2D();
    else ensureLive2DFaceMode();
  }
}

function fallbackToIdle() {
  stopCapture(false);
  setStatus('摄像头不可用，已停止捕捉', 'error');
    setCameraStatus('摄像头没有启动成功。请检查权限 / 是否被占用，然后点“刷新摄像头”重试', true);
  setOnboardStatus('摄像头没有启动成功。检查权限后重试，或使用 Live2D / 粒子库等功能页。', true);
  onboard.classList.remove('hidden');
}

function stopCamera() {
  stopTrackPump();
  stopRemoteSession();
  if (stream) {
    try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    stream = null;
  }
  try { video.srcObject = null; } catch {}
  state.camera = false;
  state.tracking = false;
  updateCameraChip();
}

function stopCapture(hide = true) {
  terminateVisionWorker();
  stopCamera();
  state.mode = IDLE_MODE;
  state.tracking = false;
  captureStartedAt = 0;
  resultSeen = false;
  visionStallWarned = false;
  activeHands = [];
  activeFaces = [];
  prevGestures.clear();
  fingerHist.clear();
  palmHist.clear();
  hidePointerInteraction();
  resetPointerGlobalState();
  pointerGlobal.active = false;
  overlayHide();
  resetSystemMouse();
  syncModeUI();
  syncVideoClass();
  pushParticleInputs(performance.now(), true);
  a11y?.update(activeHands, activeFaces, performance.now());
  if (hide) hideOnboard();
  setStatus('未开启捕捉 · 在右侧选择一种捕捉模式');
  if (state.page === LIVE2D_PAGE) ensureLive2D();
}

function setMode(mode) {
  if (!FEATURE_SERVICES[mode] || mode === IDLE_MODE) { stopCapture(false); return; }
  // Live2D 需要面部；手势模式下自动补上面部，保持手指翻页可用
  if (state.page === LIVE2D_PAGE && mode === 'hand') {
    showBriefToast('Live2D', '切换为手势+面部', '已切换');
    activateMode('fusion').catch(() => fallbackToIdle());
    return;
  }
  activateMode(mode).catch(() => fallbackToIdle());
}

function syncVideoClass() {
  // 不再显示摄像头画面，只保留关键点叠加；video 仅用于本地推理输入
  video.classList.remove('visible');
}

function ensureLive2DFaceMode() {
  if (!state.camera || !state.tracking) return;
  if (state.mode === 'face' || state.mode === 'fusion' || state.mode === IDLE_MODE) return;
  const target = state.mode === 'hand' ? 'fusion' : 'face';
  showBriefToast('Live2D', target === 'fusion' ? '切换到手势+面部' : '切换到面部捕捉', '自动');
  activateMode(target).catch(() => {});
}

function hideOnboard() {
  onboard.classList.add('hidden');
}

function videoLayout() {
  const vw = video.videoWidth || 16;
  const vh = video.videoHeight || 9;
  const W = cssSize.w;
  const H = cssSize.h;
  const scale = Math.max(W / vw, H / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  return { ox: (W - dw) / 2, oy: (H - dh) / 2, dw, dh, W, H };
}

function screenPoint(nx, ny, hand) {
  const L = videoLayout();
  let x = (L.ox + nx * L.dw) / L.W;
  const y = (L.oy + ny * L.dh) / L.H;
  if (state.mirror) x = 1 - x;
  return { x, y };
}


/* ============================================================
 *  Live2D 模型舞台
 * ============================================================ */
function setLive2DStatus(text, cls = '') {
  const el = $('live2dStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.remove('ok', 'error');
  if (cls) el.classList.add(cls);
}

function ensureLive2D() {
  if (live2dView) { live2dView.resize(); return Promise.resolve(); }
  if (live2dInitPromise) return live2dInitPromise;
  live2dInitPromise = (async () => {
    try {
      setLive2DStatus('正在加载 Live2D 引擎…');
      const mod = await import('./live2d.js');
      live2dView = new mod.Live2DView($('live2dCanvas'), $('live2dWrap'));
      live2dView.onStatus = (t) => setLive2DStatus(t);
      live2dView.onReaction = (info) => {
        if (!info) return;
        const tail = info.group ? ` · ${info.group}` : '';
        const exprTail = info.expr ? ` · 表情 ${info.expr}` : '';
        syncLive2DExprButtons();
        setLive2DStatus(`${info.label}${tail}${exprTail}`, 'ok');
      };
      live2dView.onReset = (kind) => {
        if (kind === 'dragged') setLive2DStatus('已移动模型 · 双击或点“复位模型”还原', 'ok');
        else setLive2DStatus('模型已复位到舞台中央（缩放 100%）', 'ok');
      };
      live2dView.onZoom = (z) => syncLive2DZoom(z);
      live2dView.setAuto(live2dAuto);
      live2dView.resize();
      live2dView.setActive(PAGES[state.page].id === 'live2d');
      document.querySelector('.page-live2d')?.classList.toggle('has-model', live2dLoaded);
      // 模型库（IndexedDB 恢复 / 扫描已保存文件夹）在后台初始化，不阻塞引擎与示例加载
      ensureLive2DLibrary().catch((err) => { console.warn('[live2d] library init failed', err); });
      if (!live2dLoaded) setLive2DStatus('引擎已就绪：选择文件夹扫描模型，或先点“示例 moc3 / 示例 moc2”');
    } catch (err) {
      console.error('[live2d] init failed', err);
      setLive2DStatus(`Live2D 引擎加载失败：${(err && err.message) || err}`, 'error');
    } finally {
      live2dInitPromise = null;
    }
  })();
  return live2dInitPromise;
}

// 同步缩放滑条 / 百分比显示（滚轮、按钮、双击复位都会触发）
function syncLive2DZoom(z) {
  const pct = Math.round(clamp(Number(z) || 1, 0.5, 6) * 100);
  const range = $('live2dZoomRange');
  if (range) range.value = String(pct);
  const label = $('live2dZoomValue');
  if (label) label.textContent = `${pct}%`;
}

function renderLive2DMotons(list) {
  const el = $('live2dMotion');
  if (!el) return;
  el.innerHTML = '';
  const items = (list || []).map((item) => (typeof item === 'string' ? { group: item, label: item } : item));
  items.forEach((item) => {
    const o = document.createElement('option');
    o.value = item.group;
    o.textContent = item.label === item.group ? item.group : `${item.label}（${item.group}）`;
    o.title = item.group;
    el.appendChild(o);
  });
  el.disabled = !items.length;
}

function renderLive2DExprs(list) {
  const el = $('live2dExprs');
  if (!el) return;
  el.innerHTML = '';
  const items = (list || []).map((item, i) => (typeof item === 'string'
    ? { name: item, label: '表情 ' + (i + 1), emotion: 'neutral', original: item }
    : item));
  items.slice(0, 20).forEach((hint, i) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.type = 'button';
    b.textContent = hint.label || hint.name;
    b.title = `${hint.label || '表情'} · ${hint.original || hint.name}${hint.emotion ? ' · ' + hint.emotion : ''}`;
    b.dataset.expr = hint.name;
    b.dataset.emotion = hint.emotion || 'neutral';
    b.addEventListener('click', () => {
      if (!live2dView) return;
      const manualActive = live2dView.currentExpr === hint.name && !live2dView.auto.currentAutoExpr;
      if (manualActive) {
        live2dView.resetExpression().then(() => {
          syncLive2DExprButtons();
          setLive2DStatus('表情：自动（再点一次表情可固定，自动随机表情已恢复）', 'ok');
        });
        return;
      }
      live2dView.setExpression(hint.name, i).then((ok) => {
        if (!ok) return;
        syncLive2DExprButtons();
        setLive2DStatus(`表情：${hint.label}（${hint.name}）· 保持中，再点一次取消`, 'ok');
      });
    });
    el.appendChild(b);
  });
  syncLive2DExprButtons();
}

function syncLive2DExprButtons() {
  const cur = live2dView && !live2dView.auto.currentAutoExpr ? live2dView.currentExpr : '';
  document.querySelectorAll('#live2dExprs .btn').forEach((b) => {
    const on = !!cur && b.dataset.expr === cur;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function renderLive2DReactions(list) {
  const el = $('live2dQuick');
  if (!el) return;
  el.innerHTML = '';
  (list || []).forEach((item) => {
    const b = document.createElement('button');
    b.className = 'btn';
    b.type = 'button';
    b.textContent = item.label;
    b.title = `播放动作：${item.group}`;
    b.dataset.group = item.group;
    b.addEventListener('click', () => {
      if (live2dView) live2dView.reactGroup(item.group);
    });
    el.appendChild(b);
  });
}

function renderLive2DAll(r) {
  const hints = (r && r.expressionHints) || (r && r.expressions) || [];
  const motions = (r && r.motionHints) || (r && r.motions) || [];
  renderLive2DMotons(motions);
  renderLive2DExprs(hints);
  renderLive2DReactions((r && r.quickReactions) || []);
}

function setLive2DAuto(on) {
  live2dAuto = !!on;
  try { localStorage.setItem('mocap.live2dAuto', live2dAuto ? '1' : '0'); } catch {}
  const el = $('live2dAutoToggle');
  if (el) el.checked = live2dAuto;
  if (live2dView) live2dView.setAuto(live2dAuto);
  syncLive2DExprButtons();
  if (live2dLoaded) {
    setLive2DStatus(live2dAuto
      ? '待机表演：开（自动待机动作 / 眼神跟随鼠标 / 随机表情）'
      : '待机表演：关（保留眨眼 / 呼吸与面部驱动）', 'ok');
  }
  return live2dAuto;
}

/* ---------- Live2D 模型库：文件夹扫描 / 多模型切换 / 记忆 ---------- */
function escHtml(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function live2dRootId() {
  return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 本机文件夹在模型库里的显示名：取路径末两级（如 “中文目录/01”），完整路径放 title
function localRootDisplayName(p) {
  const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
  if (!parts.length) return '本机文件夹';
  if (parts.length === 1) return parts[0];
  const tail = parts.slice(-2).join('/');
  // 盘符路径（C:\foo）保留盘符语义；只显示末两级即可，完整路径在悬停提示里
  return tail.replace(/^([A-Za-z]):\//, '$1:/');
}

function attachLive2DEntries(root, entries) {
  return (entries || []).map((e) => ({
    ...e,
    rootId: root.id,
    key: `${root.id}:${e.modelPath}`,
    source: root.local ? 'local' : (root.transient ? 'files' : 'handle'),
  }));
}

function applyLive2DScan(root, scan) {
  root.entries = attachLive2DEntries(root, (scan && scan.entries) || []);
  root.scanInfo = {
    errors: (scan && scan.errors) || [],
    truncated: !!(scan && scan.truncated),
    fileCount: (scan && scan.fileCount) || 0,
  };
  root.scanError = '';
  if (root.local) {
    if (scan && scan.token) root.token = scan.token;
    if (scan && scan.root) root.path = scan.root;
  }
}

function live2dAllModels() {
  const out = [];
  for (const root of live2dLibrary.roots) for (const entry of root.entries) out.push({ root, entry });
  return out;
}

function live2dEntryByKey(key) {
  for (const root of live2dLibrary.roots) {
    const entry = root.entries.find((e) => e.key === key);
    if (entry) return { root, entry };
  }
  return null;
}

function live2dLibrarySnapshot() {
  const models = live2dAllModels().map(({ root, entry }) => ({
    key: entry.key, rootId: root.id, rootName: root.name, transient: !!root.transient,
    modelPath: entry.modelPath, name: entry.name, kind: entry.kind,
    motionCount: entry.motionCount || 0, expressionCount: entry.expressionCount || 0,
    error: entry.error || '', active: entry.key === live2dLibrary.activeKey,
    loading: entry.key === live2dLibrary.loadingKey,
  }));
  return {
    ready: live2dLibrary.ready,
    restored: live2dLibrary.restored,
    localApi: live2dLibrary.localApi,
    activeKey: live2dLibrary.activeKey,
    loadingKey: live2dLibrary.loadingKey,
    query: live2dLibrary.query,
    count: models.length,
    roots: live2dLibrary.roots.map((r) => ({
      id: r.id, name: r.name, transient: !!r.transient, permission: r.permission,
      local: !!r.local, path: r.path || '',
      entryCount: r.entries.length, scanError: r.scanError || '',
      scanInfo: r.scanInfo ? {
        errors: (r.scanInfo.errors || []).length,
        truncated: !!r.scanInfo.truncated,
        fileCount: r.scanInfo.fileCount || 0,
      } : null,
    })),
    models,
  };
}

function syncLive2DSelection() {
  const active = live2dLibrary.activeKey;
  const loading = live2dLibrary.loadingKey;
  document.querySelectorAll('#live2dModelList .l2d-model').forEach((el) => {
    const key = el.dataset.modelKey || '';
    const found = live2dEntryByKey(key);
    const err = found ? found.entry.error : '';
    const isActive = !!key && key === active;
    const isLoading = !!key && key === loading;
    el.classList.toggle('is-active', isActive);
    el.classList.toggle('is-loading', isLoading);
    el.classList.toggle('is-error', !!err);
    el.setAttribute('aria-selected', isActive ? 'true' : 'false');
    if (found) el.title = err ? `${found.entry.modelPath}\n加载失败：${err}` : found.entry.modelPath;
    const st = el.querySelector('.l2d-model-state');
    if (st) st.textContent = isLoading ? '加载中…' : err ? '加载失败' : isActive ? '当前' : '';
  });
  const setDemo = (id, kind) => {
    const el = $(id);
    if (!el) return;
    const on = active === `example:${kind}`;
    el.classList.toggle('is-active', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
  };
  setDemo('live2dDemoMoc3', 'moc3');
  setDemo('live2dDemoMoc2', 'moc2');
  const activeEl = document.querySelector('#live2dModelList .l2d-model.is-active');
  if (activeEl && (live2dLibrary.scrolledKey !== active || live2dLibrary.listDirty)) {
    try { activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch {}
    live2dLibrary.scrolledKey = active;
  }
  if (!active) live2dLibrary.scrolledKey = '';
  live2dLibrary.listDirty = false;
}

function renderLive2DLibrary() {
  const rootsEl = $('live2dRoots');
  const listEl = $('live2dModelList');
  if (!rootsEl || !listEl) return;
  const searchEl = $('live2dSearch');
  const hintEl = $('live2dLibHint');
  const statsEl = $('live2dLibStats');
  const all = live2dAllModels();
  const needsAuth = live2dLibrary.roots.some((r) => r.permission !== 'granted');
  const canLocal = live2dLibrary.localApi === true;
  if (hintEl) {
    hintEl.textContent = needsAuth
      ? '有已保存的文件夹需要重新授权：点文件夹上的“重新连接”，模型列表就会出现。'
      : (live2dLibrary.roots.length
        ? '点模型即可切换；可以继续添加文件夹，或把文件夹 / 多个模型拖进来。'
        : canLocal
          ? '点“选择文件夹”打开应用内文件夹窗口，可直接粘贴本机路径；支持 moc3（model3.json）与 moc2（model.json），也识别 rem.json 这类自定义文件名的模型 JSON；模型可放在任意子文件夹里。'
          : '支持 moc3（model3.json / *.model3.json）与 moc2（model.json / *.model.json），也识别自定义文件名的模型 JSON（如 rem.json）；模型可以放在总文件夹的任意子文件夹里。');
    hintEl.classList.toggle('warn', needsAuth);
  }
  const rescanAllBtn = $('live2dRescanAll');
  if (rescanAllBtn) rescanAllBtn.disabled = !live2dLibrary.roots.length;
  rootsEl.innerHTML = live2dLibrary.roots.map((root) => {
    const auth = root.permission !== 'granted';
    const meta = auth ? '需要重新授权'
      : (root.local
        ? (root.entries.length ? `${root.entries.length} 个模型 · 本机` : (root.scanError ? '路径不可用' : '没有找到模型'))
        : (root.entries.length ? `${root.entries.length} 个模型${root.transient ? ' · 本次' : ''}` : '没有找到模型'));
    return `<div class="l2d-root${auth ? ' is-auth' : ''}${root.local ? ' is-local' : ''}" data-root-id="${escHtml(root.id)}" title="${escHtml(root.local ? root.path : root.name)}">
      <span class="l2d-root-name" title="${escHtml(root.local ? root.path : root.name)}">${escHtml(root.name)}</span>
      <span class="l2d-root-meta">${escHtml(meta)}</span>
      <span class="l2d-root-actions">
        ${auth
    ? '<button class="l2d-chip-btn is-primary" type="button" data-root-action="reconnect">重新连接</button>'
    : '<button class="l2d-chip-btn" type="button" data-root-action="rescan" title="重新扫描这个文件夹">扫描</button>'}
        <button class="l2d-chip-btn" type="button" data-root-action="remove" title="从模型库移除这个文件夹">移除</button>
      </span>
    </div>`;
  }).join('');
  rootsEl.classList.toggle('hidden', !live2dLibrary.roots.length);
  if (statsEl) {
    statsEl.textContent = live2dLibrary.roots.length
      ? `${live2dLibrary.roots.length} 个文件夹 · ${all.length} 个模型`
      : '';
  }
  const q = live2dLibrary.query.trim().toLowerCase();
  const filtered = q
    ? all.filter(({ root, entry }) => `${entry.name} ${entry.modelPath} ${root.name}`.toLowerCase().includes(q))
    : all;
  if (searchEl) {
    searchEl.hidden = all.length <= 5;
    if (searchEl.value !== live2dLibrary.query) searchEl.value = live2dLibrary.query;
  }
  if (!all.length) {
    const hasRoots = live2dLibrary.roots.length > 0;
    listEl.innerHTML = `<div class="l2d-empty">
      <b>${hasRoots ? (needsAuth ? '等待重新授权' : '文件夹里没有找到模型') : '还没有模型'}</b>
      <span>${hasRoots
    ? (needsAuth
      ? '点上方文件夹的“重新连接”，授权后会自动列出里面的所有模型。'
      : '换一个包含 model3.json / model.json（含 *.model3.json / *.model.json）的总文件夹；模型可以放在子文件夹里。')
    : (canLocal
      ? '点上方“选择文件夹”会打开应用内文件夹窗口（不弹系统原生窗口），可直接把路径粘贴到地址栏，例如 `E:\\Live2D模型`；也可以把模型文件夹拖进来。'
      : '点上方“选择文件夹”，选一个总文件夹（里面可以有多个模型子文件夹）；会自动列出所有 model3.json / model.json（含 *.model3.json / *.model.json）。也可以把模型文件夹拖进来。')}</span>
      <span class="l2d-empty-tip">想先看效果：点“示例 moc3 / 示例 moc2”（需要本机 test/assets/live2d 下有官方示例模型）。</span>
    </div>`;
  } else if (!filtered.length) {
    listEl.innerHTML = '<div class="l2d-empty"><b>没有匹配的模型</b><span>换个关键词，或清空搜索框。</span></div>';
  } else {
    listEl.innerHTML = filtered.map(({ root, entry }) => {
      const kind = entry.kind === 4 ? 'moc3' : 'moc2';
      return `<button class="l2d-model" type="button" role="option" data-model-key="${escHtml(entry.key)}" aria-selected="false" title="${escHtml(entry.modelPath)}">
        <span class="l2d-kind l2d-kind-${kind}">${kind}</span>
        <span class="l2d-model-main">
          <b class="l2d-model-name">${escHtml(entry.name)}</b>
          <span class="l2d-model-path">${escHtml(root.name)} · ${escHtml(entry.modelPath)}</span>
          <span class="l2d-model-facts">动作组 ${entry.motionCount || 0} · 表情 ${entry.expressionCount || 0}</span>
        </span>
        <span class="l2d-model-state"></span>
      </button>`;
    }).join('');
  }
  live2dLibrary.listDirty = true;
  syncLive2DSelection();
}

async function ensureLive2DLibrary() {
  if (live2dLib) return live2dLib;
  if (live2dLibPromise) return live2dLibPromise;
  live2dLibPromise = (async () => {
    const lib = await import('./live2d-library.js');
    live2dLib = lib;
    let saved = [];
    try { saved = await lib.loadSavedRoots(); } catch { saved = []; }
    for (const item of saved) {
      const root = {
        id: item.id, name: item.name || '模型文件夹', handle: item.handle, files: null,
        transient: false, permission: 'granted', entries: [], scanInfo: null, scanError: '',
      };
      const perm = await lib.handlePermission(item.handle);
      root.permission = perm === 'granted' ? 'granted' : 'prompt';
      if (root.permission === 'granted') {
        try { applyLive2DScan(root, await lib.scanDirectoryHandle(item.handle)); }
        catch (err) { root.scanError = String((err && err.message) || err); root.permission = 'prompt'; }
      }
      live2dLibrary.roots.push(root);
    }
    // 本机文件夹（应用内选择器）：只记路径，重启后直接重新扫描，不需要任何权限请求
    try {
      const avail = await lib.localApiAvailable();
      live2dLibrary.localApi = !!avail;
      if (avail) {
        const savedLocal = lib.loadSavedLocalRoots();
        for (const item of savedLocal) {
          const root = {
            id: item.id || lib.localRootId(item.path),
            name: localRootDisplayName(item.path) || item.name,
            path: item.path, handle: null, files: null, transient: false, local: true,
            permission: 'granted', entries: [], scanInfo: null, scanError: '',
          };
          try { applyLive2DScan(root, await lib.localScan(item.path)); }
          catch (err) { root.scanError = String((err && err.message) || err); }
          live2dLibrary.roots.push(root);
        }
      }
    } catch {
      live2dLibrary.localApi = false;
    }
    live2dLibrary.ready = true;
    renderLive2DLibrary();
    restoreLastLive2DModel().catch(() => {});
    return lib;
  })();
  try {
    return await live2dLibPromise;
  } catch (err) {
    live2dLibPromise = null;
    live2dLib = null;
    throw err;
  }
}

async function persistLive2DRoots() {
  if (!live2dLib) return;
  try { await live2dLib.saveSavedRoots(live2dLibrary.roots); } catch {}
  try { live2dLib.saveSavedLocalRoots(live2dLibrary.roots); } catch {}
}

function saveLastLive2DSelection(key, root) {
  if (!live2dLib) return;
  if (root && root.transient) live2dLib.saveLastModel('');
  else live2dLib.saveLastModel(key);
}

async function restoreLastLive2DModel() {
  if (live2dLibrary.restored) return;
  live2dLibrary.restored = true;
  if (params.get('live2d') || params.get('model')) return;
  if (!live2dLib) return;
  const last = live2dLib.loadLastModel();
  if (!last) return;
  if (last === 'example:moc3') { await loadLive2DDemo('moc3'); return; }
  if (last === 'example:moc2') { await loadLive2DDemo('moc2'); return; }
  if (last.startsWith('url:')) { await loadLive2DModelUrl(last.slice(4)); return; }
  const idx = last.indexOf(':');
  if (idx <= 0) return;
  const root = live2dLibrary.roots.find((r) => r.id === last.slice(0, idx));
  if (!root) return;
  if (root.permission !== 'granted') {
    setLive2DStatus(`上次使用的文件夹“${root.name}”需要重新授权：点模型库里的“重新连接”`, 'ok');
    return;
  }
  const entry = root.entries.find((e) => e.modelPath === last.slice(idx + 1));
  if (entry) await loadLive2DEntry(entry);
}

/* ---------- 应用内本机文件夹浏览器（不走系统原生文件夹 / 权限弹窗） ---------- */
function localFolderRender() {
  const modal = $('localFolderModal');
  if (!modal) return;
  const pathInput = $('localFolderPath');
  const listEl = $('localFolderList');
  const shortcutsEl = $('localFolderShortcuts');
  const infoEl = $('localFolderInfo');
  const errEl = $('localFolderError');
  const upBtn = $('localFolderUp');
  const goBtn = $('localFolderGo');
  const chooseBtn = $('localFolderChoose');
  if (pathInput && document.activeElement !== pathInput) pathInput.value = localFolderUI.path || '';
  if (upBtn) upBtn.disabled = localFolderUI.loading || !localFolderUI.parent;
  if (goBtn) goBtn.disabled = localFolderUI.loading;
  if (chooseBtn) chooseBtn.disabled = localFolderUI.loading || !(localFolderUI.path || (pathInput && pathInput.value.trim()));
  if (shortcutsEl) {
    shortcutsEl.innerHTML = (localFolderUI.shortcuts || []).map((s) =>
      `<button class="local-shortcut${s.drive ? ' is-drive' : ''}" type="button" data-local-shortcut="${escHtml(s.path)}" title="${escHtml(s.path)}">${escHtml(s.label)}</button>`).join('');
  }
  if (listEl) {
    if (localFolderUI.loading) {
      listEl.innerHTML = '<div class="local-folder-empty">正在读取文件夹…</div>';
    } else if (!localFolderUI.path) {
      listEl.innerHTML = '<div class="local-folder-empty">从上面的磁盘 / 快捷入口开始，或把完整路径粘贴到地址栏后回车。</div>';
    } else if (!localFolderUI.dirs.length) {
      listEl.innerHTML = '<div class="local-folder-empty">这个文件夹下没有可继续展开的子文件夹；可以直接点“选择当前文件夹”。</div>';
    } else {
      listEl.innerHTML = localFolderUI.dirs.map((d) =>
        `<button class="local-folder-dir" type="button" role="option" data-local-dir="${escHtml(d.path)}" title="${escHtml(d.path)}"><span class="local-folder-ico" aria-hidden="true"></span><span class="local-folder-name">${escHtml(d.name)}</span></button>`).join('')
        + (localFolderUI.truncated ? '<div class="local-folder-empty">子文件夹过多，只显示前 1500 个；可直接粘贴更具体的路径。</div>' : '');
    }
  }
  if (infoEl) {
    infoEl.textContent = localFolderUI.loading
      ? '正在读取…'
      : (localFolderUI.path ? `当前文件夹：${localFolderUI.path}` : '选择文件夹后，会扫描里面的全部模型并加入模型库');
  }
  if (errEl) {
    errEl.textContent = localFolderUI.error || '';
    errEl.classList.toggle('hidden', !localFolderUI.error);
  }
}

async function localFolderNavigate(path) {
  if (!live2dLib) await ensureLive2DLibrary().catch(() => {});
  if (!live2dLib) {
    localFolderUI.loading = false;
    localFolderUI.error = '本机文件夹服务不可用';
    localFolderRender();
    return;
  }
  localFolderUI.loading = true;
  localFolderUI.error = '';
  localFolderRender();
  try {
    const data = await live2dLib.localList(path || '');
    localFolderUI.path = data.path || '';
    localFolderUI.parent = data.parent || null;
    localFolderUI.dirs = data.dirs || [];
    localFolderUI.shortcuts = data.shortcuts || [];
    localFolderUI.truncated = !!data.truncated;
    localFolderUI.loading = false;
    if (data.path) { try { localStorage.setItem('mocap.live2d.lastFolder', data.path); } catch {} }
  } catch (err) {
    localFolderUI.loading = false;
    localFolderUI.error = String((err && err.message) || err);
  }
  localFolderRender();
}

function openLocalFolderModal(initialPath) {
  const modal = $('localFolderModal');
  if (!modal) return;
  localFolderUI.open = true;
  localFolderUI.loading = true;
  localFolderUI.error = '';
  localFolderUI.dirs = [];
  localFolderUI.parent = null;
  let last = '';
  try { last = localStorage.getItem('mocap.live2d.lastFolder') || ''; } catch {}
  localFolderUI.path = initialPath || last || '';
  modal.classList.remove('hidden');
  localFolderRender();
  localFolderNavigate(localFolderUI.path).catch(() => {});
  setTimeout(() => { try { $('localFolderPath')?.focus(); $('localFolderPath')?.select?.(); } catch {} }, 80);
}

function closeLocalFolderModal() {
  const modal = $('localFolderModal');
  if (modal) modal.classList.add('hidden');
  localFolderUI.open = false;
  localFolderUI.loading = false;
}

async function addLocalRoot(rawPath) {
  await ensureLive2D();
  const lib = await ensureLive2DLibrary();
  const input = String(rawPath || '').trim();
  if (!input) throw new Error('请先选择或粘贴一个文件夹路径');
  setLive2DStatus(`正在扫描 ${localRootDisplayName(input)} 里的模型…`);
  let scan;
  try {
    scan = await lib.localScan(input);
  } catch (err) {
    const msg = String((err && err.message) || err);
    setLive2DStatus(`扫描失败：${msg}`, 'error');
    throw err;
  }
  const rootAbs = scan.root || input;
  if (!scan.entries.length) {
    const firstErr = scan.errors && scan.errors[0];
    const msg = `“${localRootDisplayName(rootAbs)}”里没有找到模型（model3.json / model.json / *.model3.json / *.model.json）${firstErr ? `；${firstErr.path} 解析失败：${firstErr.error}` : ''}`;
    setLive2DStatus(msg, 'error');
    const err = new Error(msg);
    err.code = 'empty';
    throw err;
  }
  const id = lib.localRootId(rootAbs);
  let root = live2dLibrary.roots.find((r) => r.id === id);
  let isNew = false;
  if (!root) {
    root = {
      id, name: localRootDisplayName(rootAbs), path: rootAbs, handle: null, files: null,
      transient: false, local: true, permission: 'granted', entries: [], scanInfo: null, scanError: '',
    };
    live2dLibrary.roots.push(root);
    isNew = true;
  }
  root.local = true;
  root.path = rootAbs;
  root.name = localRootDisplayName(rootAbs);
  root.permission = 'granted';
  root.scanError = '';
  applyLive2DScan(root, scan);
  await persistLive2DRoots();
  renderLive2DLibrary();
  const n = root.entries.length;
  const trunc = scan.truncated ? '（文件夹内容过多，只列出前 300 个）' : '';
  if (!isNew && live2dLibrary.activeKey && root.entries.some((e) => e.key === live2dLibrary.activeKey)) {
    setLive2DStatus(`已重新扫描“${root.name}”：${n} 个模型${trunc}`, 'ok');
    return root;
  }
  const suffix = n > 1 ? ` · 文件夹共 ${n} 个模型，可在左侧列表切换${trunc}` : trunc;
  await loadLive2DEntry(root.entries[0], { statusSuffix: suffix });
  return root;
}

async function localFolderChoose() {
  const input = $('localFolderPath');
  const path = (input && input.value.trim()) || localFolderUI.path;
  if (!path) {
    localFolderUI.error = '请先选择一个文件夹，或粘贴文件夹路径';
    localFolderRender();
    return;
  }
  localFolderUI.loading = true;
  localFolderUI.error = '';
  localFolderRender();
  try {
    const root = await addLocalRoot(path);
    if (root) closeLocalFolderModal();
    else { localFolderUI.loading = false; localFolderRender(); }
  } catch (err) {
    localFolderUI.loading = false;
    localFolderUI.error = String((err && err.message) || err);
    localFolderRender();
  }
}

async function pickLive2DFolder() {
  await ensureLive2D();
  await ensureLive2DLibrary().catch(() => {});
  if (live2dLibrary.localApi === null && live2dLib) {
    live2dLibrary.localApi = await live2dLib.localApiAvailable().catch(() => false);
    renderLive2DLibrary();
  }
  if (live2dLibrary.localApi) {
    openLocalFolderModal();
    return;
  }
  return pickLive2DFolderNative();
}

async function pickLive2DFolderNative() {
  await ensureLive2D();
  const input = $('live2dFolder');
  const picker = window.showDirectoryPicker;
  if (typeof picker === 'function' && !live2dPickerBroken) {
    let handle = null;
    try {
      handle = await picker.call(window, { id: 'mos-live2d-models', mode: 'read' });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.warn('[live2d] showDirectoryPicker failed', err);
      live2dPickerBroken = true;
      setLive2DStatus('系统文件夹选择器不可用：改用文件选择（本次选择的模型库不会在重启后保留）', 'error');
      if (input) input.click();
      return;
    }
    if (handle) await addLive2DRootHandle(handle);
    return;
  }
  if (input) input.click();
}

async function addLive2DRootHandle(handle) {
  await ensureLive2D();
  const lib = await ensureLive2DLibrary();
  const name = (handle && handle.name) || '模型文件夹';
  setLive2DStatus(`正在扫描“${name}”里的模型…`);
  let scan;
  try {
    scan = await lib.scanDirectoryHandle(handle);
  } catch (err) {
    setLive2DStatus(`扫描“${name}”失败：${String((err && err.message) || err)}`, 'error');
    return null;
  }
  if (!scan.entries.length) {
    const firstErr = scan.errors && scan.errors[0];
    setLive2DStatus(`“${name}”里没有找到可用的模型（model3.json / model.json / *.model3.json / *.model.json）${firstErr ? `；${firstErr.path} 解析失败：${firstErr.error}` : ''}。请选择包含模型的总文件夹（模型可以放在子文件夹里）`, 'error');
    renderLive2DLibrary();
    return null;
  }
  let root = null;
  for (const existing of live2dLibrary.roots) {
    if (existing.transient || !existing.handle) continue;
    if (await lib.sameHandle(existing.handle, handle)) { root = existing; break; }
  }
  let isNew = false;
  if (!root) {
    root = {
      id: live2dRootId(), name, handle, files: null, transient: false,
      permission: 'granted', entries: [], scanInfo: null, scanError: '',
    };
    live2dLibrary.roots.push(root);
    isNew = true;
  }
  root.permission = 'granted';
  applyLive2DScan(root, scan);
  await persistLive2DRoots();
  renderLive2DLibrary();
  const n = root.entries.length;
  const trunc = scan.truncated ? '（文件夹内容过多，只列出前 300 个）' : '';
  if (!isNew && live2dLibrary.activeKey && root.entries.some((e) => e.key === live2dLibrary.activeKey)) {
    setLive2DStatus(`已重新扫描“${root.name}”：${n} 个模型${trunc}`, 'ok');
    return root;
  }
  const suffix = n > 1 ? ` · 文件夹共 ${n} 个模型，可在左侧列表切换${trunc}` : trunc;
  await loadLive2DEntry(root.entries[0], { statusSuffix: suffix });
  return root;
}

async function addLive2DFilesRoot(files) {
  await ensureLive2DLibrary();
  const lib = live2dLib;
  const scan = await lib.scanFileList(files);
  if (!scan.entries.length) {
    const firstErr = scan.errors && scan.errors[0];
    setLive2DStatus(`没有找到可加载的 Live2D 模型：请确认文件夹里有 model3.json / model.json（含 *.model3.json / *.model.json）${firstErr ? `（${firstErr.path} 解析失败：${firstErr.error}）` : ''}`, 'error');
    return null;
  }
  const root = {
    id: live2dRootId(), name: scan.rootName || '模型文件夹', handle: null,
    files: Array.from(files), transient: true, permission: 'granted',
    entries: [], scanInfo: null, scanError: '',
  };
  applyLive2DScan(root, scan);
  live2dLibrary.roots.push(root);
  lib.saveLastModel('');
  renderLive2DLibrary();
  return root;
}

async function addLive2DFilesFromUi(files) {
  await ensureLive2D();
  setLive2DStatus('正在扫描所选文件夹里的模型…');
  const root = await addLive2DFilesRoot(files);
  if (!root) return null;
  const n = root.entries.length;
  const suffix = n > 1 ? ` · 本次共扫描到 ${n} 个模型，可点列表切换` : '';
  return loadLive2DEntry(root.entries[0], { statusSuffix: suffix });
}

async function loadLive2DEntryByKey(key) {
  const found = live2dEntryByKey(key);
  if (!found) {
    setLive2DStatus('这个模型已不在模型库里（文件夹可能被移除）；请重新选择文件夹', 'error');
    return null;
  }
  return loadLive2DEntry(found.entry);
}

async function loadLive2DEntry(entry, opts = {}) {
  await ensureLive2D();
  await ensureLive2DLibrary();
  if (!live2dView || !entry) return null;
  const root = live2dLibrary.roots.find((r) => r.id === entry.rootId);
  if (!root) {
    setLive2DStatus('模型所在的文件夹已被移除；请重新选择文件夹', 'error');
    return null;
  }
  if (root.permission !== 'granted') {
    setLive2DStatus(`“${root.name}”需要重新授权：点文件夹上的“重新连接”`, 'error');
    return null;
  }
  if (live2dLibrary.loadingKey === entry.key) return null;
  const seq = ++live2dLoadSeq;
  live2dLibrary.loadingKey = entry.key;
  entry.error = '';
  syncLive2DSelection();
  setLive2DStatus(`正在加载 ${entry.name}（${entry.kind === 4 ? 'moc3' : 'moc2'}）…`);
  let missing = [];
  try {
    const mod = await import('./live2d.js');
    let info;
    if (root.local) {
      const readLocal = async () => {
        const read = await live2dLib.readModelFilesFromLocal(root.token, entry.modelPath);
        missing = read.missing || [];
        return mod.buildModelFromFiles(read.files, { modelPath: entry.modelPath });
      };
      try {
        info = await readLocal();
      } catch (err) {
        // 本机服务重启 / token 过期：重新扫描一次后重试
        if (err && err.code === 'token' && root.path) {
          applyLive2DScan(root, await live2dLib.localScan(root.path));
          info = await readLocal();
        } else {
          throw err;
        }
      }
    } else if (root.transient) {
      info = await mod.buildModelFromFiles(root.files || [], { modelPath: entry.modelPath });
    } else {
      const read = await live2dLib.readModelFilesFromHandle(root.handle, entry);
      missing = read.missing || [];
      info = await mod.buildModelFromFiles(read.files, { modelPath: entry.modelPath });
    }
    // 卡片显示名优先（例如裸 model.json 用文件夹名“01”），避免状态栏只显示 model
    if (entry.name) info.name = entry.name;
    if (seq !== live2dLoadSeq) return null;
    const r = await live2dView.loadModel(info);
    if (seq !== live2dLoadSeq) return null;
    live2dLoaded = true;
    document.querySelector('.page-live2d')?.classList.add('has-model');
    live2dLibrary.activeKey = entry.key;
    live2dLibrary.loadingKey = '';
    entry.error = '';
    live2dView.resize();
    renderLive2DAll(r);
    live2dView.setAuto(live2dAuto);
    syncLive2DSelection();
    saveLastLive2DSelection(entry.key, root);
    const suffix = opts.statusSuffix || '';
    setLive2DStatus(`已加载 ${info.name}（${info.kind === 4 ? 'moc3 / Cubism 3-4' : 'moc2 / Cubism 2'}）· 动作组 ${r.motions.length} · 表情 ${r.expressions.length} · 互动 ${r.quickReactions.length}${mappingSummary(r)}${suffix}`, 'ok');
    return info;
  } catch (err) {
    if (seq === live2dLoadSeq) {
      live2dLibrary.loadingKey = '';
      const msg = String((err && err.message) || err);
      entry.error = msg;
      if (!live2dView.model) {
        live2dLoaded = false;
        document.querySelector('.page-live2d')?.classList.remove('has-model');
      }
      syncLive2DSelection();
      const setupHint = /无法加载 Live2D 运行库|Could not find Cubism|Failed to start up|Live2D 运行库/i.test(msg)
        ? '（缺少 Live2D 运行时：按 docs/LIVE2D_SETUP.md 放置 Cubism Core / live2d4.js）' : '';
      const fileHint = /doesn't exist in given files|Failed to load|Not Found|could not load/i.test(msg)
        ? '（模型文件夹不完整：请选择 / 拖入包含 moc、贴图、动作的完整模型文件夹；若模型引用了上级目录的资源，请选择它的上级总文件夹）' : '';
      const missHint = missing.length ? `；缺少 ${missing.length} 个引用文件：${missing.slice(0, 3).join('、')}${missing.length > 3 ? '…' : ''}` : '';
      setLive2DStatus(`“${entry.name}”加载失败：${msg}${setupHint}${fileHint}${missHint}`, 'error');
      console.error('[live2d] model load failed', err);
    }
    return null;
  }
}

async function rescanLive2DRoot(root, opts = {}) {
  const lib = live2dLib;
  if (!lib || !root) return null;
  if (!opts.silent) setLive2DStatus(`正在重新扫描“${root.name}”…`);
  let scan;
  try {
    scan = root.local
      ? await lib.localScan(root.path)
      : (root.transient ? await lib.scanFileList(root.files || []) : await lib.scanDirectoryHandle(root.handle));
  } catch (err) {
    root.scanError = String((err && err.message) || err);
    if (!opts.silent) setLive2DStatus(`扫描“${root.name}”失败：${root.scanError}`, 'error');
    return null;
  }
  applyLive2DScan(root, scan);
  root.permission = 'granted';
  if (live2dLibrary.activeKey && live2dLibrary.activeKey.startsWith(root.id + ':') && !root.entries.some((e) => e.key === live2dLibrary.activeKey)) {
    live2dLibrary.activeKey = '';
  }
  renderLive2DLibrary();
  if (!opts.silent) {
    setLive2DStatus(root.entries.length
      ? `已重新扫描“${root.name}”：${root.entries.length} 个模型${scan.truncated ? '（结果过多，只显示前 300 个）' : ''}`
      : `“${root.name}”里没有找到模型`, root.entries.length ? 'ok' : 'error');
  }
  return root;
}

async function rescanAllLive2DRoots() {
  await ensureLive2D();
  await ensureLive2DLibrary();
  if (!live2dLibrary.roots.length) {
    setLive2DStatus('还没有添加文件夹：先点“选择文件夹（扫描全部模型）”', 'error');
    return;
  }
  setLive2DStatus('正在重新扫描已添加的文件夹…');
  for (const root of live2dLibrary.roots) {
    if (root.permission !== 'granted') continue;
    await rescanLive2DRoot(root, { silent: true });
  }
  renderLive2DLibrary();
  await persistLive2DRoots();
  setLive2DStatus(`已重新扫描：${live2dLibrary.roots.length} 个文件夹 · ${live2dAllModels().length} 个模型`, 'ok');
}

async function reconnectLive2DRoot(root) {
  if (!live2dLib || !root || !root.handle) return;
  setLive2DStatus(`正在请求读取“${root.name}”的权限…`);
  const perm = await live2dLib.requestHandlePermission(root.handle);
  if (perm !== 'granted') {
    setLive2DStatus(`没有获得“${root.name}”的读取权限，无法加载里面的模型`, 'error');
    return;
  }
  let scan;
  try { scan = await live2dLib.scanDirectoryHandle(root.handle); }
  catch (err) {
    setLive2DStatus(`扫描“${root.name}”失败：${String((err && err.message) || err)}`, 'error');
    return;
  }
  root.permission = 'granted';
  applyLive2DScan(root, scan);
  await persistLive2DRoots();
  renderLive2DLibrary();
  if (!root.entries.length) {
    setLive2DStatus(`“${root.name}”里没有找到可用的模型（model3.json / model.json / *.model3.json / *.model.json）`, 'error');
    return;
  }
  if (live2dLibrary.activeKey && root.entries.some((e) => e.key === live2dLibrary.activeKey)) {
    setLive2DStatus(`已重新连接“${root.name}”：${root.entries.length} 个模型`, 'ok');
    return;
  }
  const last = live2dLib.loadLastModel();
  const lastEntry = last && last.startsWith(root.id + ':') ? root.entries.find((e) => e.key === last) : null;
  await loadLive2DEntry(lastEntry || root.entries[0], { statusSuffix: ` · 文件夹共 ${root.entries.length} 个模型` });
}

async function removeLive2DRoot(root) {
  if (!root) return;
  const wasActive = root.entries.some((e) => e.key === live2dLibrary.activeKey);
  live2dLibrary.roots = live2dLibrary.roots.filter((r) => r !== root);
  if (wasActive) {
    live2dLibrary.activeKey = '';
    live2dLibrary.loadingKey = '';
    if (live2dLib) live2dLib.saveLastModel('');
  }
  live2dLibrary.query = '';
  const searchEl = $('live2dSearch');
  if (searchEl) searchEl.value = '';
  await persistLive2DRoots();
  renderLive2DLibrary();
  setLive2DStatus(wasActive
    ? `已移除文件夹“${root.name}”；当前模型仍留在舞台上，可从列表选择其它模型`
    : `已移除文件夹“${root.name}”`, 'ok');
}

async function handleLive2DRootAction(root, action) {
  await ensureLive2DLibrary();
  if (action === 'remove') return removeLive2DRoot(root);
  if (action === 'reconnect') return reconnectLive2DRoot(root);
  if (action === 'rescan') return rescanLive2DRoot(root);
  return null;
}

async function loadLive2DDemo(kind) {
  await ensureLive2D();
  if (!live2dView) return;
  await ensureLive2DLibrary().catch(() => {});
  setLive2DStatus(`正在加载示例 ${kind === 'moc2' ? 'moc2' : 'moc3'} 模型…`);
  try {
    const mod = await import('./live2d.js');
    const url = kind === 'moc2'
      ? './test/assets/live2d/shizuku/shizuku.model.json'
      : './test/assets/live2d/haru/haru_greeter_t03.model3.json';
    const info = await mod.buildModelFromUrl(url);
    const r = await live2dView.loadModel(info);
    live2dLoaded = true;
    document.querySelector('.page-live2d')?.classList.add('has-model');
    live2dLibrary.activeKey = `example:${kind}`;
    live2dLibrary.loadingKey = '';
    live2dView.resize();
    renderLive2DAll(r);
    live2dView.setAuto(live2dAuto);
    syncLive2DSelection();
    if (live2dLib) live2dLib.saveLastModel(`example:${kind}`);
    setLive2DStatus(`已加载 ${info.name}（${info.kind === 4 ? 'moc3 / Cubism 3-4' : 'moc2 / Cubism 2'}）· 表情 ${r.expressions.length} · 动作组 ${r.motions.length} · 互动 ${r.quickReactions.length}${mappingSummary(r)}`, 'ok');
  } catch (err) {
    console.error('[live2d] demo load failed', err);
    if (!live2dView.model) {
      live2dLoaded = false;
      document.querySelector('.page-live2d')?.classList.remove('has-model');
    }
    setLive2DStatus(`模型加载失败：${(err && err.message) || err}`, 'error');
  }
}

async function loadLive2DModelUrl(url) {
  await ensureLive2D();
  if (!live2dView) return;
  await ensureLive2DLibrary().catch(() => {});
  setLive2DStatus('正在加载模型 URL…');
  try {
    const mod = await import('./live2d.js');
    const info = await mod.buildModelFromUrl(url);
    const r = await live2dView.loadModel(info);
    live2dLoaded = true;
    document.querySelector('.page-live2d')?.classList.add('has-model');
    live2dLibrary.activeKey = `url:${url}`;
    live2dLibrary.loadingKey = '';
    live2dView.resize();
    renderLive2DAll(r);
    live2dView.setAuto(live2dAuto);
    syncLive2DSelection();
    if (live2dLib) live2dLib.saveLastModel(`url:${url}`);
    setLive2DStatus(`已加载 ${info.name}（${info.kind === 4 ? 'moc3' : 'moc2'}）· 表情 ${r.expressions.length} 个 · 动作组 ${r.motions.length} 个 · 互动 ${r.quickReactions.length}${mappingSummary(r)}`, 'ok');
  } catch (err) {
    console.error('[live2d] url load failed', err);
    if (!live2dView.model) {
      live2dLoaded = false;
      document.querySelector('.page-live2d')?.classList.remove('has-model');
    }
    setLive2DStatus(`模型加载失败：${(err && err.message) || err}`, 'error');
  }
}

async function loadLive2DFiles(files, opts = {}) {
  await ensureLive2D();
  if (!live2dView) return;
  setLive2DStatus('正在解析模型文件夹…');
  try {
    const root = await addLive2DFilesRoot(files);
    if (!root) return null;
    let entry = root.entries[0];
    if (opts && opts.modelPath) {
      const want = String(opts.modelPath).replace(/\\/g, '/');
      entry = root.entries.find((e) => e.modelPath === want || e.modelPath.endsWith('/' + want)) || entry;
    }
    const info = await loadLive2DEntry(entry);
    return info || null;
  } catch (err) {
    console.error('[live2d] load failed', err);
    setLive2DStatus(`模型加载失败：${(err && err.message) || err}`, 'error');
    return null;
  }
}

async function collectDropFiles(dt) {
  const out = [];
  const entries = Array.from(dt.items || []).map((it) => (it.webkitGetAsEntry ? it.webkitGetAsEntry() : null)).filter(Boolean);
  const walk = async (entry, prefix) => {
    if (entry.isFile) {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      file.relPath = prefix ? `${prefix}/${file.name}` : file.name;
      out.push(file);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      while (true) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const child of batch) await walk(child, nextPrefix);
      }
    }
  };
  for (const entry of entries) await walk(entry, '');
  if (!entries.length && dt.files) {
    for (const f of dt.files) { f.relPath = f.name; out.push(f); }
  }
  return out;
}

/* ============================================================
 *  页面切换
 * ============================================================ */

function showBriefToast(indexText, title, source) {
  const t = $('sceneToast');
  if (!t) return;
  $('toastIndex').textContent = indexText;
  $('toastName').textContent = title;
  $('toastSource').textContent = source;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastHideTimer);
  toastHideTimer = setTimeout(() => t.classList.remove('show'), 1400);
}

function showToast(page, i, source, dir) {
  const t = $('sceneToast');
  $('toastIndex').textContent = `${pad2(i + 1)} / ${pad2(PAGES.length)}`;
  $('toastName').textContent = page.name;
  $('toastSource').textContent = `${dir < 0 ? '上一页' : dir > 0 ? '下一页' : '切换'} · ${source}`;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastHideTimer);
  toastHideTimer = setTimeout(() => t.classList.remove('show'), 1400);
}

/* ============================================================
 *  粒子库：独立页面 + 懒加载 + 离开即销毁
 *  - 只有进入“粒子库”页面才 import('./particles.js')
 *  - 离开页面 / 打开 OBS 透明模式时立即 destroy()，释放 WebGL、rAF、监听器和 DOM
 * ============================================================ */
async function ensureParticleLibrary() {
  if (state.obs || PAGES[pageIndex]?.id !== 'particles') return null;
  if (particleLib) return particleLib;
  if (particleLoadPromise) return particleLoadPromise;
  const token = ++particleToken;
  particleLoadPromise = (async () => {
    try {
      setStatus('粒子库：正在按需加载模块…', 'busy');
      const mod = await import('./particles.js');
      if (token !== particleToken || state.obs || PAGES[pageIndex]?.id !== 'particles') return null;
      const root = $('particleRoot');
      if (!root) return null;
      particleLib = mod.mountParticleLibrary(root, {
        onStatus: (text, cls = '') => { if (text) setStatus(text, cls === 'error' ? 'error' : 'ok'); },
        onStartCapture: (mode) => { void startParticleCapture(mode); },
        onStopCapture: () => { stopCapture(false); pushParticleInputs(performance.now(), true); },
      });
      setStatus('粒子库：已加载（离开页面自动释放）', 'ok');
      pushParticleInputs(performance.now(), true);
      return particleLib;
    } catch (err) {
      console.error('[particles] load failed', err);
      setStatus(`粒子库加载失败：${(err && err.message) || err}`, 'error');
      return null;
    } finally {
      if (token === particleToken) particleLoadPromise = null;
    }
  })();
  return particleLoadPromise;
}

function destroyParticleLibrary() {
  particleToken++;
  particleLoadPromise = null;
  particleInput.hands = [];
  particleInput.face = null;
  particleInput.capture = { active: false, mode: IDLE_MODE, handCount: 0, faceCount: 0 };
  particleInput.down.clear();
  if (particleLib) {
    try { particleLib.destroy(); } catch (err) { console.warn('[particles] destroy failed', err); }
    particleLib = null;
  }
  const root = $('particleRoot');
  if (root && root.childElementCount) root.innerHTML = '';
}

/* ============================================================
 *  粒子互动：把当前手势 / 面部映射到粒子画布
 *  - 手：食指指尖（最多两只手，指向手优先）→ 粒子指针；捏合 → 爆发
 *  - 脸：鼻尖（叠加头部左右偏移）→ 柔光吸引；张嘴 → 爆发 / 能量；微笑 / 眨眼 → 细节
 *  - 坐标：归一化到粒子画布；跟随镜像开关；不显示摄像头画面
 * ============================================================ */
function particleHandPointers() {
  const list = (state.mode === 'hand' || state.mode === 'fusion') ? (activeHands || []) : [];
  if (!list.length) {
    particleInput.down.clear();
    return [];
  }
  // 指向手优先，其余按顺序补足；最多两只
  const ordered = list.slice().sort((a, b) => (pointerHandPointing(b) ? 1 : 0) - (pointerHandPointing(a) ? 1 : 0));
  const out = [];
  const used = new Set();
  for (const hand of ordered) {
    const tip = hand && hand.landmarks && hand.landmarks[8];
    if (!tip) continue;
    const key = String(hand.key != null ? hand.key : `h${out.length}`);
    if (out.length >= 2) break;
    let x = state.mirror ? 1 - tip.x : tip.x;
    let y = tip.y;
    x = clamp(x, 0, 1);
    y = clamp(y, 0, 1);
    const pinch = typeof hand.pinch === 'number' ? hand.pinch : 1;
    const prev = particleInput.down.get(key) || false;
    // 捏合滞回：避免阈值抖动在一次捏合中产生多次爆发
    const held = prev ? pinch < 0.46 : pinch < 0.26;
    particleInput.down.set(key, held);
    used.add(key);
    out.push({ x, y, active: true, down: held });
  }
  for (const key of Array.from(particleInput.down.keys())) {
    if (!used.has(key)) particleInput.down.delete(key);
  }
  return out;
}

function particleFaceInput() {
  const inactive = { x: 0.5, y: 0.5, active: false, open: 0, smile: 0, blink: 0 };
  if (!(state.mode === 'face' || state.mode === 'fusion')) return inactive;
  const face = activeFaces && activeFaces[0];
  if (!face) return inactive;
  const lm = face.landmarks;
  let nx = 0.5;
  let ny = 0.44;
  if (lm && lm[1] && Number.isFinite(lm[1].x)) {
    nx = lm[1].x;
    ny = lm[1].y;
  } else if (lm && lm.length) {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let i = 0; i < lm.length; i += 16) {
      const p = lm[i];
      if (p && Number.isFinite(p.x)) { sx += p.x; sy += p.y; n++; }
    }
    if (n) { nx = sx / n; ny = sy / n; }
  }
  // 鼻尖位置叠加头部左右偏移，转头时粒子光点也会跟着动
  try { nx = clamp(nx + computeHeadYaw(face) * 0.06, 0, 1); } catch {}
  const x = state.mirror ? 1 - nx : nx;
  const y = clamp(ny, 0, 1);
  const fm = faceMetrics(face);
  return {
    x, y, active: true,
    open: clamp(fm.jaw, 0, 1),
    smile: clamp(fm.smile, 0, 1),
    blink: clamp(fm.blink, 0, 1),
  };
}

function pushParticleInputs(now = performance.now(), force = false) {
  if (!particleLib || pageIndex !== PARTICLES_PAGE || state.obs) return;
  if (!force && now - particleInput.lastPushAt < 12) return;
  const hands = particleHandPointers();
  const face = particleFaceInput();
  const handCount = (state.mode === 'hand' || state.mode === 'fusion') ? (activeHands || []).length : 0;
  const faceCount = (state.mode === 'face' || state.mode === 'fusion') ? (activeFaces || []).length : 0;
  const capture = { active: !!state.camera, mode: state.mode, handCount, faceCount };
  particleInput.hands = hands;
  particleInput.face = face;
  particleInput.capture = capture;
  particleInput.lastPushAt = now;
  try {
    if (typeof particleLib.setHandsInput === 'function') particleLib.setHandsInput(hands);
    else if (typeof particleLib.setHandInput === 'function') particleLib.setHandInput(hands[0] || { active: false });
    if (typeof particleLib.setFaceInput === 'function') particleLib.setFaceInput(face);
    if (typeof particleLib.setCaptureState === 'function') particleLib.setCaptureState(capture);
  } catch (err) {
    console.warn('[particles] input failed', err);
  }
}

async function startParticleCapture(mode = 'fusion') {
  const target = (mode === 'hand' || mode === 'face' || mode === 'fusion') ? mode : 'fusion';
  try {
    if (state.camera) {
      if (state.mode !== target) await activateMode(target);
    } else {
      await startCamera(target);
    }
    pushParticleInputs(performance.now(), true);
    if (state.camera) setStatus(`粒子互动：${MODE_LABEL[target]}已开启 · 移动 / 捏合 / 张嘴试试`, 'ok');
  } catch (err) {
    const msg = (err && err.message) || '无法开启摄像头';
    setStatus(`开启粒子互动失败：${msg}`, 'error');
    fallbackToIdle();
  }
}

function applyPage(index, { source = '手动', dir = 0, silent = false } = {}) {
  const n = PAGES.length;
  const i = ((index % n) + n) % n;
  pageIndex = i;
  state.page = i;
  const page = PAGES[i];
  document.querySelectorAll('.page').forEach((el, k) => el.classList.toggle('active', k === i));
  document.querySelectorAll('.page-dot').forEach((el, k) => el.classList.toggle('active', k === i));
  document.body.dataset.page = page.id;
  $('pageLabel').textContent = `${pad2(i + 1)} / ${pad2(n)}  ${page.name} · ${page.sub}`;
  syncVideoClass();

  if (!silent) {
    showToast(page, i, source, dir);
    window.dispatchEvent(new CustomEvent('mocap:switch', {
      detail: { index: i, page, source, dir },
    }));
    if (bridge.enabled && dir && /^(手掌|食指|头部)/.test(source)) {
      const sent = bridgeSend(dir < 0 ? 'prev' : 'next');
      if (!sent) setStatus('已切换本应用页面；本地桥未连接，跨程序方向键未发送（运行 npm run bridge）', 'error');
    }
  }

  if (i === PARTICLES_PAGE) ensureParticleLibrary();
  else destroyParticleLibrary();
  if (i === LIVE2D_PAGE) {
    ensureLive2D();
    ensureLive2DFaceMode();
  }
  if (live2dView) live2dView.setActive(i === LIVE2D_PAGE);
  pushVisionConfig();
}

/* ============================================================
 *  滑动 / 转头翻页
 * ============================================================ */
// 手势历史按照“手槽位”而不是 handedness 记，避免左右手判定偶发翻转导致历史被清空
function gestureHistKey(hand) {
  return String(hand.key || '').replace(/^(Left|Right)/, '') || '0';
}

function handLongCount(hand) {
  // 拇指不计入控制手势的指数量；兼容旧数据 / 合成手数据
  return hand.longCount != null ? hand.longCount : (hand.fingerCount || 0);
}

// 左右手反向：作用于检测结果，因此叠加层、Live2D 表情驱动和手势预设保持一致
function flipHandSet(hands) {
  return (hands || []).map((h) => {
    const handedness = h.handedness === 'Left' ? 'Right' : 'Left';
    const key = String(h.key || '').replace(/^(Left|Right)/, handedness);
    return { ...h, handedness, key };
  });
}

function normalizeHands(hands) {
  return state.flipHands ? flipHandSet(hands) : hands;
}

function gestureHandSide(hand) {
  return hand && hand.handedness === 'Left' ? 'left' : 'right';
}

// 手势 -> 动作解析（接口层）。返回 { type: page|tab|app, dir, side }
function resolveGestureAction(kind, dir, hand) {
  const presetId = state.gesturePreset;
  if (!GESTURE_PRESETS[presetId] || presetId === 'off') return null;
  // 空气鼠标 / 指向 / 系统 / 影音模式只负责各自动作，不做滑动翻页或头部翻页
  if (presetId === 'mouse' || presetId === 'pointer' || presetId === 'system' || presetId === 'media') return null;
  if (kind === 'head') {
    // 头部默认只驱动模型；只有显式打开“头部翻页”开关才切页
    return state.headSwipe ? { type: 'page', dir } : null;
  }
  const side = gestureHandSide(hand);
  if (presetId === 'hands') {
    // 左右手预设：动作方向由手侧决定，滑动方向只用于确认发生了挥动
    const d = side === 'left' ? -1 : 1;
    if (kind === 'one' || kind === 'palm') return { type: 'page', dir: d, side };
    if (kind === 'two') return { type: 'tab', dir: d, side };
    if (kind === 'three') return { type: 'app', dir: d, side };
    return null;
  }
  // 标准 / 仅翻页：方向由挥动方向决定
  if (kind === 'one' || kind === 'palm') return { type: 'page', dir, side };
  if (presetId === 'pageOnly') return null;
  if (kind === 'two') return { type: 'tab', dir, side };
  if (kind === 'three') return { type: 'app', dir, side };
  return null;
}

function gestureSource(kind, action) {
  const dir = action.dir;
  if (action.type === 'page') {
    if (kind === 'palm') return dir < 0 ? '手掌左滑' : '手掌右滑';
    if (kind === 'head') return dir < 0 ? '头部左转' : '头部右转';
    return dir < 0 ? '食指左摆' : '食指右摆';
  }
  const sideLabel = action.side === 'left' ? '左手' : '右手';
  if (action.type === 'tab') {
    return state.gesturePreset === 'hands' ? `${sideLabel}双指` : (dir < 0 ? '双指左摆' : '双指右摆');
  }
  if (action.type === 'app') {
    return state.gesturePreset === 'hands' ? `${sideLabel}三指` : (dir < 0 ? '三指左摆' : '三指右摆');
  }
  return '手势';
}

function performGestureAction(kind, dir, hand) {
  const action = resolveGestureAction(kind, dir, hand);
  if (!action) return false;
  const source = gestureSource(kind, action);
  if (action.type === 'page') applyPage(pageIndex + action.dir, { source, dir: action.dir });
  else if (action.type === 'tab') switchBrowserTab(action.dir, source);
  else if (action.type === 'app') switchApp(action.dir, source);
  return true;
}

function detectHandSwipe(now) {
  const seen = new Set();
  const windowMs = gestureWindowMs();
  for (const hand of activeHands) {
    const key = gestureHistKey(hand);
    // 张开手掌必须是“拇指 + 四指”都伸展，避免三指手势的小指抖动被当成手掌翻页
    if (handLongCount(hand) < 4 || !(hand.fingerStates && hand.fingerStates.thumb)) {
      palmHist.delete(key);
      continue;
    }
    const p = screenPoint(hand.palm.x, hand.palm.y, hand);
    let arr = palmHist.get(key);
    if (!arr) { arr = []; palmHist.set(key, arr); }
    arr.push({ x: p.x, y: p.y, t: now });
    while (arr.length > 1 && now - arr[0].t > windowMs) arr.shift();
    seen.add(key);
    if (arr.length < 2) continue;
    const first = arr[0];
    const last = arr[arr.length - 1];
    if (last.t - first.t < 45) continue;
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    if (Math.abs(dx) > 0.09 && Math.abs(dx) > Math.abs(dy) * 1.35 && now - lastSwitchAt > 520) {
      const dir = dx < 0 ? -1 : 1;
      const action = resolveGestureAction('palm', dir, hand);
      if (!action) { arr.length = 0; continue; }
      lastSwitchAt = now;
      performGestureAction('palm', dir, hand);
      arr.length = 0;
      palmHist.clear();
      break;
    }
  }
  for (const key of Array.from(palmHist.keys())) if (!seen.has(key)) palmHist.delete(key);
}

function detectHeadTurn(now, yaw) {
  const dir = yaw < 0 ? -1 : 1;
  if (!resolveGestureAction('head', dir, null)) return;
  if (!headArmed) {
    if (Math.abs(yaw) < 0.05) headArmed = true;
    headTurnSince = 0;
    return;
  }
  if (Math.abs(yaw) > 0.11) {
    if (!headTurnSince) headTurnSince = now;
    if (now - headTurnSince > 130 && now - lastSwitchAt > 650) {
      lastSwitchAt = now;
      performGestureAction('head', dir, null);
      headArmed = false;
      headTurnSince = 0;
    }
  } else {
    headTurnSince = 0;
  }
}

function computeHeadYaw(face) {
  const lm = face && face.landmarks;
  if (!lm || !lm[1] || !lm[234] || !lm[454]) return 0;
  const n = screenPoint(lm[1].x, lm[1].y);
  const a = screenPoint(lm[234].x, lm[234].y);
  const b = screenPoint(lm[454].x, lm[454].y);
  const midX = (a.x + b.x) / 2;
  const w = Math.max(0.04, Math.abs(b.x - a.x));
  return clamp((n.x - midX) / w, -1, 1);
}


// 手指左右摆：根据当前“预设手势”把 1 / 2 / 3 指 / 手掌动作映射到页面、标签页、程序。
// 标准预设：方向决定上一 / 下一；左右手预设：左手=上一、右手=下一；仅翻页预设：忽略 2 / 3 指。
function detectFingerSwipes(now) {
  const seen = new Set();
  const windowMs = gestureWindowMs();
  for (const hand of activeHands) {
    const key = gestureHistKey(hand);
    const st = hand.fingerStates || {};
    const lm = hand.landmarks;
    const tip = lm && lm[8];
    if (!tip) continue;
    const longCount = handLongCount(hand);
    let geomIndex = false;
    if (lm[0] && lm[6]) {
      const dTip = Math.hypot(tip.x - lm[0].x, tip.y - lm[0].y);
      const dPip = Math.hypot(lm[6].x - lm[0].x, lm[6].y - lm[0].y);
      geomIndex = dPip > 1e-6 && dTip > dPip * 1.08;
    }
    const idx = !!(st.index || geomIndex);
    let kind = '';
    if (idx && st.middle && st.ring && !st.pinky && longCount === 3) kind = 'three';
    else if (idx && st.middle && !st.ring && !st.pinky && longCount === 2) kind = 'two';
    else if (idx && !st.middle && !st.ring && !st.pinky && longCount <= 1) kind = 'one';
    // 手掌动作只由 detectHandSwipe 处理，避免三指 / 小指抖动时同时触发翻页和切换程序
    if (!kind) { fingerHist.delete(key); continue; }
    const sp = screenPoint(tip.x, tip.y, hand);
    let arr = fingerHist.get(key);
    if (!arr) { arr = []; fingerHist.set(key, arr); }
    arr.push({ x: sp.x, y: sp.y, t: now });
    while (arr.length > 1 && now - arr[0].t > windowMs) arr.shift();
    seen.add(key);
    if (arr.length < 2) continue;
    const first = arr[0];
    const last = arr[arr.length - 1];
    if (last.t - first.t < 40) continue;
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const swipeDir = dx < 0 ? -1 : 1;
    const action = resolveGestureAction(kind, swipeDir, hand);
    if (!action) continue;
    const threshold = kind === 'three' ? 0.06 : kind === 'two' ? 0.055 : 0.05;
    const cooldown = action.type === 'app' ? 700 : action.type === 'tab' ? 650 : 450;
    const lastTrigger = action.type === 'app' ? lastAppSwitch : action.type === 'tab' ? lastTabSwitch : lastSwitchAt;
    if (Math.abs(dx) > threshold && Math.abs(dx) > Math.abs(dy) * 1.35 && now - lastTrigger > cooldown) {
      if (action.type === 'app') lastAppSwitch = now;
      else if (action.type === 'tab') lastTabSwitch = now;
      else lastSwitchAt = now;
      performGestureAction(kind, swipeDir, hand);
      arr.length = 0;
      fingerHist.clear();
      palmHist.clear();
      break;
    }
  }
  for (const key of Array.from(fingerHist.keys())) if (!seen.has(key)) fingerHist.delete(key);
}

const POINTER_TARGET_SELECTOR = 'button, a, label.toggle, label, input, [role="button"], .side-nav-item, .page-dot, .page-arrow, .oss-card';
// 这些按钮依赖浏览器“真实用户手势”（选择文件 / 全屏），手势点击只能给出提示
const POINTER_USER_GESTURE_IDS = new Set(['live2dPick', 'fullBtn']);

function pointerHandPointing(hand) {
  return !!(hand && ((hand.fingerStates && hand.fingerStates.index) || hand.gesture === 'Pointing_Up'));
}

function pointerHandScreen(hand) {
  const tip = hand && hand.landmarks && hand.landmarks[8];
  if (!tip) return null;
  const sp = screenPoint(tip.x, tip.y, hand);
  if (state.pointerReach) {
    // 边缘扩展：手在画面内即可把光标推到屏幕边缘，不必贴到摄像头最边上
    sp.x = expandPointerAxis(sp.x);
    sp.y = expandPointerAxis(sp.y);
  } else if (sp.x < 0 || sp.x > 1 || sp.y < 0 || sp.y > 1) return null;
  return sp;
}

// 测试 / 调试：生成一个食指尖正好落在屏幕 (clientX, clientY) 的合成手（含镜像与边缘扩展逆映射）
function pointerHandAt(clientX, clientY, pinch = 0.9, overrides = {}) {
  const L = videoLayout();
  let sx = clamp(clientX / cssSize.w, 0, 1);
  let sy = clamp(clientY / cssSize.h, 0, 1);
  // 先按屏幕坐标反解边缘扩展，再反镜像、反投影到摄像头坐标（新映射在边缘是非线性的，不能直接对摄像头坐标反解）
  if (state.pointerReach) {
    sx = unexpandPointerAxis(sx);
    sy = unexpandPointerAxis(sy);
  }
  if (state.mirror) sx = 1 - sx;
  const nx = (sx * L.W - L.ox) / L.dw;
  const ny = (sy * L.H - L.oy) / L.dh;
  const pointing = pinch >= 0.4;
  const tip = { x: nx, y: ny, z: 0 };
  return {
    key: 'Right0', source: 'mediapipe', handedness: 'Right',
    gesture: pointing ? 'Pointing_Up' : 'None', gestureScore: 0.9,
    landmarks: Array.from({ length: 21 }, () => ({ ...tip })),
    palm: { x: nx, y: ny }, vel: { x: 0, y: 0 }, pinch, openness: pointing ? 0.7 : 0.3,
    fingerCount: pointing ? 1 : 0, longCount: pointing ? 1 : 0,
    fingerStates: { index: pointing, middle: false, ring: false, pinky: !pointing, thumb: pinch < 0.5 },
    ...overrides,
  };
}

function clearPointerHover(slot) {
  const old = slot.hover;
  if (old && !pointerSlots.some((s) => s !== slot && s.hover === old)) old.classList.remove('pointer-hover');
  slot.hover = null;
  slot.target = null;
}

function resetPointerSlot(slot) {
  clearPointerHover(slot);
  slot.dwellStart = 0;
  slot.dwellArmed = true;
  slot.pinchArmed = true;
  slot.shown = false;
  slot.lastSp = null;
  slot.lastPointAt = 0;
  slot.handKey = '';
  if (slot.el) {
    slot.el.classList.remove('visible', 'hover', 'pressed');
    slot.el.style.setProperty('--dwell', '0%');
  }
}

function hidePointerInteraction() {
  for (const slot of pointerSlots) resetPointerSlot(slot);
}

function clickPointerTarget(target, now, slot) {
  if (!target || typeof target.click !== 'function') return;
  if (POINTER_USER_GESTURE_IDS.has(target.id)) {
    setStatus('文件选择 / 全屏需要鼠标或触控点击（浏览器用户手势限制）', 'error');
    return;
  }
  try { target.click(); } catch {}
  slot.lastClickAt = now;
  // 一次点击后不要立刻再被“停留 0.8 秒”自动点第二次；移开目标再回来 / 重新捏合才会再点
  slot.dwellStart = 0;
  slot.dwellArmed = false;
  if (slot.el) {
    slot.el.classList.add('pressed');
    setTimeout(() => slot.el.classList.remove('pressed'), 180);
  }
}

// 指向交互（独立预设）：食指尖作为应用内光标，指向按钮后停留约 0.8 秒或捏合点击。
// 支持两只手同时指向（两个独立光标）；N 只手按进入顺序分配，手离开 / 松开后自动回收。
// 该预设下不执行滑动翻页 / 头部翻页，避免和点击冲突。
function updatePointerInteraction(now) {
  if (pointerGlobal.active) {
    resetPointerGlobalState();
    pointerGlobal.active = false;
    overlayHide();
  }
  if (!pointerSlots.length) return;
  const byKey = new Map();
  for (const h of activeHands) byKey.set(String(h.key), h);

  // 手离开画面：回收对应光标
  for (const slot of pointerSlots) {
    if (slot.handKey && !byKey.has(slot.handKey)) resetPointerSlot(slot);
  }
  // 新的指向手填入空闲光标位
  const used = new Set(pointerSlots.map((s) => s.handKey).filter(Boolean));
  for (const h of activeHands) {
    if (!pointerHandPointing(h)) continue;
    const key = String(h.key);
    if (used.has(key)) continue;
    const free = pointerSlots.find((s) => !s.handKey);
    if (!free) break;
    free.handKey = key;
    free.lastPointAt = now;
    used.add(key);
  }

  for (const slot of pointerSlots) {
    const hand = slot.handKey ? byKey.get(slot.handKey) : null;
    if (!hand) { resetPointerSlot(slot); continue; }
    const pointingNow = pointerHandPointing(hand);
    const pinch = typeof hand.pinch === 'number' ? hand.pinch : 1;
    const spNow = pointerHandScreen(hand);
    if (pointingNow && spNow) {
      slot.lastSp = spNow;
      slot.lastPointAt = now;
    }
    // 真实捏合时食指会弯下：保留光标在最后指向位置，让捏合能落在同一个目标上
    if (!pointingNow && !(pinch < 0.55) && now - slot.lastPointAt > 220) {
      resetPointerSlot(slot);
      continue;
    }
    const sp = pointingNow ? spNow : (slot.lastSp || spNow);
    if (!sp) { resetPointerSlot(slot); continue; }
    const px = clamp(sp.x * cssSize.w, 0, cssSize.w);
    const py = clamp(sp.y * cssSize.h, 0, cssSize.h);
    slot.el.style.transform = `translate(${Math.round(px - 15)}px, ${Math.round(py - 15)}px)`;
    if (!slot.shown) {
      slot.el.classList.add('visible');
      slot.shown = true;
    }
    const under = document.elementFromPoint(px, py);
    const target = under && under.closest ? under.closest(POINTER_TARGET_SELECTOR) : null;
    if (target !== slot.target) {
      clearPointerHover(slot);
      slot.target = target;
      slot.hover = target;
      slot.dwellStart = target ? now : 0;
      slot.dwellArmed = true;
      if (target) target.classList.add('pointer-hover');
      slot.el.classList.toggle('hover', !!target);
    }
    if (pinch > 0.55) slot.pinchArmed = true;
    if (slot.pinchArmed && pinch < 0.32 && target && now - slot.lastClickAt > 280) {
      slot.pinchArmed = false;
      clickPointerTarget(target, now, slot);
    }
    if (target && pointingNow && slot.dwellArmed && now - slot.dwellStart > 800 && now - slot.lastClickAt > 350) {
      slot.dwellArmed = false;
      clickPointerTarget(target, now, slot);
    }
    if (target && pointingNow && slot.dwellArmed) {
      const pct = clamp(((now - slot.dwellStart) / 800) * 100, 0, 100);
      slot.el.style.setProperty('--dwell', `${pct.toFixed(0)}%`);
    } else {
      slot.el.style.setProperty('--dwell', '0%');
    }
  }
}

function mouseBridgeWarn() {
  if (systemMouse.warned) return;
  systemMouse.warned = true;
  setStatus('系统鼠标需要本地桥连接：确认 npm start / npm run global 已拉起本地桥', 'error');
}

/* ============================================================
 *  全局指向环（屏幕悬浮层） + 系统级指向
 * ============================================================ */
function overlayTesting() {
  return params.get('overlay') === '1';
}

// 是否允许把圆环状态发给 bridge（真正显示悬浮窗）；自动化测试里默认不发，避免在测试机桌面弹窗
function overlayWire() {
  if (!state.globalRing || !bridge.connected) return false;
  if (navigator.webdriver || params.get('bridgeDry') === '1') return overlayTesting();
  return true;
}

// 系统级指向只在“系统”预设下启用；需要本地桥 + 全局指向环，否则回退应用内双手指向。
function pointerGlobalMode() {
  if (state.gesturePreset !== 'system') return false;
  if (!state.globalRing || !bridge.connected) return false;
  if (navigator.webdriver || params.get('bridgeDry') === '1') return overlayTesting() || params.get('pointerGlobal') === '1';
  return true;
}

function overlayShouldShow() {
  if (!overlayWire() || state.obs) return false;
  if (state.gesturePreset === 'system') return pointerGlobalMode() && (!!state.tracking || overlayTesting());
  if (state.gesturePreset !== 'mouse') return false;
  return !!state.tracking || overlayTesting();
}

function overlaySend(payload) {
  if (!bridge.connected || !bridge.ws || bridge.ws.readyState !== 1) return false;
  const msg = { type: 'overlay', ...payload, dryRun: params.get('bridgeDry') === '1' };
  try {
    bridge.ws.send(JSON.stringify(msg));
  } catch {
    return false;
  }
  ringOverlay.log.push({ ...msg, at: Math.round(performance.now()) });
  if (ringOverlay.log.length > 60) ringOverlay.log.shift();
  return true;
}

function overlayPush(force = false) {
  if (!overlayWire()) return;
  if (!overlayShouldShow()) {
    overlayHide();
    return;
  }
  const now = performance.now();
  ringOverlay.visible = true;
  ringOverlay.style = state.gesturePreset === 'system' ? 'pointer' : 'mouse';
  ringOverlay.moving = now - ringOverlay.lastMoveAt < 140;
  if (!force && now - ringOverlay.lastSentAt < OVERLAY_PUSH_INTERVAL_MS) return;
  ringOverlay.lastSentAt = now;
  ringOverlay.sentVisible = true;
  overlaySend({
    action: 'state',
    visible: true,
    pressed: !!ringOverlay.pressed,
    hover: !!ringOverlay.hover,
    moving: ringOverlay.moving,
    style: ringOverlay.style,
    clickSeq: ringOverlay.clickSeq,
    dwell: Math.round((ringOverlay.dwell || 0) * 1000) / 1000,
  });
}

function overlayHide() {
  const wasSent = !!ringOverlay.sentVisible;
  ringOverlay.visible = false;
  ringOverlay.sentVisible = false;
  ringOverlay.pressed = false;
  ringOverlay.hover = false;
  ringOverlay.moving = false;
  ringOverlay.dwell = 0;
  if (wasSent) overlaySend({ action: 'hide', visible: false });
}

function overlayClick() {
  ringOverlay.clickSeq = (ringOverlay.clickSeq + 1) % 1000000;
  ringOverlay.lastMoveAt = performance.now();
  overlayPush(true);
}

function syncGlobalRingUI() {
  const el = $('globalRingToggle');
  if (el) el.checked = !!state.globalRing;
  const reachEl = $('pointerReachToggle');
  if (reachEl) reachEl.checked = !!state.pointerReach;
  const hint = $('ringStatus');
  if (!hint) return;
  if (state.gesturePreset === 'pointer') {
    hint.textContent = state.pointerReach
      ? '当前为双手应用内指向（圆环中心 = 食指尖；悬停 / 捏合单击，不移动系统光标）；边缘扩展：中心 1:1，靠边 20% 加速到屏幕边缘'
      : '当前为双手应用内指向（圆环中心 = 食指尖；悬停 / 捏合单击，不移动系统光标）；边缘扩展已关：按摄像头画面 1:1 映射';
  } else if (state.gesturePreset === 'system') {
    if (!state.globalRing) hint.textContent = '系统指向已选，但全局指向环关闭：回退为应用内双手指向';
    else if (!bridge.connected) hint.textContent = '系统指向需要本地桥 + Python 悬浮层；当前回退为应用内双手指向';
    else hint.textContent = '系统指向已开启：圆环中心 = 食指尖，驱动系统鼠标；应用内悬停 0.8 秒、任意软件悬停约 1.6 秒即单击（捏合立即点击）；页面隐藏 / 最小化后仍可操作';
  } else if (state.gesturePreset === 'mouse') {
    if (!state.globalRing) hint.textContent = '空气鼠标已开启；全局指向环关闭：仍会驱动系统鼠标，但不显示屏幕悬浮圆环';
    else if (!bridge.connected) hint.textContent = '空气鼠标需要本地桥；当前桥未连接';
    else hint.textContent = '空气鼠标 + 全局指向环已开启：系统鼠标在整块屏幕跟随，页面隐藏 / 最小化后仍可见';
  } else {
    hint.textContent = '当前预设不使用指向 / 鼠标；切到“指向”“系统”或“鼠标”后生效';
  }
}

function setPointerReach(on) {
  state.pointerReach = !!on;
  try { localStorage.setItem('mocap.pointerReach', on ? '1' : '0'); } catch {}
  resetPointerGlobalState();
  pointerGlobal.active = false;
  hidePointerInteraction();
  overlayHide();
  resetSystemMouse();
  syncGlobalRingUI();
  setStatus(on
    ? '指向边缘扩展：开（中心 1:1 跟手；手靠近画面边缘时加速到屏幕边缘）'
    : '指向边缘扩展：关（按摄像头画面 1:1 映射）');
}

function setGlobalRing(on) {
  state.globalRing = !!on;
  try { localStorage.setItem('mocap.globalRing', on ? '1' : '0'); } catch {}
  if (!on) {
    resetPointerGlobalState();
    pointerGlobal.active = false;
    hidePointerInteraction();
    overlayHide();
    resetSystemMouse();
    releaseOverlayHelper();
    if (state.gesturePreset === 'system' || state.gesturePreset === 'mouse') releaseMouseHelper();
  } else {
    if (state.gesturePreset === 'mouse' || pointerGlobalMode()) hidePointerInteraction();
    if (state.gesturePreset === 'mouse' || state.gesturePreset === 'system') {
      warmMouseHelper();
      warmOverlayHelper();
    }
  }
  syncGlobalRingUI();
  setStatus(on
    ? (state.gesturePreset === 'system'
      ? '全局指向环：开（系统指向时屏幕跟随，页面隐藏仍可见）'
      : state.gesturePreset === 'mouse'
        ? '全局指向环：开（空气鼠标时屏幕跟随，页面隐藏仍可见）'
        : '全局指向环已开启；当前预设不使用系统悬浮圆环')
    : '全局指向环：关（系统指向会回退为应用内双手指向）');
}

function clearPointerGlobalHover() {
  const old = pointerGlobal.target;
  if (old) {
    try { old.classList.remove('pointer-hover'); } catch {}
  }
  pointerGlobal.target = null;
  pointerGlobal.hover = null;
  pointerGlobal.dwellStart = 0;
  pointerGlobal.dwellArmed = true;
  ringOverlay.hover = false;
}

function resetPointerGlobalState() {
  if (pointerGlobal.buttonHeld) {
    bridgeSendMouse({ action: 'up', button: 'left' });
    pointerGlobal.buttonHeld = false;
  }
  clearPointerGlobalHover();
  pointerGlobal.x = 0.5;
  pointerGlobal.y = 0.5;
  pointerGlobal.hasPos = false;
  pointerGlobal.handKey = '';
  pointerGlobal.tips.clear();
  pointerGlobal.rawHeld = false;
  pointerGlobal.rawSince = 0;
  pointerGlobal.pressAt = 0;
  pointerGlobal.pressX = 0;
  pointerGlobal.pressY = 0;
  pointerGlobal.moved = 0;
  pointerGlobal.lastMoveAt = 0;
  pointerGlobal.lastClickAt = 0;
  pointerGlobal.lastPointAt = 0;
  pointerGlobal.pinchArmed = true;
  pointerGlobal.warned = false;
  pointerGlobal.osDwellStart = 0;
  pointerGlobal.osDwellArmed = true;
  pointerGlobal.osDwellX = 0;
  pointerGlobal.osDwellY = 0;
  pointerGlobal.osDwellHas = false;
  ringOverlay.pressed = false;
  ringOverlay.hover = false;
  ringOverlay.dwell = 0;
}

function pointerGlobalRaw(hand) {
  if (!hand || handIsFist(hand)) return false;
  const pinch = handPinch(hand);
  return pointerGlobal.buttonHeld ? pinch < 0.46 : pinch < 0.26;
}

function pointerBridgeWarn() {
  if (pointerGlobal.warned) return;
  pointerGlobal.warned = true;
  setStatus('系统级指向需要本地桥连接；已回退为应用内指向', 'error');
}

// 系统光标是“整块屏幕归一化坐标”，做应用内悬停判断时要换回本窗口的 client 坐标。
// 自动化 / headless 下屏幕与视口不一致，沿用窗口相对映射（navigator.webdriver）；真实桌面按屏幕坐标换算。
function pointerGlobalClientPoint() {
  if (navigator.webdriver) {
    return { x: pointerGlobal.x * cssSize.w, y: pointerGlobal.y * cssSize.h };
  }
  const sw = Math.max(1, (window.screen && window.screen.width) || cssSize.w);
  const sh = Math.max(1, (window.screen && window.screen.height) || cssSize.h);
  return {
    x: pointerGlobal.x * sw - (window.screenX || 0),
    y: pointerGlobal.y * sh - (window.screenY || 0),
  };
}

// 系统级指向（有本地桥时）：
// 食指尖 → 系统鼠标；全局圆环显示移动 / 悬停 / 按压 / 点击；捏合 = 点击；
// 应用窗口在前台时，指向按钮悬停高亮、停留 0.8 秒自动点击；窗口隐藏 / 最小化后仍可控制其他程序。
function updatePointerGlobal(now) {
  if (!pointerGlobal.active) {
    hidePointerInteraction();
    pointerGlobal.active = true;
  }
  const hands = activeHands || [];
  const cands = [];
  for (const hand of hands) {
    const key = String(hand.key);
    const sp = handScreenTip(hand, true);
    const prev = pointerGlobal.tips.get(key);
    let motion = 0;
    if (sp && prev) motion = Math.hypot((sp.x - prev.x) * cssSize.w, (sp.y - prev.y) * cssSize.h);
    if (sp) pointerGlobal.tips.set(key, { x: sp.x, y: sp.y, at: now });
    cands.push({ hand, key, sp, motion, pointing: handIsPointing(hand), rawHeld: pointerGlobalRaw(hand) });
  }
  for (const key of Array.from(pointerGlobal.tips.keys())) {
    if (!cands.some((c) => c.key === key)) pointerGlobal.tips.delete(key);
  }

  let chosen = null;
  if (pointerGlobal.buttonHeld) chosen = cands.find((c) => c.key === pointerGlobal.handKey) || null;
  if (!chosen) {
    const pressed = cands.filter((c) => c.rawHeld && c.sp).sort((a, b) => b.motion - a.motion);
    if (pressed.length) chosen = pressed[0];
  }
  if (!chosen) {
    const pointing = cands.filter((c) => c.pointing && c.sp);
    if (pointing.length) {
      const current = pointing.find((c) => c.key === pointerGlobal.handKey);
      const best = pointing.slice().sort((a, b) => b.motion - a.motion)[0];
      chosen = current && current.motion >= best.motion - 4 ? current : best;
    }
  }
  if (!chosen) chosen = cands.find((c) => c.key === pointerGlobal.handKey) || (cands.length === 1 ? cands[0] : null);
  if (chosen) pointerGlobal.handKey = chosen.key;
  else pointerGlobal.handKey = '';

  const tipSp = chosen ? chosen.sp : null;
  const pointing = !!(chosen && chosen.pointing && tipSp);
  const rawHeld = !!(chosen && chosen.sp && chosen.rawHeld);
  if (rawHeld !== pointerGlobal.rawHeld) {
    if (now - pointerGlobal.rawSince >= 20) {
      pointerGlobal.rawHeld = rawHeld;
      pointerGlobal.rawSince = now;
    }
  }
  const held = pointerGlobal.rawHeld;
  if (tipSp) pointerGlobal.lastPointAt = now;

  if (held && !pointerGlobal.buttonHeld) {
    // 按下：把系统光标落到指尖位置，再按下左键
    let tx = tipSp ? tipSp.x : pointerGlobal.x;
    let ty = tipSp ? tipSp.y : pointerGlobal.y;
    const pressDist = pointerGlobal.hasPos
      ? Math.hypot((tx - pointerGlobal.x) * cssSize.w, (ty - pointerGlobal.y) * cssSize.h)
      : 999;
    if (!pointerGlobal.hasPos || pressDist > 1.5) {
      pointerGlobal.hasPos = true;
      pointerGlobal.lastMoveAt = now;
      ringOverlay.lastMoveAt = now;
      if (!bridgeSendMouse({ action: 'move', x: Math.round(tx * 10000) / 10000, y: Math.round(ty * 10000) / 10000 })) pointerBridgeWarn();
    }
    pointerGlobal.pressX = tx;
    pointerGlobal.pressY = ty;
    pointerGlobal.pressAt = now;
    pointerGlobal.moved = 0;
    pointerGlobal.x = tx;
    pointerGlobal.y = ty;
    if (bridgeSendMouse({ action: 'down', button: 'left' })) {
      pointerGlobal.buttonHeld = true;
    } else {
      pointerBridgeWarn();
    }
  } else if (pointerGlobal.buttonHeld) {
    // 按住：记录位移；不做拖动（指向以点击为主），松开时按短按 / 长按判定
    if (tipSp) {
      pointerGlobal.moved = Math.max(pointerGlobal.moved, Math.hypot((tipSp.x - pointerGlobal.pressX) * cssSize.w, (tipSp.y - pointerGlobal.pressY) * cssSize.h));
    }
  } else if (pointing && tipSp) {
    let nx;
    let ny;
    if (!pointerGlobal.hasPos) {
      nx = tipSp.x;
      ny = tipSp.y;
      pointerGlobal.hasPos = true;
      pointerGlobal.x = nx;
      pointerGlobal.y = ny;
      pointerGlobal.lastMoveAt = now;
      ringOverlay.lastMoveAt = now;
      if (!bridgeSendMouse({ action: 'move', x: Math.round(nx * 10000) / 10000, y: Math.round(ny * 10000) / 10000 })) pointerBridgeWarn();
    } else {
      const alpha = cursorSmoothAlpha(chosen ? chosen.motion : 0);
      nx = pointerGlobal.x + (tipSp.x - pointerGlobal.x) * alpha;
      ny = pointerGlobal.y + (tipSp.y - pointerGlobal.y) * alpha;
      const delta = Math.hypot((nx - pointerGlobal.x) * cssSize.w, (ny - pointerGlobal.y) * cssSize.h);
      pointerGlobal.x = nx;
      pointerGlobal.y = ny;
      if (delta > 0.25 && now - pointerGlobal.lastMoveAt >= CURSOR_MOVE_INTERVAL_MS) {
        pointerGlobal.lastMoveAt = now;
        ringOverlay.lastMoveAt = now;
        if (!bridgeSendMouse({ action: 'move', x: Math.round(nx * 10000) / 10000, y: Math.round(ny * 10000) / 10000 })) pointerBridgeWarn();
      }
    }
  }

  // 松开：短按 = 点击；同时更新圆环的按压 / 涟漪
  if (!held && pointerGlobal.buttonHeld) {
    if (!bridgeSendMouse({ action: 'up', button: 'left' })) pointerBridgeWarn();
    pointerGlobal.buttonHeld = false;
    const duration = now - pointerGlobal.pressAt;
    const tap = duration <= 450 && pointerGlobal.moved <= 14;
    pointerGlobal.lastClickAt = tap ? now : pointerGlobal.lastClickAt;
    if (tap) {
      pointerGlobal.dwellStart = now;
      pointerGlobal.dwellArmed = false;
      ringOverlay.pressed = false;
      overlayClick();
    } else {
      overlayPush(true);
    }
  }

  // 应用内悬停 / 停留点击：仅在窗口前台可见时生效；页面隐藏 / 最小化后只做系统点击
  const focused = document.hasFocus() && document.visibilityState === 'visible';
  let target = null;
  if (focused && pointerGlobal.hasPos) {
    const cp = pointerGlobalClientPoint();
    if (cp.x >= 0 && cp.x <= cssSize.w && cp.y >= 0 && cp.y <= cssSize.h) {
      const under = document.elementFromPoint(clamp(cp.x, 0, cssSize.w), clamp(cp.y, 0, cssSize.h));
      target = under && under.closest ? under.closest(POINTER_TARGET_SELECTOR) : null;
    }
  }
  if (target !== pointerGlobal.target) {
    clearPointerGlobalHover();
    pointerGlobal.target = target;
    pointerGlobal.hover = target;
    pointerGlobal.dwellStart = target ? now : 0;
    pointerGlobal.dwellArmed = true;
    if (target) {
      try { target.classList.add('pointer-hover'); } catch {}
    }
    ringOverlay.hover = !!target;
    overlayPush(true);
  } else if (!target) {
    ringOverlay.hover = false;
  }

  // 应用内悬停 0.8 秒点击（仅在窗口前台且指向应用内可点元素时）
  let dwellPct = 0;
  if (target && focused && pointing && pointerGlobal.dwellArmed && !pointerGlobal.buttonHeld) {
    const elapsed = now - pointerGlobal.dwellStart;
    if (elapsed > 800 && now - pointerGlobal.lastClickAt > 350) {
      pointerGlobal.dwellArmed = false;
      pointerGlobal.lastClickAt = now;
      pointerGlobal.dwellStart = now;
      if (bridgeSendMouse({ action: 'click' })) overlayClick();
      else pointerBridgeWarn();
      dwellPct = 0;
    } else {
      dwellPct = clamp(elapsed / 800, 0, 1);
    }
  }

  // 系统级悬停点击：没有应用内目标时（停在桌面 / 其他软件，或页面隐藏 / 失焦），
  // 食指在屏幕同一点稳定悬停约 1.6 秒即向当前系统光标位置发送一次点击。
  // 移动超过 7px 会重新计时；点过一次后保持不动不会连点，移开再停才会再次点击。
  const osCandidate = !!(pointing && !pointerGlobal.buttonHeld && pointerGlobal.hasPos && !(target && focused));
  if (osCandidate) {
    const sx = pointerGlobal.x * cssSize.w;
    const sy = pointerGlobal.y * cssSize.h;
    if (!pointerGlobal.osDwellHas
      || Math.hypot(sx - pointerGlobal.osDwellX, sy - pointerGlobal.osDwellY) > OS_DWELL_MOVE_PX) {
      pointerGlobal.osDwellHas = true;
      pointerGlobal.osDwellX = sx;
      pointerGlobal.osDwellY = sy;
      pointerGlobal.osDwellStart = now;
      pointerGlobal.osDwellArmed = true;
    }
    if (pointerGlobal.osDwellArmed) {
      const elapsed = now - pointerGlobal.osDwellStart;
      if (elapsed >= OS_DWELL_MS && now - pointerGlobal.lastClickAt > 450) {
        pointerGlobal.osDwellArmed = false;
        pointerGlobal.lastClickAt = now;
        pointerGlobal.osDwellStart = now;
        if (bridgeSendMouse({ action: 'click' })) overlayClick();
        else pointerBridgeWarn();
        dwellPct = 0;
      } else {
        dwellPct = Math.max(dwellPct, clamp(elapsed / OS_DWELL_MS, 0, 1));
      }
    }
  } else {
    pointerGlobal.osDwellHas = false;
    pointerGlobal.osDwellArmed = true;
    pointerGlobal.osDwellStart = 0;
  }
  ringOverlay.dwell = dwellPct;

  const pressedBefore = ringOverlay.pressed;
  ringOverlay.pressed = pointerGlobal.buttonHeld;
  if (ringOverlay.pressed !== pressedBefore) overlayPush(true);
  else overlayPush();
}

function resetSystemMouse() {
  if (systemMouse.buttonHeld) {
    // 切换预设 / 停止捕捉时一定要松开左键，避免桌面残留“按住”状态
    bridgeSendMouse({ action: 'up', button: 'left' });
  }
  systemMouse.buttonHeld = false;
  systemMouse.dragAnchor = null;
  systemMouse.dragging = false;
  systemMouse.rawHeld = false;
  systemMouse.rawSince = 0;
  systemMouse.pressAt = 0;
  systemMouse.moved = 0;
  systemMouse.lastTapAt = 0;
  systemMouse.tapValid = false;
  systemMouse.hasPos = false;
  systemMouse.lastMoveAt = 0;
  systemMouse.handKey = '';
  systemMouse.warned = false;
  systemMouse.tips.clear();
  ringOverlay.pressed = false;
  ringOverlay.hover = false;
}

window.addEventListener('beforeunload', () => {
  if (systemMouse.buttonHeld) {
    try { bridge.ws?.send(JSON.stringify({ type: 'mouse', action: 'up', button: 'left' })); } catch {}
  }
  if (ringOverlay.sentVisible) {
    try {
      bridge.ws?.send(JSON.stringify({ type: 'overlay', action: 'hide', visible: false, dryRun: params.get('bridgeDry') === '1' }));
    } catch {}
  }
  // 页面关闭时释放持久 PowerShell 鼠标助手与 Python 悬浮圆环进程，避免后台残留占内存
  releaseMouseHelper();
  releaseOverlayHelper();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    // 窗口隐藏 / 最小化（例如用空气鼠标控制别的程序）时释放叠加层画布，恢复可见再重建
    try { overlay.width = 1; overlay.height = 1; } catch {}
    overlayHasContent = false;
    overlayLastDrawAt = 0;
    // 轨道泵在后台仍持续检测并驱动鼠标：不要松开左键，也不要把状态说成“检测已暂停”
    if (state.tracking && trackPumpActive) {
      setStatus('后台检测中：手保持在摄像头画面内，空气鼠标可继续控制前台程序', 'ok');
      return;
    }
    if (systemMouse.buttonHeld) resetSystemMouse();
    hidePointerInteraction();
    // 没有轨道泵时（环境不支持 / 尚未就绪），后台 rAF 会暂停
    if (state.tracking) setStatus('MOS 窗口已隐藏：当前环境无法后台检测，请恢复窗口；桌面外壳通常可后台运行', 'error');
  } else {
    resizeOverlay();
    if (state.tracking) setStatus(`${labelOfMode(state.mode)} · ${delegateLabel(state.mode)}`);
  }
});

// 系统鼠标预设（独立交互）：食指指尖映射到主屏幕驱动系统鼠标。
// 支持左右手任意一只手接管；两只手都指向时当前控制手保持稳定，另一只手明显移动或捏合时接管。
// 单击 / 双击：按下后松开 = 单击；系统双击窗口内再次按下 = 双击。按下前把光标吸附到上一次
// 点击位置（<= 约 64px 漂移），解决隔空点击时手抖让 Windows 不认双击的问题；20ms 稳定窗口
// 过滤捏合抖动，按下后约 13px 死区避免单击变拖动或一次捏合产生多次点击。
function handScreenTip(hand, expand = false) {
  const tip = hand && hand.landmarks && hand.landmarks[8];
  if (!tip) return null;
  const sp = screenPoint(tip.x, tip.y, hand);
  if (expand && state.pointerReach) {
    sp.x = expandPointerAxis(sp.x);
    sp.y = expandPointerAxis(sp.y);
  } else if (sp.x < 0 || sp.x > 1 || sp.y < 0 || sp.y > 1) return null;
  return sp;
}

function handIsFist(hand) {
  return !!(hand && hand.fingerStates
    && !hand.fingerStates.index && !hand.fingerStates.middle
    && !hand.fingerStates.ring && !hand.fingerStates.pinky
    && handLongCount(hand) === 0);
}

function handIsPointing(hand) {
  return !!(hand && ((hand.fingerStates && hand.fingerStates.index) || hand.gesture === 'Pointing_Up'));
}

function handPinch(hand) {
  return hand && typeof hand.pinch === 'number' ? hand.pinch : 1;
}

function mouseGestureRaw(hand) {
  if (!hand) return false;
  const fist = handIsFist(hand);
  if (state.mouseClickGesture === 'fist') return fist;
  const pinch = handPinch(hand);
  // 捏合与握拳的 pinch 值会重叠（真实握拳约 0.2）：捏合模式排除完整握拳
  return !fist && (systemMouse.buttonHeld ? pinch < 0.46 : pinch < 0.26);
}

function updateSystemMouse(now) {
  const hands = activeHands || [];
  const candidates = [];
  for (const hand of hands) {
    const key = String(hand.key);
    const sp = handScreenTip(hand);
    const prev = systemMouse.tips.get(key);
    let motion = 0;
    if (sp && prev) motion = Math.hypot((sp.x - prev.x) * cssSize.w, (sp.y - prev.y) * cssSize.h);
    if (sp) systemMouse.tips.set(key, { x: sp.x, y: sp.y, at: now });
    candidates.push({ hand, key, sp, motion, pointing: handIsPointing(hand), rawHeld: mouseGestureRaw(hand) });
  }
  for (const key of Array.from(systemMouse.tips.keys())) {
    if (!candidates.some((c) => c.key === key)) systemMouse.tips.delete(key);
  }

  // 选控制手：按住时锁定当前手；有人捏合则捏合手接管；否则在指向手中选（当前手稳定优先，另一只手明显移动才接管）
  let chosen = null;
  if (systemMouse.buttonHeld) chosen = candidates.find((c) => c.key === systemMouse.handKey) || null;
  if (!chosen) {
    const pressed = candidates.filter((c) => c.rawHeld && c.sp).sort((a, b) => b.motion - a.motion);
    if (pressed.length) chosen = pressed[0];
  }
  if (!chosen) {
    const pointing = candidates.filter((c) => c.pointing && c.sp);
    if (pointing.length) {
      const current = pointing.find((c) => c.key === systemMouse.handKey);
      const best = pointing.slice().sort((a, b) => b.motion - a.motion)[0];
      chosen = current && current.motion >= best.motion - 4 ? current : best;
    }
  }
  if (!chosen) chosen = candidates.find((c) => c.key === systemMouse.handKey) || (candidates.length === 1 ? candidates[0] : null);
  if (chosen) systemMouse.handKey = chosen.key;
  else systemMouse.handKey = '';

  const handNow = chosen ? chosen.hand : null;
  let tipSp = chosen ? chosen.sp : null;
  const pointing = !!(chosen && chosen.pointing && tipSp);
  const rawHeld = !!(chosen && chosen.sp && chosen.rawHeld);

  if (rawHeld !== systemMouse.rawHeld) {
    // 只过滤 20ms 内的快速回弹（捏合在阈值附近抖动）；正常按下 / 松开立即生效，不增加点击延迟
    if (now - systemMouse.rawSince >= 20) {
      systemMouse.rawHeld = rawHeld;
      systemMouse.rawSince = now;
    }
  }
  const held = systemMouse.rawHeld;

  if (held && !systemMouse.buttonHeld) {
    // 按下：以食指尖为准；距上次点击很近且漂移不大时吸附到上次点击位置，保证系统双击判定
    let tx = tipSp ? tipSp.x : systemMouse.x;
    let ty = tipSp ? tipSp.y : systemMouse.y;
    // 记录真实指尖位置：双击吸附时光标回到上次点击点，但拖动锚点仍以真实指尖为基准，
    // 这样吸附本身不会在按住期间被当成一次拖动。
    const fingerTip = tipSp;
    if (systemMouse.tapValid && now - systemMouse.lastTapAt <= 560 && tipSp) {
      const dx = Math.abs(tipSp.x - systemMouse.lastTapX);
      const dy = Math.abs(tipSp.y - systemMouse.lastTapY);
      if (dx <= 0.025 && dy <= 0.025) {
        tx = systemMouse.lastTapX;
        ty = systemMouse.lastTapY;
        tipSp = { x: tx, y: ty };
      }
    }
    const prevX = systemMouse.x;
    const prevY = systemMouse.y;
    systemMouse.x = tx;
    systemMouse.y = ty;
    systemMouse.hasPos = true;
    if (Math.abs(tx - prevX) > 0.0005 || Math.abs(ty - prevY) > 0.0005) {
      systemMouse.lastMoveAt = now;
      ringOverlay.lastMoveAt = now;
      if (!bridgeSendMouse({ action: 'move', x: Math.round(tx * 10000) / 10000, y: Math.round(ty * 10000) / 10000 })) mouseBridgeWarn();
    }
    systemMouse.pressAt = now;
    systemMouse.pressX = tx;
    systemMouse.pressY = ty;
    systemMouse.moved = 0;
    systemMouse.dragging = false;
    if (systemMouse.hasPos && bridgeSendMouse({ action: 'down', button: 'left' })) {
      systemMouse.buttonHeld = true;
      systemMouse.dragAnchor = {
        baseX: tx, baseY: ty,
        tipX: fingerTip ? fingerTip.x : tx,
        tipY: fingerTip ? fingerTip.y : ty,
      };
    } else if (systemMouse.hasPos) {
      mouseBridgeWarn();
    }
  } else if (systemMouse.buttonHeld) {
    // 按住：小抖动不移动；超过约 13px 才进入拖动，之后按手掌位移相对移动
    if (tipSp && systemMouse.dragAnchor) {
      const dx = tipSp.x - systemMouse.dragAnchor.tipX;
      const dy = tipSp.y - systemMouse.dragAnchor.tipY;
      const dist = Math.hypot(dx, dy);
      if (dist > systemMouse.moved) systemMouse.moved = dist;
      const beyond = systemMouse.dragging || Math.abs(dx) >= 0.005 || Math.abs(dy) >= 0.005;
      if (beyond) {
        systemMouse.dragging = true;
        const nx = clamp(systemMouse.dragAnchor.baseX + dx, 0, 1);
        const ny = clamp(systemMouse.dragAnchor.baseY + dy, 0, 1);
        if (now - systemMouse.lastMoveAt >= CURSOR_MOVE_INTERVAL_MS) {
          systemMouse.x = nx;
          systemMouse.y = ny;
          systemMouse.hasPos = true;
          systemMouse.lastMoveAt = now;
          ringOverlay.lastMoveAt = now;
          if (!bridgeSendMouse({ action: 'move', x: Math.round(nx * 10000) / 10000, y: Math.round(ny * 10000) / 10000 })) mouseBridgeWarn();
        }
      }
    }
  } else if (pointing && tipSp) {
    if (!systemMouse.hasPos) {
      systemMouse.x = tipSp.x;
      systemMouse.y = tipSp.y;
      systemMouse.hasPos = true;
    } else {
      const alpha = cursorSmoothAlpha(chosen ? chosen.motion : 0);
      systemMouse.x += (tipSp.x - systemMouse.x) * alpha;
      systemMouse.y += (tipSp.y - systemMouse.y) * alpha;
    }
    if (now - systemMouse.lastMoveAt >= CURSOR_MOVE_INTERVAL_MS) {
      systemMouse.lastMoveAt = now;
      ringOverlay.lastMoveAt = now;
      if (!bridgeSendMouse({ action: 'move', x: Math.round(systemMouse.x * 10000) / 10000, y: Math.round(systemMouse.y * 10000) / 10000 })) mouseBridgeWarn();
    }
  }

  if (!held && systemMouse.buttonHeld) {
    if (!bridgeSendMouse({ action: 'up', button: 'left' })) mouseBridgeWarn();
    systemMouse.buttonHeld = false;
    const duration = now - systemMouse.pressAt;
    const tap = duration <= 300 && systemMouse.moved <= 0.007;
    if (tap) {
      systemMouse.lastTapAt = systemMouse.pressAt;
      systemMouse.lastTapX = systemMouse.pressX;
      systemMouse.lastTapY = systemMouse.pressY;
      systemMouse.tapValid = true;
      ringOverlay.pressed = false;
      overlayClick();
    } else {
      systemMouse.tapValid = false;
    }
    systemMouse.dragAnchor = null;
    systemMouse.dragging = false;
  }
  if (systemMouse.tapValid && now - systemMouse.lastTapAt > 900) systemMouse.tapValid = false;
  ringOverlay.hover = false;
  if (ringOverlay.pressed !== systemMouse.buttonHeld) {
    ringOverlay.pressed = systemMouse.buttonHeld;
    overlayPush(true);
  } else {
    overlayPush();
  }
}

function fireMediaAction(map, gesture, now) {
  const dryRun = params.get('bridgeDry') === '1';
  const payload = { type: 'system', action: map.action, dryRun };
  if (map.action === 'media') payload.command = map.command;
  if (map.action === 'volume') payload.direction = map.direction;
  let ok = false;
  if (bridge.connected && bridge.ws && bridge.ws.readyState === 1) {
    try { bridge.ws.send(JSON.stringify(payload)); ok = true; } catch {}
  }
  mediaPreset.log.push({
    gesture, action: map.action, command: map.command || '', direction: map.direction || '',
    label: map.label, ok, dryRun, at: Math.round(now),
  });
  if (mediaPreset.log.length > 20) mediaPreset.log.shift();
  if (ok) {
    showBriefToast('影音', map.label, dryRun ? '测试模式' : '已发送');
    setStatus(`影音：${map.label}${dryRun ? '（测试模式，不实际执行）' : ''}`, 'ok');
  } else {
    showBriefToast('影音', map.label, '本地桥未连接');
    setStatus('影音控制需要本地桥连接', 'error');
  }
}

  // 影音预设：优先用未去抖的原始手势（少一层 180ms 延迟），稳定约 0.11 秒即触发一次；
  // 手移开 / 换手势后重新武装，按住不会连续触发。
  function updateMediaPreset(now) {
    let best = null;
    for (const h of activeHands || []) {
      const g = h && (h.rawGesture != null ? h.rawGesture : h.gesture);
      if (!g || g === 'None') continue;
      const score = Number(h.gestureScore) || 0;
    if (score < 0.55) continue;
    if (!best || score > best.score) best = { g, score };
  }
  const map = best ? MEDIA_GESTURE_ACTIONS[best.g] : null;
  if (!map) {
    mediaPreset.candidate = '';
    mediaPreset.since = 0;
    mediaPreset.lastGesture = '';
    return;
  }
  if (mediaPreset.candidate !== best.g) {
    mediaPreset.candidate = best.g;
    mediaPreset.since = now;
    return;
  }
    if (now - mediaPreset.since < 110 || mediaPreset.lastGesture === best.g) return;
  mediaPreset.lastGesture = best.g;
  mediaPreset.lastAt = now;
  fireMediaAction(map, best.g, now);
}

function resetWakeGestureState() {
  wakeGesture.candidate = '';
  wakeGesture.since = 0;
  wakeGesture.wasPresent = false;
  wakeGesture.absentSince = 0;
  wakeGesture.armed = true;
}

function setWakeGesture(on) {
  state.wakeGesture = !!on;
  try { localStorage.setItem('mocap.wakeGesture', on ? '1' : '0'); } catch {}
  resetWakeGestureState();
  syncGesturePresetUI();
  setStatus(on
    ? '系统唤醒手势：开（张掌 + 另手食指下指点向掌心 → 切到“系统”预设）'
    : '系统唤醒手势：关');
}

function applySystemWakeGesture(now, det) {
  const hadSystem = state.gesturePreset === 'system';
  if (pageIndex !== 0) {
    try { applyPage(0, { source: 'wake' }); } catch {}
  }
  if (!state.globalRing) setGlobalRing(true);
  if (!hadSystem) setGesturePreset('system');
  else {
    warmMouseHelper();
    warmOverlayHelper();
  }
  const live = !!state.globalRing && bridge.connected;
  showBriefToast('系统唤醒', hadSystem ? '已在「系统」预设' : '已切到「系统」预设', live ? '食指指向 · 悬停 1.6 秒点击' : '本地桥未连接，回退应用内指向');
  setStatus(live
    ? '系统唤醒：已切到“系统”预设；食指指向，悬停约 1.6 秒可点击任意软件'
    : '系统唤醒：已切到“系统”预设；本地桥未连接，暂时回退应用内指向', live ? 'ok' : 'warn');
  wakeGesture.lastAt = now || 0;
  wakeGesture.triggers += 1;
  wakeGesture.lastKeys = det ? det.key : '';
  wakeGesture.armed = false;
  wakeGesture.wasPresent = true;
  wakeGesture.absentSince = 0;
}

// 系统唤醒手势：张掌 + 另手食指下指点向掌心；稳定约 0.32 秒触发一次，按住不重复，移开后再次使用可再次切换。
function updateSystemWakeGesture(now) {
  if (!state.wakeGesture || (a11y && a11y.isOpen && a11y.isOpen())) {
    wakeGesture.candidate = '';
    wakeGesture.since = 0;
    wakeGesture.wasPresent = false;
    return false;
  }
  const det = detectSystemWakeGesture(activeHands || []);
  if (det) {
    wakeGesture.wasPresent = true;
    if (wakeGesture.candidate !== det.key) {
      wakeGesture.candidate = det.key;
      wakeGesture.since = now;
    }
    if (wakeGesture.armed && now - wakeGesture.since >= WAKE_GESTURE.holdMs) {
      applySystemWakeGesture(now, det);
      return true;
    }
    return false;
  }
  wakeGesture.candidate = '';
  wakeGesture.since = 0;
  if (wakeGesture.wasPresent) {
    wakeGesture.wasPresent = false;
    wakeGesture.absentSince = now;
  }
  if (!wakeGesture.armed && now - wakeGesture.absentSince >= WAKE_GESTURE.releaseMs) {
    wakeGesture.armed = true;
  }
  return false;
}

function processControls(now) {
  if (updateSystemWakeGesture(now)) return;
  if (state.gesturePreset === 'off') return;
  if (state.gesturePreset === 'pointer') {
    updatePointerInteraction(now);
    return;
  }
  if (state.gesturePreset === 'system') {
    if (pointerGlobalMode()) updatePointerGlobal(now);
    else updatePointerInteraction(now);
    return;
  }
  if (state.gesturePreset === 'mouse') {
    updateSystemMouse(now);
    return;
  }
  if (state.gesturePreset === 'media') {
    updateMediaPreset(now);
    return;
  }
  detectHandSwipe(now);
  detectFingerSwipes(now);
  if ((state.mode === 'face' || state.mode === 'fusion') && activeFaces.length) {
    detectHeadTurn(now, computeHeadYaw(activeFaces[0]));
  }
}

function updateSwitches(now) {
  detectHandSwipe(now);
  if ((state.mode === 'face' || state.mode === 'fusion') && activeFaces.length) {
    detectHeadTurn(now, computeHeadYaw(activeFaces[0]));
  }
}

/* ============================================================
 *  叠加层：手 / 脸关键点
 * ============================================================ */
function resizeOverlay() {
  overlayDpr = Math.min(OVERLAY_MAX_DPR, cssSize.dpr);
  const w = Math.max(1, Math.round(cssSize.w * overlayDpr));
  const h = Math.max(1, Math.round(cssSize.h * overlayDpr));
  if (overlay.width === w && overlay.height === h) return;
  overlay.width = w;
  overlay.height = h;
  overlayHasContent = false;
  overlayLastDrawAt = 0;
  try {
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, w, h);
  } catch {}
}

const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];

function drawHandsOverlay() {
  for (const hand of activeHands) {
    const pts = hand.landmarks.map((p) => {
      const s = screenPoint(p.x, p.y, hand);
      return { x: s.x * cssSize.w, y: s.y * cssSize.h };
    });
    octx.save();
    octx.lineWidth = 1.3;
    octx.strokeStyle = 'rgba(196, 78, 128, 0.55)';
    octx.beginPath();
    for (const [a, b] of HAND_CONNECTIONS) {
      octx.moveTo(pts[a].x, pts[a].y);
      octx.lineTo(pts[b].x, pts[b].y);
    }
    octx.stroke();
    for (let i = 0; i < pts.length; i++) {
      const isTip = [4, 8, 12, 16, 20].includes(i);
      octx.beginPath();
      octx.arc(pts[i].x, pts[i].y, isTip ? 3.4 : 2, 0, Math.PI * 2);
      octx.fillStyle = isTip ? '#c73977' : 'rgba(140, 50, 82, 0.85)';
      octx.fill();
    }
    const wrist = pts[0];
    const label = GESTURE_LABEL[hand.gesture] || hand.gesture || '未识别';
    octx.font = '11px "JetBrains Mono", ui-monospace, monospace';
    octx.fillStyle = 'rgba(120, 44, 72, 0.85)';
    const shownCount = hand.longCount != null ? hand.longCount : hand.fingerCount;
    const fingers = shownCount != null ? ` · 伸出 ${shownCount} 指` : '';
    octx.fillText(`${hand.handedness === 'Left' ? '左手' : '右手'} · ${label}${fingers} · 捏合 ${hand.pinch.toFixed(2)}`, wrist.x - 20, wrist.y + 28);
    octx.restore();
  }
  if (activeHands.length >= 2) {
    const a = screenPoint(activeHands[0].palm.x, activeHands[0].palm.y, activeHands[0]);
    const b = screenPoint(activeHands[1].palm.x, activeHands[1].palm.y, activeHands[1]);
    octx.save();
    octx.beginPath();
    octx.moveTo(a.x * cssSize.w, a.y * cssSize.h);
    octx.lineTo(b.x * cssSize.w, b.y * cssSize.h);
    octx.strokeStyle = 'rgba(200, 90, 130, 0.3)';
    octx.setLineDash([2, 6]);
    octx.lineWidth = 1;
    octx.stroke();
    octx.restore();
  }
}

function drawFaceOverlay() {
  for (let fi = 0; fi < activeFaces.length; fi++) {
    const lm = activeFaces[fi].landmarks;
    if (!lm) continue;
    const map = (p) => {
      const s = screenPoint(p.x, p.y);
      return { x: s.x * cssSize.w, y: s.y * cssSize.h };
    };
    octx.save();
    octx.fillStyle = 'rgba(196, 74, 124, 0.32)';
    // 合批到一条路径：每 10 个点画一个点，减少 Canvas 状态切换与 fill 调用
    octx.beginPath();
    for (let i = 0; i < lm.length; i += 10) {
      const p = map(lm[i]);
      octx.moveTo(p.x + 0.9, p.y);
      octx.arc(p.x, p.y, 0.9, 0, Math.PI * 2);
    }
    octx.fill();
    octx.beginPath();
    FACE_OVAL.forEach((idx, k) => {
      const p = map(lm[idx]);
      if (k === 0) octx.moveTo(p.x, p.y);
      else octx.lineTo(p.x, p.y);
    });
    octx.closePath();
    octx.strokeStyle = 'rgba(200, 78, 128, 0.5)';
    octx.lineWidth = 1.2;
    octx.stroke();
    octx.fillStyle = '#c73977';
    octx.beginPath();
    for (const idx of [468, 473]) {
      if (!lm[idx]) continue; // 部分配置只输出 468 点（无虹膜），避免读 undefined 中断渲染循环
      const p = map(lm[idx]);
      octx.moveTo(p.x + 2.6, p.y);
      octx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
    }
    octx.fill();
    const nose = map(lm[1]);
    octx.font = '11px "JetBrains Mono", ui-monospace, monospace';
    octx.fillStyle = 'rgba(130, 48, 78, 0.8)';
    octx.fillText(`脸 ${fi + 1}`, nose.x - 10, nose.y - 28);
    octx.restore();
  }
}

function drawOverlay(now = performance.now()) {
  const pageId = PAGES[state.page].id;
  // 这些页面的叠加层被 CSS 隐藏，不需要每帧清空和重画
  if (pageId === 'live2d' || pageId === 'particles') return;
  const scale = overlayDpr || cssSize.dpr;
  if (!state.skeleton || state.mode === IDLE_MODE) {
    if (!overlayHasContent) return;
    octx.setTransform(scale, 0, 0, scale, 0, 0);
    octx.clearRect(0, 0, cssSize.w, cssSize.h);
    overlayHasContent = false;
    return;
  }
  // 检测结果约 30fps；骨架叠加层无需 60fps 重画，节流可降低主线程占用，让鼠标 / Live2D 更跟手
  if (state.tracking && now - overlayLastDrawAt < OVERLAY_DRAW_MS) return;
  overlayLastDrawAt = now;
  octx.setTransform(scale, 0, 0, scale, 0, 0);
  octx.clearRect(0, 0, cssSize.w, cssSize.h);
  overlayHasContent = true;
  if (state.mode === 'face' || state.mode === 'fusion') drawFaceOverlay();
  if (state.mode === 'hand' || state.mode === 'fusion') drawHandsOverlay();
}

/* ============================================================
 *  HUD / 实时面板
 * ============================================================ */
function updateHud(now) {
  if (now - lastHud < 180) return;
  lastHud = now;
  setText('fps', Math.round(renderFps));
  const isFace = state.mode === 'face';
  const isFusion = state.mode === 'fusion';
  const showFace = isFace || isFusion;
  const showHands = !isFace;
  const face0 = activeFaces[0] || null;

  setDisplay('faceHud', showFace ? '' : 'none');
  setDisplay('faceSep', showFace ? '' : 'none');
  setText('faceCount', activeFaces.length);
  setDisplay('handHud', showHands ? '' : 'none');
  setText('handUnit', '只手');
  setText('handCount', activeHands.length);

  if (isFusion) {
    const primary = activeHands[0];
    setText('gestureLabel', '手势');
    setText('gestureName', primary ? (GESTURE_LABEL[primary.gesture] || '未识别') : '—');
    setText('metricLabel', '张嘴');
    setText('pinchValue', face0 ? (face0.blends?.jawOpen || 0).toFixed(2) : '0.00');
    return;
  }
  if (isFace) {
    setText('gestureLabel', '张嘴');
    setText('gestureName', face0 ? (face0.blends?.jawOpen || 0).toFixed(2) : '—');
    setText('metricLabel', '微笑');
    setText('pinchValue', face0
      ? Math.max(face0.blends?.mouthSmileLeft || 0, face0.blends?.mouthSmileRight || 0).toFixed(2)
      : '0.00');
    return;
  }
  setText('gestureLabel', '手势');
  setText('metricLabel', '捏合');
  const primary = activeHands[0];
  setText('gestureName', primary ? (GESTURE_LABEL[primary.gesture] || '未识别') : '—');
  setText('pinchValue', primary ? primary.pinch.toFixed(2) : '0.00');
}

function setHtml(id, html) {
  if (lastHtml[id] === html) return;
  lastHtml[id] = html;
  const el = $(id);
  if (el) el.innerHTML = html;
}

function faceMetrics(f) {
  const b = f.blends || {};
  return {
    jaw: b.jawOpen || 0,
    smile: Math.max(b.mouthSmileLeft || 0, b.mouthSmileRight || 0),
    blink: Math.max(b.eyeBlinkLeft || 0, b.eyeBlinkRight || 0),
  };
}

function updatePanels(now) {
  if (now - lastPanels < 160) return;
  lastPanels = now;
  const pageId = PAGES[state.page].id;
  const face0 = activeFaces[0] || null;
  const fm0 = face0 ? faceMetrics(face0) : { jaw: 0, smile: 0, blink: 0 };
  const hand0 = activeHands[0] || null;

  if (pageId === 'console') {
    setText('mMode', MODE_LABEL[state.mode]);
    setText('mBackend', state.camera ? delegateLabel(state.mode) : '未开启摄像头');
    setText('mGesture', hand0 ? (GESTURE_LABEL[hand0.gesture] || '未识别') : '—');
    setText('mPinch', `捏合 ${hand0 ? hand0.pinch.toFixed(2) : '0.00'}`);
    setText('mFaces', `${activeFaces.length} 张脸`);
    setText('mJaw', `张嘴 ${fm0.jaw.toFixed(2)}`);
    setText('mHands', `${activeHands.length} 只`);
  }

  // 运行状态：面板可能在任意页面显示，始终更新但走缓存
  setText('perfFps', `${Math.round(renderFps)} FPS`);
  setText('perfBackend', state.mode === IDLE_MODE ? '—' : (state.camera ? delegateLabel(state.mode) : '—'));
  setText('perfInput', `${workW} × ${workH}`);
  setText('perfResult', state.camera
    ? `脸 ${activeFaces.length} · 手 ${activeHands.length}`
    : '未开启摄像头');
  setText('delegateHint', vision.ready ? 'Worker 推理' : '本地推理');
  setText('perfHint', vision.ready ? 'Worker 模式' : '主线程模式');
}

/* ============================================================
 *  本地桥：全局按键 + VMC/OSC 表情输出
 * ============================================================ */
function bridgeConnect() {
  if (bridge.ws && (bridge.ws.readyState === 0 || bridge.ws.readyState === 1)) return;
  if (typeof WebSocket === 'undefined') return;
  try {
    const ws = new WebSocket('ws://127.0.0.1:8765');
    bridge.ws = ws;
    ws.onopen = () => {
      if (bridge.ws !== ws) return;
      bridge.connected = true;
      bridge.retries = 0;
      ws.send(JSON.stringify({ type: 'hello', client: 'mos' }));
      if (state.gesturePreset === 'mouse') bridgeSendMouse({ action: 'warm' });
      syncGlobalRingUI();
      if (state.gesturePreset === 'mouse' || state.gesturePreset === 'pointer') overlayPush(true);
      updateOutputUI();
    };
    ws.onclose = () => {
      if (bridge.ws !== ws) return;
      bridge.connected = false;
      // 桥断开时服务端会兜底松开左键，这里同步本地状态，避免重连后一直以为还按着
      systemMouse.buttonHeld = false;
      systemMouse.dragAnchor = null;
      ringOverlay.visible = false;
      ringOverlay.sentVisible = false;
      ringOverlay.pressed = false;
      ringOverlay.hover = false;
      if (pointerGlobal.active || pointerGlobal.buttonHeld) {
        resetPointerGlobalState();
        pointerGlobal.active = false;
        hidePointerInteraction();
      }
      syncGlobalRingUI();
      a11y?.onBridgeClosed();
      bridge.retries++;
      updateOutputUI();
      if (bridge.enabled) {
        clearTimeout(bridge.timer);
        bridge.timer = setTimeout(bridgeConnect, 2000);
      }
    };
    ws.onerror = () => {};
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg && msg.type === 'ack') {
    bridgeAcks.push({ action: msg.action, dryRun: !!msg.dryRun, ok: msg.ok !== false, at: Math.round(performance.now()) });
          if (bridgeAcks.length > 20) bridgeAcks.shift();
        } else if (msg && msg.type === 'voice') {
          a11y?.onVoiceEvent(msg);
        }
      } catch {}
    };
  } catch (err) {
    console.warn('[bridge] connect failed', err);
  }
}

function setBridgeEnabled(on) {
  bridge.enabled = on;
  clearTimeout(bridge.timer);
  if (on) {
    bridgeConnect();
  } else if (bridge.ws) {
    try { bridge.ws.close(); } catch {}
  }
  updateOutputUI();
}

function bridgeSend(action) {
  const record = { action, dryRun: params.get('bridgeDry') === '1', at: Math.round(performance.now()), enabled: bridge.enabled, connected: bridge.connected, sent: false };
  lastBridgeActions.push(record);
  if (lastBridgeActions.length > 20) lastBridgeActions.shift();
  if (!action || !bridge.connected || !bridge.ws || bridge.ws.readyState !== 1) return false;
  try {
    bridge.ws.send(JSON.stringify({ type: 'action', action, dryRun: record.dryRun }));
  } catch {
    return false;
  }
  record.sent = true;
  keyGuardUntil = performance.now() + 280;
  return true;
}

function bridgeSendMouse(payload) {
  if (!bridge.connected || !bridge.ws || bridge.ws.readyState !== 1) return false;
  const dryRun = params.get('bridgeDry') === '1';
  try {
    bridge.ws.send(JSON.stringify({ type: 'mouse', dryRun, ...payload }));
  } catch {
    return false;
  }
  mouseLog.push({ ...payload, dryRun, at: Math.round(performance.now()) });
  if (mouseLog.length > 20) mouseLog.shift();
  return true;
}

function bridgeSendOsc(messages) {
  if (!bridge.connected || !bridge.ws || bridge.ws.readyState !== 1 || !messages.length) return false;
  bridge.ws.send(JSON.stringify({ type: 'osc-batch', messages }));
  return true;
}

function switchApp(dir, source) {
  const ok = bridgeSend(dir < 0 ? 'appPrev' : 'appNext');
  showBriefToast('切换程序', ok ? (dir < 0 ? '上一个程序' : '下一个程序') : '本地桥未连接', source);
  if (!ok) setStatus('切换程序失败：本地桥未连接（npm start 会自动启动桥，或运行 npm run bridge）', 'error');
}

function switchBrowserTab(dir, source) {
  const ok = bridgeSend(dir < 0 ? 'ctrlTabPrev' : 'ctrlTab');
  showBriefToast('切换标签页', ok ? (dir < 0 ? '上一个标签页' : '下一个标签页') : '本地桥未连接', source);
  if (!ok) setStatus('切换标签页失败：本地桥未连接（npm start 会自动启动桥，或运行 npm run bridge）', 'error');
}

function updateOutputUI() {
  const st = $('bridgeStatus');
  if (st) st.textContent = !bridge.enabled
    ? '本地桥未启用（跨程序按键关闭）'
    : bridge.connected
      ? '本地桥已连接（8765，可跨程序发按键）'
      : bridge.retries > 2
        ? '本地桥未启动（npm start 会自动启动，或运行 npm run bridge）'
        : '正在连接本地桥…';
  const b = $('bridgeToggle');
  if (b) b.checked = bridge.enabled;
  const v = $('vmcToggle');
  if (v) v.checked = vmcEnabled;
}

function sendVmc(now) {
  if (!vmcEnabled || !bridge.connected || now - lastVmcAt < 66) return;
  const face = activeFaces[0];
  const msgs = [];
  if (face && face.blends) {
    for (const [name, value] of Object.entries(face.blends)) {
      if (value > 0.004) msgs.push({ address: '/VMC/Ext/Blend/Val', args: [name, Math.round(value * 1000) / 1000] });
    }
    msgs.push({ address: '/VMC/Ext/Blend/Apply', args: [] });
  }
  if (!msgs.length) return;
  lastVmcAt = now;
  bridgeSendOsc(msgs);
}

/* ============================================================
 *  OBS 透明输出
 * ============================================================ */
function applyObs() {
  document.body.classList.toggle('obs-mode', !!state.obs);
  if (state.obs) {
    onboard.classList.add('hidden');
    destroyParticleLibrary();
    resetPointerGlobalState();
    pointerGlobal.active = false;
    overlayHide();
  } else if (PAGES[state.page]?.id === 'particles') {
    ensureParticleLibrary();
  }
  const o = $('obsToggle');
  if (o) o.checked = !!state.obs;
}

/* ============================================================
 *  麦克风口型（本地）：语音音量驱动嘴型，可与面捕叠加
 * ============================================================ */
function setMicStatus(text, isError = false) {
  const el = $('micStatus');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('error', !!isError);
}

async function setMicEnabled(on) {
  const toggle = $('micToggle');
  if (!on) {
    micEnabled = false;
    audioLevel = 0;
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    if (micCtx) {
      try { await micCtx.close(); } catch {}
      micCtx = null;
    }
    micAnalyser = null;
    micData = null;
    if (toggle) toggle.checked = false;
    setMicStatus('麦克风口型未启用');
    return;
  }
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境不支持麦克风');
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = micCtx.createMediaStreamSource(micStream);
    micAnalyser = micCtx.createAnalyser();
    micAnalyser.fftSize = 1024;
    micAnalyser.smoothingTimeConstant = 0.6;
    src.connect(micAnalyser);
    micData = new Uint8Array(micAnalyser.fftSize);
    if (micCtx.state === 'suspended') {
      try { await micCtx.resume(); } catch {}
    }
    micEnabled = true;
    if (toggle) toggle.checked = true;
    setMicStatus('麦克风口型已启用（语音驱动嘴型，面捕同时生效）');
  } catch (err) {
    micEnabled = false;
    if (toggle) toggle.checked = false;
    setMicStatus(`麦克风不可用：${(err && err.message) || err}`, true);
  }
}

function updateAudioLevel() {
  if (!micEnabled || !micAnalyser || !micData) {
    audioLevel = 0;
    return;
  }
  const pageId = PAGES[state.page].id;
  if (pageId !== 'live2d') {
    audioLevel = 0;
    return;
  }
  micAnalyser.getByteTimeDomainData(micData);
  let sum = 0;
  for (let i = 0; i < micData.length; i++) {
    const v = (micData[i] - 128) / 128;
    sum += v * v;
  }
  const rms = Math.sqrt(sum / micData.length);
  const target = clamp((rms - 0.012) * 6, 0, 1);
  const rate = target > audioLevel ? 0.55 : 0.16;
  audioLevel += (target - audioLevel) * rate;
}

function mappingSummary(r) {
  const m = r && r.mapping;
  if (!m) return '';
  const n = Object.values(m.roles || {}).filter(Boolean).length;
  const base = ` · 自动映射 ${n} 个参数${m.available ? `（模型参数 ${m.available}）` : ''}`;
  // moc 没有定义眼睛 / 嘴部参数（常见于只有固定表情的模型）：给出明确提示，别让用户误以为映射没生效
  const weakEyeMouth = Array.isArray(m.weakEyeMouth) ? m.weakEyeMouth : [];
  if (weakEyeMouth.length) {
    const names = [];
    if (weakEyeMouth.includes('eyeLOpen') || weakEyeMouth.includes('eyeROpen')) names.push('眼睛');
    if (weakEyeMouth.includes('mouthOpen')) names.push('嘴部');
    return base + ` · 注意：该模型 moc 里${names.join('/')}参数不完整（无有效范围），闭眼/张嘴可能不生效；可换带完整表情参数的模型`;
  }
  return base;
}

/* ============================================================
 *  截图
 * ============================================================ */
function snapshot() {
  const c = document.createElement('canvas');
  c.width = overlay.width;
  c.height = overlay.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(overlay, 0, 0);
  c.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mos-${Date.now()}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }, 'image/png');
  flash(0.15);
  toast('截图已保存');
}

/* ============================================================
 *  视觉检测帧循环
 * ============================================================ */
function detectIfNeeded(now) {
  if (!state.tracking) return;
  if (video.readyState < 2 || !video.videoWidth) return;

  if (vision.ready) {
    // track 泵直接读摄像头并送 Worker 推理；只有泵不可用 / 中断时才回退到 rAF 抓帧
    if (trackPumpActive) return;
    if (vision.busy || state.mode === IDLE_MODE) return;
    const interval = resultInterval;
    if (now - lastDetect < interval) return;
    lastDetect = now;
    const flags = visionFlags();
    void sendVisionFrame(now, state.mode, flags.doHands, flags.doFace);
    return;
  }

  // 主线程回退路径（Worker 不可用时）
  if (now - lastDetect < 32) return;
  lastDetect = now;
  if ((state.mode === 'face' || state.mode === 'fusion') && faceTracker) {
    activeFaces = faceTracker.detect(video) || [];
  }
  if ((state.mode === 'hand' || state.mode === 'fusion') && tracker) {
    const hands = tracker.detect(video);
    if (hands) {
      activeHands = normalizeHands(hands);
      if (!hands.length) prevGestures.clear();
    }
  }
  if (pageIndex === PARTICLES_PAGE) pushParticleInputs(now);
  a11y?.update(activeHands, activeFaces, now);
}

/* ============================================================
 *  主循环
 * ============================================================ */
function checkDetectionWatchdog(now) {
  if (!state.tracking || !state.camera || state.mode === IDLE_MODE || !vision.ready) {
    visionStallWarned = false;
    return;
  }
  const gap = resultSeen ? now - lastResultAt : now - captureStartedAt;
  const lowFps = renderFps > 0 && renderFps < 5;
  const limit = resultSeen ? (lowFps ? 1400 : 2500) : 15000;
  if (gap > limit) {
    if (!visionStallWarned) {
      visionStallWarned = true;
      if (systemMouse.buttonHeld) resetSystemMouse();
      hidePointerInteraction();
      setStatus(lowFps
        ? '检测被限速：请确认摄像头与本地桥正常；手需要保持在摄像头画面内'
        : '检测已暂停：请检查摄像头是否被占用 / 恢复窗口；桌面外壳最小化或被遮挡时通常仍可后台检测', 'error');
    }
  } else if (visionStallWarned && gap < 1200) {
    visionStallWarned = false;
    setStatus(`${labelOfMode(state.mode)} · ${delegateLabel(state.mode)}`);
  }
}

function frame(now) {
  const rawDt = Math.max(0.0001, (now - lastFrame) / 1000);
  lastFrame = now;

  fpsAcc += rawDt;
  fpsN++;
  if (fpsAcc > 0.5) {
    renderFps = Math.min(240, fpsN / fpsAcc);
    fpsAcc = 0;
    fpsN = 0;
  }

  detectIfNeeded(now);
  checkDetectionWatchdog(now);

  drawOverlay(now);
  updateHud(now);
  updatePanels(now);

  if (micEnabled && micCtx) {
    const wantMic = PAGES[state.page].id === 'live2d';
    if (wantMic && micCtx.state === 'suspended') micCtx.resume().catch(() => {});
    else if (!wantMic && micCtx.state === 'running') micCtx.suspend().catch(() => {});
  }
  updateAudioLevel();
  if (state.page === LIVE2D_PAGE && live2dView) {
    live2dView.update(activeFaces[0] || null, video, now, audioLevel);
  }
  sendVmc(now);

  if (!firstFrameDone) {
    firstFrameDone = true;
    window.__ready = true;
  }
  requestAnimationFrame(frame);
}

/* ============================================================
 *  交互
 * ============================================================ */
window.addEventListener('keydown', (e) => {
  if (e.target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable)) return;
  if (a11y?.isOpen?.()) return;
  const n = Number(e.key);
  if (n >= 1 && n <= PAGES.length) {
    applyPage(n - 1, { source: '数字键' });
    return;
  }
  switch (e.key.toLowerCase()) {
    case 'arrowleft':
      e.preventDefault();
      if (performance.now() < keyGuardUntil) break;
      applyPage(pageIndex - 1, { source: '方向键', dir: -1 });
      break;
    case 'arrowright':
      e.preventDefault();
      if (performance.now() < keyGuardUntil) break;
      applyPage(pageIndex + 1, { source: '方向键', dir: 1 });
      break;
    case 'h': document.body.classList.toggle('ui-hidden'); break;
    case 's': snapshot(); break;
    case 'f':
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.();
      break;
    case '+':
    case '=':
      if (PAGES[state.page].id === 'live2d' && live2dView && live2dView.model) {
        e.preventDefault();
        live2dView.zoomBy(1.2);
      }
      break;
    case '-':
    case '_':
      if (PAGES[state.page].id === 'live2d' && live2dView && live2dView.model) {
        e.preventDefault();
        live2dView.zoomBy(1 / 1.2);
      }
      break;
    case '0':
      if (PAGES[state.page].id === 'live2d' && live2dView && live2dView.model) {
        e.preventDefault();
        live2dView.resetStage();
      }
      break;
    case 'r':
      applyPage(pageIndex, { source: '刷新页面', silent: true });
      break;
  }
});

function layout() {
  cssSize.w = window.innerWidth;
  cssSize.h = window.innerHeight;
  cssSize.dpr = Math.min(2, window.devicePixelRatio || 1);
  resizeOverlay();
  if (live2dView) live2dView.resize();
}
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(layout, 120);
});

/* ============================================================
 *  启动
 * ============================================================ */
buildUI();
layout();
if (bridge.enabled) bridgeConnect();
if (state.mode === IDLE_MODE) prefetchVisionAssets();
state.page = pageIndex;
// 与 CSS 的 980px 断点一致：窄屏下面板变底部抽屉，默认收起，避免盖住底部 Dock
if (window.innerWidth < 980) $('panel').classList.add('hidden');
syncModeUI();
applyPage(pageIndex, { silent: true });

if (params.get('ui') === '0') document.body.classList.add('ui-hidden');
if (params.get('bg') === 'green') document.body.classList.add('green-bg');
{
  const l2dParam = params.get('live2d');
  if (l2dParam === 'demo2' || l2dParam === 'demo3') {
    applyPage(LIVE2D_PAGE, { silent: true });
    loadLive2DDemo(l2dParam === 'demo2' ? 'moc2' : 'moc3').catch(() => {});
  }
  const modelParam = params.get('model');
  if (modelParam) {
    applyPage(LIVE2D_PAGE, { silent: true });
    loadLive2DModelUrl(modelParam).catch(() => {});
  }
}

a11y = initAccessibility({
  params,
  getHands: () => activeHands,
  getFaces: () => activeFaces,
  getVideo: () => video,
  getCapture: () => ({ camera: state.camera, mode: state.mode, mirror: state.mirror }),
  getPreset: () => state.gesturePreset,
  setPreset: (id) => setGesturePreset(id),
  ensureCapture: a11yEnsureCapture,
  stopCapture: () => stopCapture(false),
  isBridgeConnected: () => bridge.connected,
  isDryRun: () => params.get('bridgeDry') === '1',
  sendBridge: (payload) => {
    if (!bridge.connected || !bridge.ws || bridge.ws.readyState !== 1) return false;
    try { bridge.ws.send(JSON.stringify(payload)); return true; } catch { return false; }
  },
  sendAction: (action) => bridgeSend(action),
  onStatus: (text, cls) => { if (text) setStatus(text, cls === 'error' ? 'error' : 'ok'); },
});

window.__demo = {
  state,
  get hands() { return activeHands; },
  get faces() { return activeFaces; },
  get page() { return pageIndex; },
  get worker() { return { ready: vision.ready, features: { ...vision.features }, delegates: { ...vision.delegates }, busy: vision.busy, generation: featureGeneration }; },
  get service() { return { feature: vision.feature, ready: vision.ready, busy: vision.busy, features: { ...vision.features }, delegates: { ...vision.delegates }, lastEvent: vision.lastEvent, lastError: vision.lastError }; },
  get detect() { return { resultCount: visionResultCount, lastResultAt, resultSeen, trackActive: trackPumpActive, gap: visionResultGap, visibility: document.visibilityState }; },
  get fps() { return Math.round(renderFps); },
  get perf() {
    return {
      fps: Math.round(renderFps),
      detectGap: Math.round(visionResultGap * 10) / 10,
      resultInterval,
      overlayDpr,
      overlay: { w: overlay.width, h: overlay.height },
      hands: activeHands.length,
      faces: activeFaces.length,
    };
  },
  activateMode,
  terminateVisionWorker,
  applyPage,
  get bridge() { return { enabled: bridge.enabled, connected: bridge.connected, retries: bridge.retries, actions: lastBridgeActions.map((a) => ({ ...a })), acks: bridgeAcks.map((a) => ({ ...a })), mouse: mouseLog.map((a) => ({ ...a })) }; },
  get overlay() {
    return {
      enabled: state.globalRing,
      wire: overlayWire(),
      shouldShow: overlayShouldShow(),
      globalPointer: pointerGlobalMode(),
      pointerReach: { enabled: !!state.pointerReach, margin: POINTER_REACH_MARGIN, edge: POINTER_REACH_EDGE },
      pointerMode: state.gesturePreset === 'pointer'
        ? 'app'
        : state.gesturePreset === 'system'
          ? (pointerGlobalMode() ? 'system' : 'app')
          : state.gesturePreset === 'mouse' ? 'system' : 'none',
      appCursors: pointerSlots.map((s) => ({
        shown: !!s.shown,
        hover: s.hover ? (s.hover.id || s.hover.dataset?.preset || s.hover.className || 'target') : null,
        target: s.target ? (s.target.id || s.target.dataset?.preset || s.target.className || 'target') : null,
        dwellArmed: !!s.dwellArmed,
      })),
      state: {
        visible: ringOverlay.visible, sentVisible: ringOverlay.sentVisible,
        pressed: ringOverlay.pressed, hover: ringOverlay.hover, moving: ringOverlay.moving,
        style: ringOverlay.style, clickSeq: ringOverlay.clickSeq, dwell: ringOverlay.dwell,
      },
      log: ringOverlay.log.map((m) => ({ ...m })),
      global: {
        active: pointerGlobal.active, x: Math.round(pointerGlobal.x * 1000) / 1000, y: Math.round(pointerGlobal.y * 1000) / 1000,
        target: pointerGlobal.target ? (pointerGlobal.target.id || pointerGlobal.target.dataset?.preset || pointerGlobal.target.className || 'target') : null,
        buttonHeld: pointerGlobal.buttonHeld, handKey: pointerGlobal.handKey,
        osDwellStart: pointerGlobal.osDwellStart, osDwellArmed: pointerGlobal.osDwellArmed,
        osDwellHas: pointerGlobal.osDwellHas, lastClickAt: pointerGlobal.lastClickAt,
      },
    };
  },
  setGlobalRing,
  setPointerReach,
  setWakeGesture,
  pointerHandAt,
  get wakeGesture() {
    return {
      enabled: !!state.wakeGesture,
      candidate: wakeGesture.candidate,
      armed: wakeGesture.armed,
      wasPresent: wakeGesture.wasPresent,
      triggers: wakeGesture.triggers,
      lastAt: Math.round(wakeGesture.lastAt),
      lastKeys: wakeGesture.lastKeys,
      holdMs: WAKE_GESTURE.holdMs,
      releaseMs: WAKE_GESTURE.releaseMs,
    };
  },
  get media() { return { log: mediaPreset.log.map((e) => ({ ...e })), last: mediaPreset.log.length ? { ...mediaPreset.log[mediaPreset.log.length - 1] } : null }; },
  get workerTrack() { return trackPumpActive; },
  get live2d() {
    return {
      ready: !!live2dView,
      loaded: live2dLoaded,
      auto: live2dAuto,
    activeKey: live2dLibrary.activeKey,
    library: live2dLibrarySnapshot(),
    instance: live2dView,
    zoom: live2dView ? { zoom: live2dView.zoom, resolution: live2dView.app?.renderer?.resolution || 1 } : null,
      expressionHints: live2dView ? live2dView.exprHints.map((h) => ({ ...h })) : [],
      quickReactions: live2dView ? live2dView.quickReactions.map((r) => ({ ...r })) : [],
      hitAreas: live2dView ? live2dView.hitAreas.slice() : [],
    };
  },
  get live2dLibrary() {
    return {
      snapshot: () => live2dLibrarySnapshot(),
      addFiles: (files) => addLive2DFilesFromUi(files),
      addHandle: (handle) => addLive2DRootHandle(handle),
      loadKey: (key) => loadLive2DEntryByKey(key),
      rescan: (rootId) => {
        const root = live2dLibrary.roots.find((r) => r.id === rootId);
        return root ? rescanLive2DRoot(root) : Promise.resolve(null);
      },
      reconnect: (rootId) => {
        const root = live2dLibrary.roots.find((r) => r.id === rootId);
        return root ? reconnectLive2DRoot(root) : Promise.resolve(null);
      },
      remove: (rootId) => {
        const root = live2dLibrary.roots.find((r) => r.id === rootId);
        return root ? removeLive2DRoot(root) : Promise.resolve(null);
      },
      rescanAll: () => rescanAllLive2DRoots(),
      pick: () => pickLive2DFolder(),
      openLocal: (path) => { openLocalFolderModal(path); },
      closeLocal: () => closeLocalFolderModal(),
      localState: () => ({
        open: localFolderUI.open,
        path: localFolderUI.path,
        parent: localFolderUI.parent,
        dirs: localFolderUI.dirs.map((d) => ({ name: d.name, path: d.path })),
        shortcuts: localFolderUI.shortcuts.map((s) => ({ label: s.label, path: s.path, drive: !!s.drive })),
        loading: localFolderUI.loading,
        error: localFolderUI.error,
        available: live2dLibrary.localApi,
      }),
      addLocalPath: (path) => addLocalRoot(path),
      restore: () => restoreLastLive2DModel(),
    };
  },
  get particles() { return { loaded: !!particleLib, loading: !!particleLoadPromise, state: particleLib ? particleLib.state : null, effects: particleLib ? particleLib.effects : [] }; },
  get particleInput() {
    return {
      hands: particleInput.hands.map((h) => ({ ...h })),
      face: particleInput.face ? { ...particleInput.face } : null,
      capture: { ...particleInput.capture },
      lastPushAt: Math.round(particleInput.lastPushAt),
    };
  },
  pushParticleInputs,
  startParticleCapture,
  get accessibility() { return a11y ? a11y.debug() : null; },
  get remote() {
    return {
      cameraId: state.cameraId,
      state: remoteUI.state,
      error: remoteUI.error,
      modalOpen: remoteUI.modalOpen,
      pairing: remoteUI.pairing ? {
        url: remoteUI.pairing.url, host: remoteUI.pairing.host, hosts: remoteUI.pairing.hosts,
        hasQr: !!remoteUI.pairing.qrDataUrl, httpsPort: remoteUI.pairing.httpsPort,
        selectedHost: remoteUI.host,
        selectedUrl: (() => {
          const picked = (remoteUI.pairing.urls || []).find((u) => u.host === remoteUI.host);
          return (picked && picked.url) || remoteUI.pairing.url;
        })(),
        otherQrReady: Object.keys(remoteUI.qrByHost || {}),
      } : null,
      selected: remoteIsSelected(),
      label: REMOTE_CAMERA_LABEL,
    };
  },
  beginRemotePairing,
  cancelRemotePairing,
  loadLive2DDemo,
  loadLive2DFiles,
  loadLive2DModelUrl,
  setLive2DAuto,
  get mic() { return { enabled: micEnabled, level: Math.round(audioLevel * 1000) / 1000 }; },
  ensureParticles: ensureParticleLibrary,
  destroyParticles: destroyParticleLibrary,
  set hands(v) { activeHands = v || []; },
  set faces(v) { activeFaces = v || []; },
  testControls(now) { processControls(now || performance.now()); },
  testHead(now, yaw) { detectHeadTurn(now || performance.now(), yaw || 0); },
  setGesturePreset,
  stopCapture,
  bridgeSend,
  setBridgeEnabled,
  snapshot,
};

requestAnimationFrame((t) => {
  lastFrame = t;
  frame(t);
});

// 无交互启动
if (params.get('autostart') === '1') {
  if (state.mode === IDLE_MODE) stopCapture(true);
  else startCamera(state.mode).catch(() => fallbackToIdle());
}

// 启动时自动检测摄像头设备；WebView2 桌面壳已自动允许摄像头权限，空闲启动也自动探测一次，
// 不再需要用户先点“检测摄像头”。浏览器直接打开时只枚举设备，不主动弹权限请求。
{
  const webview2Host = !!(window.chrome && window.chrome.webview);
  if (params.get('desktop') === '1' && webview2Host) {
    setTimeout(() => {
      if (!state.camera && state.cameraPermission !== 'granted') requestCameraPermission().catch(() => {});
    }, 2200);
  } else {
    refreshCameraDevices().catch(() => {});
  }
}

// 离开页面 / 关闭窗口时释放粒子库资源（正常切页也会在 applyPage 中销毁）
window.addEventListener('pagehide', () => destroyParticleLibrary());
