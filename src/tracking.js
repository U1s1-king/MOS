// MediaPipe GestureRecognizer 封装：视频流推理 + 关键点平滑 + 手势去抖
import { FilesetResolver, GestureRecognizer, FaceLandmarker } from '../vendor/tasks-vision/vision_bundle.mjs';

const TAU = Math.PI * 2;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function sourceReady(src) {
  if (!src) return false;
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) {
    return src.readyState >= 2 && src.videoWidth > 0;
  }
  return (src.width || 0) > 0 && (src.height || 0) > 0;
}


// ---------- 手指状态：每根手指伸直 / 弯曲 + 伸手指数 ----------
const FINGER_NAMES = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const FINGER_IDX = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};
function angleAt(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y, z: (a.z || 0) - (b.z || 0) };
  const v2 = { x: c.x - b.x, y: c.y - b.y, z: (c.z || 0) - (b.z || 0) };
  const m1 = Math.hypot(v1.x, v1.y, v1.z) || 1e-6;
  const m2 = Math.hypot(v2.x, v2.y, v2.z) || 1e-6;
  const cos = Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y + v1.z * v2.z) / (m1 * m2)));
  return Math.acos(cos);
}

const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));

// 手指状态只按关键点几何计算，不采用 GestureRecognizer 的手势名覆盖。
// 手势分类器只认识少量标准手势，做“2 指翻页 / 3 指切程序”时经常把伸出手指判错；
// 这里改为：PIP / DIP 关节角 + 指尖离腕距离，优先使用 3D worldLandmarks（没有时退回归一化点）。
export function computeFingers(landmarks, gesture = 'None') {
  const states = {};
  if (!landmarks || landmarks.length < 21) return { states, count: 0, longCount: 0 };
  const wrist = landmarks[0];
  for (const name of FINGER_NAMES) {
    const [mcp, pip, dip, tip] = FINGER_IDX[name].map((i) => landmarks[i]);
    if (!mcp || !pip || !dip || !tip) { states[name] = false; continue; }
    if (name === 'thumb') {
      const ipAngle = angleAt(pip, dip, tip);
      states.thumb = ipAngle > 1.75 && d3(tip, wrist) > d3(pip, wrist) * 1.04;
      continue;
    }
    const pipAngle = angleAt(mcp, pip, dip);
    const dipAngle = angleAt(pip, dip, tip);
    states[name] = pipAngle > 2.05 && dipAngle > 1.7 && d3(tip, wrist) > d3(pip, wrist) * 1.06;
  }
  let longCount = 0;
  for (const name of ['index', 'middle', 'ring', 'pinky']) if (states[name]) longCount++;
  const count = longCount + (states.thumb ? 1 : 0);
  return { states, count, longCount };
}

const PALM_IDX = [0, 5, 9, 13, 17];
const TIP_IDX = [4, 8, 12, 16, 20];

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export class HandTracker {
  constructor() {
    this.recognizer = null;
    this.running = false;
    this.lastTs = -1;
    this.hands = [];
    this.smooth = new Map();
    this.gestureState = new Map();
    this.delegate = 'GPU';
    this.fps = 0;
    this._fpsT = 0;
    this._fpsN = 0;
    this._lastDetect = 0;
  }

  async init({ wasmBase = './vendor/tasks-vision/wasm', model = './models/gesture_recognizer.task', numHands = 2, onStatus = () => {} } = {}) {
    onStatus('正在加载推理引擎…');
    const vision = await FilesetResolver.forVisionTasks(wasmBase);

    const build = async (delegate) => GestureRecognizer.createFromOptions(vision, {
      baseOptions: { modelAssetPath: model, delegate },
      runningMode: 'VIDEO',
      numHands,
      minHandDetectionConfidence: 0.45,
      minHandPresenceConfidence: 0.45,
      minTrackingConfidence: 0.45,
    });

    try {
      this.recognizer = await build('GPU');
      this.delegate = 'GPU';
    } catch (err) {
      console.warn('[tracking] GPU delegate 不可用，回退 CPU', err);
      onStatus('GPU 不可用，切换到 CPU…');
      this.recognizer = await build('CPU');
      this.delegate = 'CPU';
    }
    onStatus('模型已就绪');
    return this;
  }

  detect(video, tsOverride) {
    if (!this.recognizer || !sourceReady(video)) return null;
    const now = performance.now();
    let ts = tsOverride != null ? tsOverride : now;
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;

    let result;
    try {
      result = this.recognizer.recognizeForVideo(video, ts);
    } catch (err) {
      console.warn('[tracking] recognize failed', err);
      return null;
    }
    this._lastDetect = now;
    this._fpsN++;
    if (now - this._fpsT > 1000) {
      this.fps = Math.round((this._fpsN * 1000) / (now - this._fpsT));
      this._fpsT = now;
      this._fpsN = 0;
    }

    const dt = Math.max(0.001, (now - (this._prevNow || now)) / 1000);
    this._prevNow = now;

    const hands = [];
    const nextSmooth = new Map();
    const landmarksList = result.landmarks || [];
    for (let h = 0; h < landmarksList.length; h++) {
      const raw = landmarksList[h];
      const handed = (result.handedness?.[h]?.[0]?.categoryName) || (h === 0 ? 'Right' : 'Left');
      const key = handed + h;
      const prev = this.smooth.get(key);
      // 复用上一帧的点对象 / 数组，避免每个结果分配 21 个新对象（降低 GC 与内存抖动）
      const pts = prev && prev.length === 21 ? prev : new Array(21);
      // 自适应平滑：快速移动时几乎直通（指针跟手），静止时才加强滤波压抖动
      let rawPx = 0;
      let rawPy = 0;
      let rawN = 0;
      for (const idx of PALM_IDX) {
        const r = raw[idx];
        if (r) { rawPx += r.x; rawPy += r.y; rawN += 1; }
      }
      if (rawN) { rawPx /= rawN; rawPy /= rawN; }
      const hasPrevRaw = !!(prev && prev._rawX != null);
      const rawSpeed = hasPrevRaw && rawN ? Math.hypot(rawPx - prev._rawX, rawPy - prev._rawY) / Math.max(dt, 0.001) : 0;
      const handTau = rawSpeed > 1.6 ? 0.014 : rawSpeed > 0.55 ? 0.024 : 0.05;
      const alpha = 1 - Math.exp(-dt / handTau);
      for (let i = 0; i < 21; i++) {
        const r = raw[i];
        let p = pts[i];
        if (!r) {
          if (!p) p = pts[i] = { x: 0.5, y: 0.5, z: 0 };
          else { p.x = 0.5; p.y = 0.5; p.z = 0; }
          continue;
        }
        if (!p) p = pts[i] = { x: 0, y: 0, z: 0 };
        if (prev && prev[i]) {
          p.x += (r.x - p.x) * alpha;
          p.y += (r.y - p.y) * alpha;
          p.z += ((r.z || 0) - p.z) * alpha;
        } else {
          p.x = r.x; p.y = r.y; p.z = r.z || 0;
        }
      }
      nextSmooth.set(key, pts);
      if (rawN) { pts._rawX = rawPx; pts._rawY = rawPy; }

      const palm = PALM_IDX.reduce((acc, i) => ({ x: acc.x + pts[i].x / 5, y: acc.y + pts[i].y / 5 }), { x: 0, y: 0 });
      const wrist = pts[0];
      const mcp = pts[9];
      const size = Math.max(0.035, dist(wrist, mcp));
      const openness = TIP_IDX.reduce((s, i) => s + dist(pts[i], palm), 0) / 5 / size;
      const pinch = dist(pts[4], pts[8]) / size;
      const spread = dist(pts[4], pts[20]) / size;

      // 手势去抖
      const g = result.gestures?.[h]?.[0];
      const rawGesture = g && g.score > 0.55 ? g.categoryName : 'None';
      const clock = now / 1000;
      const gs = this.gestureState.get(key) || { name: 'None', since: clock, candidate: 'None', candidateSince: clock };
      if (rawGesture === gs.name) {
        gs.candidate = rawGesture;
        gs.candidateSince = clock;
      } else if (rawGesture === gs.candidate) {
        if (clock - gs.candidateSince > 0.18) {
          gs.name = rawGesture;
          gs.since = clock;
        }
      } else {
        gs.candidate = rawGesture;
        gs.candidateSince = clock;
      }
      this.gestureState.set(key, gs);
      // GestureRecognizer 的 worldLandmarks 是 3D 坐标，手指弯曲判断比 2D 归一化坐标稳定得多
      const worldRaw = result.worldLandmarks && result.worldLandmarks[h];
      const fingerSource = worldRaw && worldRaw.length === 21 ? worldRaw : pts;
      const fingers = computeFingers(fingerSource, gs.name);

      const prevVel = prev?._vel || { x: 0, y: 0 };
      const prevPalm = prev?._palm || palm;
      const instVx = (palm.x - prevPalm.x) / dt;
      const instVy = (palm.y - prevPalm.y) / dt;
      const vAlpha = 1 - Math.exp(-dt / 0.05);
      const vel = {
        x: prevVel.x + (instVx - prevVel.x) * vAlpha,
        y: prevVel.y + (instVy - prevVel.y) * vAlpha,
      };
      pts._palm = palm;
      pts._vel = vel;
      nextSmooth.set(key, pts);

      hands.push({
        key,
        handedness: handed,
        landmarks: pts,
        palm,
        size,
        openness,
        pinch,
        spread,
        fingerStates: fingers.states,
        fingerCount: fingers.count,
        longCount: fingers.longCount,
        vel,
        gesture: gs.name,
        rawGesture,
        gestureScore: g ? g.score : 0,
        source: 'mediapipe',
      });
    }
    this.smooth = nextSmooth;
    this.hands = hands;
    return hands;
  }
}

// 无摄像头时的虚拟手：鼠标 / 触摸 / 演示动画共用
export class VirtualHand {
  constructor() {
    this.active = false;
    this.target = { x: 0.5, y: 0.5 };
    this.pos = { x: 0.5, y: 0.5 };
    this.gesture = 'Open_Palm';
    this.pinch = 0.55;
    this.vel = { x: 0, y: 0 };
    this.time = 0;
  }

  setPointer(x, y) {
    this.target.x = x;
    this.target.y = y;
  }

  update(dt) {
    this.time += dt;
    const k = 1 - Math.exp(-dt / 0.09);
    const nx = this.pos.x + (this.target.x - this.pos.x) * k;
    const ny = this.pos.y + (this.target.y - this.pos.y) * k;
    this.vel = {
      x: (nx - this.pos.x) / Math.max(dt, 0.001),
      y: (ny - this.pos.y) / Math.max(dt, 0.001),
    };
    this.pos.x = nx;
    this.pos.y = ny;

    const s = 0.085;
    const palmOpen = this.gesture === 'Closed_Fist' ? 0.35 : this.gesture === 'Pointing_Up' ? 0.5 : 1;
    const spread = 1 + (this.pinch - 0.5) * 0.7;
    const base = [
      [0, 0.115], [-0.035, 0.06], [-0.07, 0.025], [-0.095, -0.005], [-0.115, -0.04],
      [-0.03, 0.03], [-0.045, -0.035], [-0.055, -0.08], [-0.06, -0.12],
      [0.004, 0.02], [0.004, -0.05], [0.004, -0.10], [0.004, -0.145],
      [0.038, 0.028], [0.048, -0.035], [0.052, -0.085], [0.055, -0.125],
      [0.068, 0.04], [0.082, -0.012], [0.09, -0.055], [0.098, -0.095],
    ];
    // 手指蜷曲：握拳时指尖向掌心收
    const tips = { 4: 4, 8: 8, 12: 12, 16: 16, 20: 20 };
    const curl = this.gesture === 'Closed_Fist' ? 0.8 : this.gesture === 'Pointing_Up' ? 0.55 : 0;
    const landmarks = base.map(([bx, by], i) => {
      let x = bx, y = by;
      if (curl) {
        const isTipOrMid = Object.values(tips).some((t) => i === t || i === t - 1 || i === t - 2);
        if (isTipOrMid) {
          x = x * (1 - curl) + 0.004 * curl * 0.6;
          y = y * (1 - curl) + 0.02 * curl;
        }
      }
      if (this.gesture === 'Pointing_Up') {
        if ([5, 6, 7, 8].includes(i)) { x = 0.004 + (x - 0.004) * 0.4; y = y - 0.06; }
        if ([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].includes(i)) { x *= 0.55; y = 0.02 + (y - 0.02) * 0.4; }
      }
      return {
        x: this.pos.x + x * s * spread * palmOpen,
        y: this.pos.y + y * s * palmOpen,
        z: 0,
      };
    });

    const palm = PALM_IDX.reduce((acc, i) => ({ x: acc.x + landmarks[i].x / 5, y: acc.y + landmarks[i].y / 5 }), { x: 0, y: 0 });
    const size = Math.max(0.035, dist(landmarks[0], landmarks[9]));
    const openness = TIP_IDX.reduce((sum, i) => sum + dist(landmarks[i], palm), 0) / 5 / size;
    const pinch = dist(landmarks[4], landmarks[8]) / size;
    const fingers = computeFingers(landmarks, this.gesture);

    const hand = {
      key: 'virtual',
      handedness: 'Right',
      landmarks,
      palm,
      size,
      openness,
      pinch,
      spread: dist(landmarks[4], landmarks[20]) / size,
      fingerStates: fingers.states,
      fingerCount: fingers.count,
      vel: { x: this.vel.x, y: this.vel.y },
      gesture: this.gesture,
      gestureScore: 0.99,
      source: 'virtual',
    };
    return [hand];
  }
}

export { TAU, dist };

// 面部捕捉：478 个关键点 + 52 个表情系数
export class FaceTracker {
  constructor() {
    this.landmarker = null;
    this.lastTs = -1;
    this.landmarks = null;
    this.blends = null;
    this.faces = [];
    this.delegate = 'GPU';
    this._prevNow = 0;
    this._fpsT = 0;
    this._fpsN = 0;
    this.fps = 0;
  }

  async init({ wasmBase = './vendor/tasks-vision/wasm', model = './models/face_landmarker.task', onStatus = () => {}, numFaces = 4 } = {}) {
    onStatus('正在加载面部模型…');
    const vision = await FilesetResolver.forVisionTasks(wasmBase);
    const build = (delegate) => FaceLandmarker.createFromOptions(vision, {
      baseOptions: { modelAssetPath: model, delegate },
      runningMode: 'VIDEO',
      numFaces,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: false,
    });
    try {
      this.landmarker = await build('GPU');
      this.delegate = 'GPU';
    } catch (err) {
      console.warn('[face] GPU delegate 不可用，回退 CPU', err);
      onStatus('GPU 不可用，切换到 CPU…');
      this.landmarker = await build('CPU');
      this.delegate = 'CPU';
    }
    onStatus('面部模型已就绪');
    return this;
  }

  detect(video, tsOverride) {
    if (!this.landmarker || !sourceReady(video)) return null;
    const now = performance.now();
    let ts = tsOverride != null ? tsOverride : now;
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;

    let result;
    try {
      result = this.landmarker.detectForVideo(video, ts);
    } catch (err) {
      console.warn('[face] detect failed', err);
      return null;
    }
    this._fpsN++;
    if (now - this._fpsT > 1000) {
      this.fps = Math.round((this._fpsN * 1000) / (now - this._fpsT));
      this._fpsT = now;
      this._fpsN = 0;
    }
    const dt = Math.max(0.001, (now - (this._prevNow || now)) / 1000);
    this._prevNow = now;

    const raws = result.faceLandmarks || [];
    if (!raws.length) {
      this.faces = [];
      this.landmarks = null;
      this.blends = null;
      return [];
    }

    // 面部平滑略加快，让 lipsync / 头部跟随更跟手；Kalidokit 与 Live2D 侧还有平滑兜底
    const alpha = 1 - Math.exp(-dt / 0.035);
    const prevFaces = this.faces || [];
    const used = new Array(prevFaces.length).fill(false);
    const faces = [];

    for (let fi = 0; fi < raws.length; fi++) {
      const raw = raws[fi];
      let rminX = 1, rminY = 1, rmaxX = 0, rmaxY = 0;
      for (const p of raw) {
        if (p.x < rminX) rminX = p.x;
        if (p.x > rmaxX) rmaxX = p.x;
        if (p.y < rminY) rminY = p.y;
        if (p.y > rmaxY) rmaxY = p.y;
      }
      const rcx = (rminX + rmaxX) / 2;
      const rcy = (rminY + rmaxY) / 2;

      // 按中心距离把新检测到的脸和上一帧的轨迹配对，避免序号跳动导致平滑串脸
      let best = -1;
      let bestD = 0.2;
      for (let k = 0; k < prevFaces.length; k++) {
        if (used[k]) continue;
        const d = Math.hypot(prevFaces[k].center.x - rcx, prevFaces[k].center.y - rcy);
        if (d < bestD) { bestD = d; best = k; }
      }
      const prev = best >= 0 ? prevFaces[best] : null;
      if (best >= 0) used[best] = true;

      // 命中上一帧轨迹时复用 478 个关键点对象与 blends 对象，避免每帧 ~500 次分配
      const pts = prev && Array.isArray(prev.landmarks) && prev.landmarks.length === raw.length
        ? prev.landmarks
        : new Array(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const r = raw[i];
        let pp = pts[i];
        if (!pp) pp = pts[i] = { x: 0, y: 0, z: 0 };
        if (prev && prev.landmarks === pts) {
          pp.x += (r.x - pp.x) * alpha;
          pp.y += (r.y - pp.y) * alpha;
          pp.z += ((r.z || 0) - pp.z) * alpha;
        } else {
          pp.x = r.x; pp.y = r.y; pp.z = r.z || 0;
        }
      }

      const blends = prev && prev.blends ? prev.blends : {};
      for (const c of result.faceBlendshapes?.[fi]?.categories || []) {
        blends[c.categoryName] = c.score;
      }

      let minX = 1, minY = 1, maxX = 0, maxY = 0;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
      const size = Math.hypot(pts[234].x - pts[454].x, pts[234].y - pts[454].y);
      faces.push({ landmarks: pts, blends, center, size, box: { minX, minY, maxX, maxY } });
    }

    this.faces = faces;
    this.landmarks = faces[0].landmarks;
    this.blends = faces[0].blends;
    return faces;
  }
}
