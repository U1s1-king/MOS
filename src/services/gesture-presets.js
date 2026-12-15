// 预设手势注册表（接口层）
// 每个预设决定「手势 -> 动作」的映射；底部功能页 / 捕捉模式不变，
// 只改变手势控制语义，便于在翻页、标签页、程序切换之间快速切换。
export const GESTURE_PRESET_ORDER = ['mouse', 'standard', 'hands', 'pageOnly', 'pointer', 'off'];

export const GESTURE_PRESETS = {
  standard: {
    id: 'standard',
    label: '标准',
    title: '方向翻页',
    legend: '1 指 / 手掌左右摆 -> 翻页；2 指 -> 浏览器标签页；3 指 -> 切换程序；头部左右扭翻页需打开右侧“头部翻页”开关（默认关闭）。',
  },
  hands: {
    id: 'hands',
    label: '左右手',
    title: '左右手分工',
    legend: '左手 = 上一（1 指 / 手掌翻页，2 指标签，3 指程序）；右手 = 下一；头部翻页需打开“头部翻页”开关。',
  },
  pageOnly: {
    id: 'pageOnly',
    label: '仅翻页',
    title: '仅翻页',
    legend: '1 指 / 手掌按方向翻页；2 指 / 3 指不触发，避免误切标签或程序；头部翻页需打开“头部翻页”开关。',
  },
  pointer: {
    id: 'pointer',
    label: '指向',
    title: '指向（本应用内）',
    legend: '两只手都能指向（最多两个独立光标）；指向按钮停留约 0.8 秒或捏合（拇指+食指）点击；仅在本应用窗口内有效，要控制电脑 / 后台程序请切到“鼠标”。',
  },
  mouse: {
    id: 'mouse',
    label: '鼠标',
    title: '空气鼠标（全电脑）',
    legend: '默认空气鼠标：食指尖驱动系统鼠标（映射到主屏幕），左右手都能指向并接管；捏合=单击、捏住移动=拖动、快速两次=双击（其余手指别完全握成拳，也可改用握拳）；窗口最小化 / 被遮挡时仍可控制前台；需要本地桥；滑动与头部翻页暂停。',
  },
  off: {
    id: 'off',
    label: '关闭',
    title: '关闭手势',
    legend: '关闭手势动作，只保留检测与 VRM / Live2D 模型驱动。',
  },
};
