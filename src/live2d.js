// Live2D 舞台：支持 Cubism 2 (.moc) 与 Cubism 3/4 (.moc3) 模型
// 模型文件夹只在本机浏览器读取：把 model JSON 中的相对路径替换成 Blob URL 后交给 pixi-live2d-display
// 只打包 Kalidokit（MIT），不再引入 three / three-vrm 等 VRM 依赖
import { Kalidokit } from '../vendor/kalidokit.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ASSET_RE = /\.(moc3?|png|jpe?g|webp|json|mp3|wav|ogg|motion3\.json|exp3\.json|physics3\.json|pose3\.json|cdi3\.json)$/i;

// 头部方向符号：如发现模型转头方向相反，改这里即可
const SIGN = { x: 1, y: -1, z: -1 };

// One-Euro 自适应低通：静止时抑制抖动，快速运动时降低延迟
function filterAlpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * Math.max(1e-6, cutoff));
  return 1 / (1 + tau / Math.max(1e-6, dt));
}

class OneEuro {
  constructor(minCutoff = 1.0, beta = 0.5, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.dx = 0;
    this.t = 0;
  }

  filter(value, t) {
    if (this.x === null) {
      this.x = value;
      this.dx = 0;
      this.t = t;
      return value;
    }
    const dt = Math.max(1e-3, t - this.t);
    this.t = t;
    const dx = (value - this.x) / dt;
    const aD = filterAlpha(this.dCutoff, dt);
    this.dx = aD * dx + (1 - aD) * this.dx;
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    const a = filterAlpha(cutoff, dt);
    this.x = a * value + (1 - a) * this.x;
    return this.x;
  }
}

function loadScript(src, id) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.id = id;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`无法加载 Live2D 运行库：${src}`));
    document.head.appendChild(s);
  });
}

function dirname(p) {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(0, i) : '';
}

function normalizePath(p) {
  const parts = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function mimeOf(name) {
  const n = name.toLowerCase();
  if (n.endsWith('.json')) return 'application/json';
  if (n.endsWith('.png')) return 'image/png';
  if (n.endsWith('.jpg') || n.endsWith('.jpeg')) return 'image/jpeg';
  if (n.endsWith('.webp')) return 'image/webp';
  if (n.endsWith('.mp3')) return 'audio/mpeg';
  if (n.endsWith('.wav')) return 'audio/wav';
  if (n.endsWith('.ogg')) return 'audio/ogg';
  return 'application/octet-stream';
}

function filePath(f) {
  return normalizePath(f.relPath || f.webkitRelativePath || f.name);
}

async function patchJson(obj, baseDir, fileMap, urls) {
  async function walk(v) {
    if (typeof v === 'string') {
      if (!ASSET_RE.test(v) || /^(https?:|data:|blob:)/i.test(v)) return v;
      const rel = normalizePath(baseDir ? `${baseDir}/${v}` : v);
      const file = fileMap.get(rel);
      if (!file) return v;
      if (!urls.has(rel)) {
        urls.set(rel, URL.createObjectURL(new Blob([file], { type: mimeOf(rel) })));
      }
      return urls.get(rel);
    }
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = await walk(v[i]);
      return v;
    }
    if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) v[k] = await walk(v[k]);
      return v;
    }
    return v;
  }
  return walk(obj);
}

export class Live2DView {
  constructor(canvas, container) {
    this.canvas = canvas;
    this.container = container;
    this.app = null;
    this.model = null;
    this.runtime = null;
    this.kind = 0;
    this.exprNames = [];
    this.motionGroups = [];
    this.modelName = '';
    this.urls = [];
    this.idleTimer = 0;
    this.natural = { w: 1, h: 1 };
    this.onStatus = () => {};
    this.paramMap = {};
    this.availableParams = null;
    this.filters = new Map();
    this._lastUpdate = 0;
    this.mappingDebug = { roles: {}, available: null, values: {} };
    this.active = false;
    this._lastModelT = 0;
    this._lastFace = null;
    this._lastFaceAt = 0;
    this._wasFace = false;
    this._head = { x: 0, y: 0, z: 0 };
    this._eyeL = 1;
    this._eyeR = 1;
  }

  // 释放当前模型占用的 Blob URL（文件夹加载的模型会为每个资源建一个 URL）
  _clearUrls() {
    for (const u of this.urls) {
      try { URL.revokeObjectURL(u); } catch {}
    }
    this.urls = [];
  }

  // 页面切换时暂停 / 恢复渲染与待机动作，离开 Live2D 页后不再空转 WebGL
  setActive(active) {
    this.active = !!active;
    if (!this.app) return;
    if (this.active) {
      try { this.app.ticker.start(); } catch {}
      if (this.model) this._startIdle();
    } else {
      try { this.app.ticker.stop(); } catch {}
      clearInterval(this.idleTimer);
      this.idleTimer = 0;
    }
  }

  // 从 cdi3.json 的参数列表与模型 Groups 自动确定语义参数
  _buildParamMap(kind, available, groups) {
    const isMoc3 = kind === 4;
    const cands = {
      angleX: [isMoc3 ? 'ParamAngleX' : 'PARAM_ANGLE_X'],
      angleY: [isMoc3 ? 'ParamAngleY' : 'PARAM_ANGLE_Y'],
      angleZ: [isMoc3 ? 'ParamAngleZ' : 'PARAM_ANGLE_Z'],
      eyeLOpen: [isMoc3 ? 'ParamEyeLOpen' : 'PARAM_EYE_L_OPEN'],
      eyeROpen: [isMoc3 ? 'ParamEyeROpen' : 'PARAM_EYE_R_OPEN'],
      mouthOpen: isMoc3 ? ['ParamMouthOpenY', 'ParamMouthOpen'] : ['PARAM_MOUTH_OPEN_Y'],
      mouthForm: [isMoc3 ? 'ParamMouthForm' : 'PARAM_MOUTH_FORM'],
      browLY: [isMoc3 ? 'ParamBrowLY' : 'PARAM_BROW_L_Y'],
      browRY: [isMoc3 ? 'ParamBrowRY' : 'PARAM_BROW_R_Y'],
      browLForm: [isMoc3 ? 'ParamBrowLForm' : 'PARAM_BROW_L_FORM'],
      browRForm: [isMoc3 ? 'ParamBrowRForm' : 'PARAM_BROW_R_FORM'],
      eyeLSmile: [isMoc3 ? 'ParamEyeLSmile' : 'PARAM_EYE_L_SMILE'],
      eyeRSmile: [isMoc3 ? 'ParamEyeRSmile' : 'PARAM_EYE_R_SMILE'],
      eyeBallX: [isMoc3 ? 'ParamEyeBallX' : 'PARAM_EYE_BALL_X'],
      eyeBallY: [isMoc3 ? 'ParamEyeBallY' : 'PARAM_EYE_BALL_Y'],
      bodyAngleX: [isMoc3 ? 'ParamBodyAngleX' : 'PARAM_BODY_ANGLE_X'],
      bodyAngleY: [isMoc3 ? 'ParamBodyAngleY' : 'PARAM_BODY_ANGLE_Y'],
      bodyAngleZ: [isMoc3 ? 'ParamBodyAngleZ' : 'PARAM_BODY_ANGLE_Z'],
      breath: isMoc3 ? ['ParamBreath'] : ['PARAM_BREATH'],
      cheek: isMoc3 ? ['ParamCheek'] : ['PARAM_CHEEK'],
    };
    const regex = {
      angleX: /^param_?angle_?x$/i,
      angleY: /^param_?angle_?y$/i,
      angleZ: /^param_?angle_?z$/i,
      eyeLOpen: /^param_?eye_?l_?open$/i,
      eyeROpen: /^param_?eye_?r_?open$/i,
      mouthOpen: /^param_?mouth_?open_?y?$/i,
      mouthForm: /^param_?mouth_?form$/i,
      browLY: /^param_?brow_?l_?y$/i,
      browRY: /^param_?brow_?r_?y$/i,
      browLForm: /^param_?brow_?l_?form$/i,
      browRForm: /^param_?brow_?r_?form$/i,
      eyeLSmile: /^param_?eye_?l_?smile$/i,
      eyeRSmile: /^param_?eye_?r_?smile$/i,
      eyeBallX: /^param_?eye_?ball_?x$/i,
      eyeBallY: /^param_?eye_?ball_?y$/i,
      bodyAngleX: /^param_?body_?angle_?x$/i,
      bodyAngleY: /^param_?body_?angle_?y$/i,
      bodyAngleZ: /^param_?body_?angle_?z$/i,
      breath: /^param_?breath(?:2)?$/i,
      cheek: /^param_?cheek$/i,
    };
    const has = (id) => !available || available.has(id);
    const pick = (role) => {
      for (const id of cands[role] || []) if (has(id)) return id;
      if (available) {
        for (const id of available) if (regex[role] && regex[role].test(id)) return id;
      }
      return (cands[role] || [null])[0];
    };
    const map = {};
    for (const role of Object.keys(cands)) map[role] = pick(role);
    // 模型 JSON 的 Groups（EyeBlink / LipSync）优先级最高，兼容自定义参数名
    if (Array.isArray(groups)) {
      const eye = groups.find((g) => g && g.Name === 'EyeBlink' && Array.isArray(g.Ids));
      if (eye && eye.Ids.length >= 2) {
        map.eyeLOpen = eye.Ids[0];
        map.eyeROpen = eye.Ids[1];
      }
      const lip = groups.find((g) => g && g.Name === 'LipSync' && Array.isArray(g.Ids));
      if (lip && lip.Ids.length) map.mouthOpen = lip.Ids[0];
    }
    return map;
  }

  _disposeApp() {
    clearInterval(this.idleTimer);
    this.idleTimer = 0;
    if (this.model) {
      try { this.app.stage.removeChild(this.model); } catch {}
      try { this.model.destroy({ texture: true, baseTexture: true }); } catch { try { this.model.destroy(); } catch {} }
      this.model = null;
    }
    this._clearUrls();
    if (this.app) {
      try { this.app.destroy(true, { children: true, texture: true, baseTexture: true }); } catch {}
      this.app = null;
    }
  }

  async _ensureRuntime(kind) {
    if (this.runtime && this.kind === kind && this.app) return this.runtime;
    if (this.kind && this.kind !== kind) {
      this._disposeApp();
      this.runtime = null;
    }
    const coreId = kind === 4 ? 'l2d-core-cubism4' : 'l2d-core-cubism2';
    let mod;
    try {
      if (!document.getElementById(coreId)) {
        await loadScript(kind === 4 ? './vendor/live2d/live2dcubismcore.min.js' : './vendor/live2d/live2d.min.js', coreId);
      }
      mod = await import(kind === 4 ? '../vendor/live2d4.js' : '../vendor/live2d2.js');
    } catch (err) {
      throw new Error('Live2D 运行时未就绪：请按 docs/LIVE2D_SETUP.md 在本机放置 vendor/live2d/ 与 vendor/live2d4.js / vendor/live2d2.js（这些 Live2D 资产不随仓库分发）');
    }
    const { PIXI } = mod;
    // 每次重建应用都用一块新 canvas，避免旧 WebGL 上下文冲突；旧 canvas 已被销毁移除时直接挂到容器里
    {
      const fresh = document.createElement('canvas');
      fresh.id = 'live2dCanvas';
      fresh.style.width = '100%';
      fresh.style.height = '100%';
      fresh.style.display = 'block';
      if (this.canvas && this.canvas.parentElement) this.canvas.replaceWith(fresh);
      else this.container.appendChild(fresh);
      this.canvas = fresh;
    }
    const rect = this.container.getBoundingClientRect();
    const app = new PIXI.Application({
      view: this.canvas,
      width: Math.max(1, Math.floor(rect.width || 800)),
      height: Math.max(1, Math.floor(rect.height || 600)),
      backgroundAlpha: 0,
      antialias: true,
      autoStart: true,
    });
    this.app = app;
    this.runtime = mod;
    this.kind = kind;
    return mod;
  }

  fit() {
    if (!this.app || !this.model) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || 800));
    const h = Math.max(1, Math.floor(rect.height || 600));
    this.app.renderer.resize(w, h);
    const { w: nw, h: nh } = this.natural;
    const scale = Math.min(w / nw, h / nh) * 0.98;
    this.model.scale.set(scale);
    this.model.anchor.set(0.5, 0.5);
    this.model.x = w * 0.5;
    this.model.y = h * 0.52;
    this.stageSize = { w, h };
  }

  resize() {
    if (!this.app) return;
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width || 800));
    const h = Math.max(1, Math.floor(rect.height || 600));
    this.app.renderer.resize(w, h);
    this.fit();
  }

  async loadModel({ url, files, kind, name, expressions, motions, revoke, displayInfoUrl, groups, availableParams }) {
    this.onStatus(kind === 4 ? '正在加载 Cubism 3/4 运行时…' : '正在加载 Cubism 2 运行时…');
    const mod = await this._ensureRuntime(kind);
    this.onStatus('正在解析模型…');
    let model;
    try {
      // autoUpdate: false —— 模型由主循环按帧驱动，后台不注册共享 Ticker
      // 文件夹来源直接使用库自带的 File 加载器：它会按相对路径建立并回收 Blob URL，
      // 避免把 Blob URL 写进 model JSON 后又被库的 URL 解析器改坏。
      const source = files && files.length ? files : url;
      model = await mod.Live2DModel.from(source, { autoInteract: false, autoUpdate: false });
    } catch (err) {
      if (revoke) for (const u of revoke) { try { URL.revokeObjectURL(u); } catch {} }
      throw err;
    }
    if (this.model) {
      try { this.app.stage.removeChild(this.model); } catch {}
      try { this.model.destroy({ texture: true, baseTexture: true }); } catch { try { this.model.destroy(); } catch {} }
    }
    this._clearUrls();
    this.model = model;
    this.modelName = name || 'Live2D';
    this.exprNames = expressions || [];
    this.motionGroups = motions || [];
    model.anchor.set(0.5, 0.5);
    model.x = 0;
    model.y = 0;
    this.app.stage.addChild(model);
    this.natural = { w: Math.max(1, model.width), h: Math.max(1, model.height) };
    this.fit();
    this.urls = revoke ? [...revoke] : [];

    // 自动映射：读取 cdi3.json 的参数表（moc3）与 Groups，解析成语义角色
    let available = availableParams && availableParams.length ? new Set(availableParams) : null;
    if (!available && displayInfoUrl) {
      try {
        const infoRes = await fetch(displayInfoUrl);
        const info = await infoRes.json();
        const ids = (info.Parameters || []).map((p) => p && p.Id).filter(Boolean);
        if (ids.length) available = new Set(ids);
      } catch {}
    }
    this.paramMap = this._buildParamMap(kind, available, groups);
    this.availableParams = available;
    this.filters = new Map();
    this._lastUpdate = 0;
    this._lastModelT = 0;
    this._lastFace = null;
    this._lastFaceAt = 0;
    this._wasFace = false;
    this._head = { x: 0, y: 0, z: 0 };
    this._eyeL = 1;
    this._eyeR = 1;
    this.mappingDebug = { roles: { ...this.paramMap }, available: available ? available.size : null, values: {} };
    this.setActive(!!this.active);
    return { expressions: this.exprNames, motions: this.motionGroups, mapping: this.mappingDebug };
  }

  _startIdle() {
    clearInterval(this.idleTimer);
    const play = () => {
      if (!this.model || !this.active) return;
      // 面部追踪期间不自动播放待机动作，否则动作里的头部 / 嘴型参数会覆盖跟踪结果
      if (performance.now() - this._lastFaceAt < 1200) return;
      const group = this.motionGroups.find((g) => /idle/i.test(g)) || this.motionGroups[0];
      if (!group) return;
      try { this.model.motion(group); } catch {}
    };
    setTimeout(play, 250);
    this.idleTimer = setInterval(play, 7000);
  }

  async playMotion(group) {
    if (!this.model || !group) return;
    try { await this.model.motion(group); } catch {}
  }

  async setExpression(name, index) {
    if (!this.model) return;
    try {
      let ok = await this.model.expression(name);
      if (!ok && typeof index === 'number') ok = await this.model.expression(index);
      if (!ok) this.onStatus(`模型没有名为 ${name} 的表情`);
    } catch (err) {
      this.onStatus(`表情切换失败：${(err && err.message) || err}`);
    }
  }

  // ARKit 52 表情 + Kalidokit 头部姿态 -> Live2D 参数（按模型可用参数自动映射）
  update(face, video, now, micLevel = 0) {
    if (!this.model) return;
    const nowMs = now || performance.now();
    const t = nowMs / 1000;
    const dtSec = Math.min(0.05, Math.max(0.001, (nowMs - (this._lastModelT || nowMs)) / 1000));
    this._lastModelT = nowMs;
    const b = (face && face.blends) || {};
    const hasBlend = Object.keys(b).length > 0;
    const hasFace = !!(face && face.landmarks && face.landmarks.length);
    if (hasFace) this._lastFaceAt = nowMs;
    if (hasFace && !this._wasFace) {
      // 从待机切到面部追踪：停掉正在播放的动作，避免头部/嘴型被动作参数覆盖
      try {
        const mm = this.model.internalModel && this.model.internalModel.motionManager;
        if (mm && typeof mm.stopAllMotions === 'function') mm.stopAllMotions();
      } catch {}
    }
    this._wasFace = hasFace;
    let head = this._head;
    let eyeL = this._eyeL;
    let eyeR = this._eyeR;
    if (!hasFace) {
      // 人脸丢失：头部/眼睛回中，口型仍可由麦克风驱动
      this._lastFace = null;
      this._head = { x: 0, y: 0, z: 0 };
      this._eyeL = 1;
      this._eyeR = 1;
      head = this._head;
      eyeL = 1;
      eyeR = 1;
    } else if (face !== this._lastFace) {
      // 只在检测结果更新时重算 Kalidokit，渲染帧率高于检测帧率时复用
      this._lastFace = face;
      head = { x: 0, y: 0, z: 0 };
      eyeL = 1;
      eyeR = 1;
      try {
        const rig = Kalidokit.Face.solve(face.landmarks, {
          runtime: 'mediapipe',
          video,
          smoothBlink: true,
          blinkSettings: [0.25, 0.75],
        });
        if (rig) {
          head = rig.head || head;
          eyeL = rig.eye?.l ?? 1;
          eyeR = rig.eye?.r ?? 1;
        }
      } catch {}
      this._head = head;
      this._eyeL = eyeL;
      this._eyeR = eyeR;
    }
    const num = (k) => Number(b[k]) || 0;
    const avg = (...keys) => keys.reduce((sum, k) => sum + num(k), 0) / keys.length;
    const deg = 180 / Math.PI;
    const ax = clamp(SIGN.x * (head.y || 0) * deg, -30, 30);
    const ay = clamp(SIGN.y * (head.x || 0) * deg, -30, 30);
    const az = clamp(SIGN.z * (head.z || 0) * deg, -30, 30);
    // 眨眼、嘴型、眉毛、眼笑、视线优先使用 ARKit blendshape；缺失时退回 Kalidokit
    const blinkL = hasBlend && ('eyeBlinkLeft' in b) ? clamp(num('eyeBlinkLeft'), 0, 1) : clamp(1 - eyeL, 0, 1);
    const blinkR = hasBlend && ('eyeBlinkRight' in b) ? clamp(num('eyeBlinkRight'), 0, 1) : clamp(1 - eyeR, 0, 1);
    const jaw = hasBlend ? clamp(num('jawOpen'), 0, 1) : 0;
    const smile = clamp(avg('mouthSmileLeft', 'mouthSmileRight'), 0, 1);
    const frown = clamp(avg('mouthFrownLeft', 'mouthFrownRight'), 0, 1);
    const pucker = clamp(num('mouthPucker'), 0, 1);
    const funnel = clamp(num('mouthFunnel'), 0, 1);
    const mouthForm = hasBlend ? clamp((smile - frown) * 1.2 + (pucker - funnel) * 0.25, -1, 1) : 0;
    const eyeSmile = hasBlend
      ? clamp((avg('cheekSquintLeft', 'cheekSquintRight') * 0.8 + avg('eyeSquintLeft', 'eyeSquintRight') * 0.6) * 1.3, 0, 1)
      : 0;
    const browUp = hasBlend
      ? clamp(num('browInnerUp') + avg('browOuterUpLeft', 'browOuterUpRight') * 0.8 - avg('browDownLeft', 'browDownRight') * 0.7, -1, 1)
      : 0;
    const browForm = hasBlend
      ? clamp(-avg('browDownLeft', 'browDownRight') - num('noseSneerLeft') * 0.3, -1, 0)
      : 0;
    const gazeX = hasBlend
      ? clamp(((num('eyeLookOutLeft') - num('eyeLookInLeft')) + (num('eyeLookInRight') - num('eyeLookOutRight'))) * 0.9, -1, 1)
      : 0;
    const gazeY = hasBlend
      ? clamp((avg('eyeLookUpLeft', 'eyeLookUpRight') - avg('eyeLookDownLeft', 'eyeLookDownRight')) * 0.9, -1, 1)
      : 0;
    const cheek = hasBlend ? clamp(avg('cheekSquintLeft', 'cheekSquintRight') + num('cheekPuff') * 0.5, 0, 1) : 0;
    const mouthOpen = clamp(Math.max(jaw, micLevel), 0, 1);
    const breath = 0.5 + 0.5 * Math.sin(t * 1.4);
    const targets = {
      angleX: ax,
      angleY: ay,
      angleZ: az,
      eyeLOpen: clamp((1 - blinkL) * 1.1, 0, 1.3),
      eyeROpen: clamp((1 - blinkR) * 1.1, 0, 1.3),
      mouthOpen,
      mouthForm,
      browLY: browUp,
      browRY: browUp,
      browLForm: browForm,
      browRForm: browForm,
      eyeLSmile: eyeSmile,
      eyeRSmile: eyeSmile,
      eyeBallX: gazeX,
      eyeBallY: gazeY,
      bodyAngleX: ax * 0.4,
      bodyAngleY: ay * 0.3,
      bodyAngleZ: az * 0.3,
      breath,
      cheek,
    };
    const core = this.model.internalModel && this.model.internalModel.coreModel;
    if (!core) return;
    const map = this.paramMap || {};
    const values = {};
    for (const [role, target] of Object.entries(targets)) {
      const id = map[role];
      if (!id) continue;
      let filter = this.filters.get(role);
      if (!filter) {
        filter = new OneEuro();
        this.filters.set(role, filter);
      }
      const v = filter.filter(target, t);
      values[role] = Math.round(v * 1000) / 1000;
      try {
        if (this.kind === 4 && typeof core.setParameterValueById === 'function') core.setParameterValueById(id, v);
        else if (typeof core.setParamFloat === 'function') core.setParamFloat(id, v);
      } catch {}
    }
    this.mappingDebug.values = values;
    // 手动推进模型（物理 / 动作 / 呼吸），PIXI Ticker 只负责渲染
    try { this.model.update(dtSec * 1000); } catch {}
  }

  async destroy() {
    clearInterval(this.idleTimer);
    this.idleTimer = 0;
    this._disposeApp();
  }
}

// 从文件夹选择的 FileList 或拖拽文件列表构造模型
// 返回给 Live2D 库的 files 数组（每个文件带 webkitRelativePath），由库自己的 FileLoader 加载与回收
export async function buildModelFromFiles(files) {
  const list = Array.from(files || []);
  if (!list.length) throw new Error('没有选择文件');
  const map = new Map();
  for (const f of list) {
    const p = filePath(f);
    // 拖拽进来的 File 没有 webkitRelativePath；库的 FileLoader 依赖这个属性
    if (!f.webkitRelativePath) {
      try { Object.defineProperty(f, 'webkitRelativePath', { value: p, configurable: true }); } catch {}
    }
    map.set(p, f);
  }
  const keys = Array.from(map.keys());
  let modelPath = keys.find((k) => /\.model3\.json$/i.test(k));
  if (!modelPath) modelPath = keys.find((k) => /\.model\.json$/i.test(k));
  if (!modelPath) throw new Error('文件夹里没有找到 .model3.json 或 .model.json');
  const kind = /\.model3\.json$/i.test(modelPath) ? 4 : 2;
  const baseDir = dirname(modelPath);
  const modelFile = map.get(modelPath);
  let parsed;
  try {
    parsed = JSON.parse(await modelFile.text());
  } catch {
    throw new Error('模型 JSON 解析失败');
  }
  const refs = parsed.FileReferences || parsed;
  const expressions = (refs.Expressions || refs.expressions || []).map((e) => e.Name || e.name).filter(Boolean);
  const motions = Object.keys(refs.Motions || refs.motions || {});
  const groups = Array.isArray(parsed.Groups) ? parsed.Groups : null;

  // 某些模型会把可选字段写成 null（例如 "Pose": null）。pixi-live2d-display 的
  // FileLoader 在文件夹模式下会校验所有 defined files，null 会被当成对象 URL 而抛错。
  // 这里生成一份剔除空字段的模型 JSON 交给库，原文件保持不变。
  let sanitized = false;
  const stripNulls = (obj) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const key of Object.keys(obj)) {
      if (obj[key] == null) {
        delete obj[key];
        sanitized = true;
      }
    }
  };
  if (Array.isArray(parsed.Groups)) {
    // keep
  }
  if (refs !== parsed) stripNulls(refs);
  stripNulls(parsed);
  if (Array.isArray(refs.Textures)) {
    const filtered = refs.Textures.filter((v) => typeof v === 'string');
    if (filtered.length !== refs.Textures.length) { refs.Textures = filtered; sanitized = true; }
  }
  const exprList = refs.Expressions || refs.expressions;
  if (Array.isArray(exprList)) {
    const key = refs.Expressions ? 'Expressions' : 'expressions';
    const filtered = exprList.filter((e) => e && typeof (e.File || e.file) === 'string');
    if (filtered.length !== exprList.length) { refs[key] = filtered; sanitized = true; }
  }
  const motionMap = refs.Motions || refs.motions;
  if (motionMap && typeof motionMap === 'object') {
    const key = refs.Motions ? 'Motions' : 'motions';
    for (const group of Object.keys(motionMap)) {
      const list = Array.isArray(motionMap[group]) ? motionMap[group] : [];
      const cleaned = [];
      for (const m of list) {
        if (!m || typeof (m.File || m.file) !== 'string') { sanitized = true; continue; }
        if ('Sound' in m && m.Sound == null) { delete m.Sound; sanitized = true; }
        if ('sound' in m && m.sound == null) { delete m.sound; sanitized = true; }
        cleaned.push(m);
      }
      if (cleaned.length !== list.length) { motionMap[group] = cleaned; sanitized = true; }
    }
  }
  let loaderFile = modelFile;
  if (sanitized) {
    loaderFile = new File([JSON.stringify(parsed)], modelFile.name, { type: 'application/json' });
    try {
      Object.defineProperty(loaderFile, 'webkitRelativePath', {
        value: modelFile.webkitRelativePath || modelPath,
        configurable: true,
      });
    } catch {}
  }

  // 直接从同目录的 cdi3.json 读取参数表（不建 Blob URL，避免库解析器改写地址）
  let availableParams = null;
  const displayInfoRef = refs.DisplayInfo || refs.displayInfo || null;
  if (displayInfoRef && !/^(https?:|data:|blob:)/i.test(displayInfoRef)) {
    const rel = normalizePath(baseDir ? `${baseDir}/${displayInfoRef}` : displayInfoRef);
    const infoFile = map.get(rel);
    if (infoFile) {
      try {
        const info = JSON.parse(await infoFile.text());
        const ids = (info.Parameters || []).map((p) => p && p.Id).filter(Boolean);
        if (ids.length) availableParams = ids;
      } catch {}
    }
  }

  // 把选中的模型 JSON 放到最前，确保库的 createSettings 选中的是同一个模型
  const ordered = [loaderFile, ...list.filter((f) => f !== modelFile)];
  return {
    files: ordered,
    kind,
    name: modelPath.split('/').pop().replace(/\.model3?\.json$/i, ''),
    expressions,
    motions,
    groups,
    availableParams,
    revoke: null,
  };
}

// 从 URL 直接加载（用于内置示例 / 自己托管模型）
export async function buildModelFromUrl(url) {
  const kind = /\.model3\.json(\?.*)?$/i.test(url) ? 4 : 2;
  let absUrl = url;
  try { absUrl = new URL(url, location.href).href; } catch {}
  let expressions = [];
  let motions = [];
  let name = 'Live2D';
  let displayInfoUrl = null;
  let groups = null;
  try {
    const text = await (await fetch(url)).text();
    const parsed = JSON.parse(text);
    const refs = parsed.FileReferences || parsed;
    expressions = (refs.Expressions || refs.expressions || []).map((e) => e.Name || e.name).filter(Boolean);
    motions = Object.keys(refs.Motions || refs.motions || {});
    name = url.split('/').pop().replace(/\.model3?\.json(\?.*)?$/i, '');
    groups = Array.isArray(parsed.Groups) ? parsed.Groups : null;
    if (refs.DisplayInfo) {
      try { displayInfoUrl = new URL(refs.DisplayInfo, absUrl).href; } catch {}
    }
  } catch {}
  return { url, kind, name, expressions, motions, displayInfoUrl, groups, revoke: null };
}
