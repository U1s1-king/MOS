// MOS 页面注册表：控制台 / Live2D / 粒子库
export const PAGES = [
  { id: 'console', name: '控制台', sub: '实时状态', group: '核心' },
  { id: 'live2d', name: 'Live2D', sub: 'moc2 / moc3', group: '形象' },
  { id: 'particles', name: '粒子库', sub: '内置粒子效果', group: '玩乐' },
];

export const CONSOLE_PAGE = PAGES.findIndex((p) => p.id === 'console');
export const LIVE2D_PAGE = PAGES.findIndex((p) => p.id === 'live2d');
export const PARTICLES_PAGE = PAGES.findIndex((p) => p.id === 'particles');
