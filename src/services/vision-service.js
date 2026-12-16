// 单功能视觉推理服务（接口层）
// 一个实例同一时刻只持有一个功能 Worker；load() 会先卸载旧实例，
// 对外只暴露 load / unload / configure / detect 与只读状态，主线程不直接操作 Worker。
const FEATURE_FLAGS = {
  hand: { hands: true, face: false },
  face: { hands: false, face: true },
  fusion: { hands: true, face: true },
};

const EMPTY_INFO = () => ({
  hands: false, face: false,
  handDelegate: '', faceDelegate: '',
});

export function createVisionService({
  workerUrl,
  wasmBase,
  models,
  getWorkSize = () => ({ w: 455, h: 256 }),
  onStatus = () => {},
  onResult = () => {},
  onError = () => {},
}) {
  let worker = null;
  let ready = false;
  let busy = false;
  let feature = '';
  let info = EMPTY_INFO();
  let lastEvent = '';
  let lastError = '';
  const waiters = [];

  function rejectWaiters(error) {
    const list = waiters.splice(0);
    for (const w of list) {
      clearTimeout(w.timer);
      w.reject(error);
    }
  }

  function handleMessage(event) {
    const msg = event.data || {};
    lastEvent = msg.type || '';
    if (msg.type === 'status') {
      onStatus(msg.text || '');
      return;
    }
    if (msg.type === 'ready') {
      ready = true;
      info = {
        hands: !!msg.hands,
        face: !!msg.face,
        handDelegate: msg.handDelegate || '',
        faceDelegate: msg.faceDelegate || '',
      };
      const list = waiters.splice(0);
      for (const w of list) {
        clearTimeout(w.timer);
        w.resolve({ ...info });
      }
      return;
    }
    if (msg.type === 'error') {
      ready = false;
      feature = '';
      const err = new Error(msg.message || 'Worker error');
      lastError = err.message;
      rejectWaiters(err);
      onError(err);
      return;
    }
    if (msg.type === 'result') {
      busy = false;
      onResult(msg);
      return;
    }
  }

  function handleError(event) {
    busy = false;
    ready = false;
    feature = '';
    const err = new Error((event && event.message) || 'Worker error');
    lastError = err.message;
    rejectWaiters(err);
    onError(err);
    try { if (worker) worker.terminate(); } catch {}
    worker = null;
  }

  function unload() {
    rejectWaiters(new Error('worker switched'));
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      try { worker.terminate(); } catch {}
      worker = null;
    }
    ready = false;
    busy = false;
    feature = '';
    info = EMPTY_INFO();
    lastEvent = '';
  }

  function load(nextFeature) {
    const flags = FEATURE_FLAGS[nextFeature];
    if (!flags) return Promise.reject(new Error(`未知功能服务：${nextFeature}`));
    unload();
    lastError = '';
    feature = nextFeature;
    return new Promise((resolve, reject) => {
      if (typeof Worker === 'undefined') {
        feature = '';
        reject(new Error('当前环境不支持 Worker'));
        return;
      }
      worker = new Worker(workerUrl);
      worker.onmessage = handleMessage;
      worker.onerror = handleError;
      let timer = 0;
      const waiter = {
        resolve,
        reject,
        timer: 0,
      };
      timer = setTimeout(() => {
        const idx = waiters.indexOf(waiter);
        if (idx >= 0) {
          waiters.splice(idx, 1);
          reject(new Error('模型加载超时'));
        }
      }, 60000);
      waiter.timer = timer;
      waiters.push(waiter);
      const size = getWorkSize() || {};
      try {
        worker.postMessage({
          type: 'init',
          ...flags,
          wasmBase,
          handModel: models.hand,
          faceModel: models.face,
          numHands: 2,
          // 融合模式以手部 / 鼠标为主，面部最多 2 张即可；纯面部模式保留 4 张（多脸）
          numFaces: nextFeature === 'fusion' ? 2 : 4,
          workW: size.w,
          workH: size.h,
        });
      } catch (err) {
        const idx = waiters.indexOf(waiter);
        if (idx >= 0) waiters.splice(idx, 1);
        clearTimeout(waiter.timer);
        feature = '';
        reject(err);
      }
    });
  }

  function configure(control) {
    if (worker && ready) worker.postMessage({ type: 'config', ...control });
  }

  function detect(payload) {
    if (!worker || !ready || busy) return false;
    busy = true;
    try {
      const transfer = payload.bitmap ? [payload.bitmap] : [];
      worker.postMessage({ type: 'frame', ...payload }, transfer);
      return true;
    } catch (err) {
      busy = false;
      onError(err);
      return false;
    }
  }

  return {
    load,
    unload,
    configure,
    detect,
    get ready() { return ready; },
    get busy() { return busy; },
    get feature() { return feature; },
    get features() { return { hands: info.hands, face: info.face }; },
    get delegates() { return { hands: info.handDelegate, face: info.faceDelegate }; },
    get lastEvent() { return lastEvent; },
    get lastError() { return lastError; },
  };
}
