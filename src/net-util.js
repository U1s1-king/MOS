// 小型网络辅助函数（Node 侧共用）。
export function normalizeRemoteAddress(addr) {
  return String(addr || '').replace(/^::ffff:/i, '').trim();
}
