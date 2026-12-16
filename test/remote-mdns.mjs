import assert from 'node:assert/strict';
import WebSocket from 'ws';

// 局域网摄像头连接修复回归：
// 真实手机 / 浏览器常把 WebRTC host 候选地址隐藏成 mDNS（xxx.local），跨设备常解析失败，
// 表现为“扫码成功但一直连不上”。服务端在信令中继时把 `.local` 候选重写为真实局域网 IP：
// - 手机 → 电脑：手机 WS 连接的对端局域网 IP；
// - 电脑 → 手机：电脑同网段局域网 IP。
// 本测试用“连接本机局域网 IP”的 WSS 客户端模拟真实手机（remoteAddress 为局域网 IP），验证 SDP 与 ICE 候选都被重写。
// 回环 / 自动化常规测试（remote-camera.mjs）不触发重写，保持原行为。

const BASE = process.env.MOS_BASE || 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const info = await (await fetch(`${BASE}/remote-info`)).json();
const host = (info.hosts || []).find((h) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h));
if (!host || !info.available) {
  console.log(JSON.stringify({ skipped: true, reason: !host ? 'no LAN IPv4' : (info.reason || 'remote unavailable'), hosts: info.hosts || [] }, null, 1));
  process.exit(0);
}
const port = info.httpsPort || 4174;

function connect(role, token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://${host}:${port}/remote-ws?role=${role}&t=${encodeURIComponent(token)}`, { rejectUnauthorized: false });
    const inbox = [];
    const waiters = [];
    let ready = false;
    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (msg.type === 'ready') { ready = true; resolve(api); }
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) { const w = waiters.splice(idx, 1)[0]; clearTimeout(w.timer); w.resolve(msg); }
      else inbox.push(msg);
    });
    ws.on('error', (err) => reject(err));
    const api = {
      ws,
      inbox,
      get ready() { return ready; },
      send: (msg) => ws.send(JSON.stringify(msg)),
      waitFor(pred, timeout = 4000) {
        const hit = inbox.findIndex(pred);
        if (hit >= 0) return Promise.resolve(inbox.splice(hit, 1)[0]);
        return new Promise((resolve, reject) => {
          const w = { pred, resolve, timer: 0 };
          w.timer = setTimeout(() => {
            const i = waiters.indexOf(w);
            if (i >= 0) waiters.splice(i, 1);
            reject(new Error('timeout waiting for message; inbox=' + JSON.stringify(inbox.slice(-4))));
          }, timeout);
          waiters.push(w);
        });
      },
      close: () => { try { ws.close(); } catch {} },
    };
  });
}

const pair = await (await fetch(`${BASE}/remote-pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
assert.ok(pair.token, '应创建配对 token');
assert.ok((pair.hosts || []).includes(host), '配对地址应包含局域网 IP');

const pc = await connect('pc', pair.token);
const phone = await connect('phone', pair.token);
assert.equal(pc.ready, true);
assert.equal(phone.ready, true);
await pc.waitFor((m) => m.type === 'phone-joined', 3000).catch(() => null);

const offer = [
  'v=0',
  'o=- 1 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'm=video 9 UDP/TLS/RTP/SAVPF 96',
  'c=IN IP4 0.0.0.0',
  'a=mid:0',
  'a=candidate:1 1 udp 2122260223 phone-abc.local 50000 typ host generation 0',
  'a=candidate:2 1 udp 2122260224 192.168.77.88 50001 typ host generation 0',
  'a=end-of-candidates',
  '',
].join('\r\n');
phone.send({ type: 'offer', sdp: offer });
const offerAtPc = await pc.waitFor((m) => m.type === 'offer');
assert.ok(offerAtPc.sdp.includes(`${host} 50000 typ host`), `手机 mDNS SDP 候选应重写为手机局域网 IP ${host}：${offerAtPc.sdp}`);
assert.ok(!/phone-abc\.local/.test(offerAtPc.sdp), '手机 mDNS 候选不应原样转发');
assert.ok(offerAtPc.sdp.includes('192.168.77.88 50001 typ host'), '非 mDNS 候选应保持不变');

// 手机 ICE：mDNS → 手机局域网 IP；非 mDNS / null 保持
phone.send({ type: 'ice', candidate: { candidate: 'candidate:3 1 udp 2122260223 phone-ice.local 50002 typ host', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null } });
const iceAtPc = await pc.waitFor((m) => m.type === 'ice' && m.candidate && m.candidate.candidate.includes('50002'));
assert.ok(iceAtPc.candidate.candidate.includes(`${host} 50002 typ host`), `手机 mDNS ICE 候选应重写：${JSON.stringify(iceAtPc.candidate)}`);
assert.ok(!/\.local/.test(iceAtPc.candidate.candidate));
phone.send({ type: 'ice', candidate: { candidate: 'candidate:4 1 udp 2122260223 192.168.77.88 50003 typ host', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null } });
const icePlain = await pc.waitFor((m) => m.type === 'ice' && m.candidate && m.candidate.candidate.includes('50003'));
assert.ok(icePlain.candidate.candidate.includes('192.168.77.88 50003 typ host'), '非 mDNS 候选不应被改写');
phone.send({ type: 'ice', candidate: null });
await pc.waitFor((m) => m.type === 'ice' && m.candidate === null);

// 电脑 → 手机：answer SDP / ICE 的 mDNS 候选重写为电脑局域网 IP（host 或同网段其他 LAN 地址）
const pcLanPattern = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/;
const answer = [
  'v=0',
  'o=- 3 4 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'm=video 9 UDP/TLS/RTP/SAVPF 96',
  'c=IN IP4 0.0.0.0',
  'a=mid:0',
  'a=candidate:9 1 udp 2122260223 pc-answer.local 50010 typ host generation 0',
  'a=end-of-candidates',
  '',
].join('\r\n');
pc.send({ type: 'answer', sdp: answer });
const answerAtPhone = await phone.waitFor((m) => m.type === 'answer');
assert.ok(!/pc-answer\.local/.test(answerAtPhone.sdp), '电脑 answer 的 mDNS 候选不应原样发给手机');
const ansMatch = answerAtPhone.sdp.match(/a=candidate:9 1 udp 2122260223 (\S+) 50010 typ host/);
assert.ok(ansMatch && pcLanPattern.test(ansMatch[1]), `电脑 answer 候选应重写为局域网 IP：${answerAtPhone.sdp}`);
pc.send({ type: 'ice', candidate: { candidate: 'candidate:10 1 udp 2122260223 pc-ice.local 50011 typ host', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null } });
const pcIceAtPhone = await phone.waitFor((m) => m.type === 'ice' && m.candidate && m.candidate.candidate.includes('50011'));
assert.ok(!/\.local/.test(pcIceAtPhone.candidate.candidate), '电脑 mDNS ICE 候选不应原样发给手机');
assert.ok(pcLanPattern.test(pcIceAtPhone.candidate.candidate), `电脑 ICE 候选应重写为局域网 IP：${JSON.stringify(pcIceAtPhone.candidate)}`);

console.log(JSON.stringify({
  host,
  offer: { rewritten: offerAtPc.sdp.split('\r\n').filter((l) => l.startsWith('a=candidate')).slice(0, 2) },
  iceAtPc: iceAtPc.candidate.candidate,
  answerAtPhone: { rewritten: answerAtPhone.sdp.includes('50010'), candidate: ansMatch ? ansMatch[0] : '' },
  pcIceAtPhone: pcIceAtPhone.candidate.candidate,
}, null, 1));

phone.close();
pc.close();
await sleep(150);
