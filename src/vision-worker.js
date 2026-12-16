// 视觉推理 Worker：在主线程之外跑手势 + 多脸模型
// 输入由主线程的摄像头轨道泵 / rAF 抓帧统一转成 ImageBitmap 发进来。
// 说明：Chrome / WebView2 目前不允许把 MediaStreamTrack 传进 Worker，所以
// MediaStreamTrackProcessor 放在主线程，推理仍在这个 Worker 里执行。
let modsPromise = null;
function loadModules() {
  if (!modsPromise) modsPromise = import('./tracking.js');
  return modsPromise;
}

let hands = null;
let face = null;
let handDelegate = '';
let faceDelegate = '';
let loading = false;

const control = {
  doHands: false,
  doFace: false,
  interval: 30,
  faceEvery: 2,
};
let workW = 455;
let workH = 256;
let workCanvas = null;
let workCtx = null;
let frameCount = 0;
let lastFaces = [];

self.onmessage = async (event) => {
  const msg = event.data;

  if (msg.type === 'init') {
    if (loading) {
      self.postMessage({ type: 'error', message: '模型正在加载中' });
      return;
    }
    loading = true;
    try {
      const { HandTracker, FaceTracker } = await loadModules();
      if (msg.hands && !hands) {
        hands = new HandTracker();
        await hands.init({
          wasmBase: msg.wasmBase,
          model: msg.handModel,
          numHands: msg.numHands || 2,
          onStatus: (text) => self.postMessage({ type: 'status', text }),
        });
        handDelegate = hands.delegate;
      }
      if (msg.face && !face) {
        face = new FaceTracker();
        await face.init({
          wasmBase: msg.wasmBase,
          model: msg.faceModel,
          numFaces: msg.numFaces || 4,
          onStatus: (text) => self.postMessage({ type: 'status', text }),
        });
        faceDelegate = face.delegate;
      }
      if (msg.workW) workW = msg.workW;
      if (msg.workH) workH = msg.workH;
      loading = false;
      self.postMessage({
        type: 'ready',
        hands: !!hands,
        face: !!face,
        handDelegate,
        faceDelegate,
      });
    } catch (err) {
      loading = false;
      self.postMessage({ type: 'error', message: String((err && err.message) || err) });
    }
    return;
  }

  if (msg.type === 'config') {
    Object.assign(control, msg);
    return;
  }

  if (msg.type === 'frame') {
    frameCount++;
    const vf = msg.videoFrame || null;
    let bitmap = msg.bitmap || null;
    const out = { type: 'result', seq: msg.seq, ts: msg.ts };
    try {
      if (vf) {
        if (!workCanvas || workCanvas.width !== workW || workCanvas.height !== workH) {
          workCanvas = new OffscreenCanvas(workW, workH);
          workCtx = workCanvas.getContext('2d');
        }
        workCtx.drawImage(vf, 0, 0, workW, workH);
        bitmap = workCanvas.transferToImageBitmap();
      }
      if (hands && msg.doHands) out.hands = hands.detect(bitmap, msg.ts);
      if (face && msg.doFace) {
        // 融合模式默认每 2 帧跑一次面部（手部每帧都跑）：手部动作 / 空气鼠标优先，
        // 跳过面部推理的帧不重发 478 点，主线程继续复用上一帧的脸，省算力也省结构化克隆。
        const every = Math.max(1, Number(control.faceEvery) || 1);
        const runFace = every <= 1 || !lastFaces.length || frameCount % every === 0;
        if (runFace) {
          lastFaces = face.detect(bitmap, msg.ts) || [];
          out.faces = lastFaces;
          out.faceFresh = true;
        } else {
          out.faceFresh = false;
        }
      }
    } catch (err) {
      out.error = String((err && err.message) || err);
    }
    if (vf) vf.close();
    if (bitmap && typeof bitmap.close === 'function') bitmap.close();
    self.postMessage(out);
    return;
  }
};
