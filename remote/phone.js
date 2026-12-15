// MOS 手机无线摄像头（局域网）手机端页面逻辑
// 流程：读取配对 token -> 请求摄像头 -> 连接 wss 信令 -> 作为 offerer 发送 offer/ICE -> 与电脑端 WebRTC 直连
const $ = (id) => document.getElementById(id);
const els = {
  preview: $('preview'),
  stage: $('stage'),
  stageEmpty: $('stageEmpty'),
  stageText: $('stageText'),
  spinner: $('spinner'),
  facingTag: $('facingTag'),
  liveTag: $('liveTag'),
  status: $('status'),
  statusDetail: $('statusDetail'),
  statusBadge: $('statusBadge'),
  toggleCamera: $('toggleCamera'),
  retryBtn: $('retryBtn'),
  stopBtn: $('stopBtn'),
  pageUrl: $('pageUrl'),
};

const params = new URLSearchParams(location.search);
const token = (params.get('t') || '').trim();
const ICE_SERVERS = []; // 仅局域网 P2P：不使用 STUN / TURN / 云服务

const TONES = {
  boot: 'idle',
  requesting: 'warn',
  connecting: 'warn',
  connected: 'ok',
  disconnected: 'idle',
  error: 'error',
};

const DEFAULT_BADGES = {
  boot: '准备中',
  requesting: '请求权限',
  connecting: '连接中',
  connected: '已连接',
  disconnected: '已断开',
  error: '出错',
};

let state = 'boot';
let facing = 'environment';
let localStream = null;
let pc = null;
let ws = null;
let wakeLock = null;
let stoppedByUser = false;
let terminal = false;
let toggling = false;
let retryCount = 0;
let retryTimer = null;
let connectWatchdog = null;
let disconnectedTimer = null;
let pendingCandidates = [];
let remoteSet = false;

window.__remotePhone = {
  get state() { return state; },
  get facing() { return facing; },
  get localStream() { return localStream; },
  get pc() { return pc; },
  get ws() { return ws; },
};

/* ---------------- UI 状态 ---------------- */

function setState(next, opts = {}) {
  state = next;
  document.body.dataset.state = next;
  els.statusBadge.textContent = opts.badge || DEFAULT_BADGES[next] || '';
  els.statusBadge.dataset.tone = opts.tone || TONES[next] || 'idle';
  els.status.textContent = opts.status || '';
  const detail = opts.detail || '';
  els.statusDetail.hidden = !detail;
  els.statusDetail.textContent = detail;
  els.stageText.textContent = opts.stage || '';
  els.stageEmpty.hidden = next === 'connected';
  els.liveTag.hidden = next !== 'connected';
  els.facingTag.hidden = !localStream;
  const active = next === 'requesting' || next === 'connecting' || next === 'connected';
  els.stopBtn.hidden = !active;
  els.toggleCamera.hidden = !localStream || !active || next === 'requesting';
  els.toggleCamera.disabled = !(next === 'connected' && localStream && !toggling);
  els.retryBtn.hidden = !opts.retry;
  els.retryBtn.textContent = opts.retryLabel || '重试';
}

function updateFacingUI() {
  const isBack = facing === 'environment';
  els.facingTag.textContent = isBack ? '后置摄像头' : '前置摄像头';
  els.toggleCamera.textContent = isBack ? '切换到前置' : '切换到后置';
  els.toggleCamera.hidden = !localStream;
}

function attachPreview(stream) {
  els.preview.srcObject = stream;
  try {
    const playing = els.preview.play();
    if (playing && typeof playing.catch === 'function') playing.catch(() => {});
  } catch {}
}

/* ---------------- 摄像头 ---------------- */

function cameraConstraints(mode) {
  return {
    video: {
      facingMode: { ideal: mode },
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 24, max: 30 },
    },
    audio: false,
  };
}

async function acquireCamera(mode) {
  return navigator.mediaDevices.getUserMedia(cameraConstraints(mode));
}

function handleCameraError(err) {
  if (stoppedByUser) return;
  const name = err && err.name;
  let status = '摄像头开启失败';
  let detail = '摄像头启动失败：' + ((err && err.message) || name || '未知错误');
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    status = '摄像头权限被拒绝';
    detail = '请在浏览器地址栏或系统设置中允许本页面使用摄像头，然后点“重试”。iOS 还需在“设置 - Safari 浏览器 - 摄像头”中允许访问。';
  } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    status = '没有找到可用摄像头';
    detail = '请确认手机摄像头可用后点“重试”；如果系统禁用了浏览器摄像头权限，请先在系统设置中开启。';
  } else if (name === 'NotReadableError' || name === 'TrackStartError') {
    status = '摄像头无法启动';
    detail = '摄像头可能被其他应用占用。请关闭正在使用摄像头的应用（如相机、视频通话），然后点“重试”。';
  } else if (name === 'OverconstrainedError') {
    status = '摄像头不支持所需参数';
    detail = '请点“重试”使用默认摄像头参数；若仍失败，请更换浏览器。';
  } else if (name === 'AbortError') {
    status = '摄像头启动被中断';
    detail = '请点“重试”重新请求摄像头权限。';
  }
  failRetryable('无法开启', status, detail);
}

function stopLocalTracks() {
  if (localStream) {
    try { localStream.getTracks().forEach((t) => t.stop()); } catch {}
  }
  localStream = null;
  try { els.preview.srcObject = null; } catch {}
}

/* ---------------- 计时器 / 连接清理 ---------------- */

function clearConnectWatchdog() {
  if (connectWatchdog) {
    clearTimeout(connectWatchdog);
    connectWatchdog = null;
  }
}

function clearDisconnectedTimer() {
  if (disconnectedTimer) {
    clearTimeout(disconnectedTimer);
    disconnectedTimer = null;
  }
}

function clearTimers() {
  clearConnectWatchdog();
  clearDisconnectedTimer();
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function closeSignaling() {
  const socket = ws;
  ws = null;
  clearConnectWatchdog();
  if (socket) {
    socket.onopen = null;
    socket.onmessage = null;
    socket.onerror = null;
    socket.onclose = null;
    try { socket.close(1000, 'bye'); } catch {}
  }
}

function closePeer() {
  clearDisconnectedTimer();
  const connection = pc;
  pc = null;
  pendingCandidates = [];
  remoteSet = false;
  if (connection) {
    connection.onicecandidate = null;
    connection.onconnectionstatechange = null;
    connection.oniceconnectionstatechange = null;
    try { connection.close(); } catch {}
  }
}

function teardownAll() {
  clearTimers();
  closeSignaling();
  closePeer();
  stopLocalTracks();
  void releaseWakeLock();
}

async function releaseWakeLock() {
  const sentinel = wakeLock;
  wakeLock = null;
  try { if (sentinel) await sentinel.release(); } catch {}
}

function failRetryable(badge, status, detail) {
  if (stoppedByUser) return;
  terminal = false;
  teardownAll();
  setState('error', { badge, status, detail, stage: '连接未建立', retry: true, retryLabel: '重试' });
}

function failTerminal(nextState, badge, status, detail) {
  terminal = true;
  teardownAll();
  setState(nextState, {
    badge,
    status,
    detail,
    stage: nextState === 'disconnected' ? '连接已断开' : '连接未建立',
    retry: false,
  });
}

/* ---------------- Wake Lock（保持屏幕常亮，支持时生效） ---------------- */

async function requestWakeLock() {
  if (wakeLock || stoppedByUser || !localStream) return;
  if (!('wakeLock' in navigator) || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (stoppedByUser || !localStream) {
      try { await sentinel.release(); } catch {}
      return;
    }
    wakeLock = sentinel;
    sentinel.addEventListener('release', () => {
      if (wakeLock === sentinel) wakeLock = null;
    });
  } catch {
    // 不支持或被拒绝时静默降级；排查说明里已提示可手动延长锁屏时间
  }
}

function setupWakeLock() {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && localStream && !stoppedByUser) void requestWakeLock();
  });
  window.addEventListener('pagehide', () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try { ws.send(JSON.stringify({ type: 'bye', reason: 'pagehide' })); } catch {}
    }
    void releaseWakeLock();
  });
  window.addEventListener('pointerdown', () => {
    if (localStream && !stoppedByUser) void requestWakeLock();
  }, { passive: true });
}

/* ---------------- 信令与 WebRTC ---------------- */

function sendSignal(payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function armConnectWatchdog() {
  clearConnectWatchdog();
  connectWatchdog = setTimeout(() => {
    connectWatchdog = null;
    if (ws && state === 'connecting') {
      failRetryable('连接超时', '连接电脑端超时', '请确认手机与电脑连接同一个 Wi-Fi、电脑端仍在等待配对，然后点“重试”。');
    }
  }, 6000);
}

function connectSignaling() {
  closeSignaling();
  pendingCandidates = [];
  remoteSet = false;
  if (stoppedByUser || terminal) return;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${scheme}://${location.host}/remote-ws?role=phone&t=${encodeURIComponent(token)}`;
  let socket;
  try {
    socket = new WebSocket(url);
  } catch (err) {
    failRetryable('连接失败', '无法连接电脑端', '信令地址无效或浏览器不支持 WebSocket：' + ((err && err.message) || '未知错误'));
    return;
  }
  ws = socket;

  socket.onopen = () => {
    if (ws !== socket) return;
    armConnectWatchdog();
  };

  socket.onmessage = (event) => {
    if (ws !== socket || typeof event.data !== 'string') return;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    handleServerMessage(msg, socket);
  };

  socket.onerror = () => {
    // onclose 会随后触发并统一处理
  };

  socket.onclose = (event) => {
    if (ws !== socket) return;
    ws = null;
    clearConnectWatchdog();
    if (stoppedByUser || terminal) return;
    if (state === 'connected') {
      failTerminal('disconnected', '已断开', '与电脑的连接已断开', '请确认手机与电脑仍在同一 Wi-Fi；在电脑端重新开始配对后扫描新的二维码。');
      return;
    }
    failRetryable('连接失败', '无法连接电脑端', `信令连接已关闭（code ${event.code}）。请确认电脑端仍在等待连接，然后点“重试”；若仍失败，请在电脑端重新生成二维码。`);
  };
}

function handleServerMessage(msg, socket) {
  if (socket !== ws) return;
  switch (msg.type) {
    case 'ready': {
      if (msg.role !== 'phone') return;
      clearConnectWatchdog();
      retryCount = 0;
      startPeer();
      return;
    }
    case 'answer': {
      void handleAnswer(msg);
      return;
    }
    case 'ice': {
      void handleRemoteIce(msg);
      return;
    }
    case 'pc-left': {
      failTerminal('disconnected', '已断开', '电脑端已断开连接', '请在电脑端重新开始配对，然后扫描新的二维码。');
      return;
    }
    case 'bye': {
      if (msg.reason === 'pagehide') return;
      if (msg.reason === 'server_shutdown') {
        failTerminal('error', '服务已停止', '电脑端配对服务已停止', '请在电脑端重新启动 MOS 后再扫描新的二维码。');
        return;
      }
      failTerminal('disconnected', '已断开', '电脑端已断开连接', '请在电脑端重新开始配对，然后扫描新的二维码。');
      return;
    }
    case 'expired': {
      failTerminal('error', '配对已失效', '配对已过期', '请在电脑端重新生成二维码并重新扫描。');
      return;
    }
    case 'error': {
      handleServerError(msg);
      return;
    }
    default:
      return;
  }
}

function handleServerError(msg) {
  const code = String(msg.code || 'error');
  const message = String(msg.message || '配对失败');
  closeSignaling();
  if (code === 'pc_not_ready') {
    if (retryCount < 3 && !stoppedByUser && !terminal) {
      retryCount += 1;
      setState('connecting', {
        badge: '连接中',
        status: `电脑端尚未就绪，正在重试（${retryCount}/3）…`,
        stage: '正在连接电脑…',
      });
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!stoppedByUser && !terminal) connectSignaling();
      }, 900);
      return;
    }
    failRetryable('无法连接', '电脑端尚未就绪', '请确认电脑端已显示二维码并在等待连接，然后点“重试”。');
    return;
  }
  if (code === 'pairing_invalid' || code === 'pairing_expired' || code === 'pairing_used' || code === 'pc_exists') {
    failTerminal('error', '配对已失效', '无法使用该配对', `${message}。请在电脑端重新开始配对，然后扫描新的二维码。`);
    return;
  }
  failRetryable('连接失败', '配对失败', `${message}。请点“重试”；若仍失败，请在电脑端重新生成二维码。`);
}

async function startPeer() {
  closePeer();
  const stream = localStream;
  if (!stream) return;
  let connection;
  try {
    connection = new RTCPeerConnection({ iceServers: ICE_SERVERS });
  } catch (err) {
    failRetryable('连接失败', 'WebRTC 不可用', '当前浏览器无法创建 WebRTC 连接：' + ((err && err.message) || '未知错误') + '。请升级浏览器或改用 Android Chrome。');
    return;
  }
  pc = connection;
  pendingCandidates = [];
  remoteSet = false;

  for (const track of stream.getVideoTracks()) {
    try { connection.addTrack(track, stream); } catch {}
  }

  connection.onicecandidate = (event) => {
    if (pc !== connection) return;
    if (event.candidate) {
      sendSignal({ type: 'ice', candidate: event.candidate.toJSON() });
    } else {
      sendSignal({ type: 'ice', candidate: null });
    }
  };

  connection.onconnectionstatechange = () => {
    if (pc !== connection) return;
    handleConnectionState(connection.connectionState);
  };
  connection.oniceconnectionstatechange = () => {
    if (pc !== connection) return;
    if (!connection.connectionState) handleConnectionState(connection.iceConnectionState);
  };

  try {
    const offer = await connection.createOffer();
    if (pc !== connection) return;
    await connection.setLocalDescription(offer);
    if (pc !== connection) return;
    const sdp = connection.localDescription && connection.localDescription.sdp;
    if (!sdp) throw new Error('本地 SDP 为空');
    sendSignal({ type: 'offer', sdp });
  } catch (err) {
    if (pc !== connection || stoppedByUser) return;
    failRetryable('连接失败', 'WebRTC 协商失败', '无法创建或发送连接邀请：' + ((err && err.message) || '未知错误') + '。请点“重试”。');
  }
}

function handleConnectionState(next) {
  if (stoppedByUser || terminal) return;
  if (next === 'connected' || next === 'completed') {
    clearDisconnectedTimer();
    if (state !== 'connected') {
      retryCount = 0;
      setState('connected', { badge: '已连接', status: '已连接，画面正在传输', stage: '' });
    }
    return;
  }
  if (next === 'failed') {
    if (state === 'connected') {
      failTerminal('disconnected', '已断开', '与电脑的连接中断', '请确认手机与电脑仍在同一 Wi-Fi；在电脑端重新开始配对后扫描新的二维码。');
    } else {
      failTerminal('error', '连接失败', '无法与电脑建立 WebRTC 连接', '可能是网络阻止了局域网直连（如路由器 AP 隔离），或电脑端已取消配对。请在电脑端重新开始配对后重试。');
    }
    return;
  }
  if (next === 'disconnected') {
    if (disconnectedTimer) return;
    disconnectedTimer = setTimeout(() => {
      disconnectedTimer = null;
      if (!pc || stoppedByUser || terminal) return;
      const current = pc.connectionState || pc.iceConnectionState;
      if (current === 'disconnected' || current === 'failed') {
        if (state === 'connected') {
          failTerminal('disconnected', '已断开', '与电脑的连接中断', '请确认手机与电脑仍在同一 Wi-Fi；在电脑端重新开始配对后扫描新的二维码。');
        } else {
          failTerminal('error', '连接失败', '无法与电脑建立 WebRTC 连接', '连接长时间未恢复。若路由器开启了 AP 隔离或使用访客网络，设备之间无法互连。请在电脑端重新开始配对。');
        }
      }
    }, 4000);
  }
}

async function handleAnswer(msg) {
  const connection = pc;
  if (!connection || typeof msg.sdp !== 'string' || !msg.sdp) return;
  try {
    await connection.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
    if (pc !== connection) return;
    remoteSet = true;
    const queued = pendingCandidates.splice(0);
    for (const candidate of queued) {
      try { await connection.addIceCandidate(candidate); } catch {}
    }
  } catch (err) {
    if (pc !== connection || stoppedByUser) return;
    failTerminal('error', '连接失败', 'WebRTC 协商失败', '无法应用电脑端的应答：' + ((err && err.message) || '未知错误') + '。请在电脑端重新开始配对。');
  }
}

async function handleRemoteIce(msg) {
  const connection = pc;
  if (!connection) return;
  const candidate = msg.candidate ?? null;
  if (candidate === null) {
    if (remoteSet) {
      try { await connection.addIceCandidate(null); } catch {}
    }
    return;
  }
  if (!remoteSet) {
    pendingCandidates.push(candidate);
    return;
  }
  try { await connection.addIceCandidate(candidate); } catch {}
}

/* ---------------- 摄像头切换 ---------------- */

async function toggleCamera() {
  if (toggling || !localStream || !pc || state !== 'connected') return;
  const nextFacing = facing === 'environment' ? 'user' : 'environment';
  toggling = true;
  els.toggleCamera.disabled = true;
  setState('connected', {
    badge: '已连接',
    status: `正在切换到${nextFacing === 'environment' ? '后置' : '前置'}摄像头…`,
    stage: '',
  });
  let nextStream = null;
  try {
    nextStream = await acquireCamera(nextFacing);
    const nextTrack = nextStream.getVideoTracks()[0];
    if (!nextTrack) throw new Error('新摄像头没有视频轨道');
    if (pc !== null) {
      const previousStream = localStream;
      const previousTrack = previousStream ? previousStream.getVideoTracks()[0] : null;
      const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video')
        || (previousTrack ? pc.getSenders().find((s) => s.track === previousTrack) : null);
      let swapped = false;
      if (sender && typeof sender.replaceTrack === 'function') {
        try {
          await sender.replaceTrack(nextTrack);
          swapped = true;
        } catch {
          swapped = false;
        }
      }
      if (swapped) {
        localStream = nextStream;
        attachPreview(nextStream);
      } else {
        // 浏览器不支持 replaceTrack 时：关闭旧 PeerConnection，用新摄像头重新发 offer（电脑端会重建连接）
        closePeer();
        localStream = nextStream;
        attachPreview(nextStream);
        if (previousStream) {
          try { previousStream.getTracks().forEach((t) => t.stop()); } catch {}
        }
        toggling = false;
        await startPeer();
        toggling = true;
        // startPeer 失败时已切到错误态并清理，不再继续更新 facing
        if (!pc || stoppedByUser || terminal || state === 'error') return;
      }
      if (previousStream && previousStream !== nextStream) {
        try { previousStream.getTracks().forEach((t) => t.stop()); } catch {}
      }
    } else {
      stopLocalTracks();
      localStream = nextStream;
      attachPreview(nextStream);
    }
    facing = nextFacing;
    updateFacingUI();
    if (!stoppedByUser && !terminal) {
      setState('connected', {
        badge: '已连接',
        status: `已切换到${facing === 'environment' ? '后置' : '前置'}摄像头，画面正在传输`,
        stage: '',
      });
    }
  } catch (err) {
    if (nextStream) {
      try { nextStream.getTracks().forEach((t) => t.stop()); } catch {}
    }
    if (pc && localStream && state === 'connected') {
      setState('connected', {
        badge: '已连接',
        status: '切换摄像头失败，继续使用当前摄像头',
        stage: '',
      });
    } else if (!stoppedByUser && !terminal) {
      failRetryable('连接失败', '切换摄像头失败', '切换摄像头时出错：' + ((err && err.message) || '未知错误') + '。请点“重试”。');
    }
  } finally {
    toggling = false;
    els.toggleCamera.disabled = !(state === 'connected' && localStream && !toggling);
  }
}

/* ---------------- 启动 / 重试 / 停止 ---------------- */

async function startFlow() {
  clearTimers();
  stoppedByUser = false;
  terminal = false;
  toggling = false;
  setState('requesting', {
    badge: '请求权限',
    status: '正在请求摄像头权限…',
    stage: '正在请求摄像头权限…',
  });
  let stream;
  try {
    stream = await acquireCamera(facing);
  } catch (err) {
    handleCameraError(err);
    return;
  }
  if (stoppedByUser) {
    try { stream.getTracks().forEach((t) => t.stop()); } catch {}
    return;
  }
  localStream = stream;
  attachPreview(stream);
  updateFacingUI();
  void requestWakeLock();
  setState('connecting', {
    badge: '连接中',
    status: '摄像头已就绪，正在连接电脑…',
    stage: '正在连接电脑…',
  });
  connectSignaling();
}

async function retry() {
  if (state === 'requesting' || state === 'connecting') return;
  stoppedByUser = false;
  terminal = false;
  retryCount = 0;
  teardownAll();
  await startFlow();
}

function userStop() {
  stoppedByUser = true;
  terminal = true;
  const socket = ws;
  if (socket && socket.readyState === WebSocket.OPEN) {
    try { socket.send(JSON.stringify({ type: 'bye', reason: 'phone-stop' })); } catch {}
  }
  teardownAll();
  setState('disconnected', {
    badge: '已停止',
    status: '已停止传输，可关闭本页面。',
    stage: '已停止',
    retry: false,
  });
}

function init() {
  els.pageUrl.textContent = `${location.origin}/remote`;
  els.stopBtn.addEventListener('click', userStop);
  els.retryBtn.addEventListener('click', () => { void retry(); });
  els.toggleCamera.addEventListener('click', () => { void toggleCamera(); });
  updateFacingUI();
  els.toggleCamera.hidden = true;
  els.retryBtn.hidden = true;
  els.stopBtn.hidden = true;
  setupWakeLock();

  if (!token) {
    failTerminal('error', '缺少参数', '缺少配对参数', '请重新扫描电脑端显示的二维码；不要手动修改链接。');
    return;
  }
  if (!window.isSecureContext) {
    failTerminal('error', '需要 HTTPS', '需要 HTTPS 安全连接', '请通过二维码中的 https:// 地址打开本页面；http:// 地址无法使用摄像头。');
    return;
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    failTerminal('error', '不支持摄像头', '当前浏览器不支持摄像头', '请使用 Android Chrome 或 iOS Safari 14.3 及以上，并通过二维码中的 https:// 地址打开。');
    return;
  }
  if (typeof RTCPeerConnection !== 'function') {
    failTerminal('error', '不支持 WebRTC', '当前浏览器不支持 WebRTC', '请升级浏览器后重试；Android Chrome 为主要支持浏览器。');
    return;
  }
  void startFlow();
}

init();
