// 功能服务描述表（接口层）：UI、主控、Worker 生命周期都从这里读取元数据。
// 每个捕捉模式对应一个独立 Worker 服务；切换时由 VisionService.unload() 释放旧模型。
export const FEATURE_ORDER = ['hand', 'face', 'fusion'];

export const FEATURE_SERVICES = {
  hand: {
    id: 'hand',
    label: '手势',
    capture: '手势捕捉',
    workerFeature: 'hands',
    hint: '手势 / 食指尖 / 手掌翻页，驱动空气鼠标与手势点击',
  },
  face: {
    id: 'face',
    label: '面部',
    capture: '面部捕捉',
    workerFeature: 'face',
    hint: '表情与头部姿态，驱动 Live2D 与头部翻页开关',
  },
  fusion: {
    id: 'fusion',
    label: '手势+面部',
    capture: '手势 + 面部',
    workerFeature: 'hands+face',
    hint: '同时加载手势与面部两个模型，可边用面部驱动 Live2D 边用手指翻页',
  },
};

// 未开启摄像头 / 已停止捕捉时的内部状态，不在模式按钮中显示
export const IDLE_MODE = 'idle';

export function featureMeta(id) {
  return FEATURE_SERVICES[id] || { id: IDLE_MODE, label: '未开启', capture: '未开启捕捉', workerFeature: '', hint: '在右侧选择一种捕捉模式开始' };
}
