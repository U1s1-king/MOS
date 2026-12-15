/**
 * MOS 手机无线摄像头（局域网）— PC 端客户端模块
 *
 * 职责：向本机服务申请一次性配对 token（含二维码 data URL）、连接 127.0.0.1:4173 的信令
 * WebSocket、作为 WebRTC answerer 接收手机端的视频轨道，并返回一个仅含视频轨道的真实
 * MediaStream。可直接交给现有的 video.srcObject / 轨道泵 / Worker 推理管线。
 *
 * 设计约束：
 * - 仅局域网 P2P：RTCPeerConnection({ iceServers: [] })，不使用 STUN / TURN / 云服务。
 * - PC 端不请求本机摄像头；本模块只负责手机视频。
 * - stop() / destroy() 是幂等的；用户主动停止不会触发 onError，等待中的 waitForStream 会以
 *   code='cancelled' 拒绝（调用方应 catch）。
 *
 * 状态（state）：
 *   idle          未配对 / 已停止
 *   waiting       配对已就绪，正在展示二维码等待手机扫码
 *   connecting    手机已加入，正在建立 WebRTC 连接（或正在重协商）
 *   connected     已收到手机视频轨道，MediaStream 可用
 *   disconnected  手机端断开 / 设备离开 / 连接中断（用户主动 stop 时为 idle）
 *   error         配对或连接失败（超时、配对过期、信令失败、ICE 失败等）
 *   closed        destroy() 之后
 *
 * 回调：
 *   onState(state, detail)  detail 可能包含 { reason, pairing, stream, error }
 *   onError(error, detail)  非用户主动停止的失败都会触发；error 为 RemoteCameraError（含 .code）
 *   onStream(stream)        首次/重新协商得到新的 MediaStream 时触发（手机切换摄像头走 replaceTrack
 *                           时轨道不变，不会触发）
 *
 * 快速接入（现有摄像头选择器加入 value=REMOTE_CAMERA_ID 的选项后）：
 *   import { REMOTE_CAMERA_ID, createRemoteCamera } from './remote-camera.js';
 *   const remote = createRemoteCamera({
 *     onState: (s) => renderRemoteState(s),      // waiting / connected / disconnected / error ...
 *     onError: (err) => showRemoteError(err.message),
 *   });
 *   async function startRemoteCamera() {
 *     const pairing = await remote.startPairing();  // { url, qrDataUrl, host, hosts, token, ... }
 *     showPairingDialog(pairing);                   // 展示 pairing.qrDataUrl、pairing.url 与 pairing.hints
 *     const stream = await remote.waitForStream(120000); // 仅视频轨道的 MediaStream
 *     video.srcObject = stream;
 *     await video.play();
 *     // 后续走现有 startCamera 的 track pump / Worker 推理流程
 *   }
 *   function stopRemoteCamera() {
 *     remote.stop();        // 关闭 WS/PeerConnection，停止返回的轨道；state -> idle
 *     video.srcObject = null;
 *   }
 *
 * 注意：本模块不修改 app 的全局 stream / 状态；由接入方在 waitForStream 成功后接管
 * video.srcObject 与现有管线，并在停止时调用 remote.stop() + 清理 video.srcObject。
 */

export const REMOTE_CAMERA_ID = '__remote__';
export const REMOTE_CAMERA_LABEL = '手机无线摄像头（局域网）';

/** 状态常量，供接入方做 UI 映射。 */
export const REMOTE_CAMERA_STATES = Object.freeze({
  IDLE: 'idle',
  WAITING: 'waiting',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
  ERROR: 'error',
  CLOSED: 'closed',
});

/** 带错误码的远程摄像头错误；code 见各方法说明。 */
export class RemoteCameraError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'RemoteCameraError';
    this.code = code;
    if (options.cause !== undefined) this.cause = options.cause;
    if (options.status !== undefined) this.status = options.status;
  }
}

const WS_OPEN = 1;
const DEFAULT_ORIGIN = 'http://127.0.0.1:4173';
const DEFAULT_READY_TIMEOUT_MS = 8000;
const DEFAULT_STREAM_TIMEOUT_MS = 120000;
const DEFAULT_ICE_DISCONNECT_GRACE_MS = 5000;

/**
 * 创建远程摄像头控制器。
 *
 * @param {object} [options]
 * @param {(state: string, detail?: object) => void} [options.onState]
 * @param {(error: RemoteCameraError, detail?: object) => void} [options.onError]
 * @param {(stream: MediaStream) => void} [options.onStream]
 * @param {string} [options.origin] 服务 origin，默认 location.origin（回退 http://127.0.0.1:4173）
 * @param {number} [options.readyTimeoutMs] 等待信令 WebSocket 就绪的超时，默认 8000
 * @param {number} [options.iceDisconnectGraceMs] ICE disconnected 宽限时间，默认 5000
 * @param {typeof fetch} [options.fetchImpl] 测试注入用
 * @param {typeof WebSocket} [options.WebSocketImpl] 测试注入用
 * @param {typeof RTCPeerConnection} [options.RTCPeerConnectionImpl] 测试注入用
 * @param {typeof MediaStream} [options.MediaStreamImpl] 测试注入用
 */
export function createRemoteCamera(options = {}) {
  const opts = options || {};
  const {
    onState,
    onError,
    onStream,
    origin,
    readyTimeoutMs = DEFAULT_READY_TIMEOUT_MS,
    iceDisconnectGraceMs = DEFAULT_ICE_DISCONNECT_GRACE_MS,
    fetchImpl,
    WebSocketImpl,
    RTCPeerConnectionImpl,
    MediaStreamImpl,
  } = opts;

  const baseOrigin = String(origin || (typeof location !== 'undefined' && location.origin) || DEFAULT_ORIGIN).replace(/\/+$/, '');
  const wsOrigin = baseOrigin.replace(/^http/i, (scheme) => (scheme.toLowerCase() === 'https' ? 'wss' : 'ws'));
  const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
  const WS = WebSocketImpl || (typeof WebSocket === 'function' ? WebSocket : null);
  const PeerConnection = RTCPeerConnectionImpl || (typeof RTCPeerConnection === 'function' ? RTCPeerConnection : null);
  const MS = MediaStreamImpl || (typeof MediaStream === 'function' ? MediaStream : null);

  let state = REMOTE_CAMERA_STATES.IDLE;
  let current = null; // 当前配对会话；同一时刻最多一个
  let destroyed = false;
  let generation = 0;

  /* ---------------- 回调与状态 ---------------- */

  function emitState(nextState, detail) {
    if (state === nextState) return;
    state = nextState;
    if (typeof onState === 'function') {
      try {
        onState(state, detail);
      } catch {
        // 接入方回调异常不能影响连接生命周期
      }
    }
  }

  function emitError(error, detail) {
    if (typeof onError !== 'function') return;
    try {
      onError(error, detail);
    } catch {
      // 同上
    }
  }

  function makeCancelledError(message = '配对已取消。') {
    return new RemoteCameraError('cancelled', message);
  }

  /* ---------------- 会话清理 ---------------- */

  function clearSessionTimers(session) {
    if (session.disconnectTimer) {
      clearTimeout(session.disconnectTimer);
      session.disconnectTimer = null;
    }
    if (session.readyTimer) {
      clearTimeout(session.readyTimer);
      session.readyTimer = null;
    }
  }

  function stopStreamTracks(stream) {
    if (!stream) return;
    try {
      stream.getTracks().forEach((track) => {
        try { track.stop(); } catch {}
      });
    } catch {}
  }

  function detachPc(connection) {
    if (!connection) return;
    try {
      connection.onicecandidate = null;
      connection.ontrack = null;
      connection.onconnectionstatechange = null;
      connection.oniceconnectionstatechange = null;
    } catch {}
  }

  function detachSocket(socket) {
    if (!socket) return;
    try {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
    } catch {}
  }

  function settleWaiters(session, error, stream) {
    for (const waiter of [...session.waiters]) {
      session.waiters.delete(waiter);
      if (waiter.timer) {
        clearTimeout(waiter.timer);
        waiter.timer = null;
      }
      if (waiter.settled) continue;
      waiter.settled = true;
      if (error) waiter.reject(error);
      else waiter.resolve(stream);
    }
  }

  /**
   * 结束一个会话：清理定时器 / WS / PeerConnection / 轨道 / 等待者，并按需发出状态与错误。
   * 幂等；只有仍指向该会话的 current 才会被清空。
   */
  function finishSession(session, config = {}) {
    if (!session || session.closed) return;
    const {
      nextState = null,
      detail = undefined,
      error = null,
      stopTracks = true,
      silent = false,
    } = config;

    session.closed = true;
    if (current === session) current = null;
    clearSessionTimers(session);

    // 先让尚未就绪的 startPairing 结束（若在等待信令 ready）
    if (session.readyReject) {
      try {
        session.readyReject(error || makeCancelledError());
      } catch {}
      session.readyReject = null;
      session.readyResolve = null;
    }

    const socket = session.ws;
    session.ws = null;
    if (socket) {
      detachSocket(socket);
      try {
        if (socket.readyState === WS_OPEN) socket.close(1000, 'bye');
        else if (socket.readyState === 0) socket.close();
      } catch {}
    }

    const connection = session.pc;
    session.pc = null;
    if (connection) {
      detachPc(connection);
      try { connection.close(); } catch {}
    }

    if (stopTracks) {
      stopStreamTracks(session.stream);
      session.stream = null;
      session.connected = false;
    }

    if (nextState) emitState(nextState, detail);
    settleWaiters(session, error || makeCancelledError());
    if (error && !silent) emitError(error, detail);
  }

  /* ---------------- 信令收发 ---------------- */

  function sendSignal(session, payload) {
    const socket = session && session.ws;
    if (!socket || socket.readyState !== WS_OPEN) return false;
    try {
      socket.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function normalizePairing(data) {
    const hosts = Array.isArray(data.hosts) && data.hosts.length ? data.hosts.map(String) : [String(data.host || '')].filter(Boolean);
    const host = String(data.host || hosts[0] || '');
    const urls = Array.isArray(data.urls) && data.urls.length
      ? data.urls
      : hosts.map((item) => ({ host: item, url: String(data.url || '') }));
    return {
      url: String(data.url || ''),
      qrDataUrl: typeof data.qrDataUrl === 'string' ? data.qrDataUrl : '',
      host,
      hosts,
      token: String(data.token || ''),
      urls,
      expiresAt: Number(data.expiresAt) || 0,
      ttlMs: Number(data.ttlMs) || 0,
      httpsPort: Number(data.httpsPort) || 0,
      hints: data.hints && typeof data.hints === 'object' ? data.hints : {},
    };
  }

  async function fetchQrFallback(url) {
    if (!doFetch || !url) return '';
    try {
      const res = await doFetch(`${baseOrigin}/remote-qr?url=${encodeURIComponent(url)}&format=json`, { cache: 'no-store' });
      if (!res.ok) return '';
      const data = await res.json();
      return typeof data.dataUrl === 'string' ? data.dataUrl : (typeof data.qrDataUrl === 'string' ? data.qrDataUrl : '');
    } catch {
      return '';
    }
  }

  /* ---------------- WebRTC（PC = answerer） ---------------- */

  function clearDisconnectTimer(session) {
    if (session.disconnectTimer) {
      clearTimeout(session.disconnectTimer);
      session.disconnectTimer = null;
    }
  }

  function failSession(session, error, nextState = 'error') {
    if (current !== session || session.closed) return;
    finishSession(session, {
      nextState,
      detail: { reason: error.code, error },
      error,
      stopTracks: true,
    });
  }

  function handlePcConnectionState(session, next) {
    if (current !== session || session.closed) return;
    if (next === 'connected' || next === 'completed') {
      clearDisconnectTimer(session);
      return;
    }
    if (next === 'failed' || next === 'disconnected') {
      if (session.disconnectTimer) return;
      // failed 也留一小段宽限期：手机端切换摄像头的回退路径会重建 PeerConnection 并重发 offer，
      // 新 offer 到达时会清掉本定时器；期间若恢复 connected 也会取消。
      const grace = next === 'failed' ? Math.min(1200, Math.max(0, iceDisconnectGraceMs)) : Math.max(0, iceDisconnectGraceMs);
      session.disconnectTimer = setTimeout(() => {
        session.disconnectTimer = null;
        if (current !== session || session.closed || !session.pc) return;
        const now = session.pc.connectionState || session.pc.iceConnectionState;
        if (now === 'disconnected' || now === 'failed') {
          const failed = now === 'failed';
          const error = new RemoteCameraError(
            failed ? 'ice_failed' : 'ice_disconnected',
            failed
              ? '与手机的 WebRTC 连接失败。请确认手机与电脑连接同一个 Wi-Fi（路由器未开启 AP 隔离），然后重新开始配对。'
              : '与手机的连接已中断。请确认手机与电脑仍在同一 Wi-Fi，然后重新开始配对。',
          );
          failSession(session, error, session.connected ? 'disconnected' : 'error');
        }
      }, grace);
      if (session.disconnectTimer && typeof session.disconnectTimer.unref === 'function') session.disconnectTimer.unref();
    }
  }

  async function handleOffer(session, msg) {
    if (current !== session || session.closed) return;
    if (typeof msg.sdp !== 'string' || !msg.sdp) return;
    if (!PeerConnection) {
      failSession(session, new RemoteCameraError('webrtc_unavailable', '当前浏览器不支持 WebRTC，无法接收手机画面。'));
      return;
    }

    // 正常只协商一次；手机切换摄像头不支持 replaceTrack 时会重新发 offer，这里重建 PeerConnection。
    const oldPc = session.pc;
    const hadStream = session.connected;
    clearDisconnectTimer(session);
    session.pc = null;
    session.stream = null;
    session.connected = false;
    session.pendingCandidates = [];
    session.remoteSet = false;
    if (oldPc) {
      detachPc(oldPc);
      try { oldPc.close(); } catch {}
    }
    if (hadStream) emitState(REMOTE_CAMERA_STATES.CONNECTING, { reason: 'renegotiating', pairing: session.pairing });

    let connection;
    try {
      // 局域网 P2P：不配置任何 STUN / TURN
      connection = new PeerConnection({ iceServers: [] });
    } catch (err) {
      failSession(session, new RemoteCameraError('webrtc_unavailable', '无法创建 WebRTC 连接：' + ((err && err.message) || '未知错误'), { cause: err }));
      return;
    }
    session.pc = connection;

    connection.onicecandidate = (event) => {
      if (session.pc !== connection || current !== session || session.closed) return;
      if (event.candidate) {
        let candidate = null;
        try { candidate = event.candidate.toJSON ? event.candidate.toJSON() : event.candidate; } catch { candidate = null; }
        sendSignal(session, { type: 'ice', candidate });
      } else {
        sendSignal(session, { type: 'ice', candidate: null });
      }
    };

    connection.ontrack = (event) => {
      if (session.pc !== connection || current !== session || session.closed) return;
      const track = event && event.track;
      if (!track || track.kind !== 'video' || track.readyState === 'ended') return;
      // 始终构造仅含视频轨道的 MediaStream，保证现有背景轨道泵 / Worker 推理可直接使用
      let stream = null;
      try {
        if (MS) stream = new MS([track]);
        else if (event.streams && event.streams[0]) stream = event.streams[0];
      } catch {
        stream = null;
      }
      if (!stream) return;
      clearDisconnectTimer(session);
      session.stream = stream;
      session.connected = true;
      settleWaiters(session, null, stream);
      emitState(REMOTE_CAMERA_STATES.CONNECTED, { reason: 'track', stream, pairing: session.pairing });
      if (typeof onStream === 'function') {
        try { onStream(stream); } catch {}
      }
    };

    connection.onconnectionstatechange = () => {
      if (session.pc !== connection) return;
      handlePcConnectionState(session, connection.connectionState);
    };
    connection.oniceconnectionstatechange = () => {
      if (session.pc !== connection) return;
      if (!connection.connectionState) handlePcConnectionState(session, connection.iceConnectionState);
    };

    (async () => {
      try {
        await connection.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        if (session.pc !== connection || current !== session || session.closed) return;
        session.remoteSet = true;
        for (const candidate of session.pendingCandidates.splice(0)) {
          try { await connection.addIceCandidate(candidate); } catch {}
        }
        if (session.pc !== connection || current !== session || session.closed) return;
        const answer = await connection.createAnswer();
        if (session.pc !== connection || current !== session || session.closed) return;
        await connection.setLocalDescription(answer);
        if (session.pc !== connection || current !== session || session.closed) return;
        const sdp = connection.localDescription && connection.localDescription.sdp;
        if (!sdp) throw new Error('本地 SDP 为空');
        sendSignal(session, { type: 'answer', sdp });
      } catch (err) {
        if (session.pc !== connection || current !== session || session.closed) return;
        failSession(
          session,
          new RemoteCameraError('webrtc_offer_failed', '处理手机端的连接请求失败：' + ((err && err.message) || '未知错误'), { cause: err }),
        );
      }
    })();
  }

  async function handleRemoteIce(session, msg) {
    const connection = session.pc;
    if (!connection || current !== session || session.closed) return;
    const candidate = msg.candidate ?? null;
    if (candidate === null) {
      if (session.remoteSet) {
        try { await connection.addIceCandidate(null); } catch {}
      }
      return;
    }
    if (!session.remoteSet) {
      if (session.pendingCandidates.length < 128) session.pendingCandidates.push(candidate);
      return;
    }
    try { await connection.addIceCandidate(candidate); } catch {}
  }

  /* ---------------- 会话事件 ---------------- */

  function handlePeerLeft(session, reason) {
    if (current !== session || session.closed) return;
    const error = new RemoteCameraError('phone_disconnected', '手机端已断开或取消配对，请重新开始配对。');
    finishSession(session, {
      nextState: REMOTE_CAMERA_STATES.DISCONNECTED,
      detail: { reason: reason || 'phone-left', error, pairing: session.pairing },
      error,
      stopTracks: true,
    });
  }

  function handleExpired(session) {
    if (current !== session || session.closed) return;
    const error = new RemoteCameraError('pairing_expired', '配对已过期，请重新开始配对。');
    finishSession(session, {
      nextState: REMOTE_CAMERA_STATES.ERROR,
      detail: { reason: 'expired', error, pairing: session.pairing },
      error,
      stopTracks: true,
    });
  }

  function handleServerFailure(session, msg) {
    if (current !== session || session.closed) return;
    const code = String(msg.code || 'signaling_error');
    const message = String(msg.message || '配对失败，请重新开始配对。');
    const error = new RemoteCameraError(code, message);
    if (!session.ready) {
      // startPairing() 还在等待 ready：由它统一收尾并抛出该错误
      if (session.readyReject) session.readyReject(error);
      return;
    }
    finishSession(session, {
      nextState: REMOTE_CAMERA_STATES.ERROR,
      detail: { reason: code, error, pairing: session.pairing },
      error,
      stopTracks: true,
    });
  }

  function handleSocketClose(session, event) {
    if (current !== session || session.closed) return;
    if (!session.ready) {
      const error = new RemoteCameraError('signaling_closed', `与配对服务的信令连接已关闭（code ${(event && event.code) || 1006}），请重试。`);
      if (session.readyReject) session.readyReject(error);
      return;
    }
    if (session.connected) {
      const error = new RemoteCameraError('connection_lost', '与配对服务的连接已断开，请重新开始配对。');
      finishSession(session, {
        nextState: REMOTE_CAMERA_STATES.DISCONNECTED,
        detail: { reason: 'signaling-closed', error, pairing: session.pairing },
        error,
        stopTracks: true,
      });
      return;
    }
    const error = new RemoteCameraError('signaling_closed', '与配对服务的连接已断开，请重新开始配对。');
    finishSession(session, {
      nextState: REMOTE_CAMERA_STATES.ERROR,
      detail: { reason: 'signaling-closed', error, pairing: session.pairing },
      error,
      stopTracks: true,
    });
  }

  function handlePcMessage(session, event) {
    if (current !== session || session.closed) return;
    if (typeof event.data !== 'string') return;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'ready': {
        if (msg.role !== 'pc') return;
        session.ready = true;
        if (session.readyResolve) session.readyResolve();
        return;
      }
      case 'phone-joined': {
        if (session.connected) return;
        emitState(REMOTE_CAMERA_STATES.CONNECTING, { reason: 'phone-joined', pairing: session.pairing });
        return;
      }
      case 'offer': {
        void handleOffer(session, msg);
        return;
      }
      case 'answer': {
        // PC 是 answerer，正常不会收到 answer
        return;
      }
      case 'ice': {
        void handleRemoteIce(session, msg);
        return;
      }
      case 'phone-left': {
        handlePeerLeft(session, 'phone-left');
        return;
      }
      case 'bye': {
        if (msg.reason === 'server_shutdown') {
          const error = new RemoteCameraError('server_shutdown', '本机配对服务已停止，请重新开始配对。');
          finishSession(session, {
            nextState: REMOTE_CAMERA_STATES.ERROR,
            detail: { reason: 'server-shutdown', error, pairing: session.pairing },
            error,
            stopTracks: true,
          });
          return;
        }
        handlePeerLeft(session, msg.reason || 'bye');
        return;
      }
      case 'expired': {
        handleExpired(session);
        return;
      }
      case 'error': {
        handleServerFailure(session, msg);
        return;
      }
      default:
        return;
    }
  }

  /* ---------------- 公开 API ---------------- */

  /**
   * 开始配对：向本机服务申请一次性 token + 二维码，并连接 PC 侧信令 WebSocket。
   * 成功后 state 变为 'waiting'，返回配对信息供展示（二维码 / 链接）。
   * 若已有会话会先被静默清理（原 waitForStream 以 'cancelled' 拒绝）。
   *
   * @returns {Promise<{url: string, qrDataUrl: string, host: string, hosts: string[], token: string,
   *   urls: Array<{host: string, url: string}>, expiresAt: number, ttlMs: number, httpsPort: number,
   *   hints: object}>}
   */
  async function startPairing() {
    if (destroyed) throw new RemoteCameraError('destroyed', '远程摄像头已销毁，请重新创建实例。');
    if (!doFetch) throw new RemoteCameraError('unsupported', '当前环境不支持 fetch，无法开始配对。');
    if (!WS) throw new RemoteCameraError('unsupported', '当前环境不支持 WebSocket，无法开始配对。');
    if (!PeerConnection) throw new RemoteCameraError('webrtc_unavailable', '当前浏览器不支持 WebRTC，无法接收手机画面。');

    const myGeneration = ++generation;

    // 已有一个会话（等待中 / 已连接）：静默结束，避免残留 WS 与轨道
    if (current) {
      finishSession(current, {
        nextState: null,
        error: makeCancelledError('已开始新的配对，原配对已取消。'),
        stopTracks: true,
        silent: true,
      });
    }

    let payload;
    try {
      const res = await doFetch(`${baseOrigin}/remote-pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: '{}',
        cache: 'no-store',
      });
      let data = null;
      try { data = await res.json(); } catch {}
      if (!res.ok || !data || !data.token || !data.url) {
        const message = (data && (data.message || data.reason)) || `配对服务暂不可用（HTTP ${res.status}）。`;
        const code = data && data.error === 'remote_unavailable' ? 'remote_unavailable' : 'pair_failed';
        throw new RemoteCameraError(code, message, { status: res.status });
      }
      payload = data;
    } catch (err) {
      if (err instanceof RemoteCameraError) {
        if (destroyed || generation !== myGeneration) throw makeCancelledError();
        emitState(REMOTE_CAMERA_STATES.ERROR, { reason: err.code, error: err });
        emitError(err);
        throw err;
      }
      if (destroyed || generation !== myGeneration) throw makeCancelledError();
      const wrapped = new RemoteCameraError(
        'server_unreachable',
        `无法连接本机服务（${baseOrigin}）。请确认 MOS 服务已启动（npm start）后重试。`,
        { cause: err },
      );
      emitState(REMOTE_CAMERA_STATES.ERROR, { reason: wrapped.code, error: wrapped });
      emitError(wrapped);
      throw wrapped;
    }

    if (destroyed || generation !== myGeneration) throw makeCancelledError();

    const pairing = normalizePairing(payload);
    if (!pairing.qrDataUrl) pairing.qrDataUrl = await fetchQrFallback(pairing.url);
    if (destroyed || generation !== myGeneration) throw makeCancelledError();

    const session = {
      token: pairing.token,
      pairing,
      ws: null,
      pc: null,
      stream: null,
      ready: false,
      connected: false,
      closed: false,
      waiters: new Set(),
      pendingCandidates: [],
      remoteSet: false,
      disconnectTimer: null,
      readyTimer: null,
      readyResolve: null,
      readyReject: null,
    };
    current = session;

    const wsUrl = `${wsOrigin}/remote-ws?role=pc&t=${encodeURIComponent(pairing.token)}`;
    const readyPromise = new Promise((resolve, reject) => {
      let settled = false;
      session.readyTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new RemoteCameraError('signaling_timeout', '连接本机配对信令超时，请确认 MOS 服务正在运行后重试。'));
      }, Math.max(1, readyTimeoutMs));
      session.readyResolve = () => {
        if (settled) return;
        settled = true;
        if (session.readyTimer) {
          clearTimeout(session.readyTimer);
          session.readyTimer = null;
        }
        resolve();
      };
      session.readyReject = (err) => {
        if (settled) return;
        settled = true;
        if (session.readyTimer) {
          clearTimeout(session.readyTimer);
          session.readyTimer = null;
        }
        reject(err);
      };
    });

    let socket;
    try {
      socket = new WS(wsUrl);
    } catch (err) {
      session.readyReject(new RemoteCameraError('signaling_failed', '无法连接本机配对信令服务。', { cause: err }));
      socket = null;
    }
    if (socket) {
      session.ws = socket;
      socket.onopen = () => {
        // 等待服务端 ready 帧；若 token 无效会收到 error 帧
      };
      socket.onmessage = (event) => handlePcMessage(session, event);
      socket.onerror = () => {
        // onclose 会随后触发并统一处理
      };
      socket.onclose = (event) => handleSocketClose(session, event);
    }

    try {
      await readyPromise;
    } catch (err) {
      if (err && err.code === 'cancelled') throw err;
      if (current === session && !session.closed) {
        finishSession(session, {
          nextState: REMOTE_CAMERA_STATES.ERROR,
          detail: { reason: err && err.code, error: err, pairing },
          error: err,
          stopTracks: true,
          silent: false,
        });
      }
      throw err;
    }

    if (destroyed || generation !== myGeneration || session.closed || current !== session) {
      throw makeCancelledError('配对已取消。');
    }
    session.ready = true;
    emitState(REMOTE_CAMERA_STATES.WAITING, { pairing });
    return pairing;
  }

  /**
   * 等待手机视频轨道到达。若已经到达则立即返回同一个 MediaStream。
   * 返回的 MediaStream 仅包含视频轨道（手机端 audio:false），轨道由本模块创建并在 stop()/断开时停止。
   *
   * @param {number} [timeoutMs=120000] 超时时间；超时会结束本次配对、state -> 'error'、onError(code='timeout')，
   *   并以 RemoteCameraError(code='timeout') 拒绝。
   * @returns {Promise<MediaStream>}
   */
  function waitForStream(timeoutMs = DEFAULT_STREAM_TIMEOUT_MS) {
    if (destroyed) return Promise.reject(new RemoteCameraError('destroyed', '远程摄像头已销毁，请重新创建实例。'));
    const session = current;
    if (!session || session.closed) {
      return Promise.reject(new RemoteCameraError('not_pairing', '尚未开始配对，请先调用 startPairing()。'));
    }
    if (session.stream && session.connected) {
      const tracks = typeof session.stream.getVideoTracks === 'function' ? session.stream.getVideoTracks() : [];
      if (!tracks.length || tracks.some((track) => track.readyState === 'live')) return Promise.resolve(session.stream);
    }
    const ms = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_STREAM_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, timer: null, settled: false };
      waiter.timer = setTimeout(() => {
        if (waiter.settled) return;
        waiter.settled = true;
        session.waiters.delete(waiter);
        const error = new RemoteCameraError(
          'timeout',
          `等待手机摄像头连接超时（${Math.max(1, Math.round(ms / 1000))} 秒）。请确认手机与电脑连接同一 Wi-Fi，然后重新开始配对。`,
        );
        if (current === session && !session.closed) {
          finishSession(session, {
            nextState: REMOTE_CAMERA_STATES.ERROR,
            detail: { reason: 'timeout', error, pairing: session.pairing },
            error,
            stopTracks: true,
          });
        }
        reject(error);
      }, ms);
      if (waiter.timer && typeof waiter.timer.unref === 'function') waiter.timer.unref();
      session.waiters.add(waiter);
    });
  }

  /**
   * 停止当前配对/连接（用户主动取消）。关闭 WS 与 PeerConnection，停止已返回的轨道，
   * state -> 'idle'；等待中的 waitForStream 以 code='cancelled' 拒绝；不触发 onError。
   * 幂等；可在任意状态调用。
   */
  function stop() {
    if (destroyed) return;
    generation += 1;
    const session = current;
    if (session) {
      if (session.ws && session.ws.readyState === WS_OPEN) {
        try { session.ws.send(JSON.stringify({ type: 'bye', reason: 'pc-stop' })); } catch {}
      }
      finishSession(session, {
        nextState: REMOTE_CAMERA_STATES.IDLE,
        detail: { reason: 'user-stop' },
        error: makeCancelledError('配对已取消。'),
        stopTracks: true,
        silent: true,
      });
      return;
    }
    if (state !== REMOTE_CAMERA_STATES.IDLE && state !== REMOTE_CAMERA_STATES.CLOSED) {
      emitState(REMOTE_CAMERA_STATES.IDLE, { reason: 'user-stop' });
    }
  }

  /**
   * 销毁实例：停止配对/连接并释放资源，state -> 'closed'；之后不可再使用。
   * 幂等；不触发 onError。
   */
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    generation += 1;
    const session = current;
    if (session) {
      finishSession(session, {
        nextState: REMOTE_CAMERA_STATES.CLOSED,
        detail: { reason: 'destroyed' },
        error: makeCancelledError('远程摄像头已销毁。'),
        stopTracks: true,
        silent: true,
      });
      return;
    }
    if (state !== REMOTE_CAMERA_STATES.CLOSED) emitState(REMOTE_CAMERA_STATES.CLOSED, { reason: 'destroyed' });
  }

  return {
    get state() { return state; },
    get pairing() { return current ? current.pairing : null; },
    startPairing,
    waitForStream,
    stop,
    destroy,
  };
}

export default createRemoteCamera;
