// 系统唤醒手势：一只手掌心张开（类似“停 / 等一下”），另一只手指尖朝下点向掌心。
// 识别为“张掌 + 食指下指靠近掌心”的双手姿态；用于把当前预设切到“系统”并进入系统级指向。
// 纯函数，便于单元测试；实际稳定性 / 防重复触发由 main.js 的驻留与冷却逻辑负责。

export const WAKE_GESTURE = Object.freeze({
  // 姿态需要稳定保持的时长；太短容易在切换动作中误触
  holdMs: 320,
  // 手势消失多久后重新允许触发（按住不重复触发；移开后再次使用可再次切换）
  releaseMs: 240,
  // 食指指尖离张开手掌心的归一化距离上限（相机画面坐标）
  nearPalmMax: 0.26,
  // 食指指尖几乎贴住掌心时，即使方向判据边缘模糊也接受
  nearPalmDeep: 0.04,
  // 指尖比 PIP 更靠下多少，才认为“向下指”
  downDelta: 0.008,
});

function palmCenter(hand) {
  const lm = hand && hand.landmarks;
  if (lm && lm[9]) return lm[9];
  if (lm && lm[0] && lm[5]) {
    return { x: (lm[0].x + lm[5].x) / 2, y: (lm[0].y + lm[5].y) / 2 };
  }
  return hand && hand.palm ? hand.palm : null;
}

export function isOpenPalmHand(hand) {
  if (!hand) return false;
  const fs = hand.fingerStates || {};
  const fingersOpen = !!(fs.index && fs.middle && fs.ring && fs.pinky);
  const labeled = hand.gesture === 'Open_Palm' && (Number(hand.gestureScore) || 1) >= 0.55;
  return fingersOpen || labeled;
}

export function isIndexDownHand(hand, palmHand) {
  if (!hand || !hand.fingerStates) return false;
  const fs = hand.fingerStates;
  // 只伸食指，其余三指收起（拇指可以贴住或张开）
  if (!fs.index || fs.middle || fs.ring || fs.pinky) return false;
  const lm = hand.landmarks;
  const target = palmCenter(palmHand);
  if (!lm || !target) return false;
  const tip = lm[8];
  const pip = lm[6] || lm[5];
  if (!tip || !pip) return false;
  const dist = Math.hypot(tip.x - target.x, tip.y - target.y);
  // 朝下：画面坐标 y 向下增大，指尖应低于 PIP 关节
  const pointingDown = tip.y > pip.y + WAKE_GESTURE.downDelta;
  return dist <= WAKE_GESTURE.nearPalmMax && (pointingDown || dist <= WAKE_GESTURE.nearPalmDeep);
}

// hands: [{ key, gesture, gestureScore, landmarks, fingerStates }]
// 返回 { key, openKey, pointKey } 或 null。左右手任意组合均可。
export function detectSystemWakeGesture(hands) {
  const list = (hands || []).filter(Boolean);
  if (list.length < 2) return null;
  for (let i = 0; i < list.length; i++) {
    const open = list[i];
    if (!isOpenPalmHand(open)) continue;
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      const point = list[j];
      if (isIndexDownHand(point, open)) {
        return { key: String(open.key || 'open') + '+' + String(point.key || 'point'), openKey: String(open.key || ''), pointKey: String(point.key || '') };
      }
    }
  }
  return null;
}
