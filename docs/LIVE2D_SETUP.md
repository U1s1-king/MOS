# Live2D 本地配置指南

MOS 公开仓库**只包含 Live2D 集成代码**（例如 `src/live2d.js` 与相关测试），
**不包含** Live2D Cubism Core、Live2D 框架打包文件、Live2D 官方示例模型，也不包含任何
用户模型。这些文件受 Live2D 的专有 / 第三方许可约束，不属于本项目 MIT 许可的覆盖范围，
因此都被 `.gitignore` 忽略。请在**本机工作副本**中按本指南放好，不要提交到 Git。

本文以 2026-12 的 Live2D 官网与项目代码为准；Live2D 的下载方式、许可和示例模型可能变化，
请以官方页面为准。本文不构成法律意见。

## 1. 需要准备的文件

| 本地路径 | 作用 | 从哪里获取 | 是否提交 |
| --- | --- | --- | --- |
| `vendor/live2d/live2dcubismcore.min.js` | moc3（Cubism 3/4）运行核心 | Live2D 官方 Cubism SDK for Web | 否（已忽略） |
| `vendor/live2d/live2d.min.js` | moc2（Cubism 2.1）运行核心 | 遗留运行库，不再由官方分发；见下文 | 否（已忽略） |
| `vendor/live2d4.js` | 本机构建的 Cubism 4 前端打包（pixi.js + pixi-live2d-display + Cubism Web Framework） | 按第 3 节在本机构建 | 否（已忽略） |
| `vendor/live2d2.js` | 本机构建的 Cubism 2 前端打包（pixi.js + pixi-live2d-display） | 按第 3 节在本机构建 | 否（已忽略） |
| `test/assets/live2d/haru/haru_greeter_t03.model3.json` 及同目录资源 | “示例 moc3”按钮 | Live2D 官方示例（Haru） | 否（已忽略） |
| `test/assets/live2d/shizuku/shizuku.model.json` 及同目录资源 | “示例 moc2”按钮 | Live2D 官方示例（Shizuku） | 否（已忽略） |
| 你自己的模型文件夹（含 `model3.json` / `model.json` / `*.model3.json` / `*.model.json`） | 驱动自己的模型 | 你自备 | 否（不要提交） |

仓库里没有这些文件时，应用仍可正常打开控制台与粒子库；Live2D 页会在加载模型时报错。
示例按钮与 `?model=` 都会因为缺少文件而失败，这是预期行为。

## 2. 第一步：获取 Cubism Core

### 2.1 moc3 核心（必需）

1. 打开官方下载页：<https://www.live2d.com/en/sdk/download/web/>。
2. 阅读并同意 Live2D Proprietary Software License Agreement 与 Live2D Open Software
   License Agreement（下载 / 使用即视为同意）。
3. 下载 Cubism SDK for Web，解压。
4. 在 SDK 中找到 `Core/live2dcubismcore.min.js`（文件名可能是 `.min.js` 或 `.js`；
   应用加载的是 `./vendor/live2d/live2dcubismcore.min.js`）。
5. 把它复制到：

   ```text
   vendor/live2d/live2dcubismcore.min.js
   ```

注意：

- Cubism Core 不发布在 Live2D 的 GitHub 上，按官方说明只随 SDK 包提供。不要从不明来源
  复制核心文件；也不要在生产环境直接引用第三方 CDN 上的 Core。
- 当前项目的本地打包基于 `pixi-live2d-display@0.4.0` 的 Cubism 4 入口，建议使用与之匹配的
  Cubism 4 核心。Live2D 官网现在可能默认提供较新的 Cubism 5 SDK；若你使用较新的 Core，
  请先验证 moc3 能否正常加载。**不保证任意 SDK 版本与旧框架组合都兼容**；如加载失败，
  换用 Cubism 4 时代的 Core，或自行更新本地打包所依赖的框架版本。
- Core 文件受 Live2D 专有许可约束，不能当作 MIT 代码再分发；不要提交、不要打包进公开
  发布物，除非你已确认符合 Live2D 的条款（另见第 7 节）。

### 2.2 moc2 核心（可选，仅 moc2 模型需要）

`vendor/live2d/live2d.min.js` 是旧的 Cubism 2.1 运行库。Live2D 自 2019-09-04 起已停止从
官网分发；`pixi-live2d-display` 的文档提到社区镜像，但并非官方渠道，其再分发条款也不明确。

- 如果只有 moc3 模型：**跳过这一步**，不要创建 `live2d.min.js`。
- 如果确实要加载 moc2 模型：请自行确认你对该运行库拥有合法使用权，再放置到
  `vendor/live2d/live2d.min.js`。本仓库不提供该文件，也不对其获取方式作任何保证。
- 缺少该文件时，加载 moc2 模型会报“无法加载 Live2D 运行库”；moc3 不受影响。

## 3. 第二步：在本机构建 `live2d4.js` / `live2d2.js`

公开仓库不提交这两个打包文件，原因见 `THIRD_PARTY_NOTICES.md` 第 3.3 节：

- `live2d4.js` 除 pixi.js / pixi-live2d-display（MIT）外，还内嵌了 Cubism Web Framework
  （Live2D Cubism Components，适用 Live2D Open Software License，不是 MIT）；打包后无法
  完整保留 Live2D 的声明。
- `live2d2.js` 只包含 pixi.js / pixi-live2d-display 与 Cubism 2.1 补丁，但依赖已停止
  分发的 `live2d.min.js`。

因此推荐在**本机**用 npm 依赖重新构建，生成物只用于本地运行，不提交、不再分发。

### 3.1 安装依赖

在仓库根目录执行：

```powershell
npm install
```

`package.json` 的 devDependencies 已包含 `pixi.js`、`pixi-live2d-display` 与 `esbuild`。
当前版本为 `pixi.js@6.5.10`、`pixi-live2d-display@0.4.0`、`esbuild@0.28.2`；请保持
`pixi.js` 为 6.x、`pixi-live2d-display` 为 0.4.x。

### 3.2 构建脚本

在仓库根目录创建 `scripts/build-live2d.mjs`（该脚本本身是本项目工具代码，可以保留在仓库；
不要提交它生成的 `vendor/live2d4.js`、`vendor/live2d2.js`）：

```js
// 本地构建 Live2D 前端打包：node scripts/build-live2d.mjs
// 生成 vendor/live2d4.js 与 vendor/live2d2.js；生成物已在 .gitignore 中，请勿提交。
import { build } from 'esbuild';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'vendor');
const entryDir = join(outDir, '.live2d-entry');

const variants = [
  {
    out: 'live2d4.js',
    spec: 'pixi-live2d-display/cubism4',
    notice:
      'Includes Live2D Cubism Components (Cubism Web Framework), Copyright (c) Live2D Inc.; ' +
      'subject to the Live2D Open Software License Agreement: ' +
      'https://www.live2d.com/eula/live2d-open-software-license-agreement_en.html',
  },
  {
    out: 'live2d2.js',
    spec: 'pixi-live2d-display/cubism2',
    notice:
      'Includes pixi.js and pixi-live2d-display (MIT); ' +
      'requires the Live2D Cubism 2.1 runtime (live2d.min.js) separately.',
  },
];

await mkdir(entryDir, { recursive: true });
try {
  for (const { out, spec, notice } of variants) {
    const entry = join(entryDir, `${out}.mjs`);
    await writeFile(
      entry,
      `import * as PIXI from 'pixi.js';\nimport { Live2DModel } from '${spec}';\nexport { PIXI, Live2DModel };\n`,
    );
    await build({
      entryPoints: [entry],
      bundle: true,
      format: 'esm',
      minify: true,
      outfile: join(outDir, out),
      absWorkingDir: root,
      nodePaths: [join(root, 'node_modules')],
      legalComments: 'inline',
      banner: { js: `/*! ${notice} */` },
      logLevel: 'info',
    });
    console.log(`built vendor/${out}`);
  }
} finally {
  await rm(entryDir, { recursive: true, force: true });
}
```

运行：

```powershell
node scripts/build-live2d.mjs
```

预期生成：

- `vendor/live2d4.js` ≈ 0.66 MB
- `vendor/live2d2.js` ≈ 0.59 MB

两者都导出 `{ PIXI, Live2DModel }`，`src/live2d.js` 会按模型类型动态 `import()` 对应文件，
并按需先加载 `vendor/live2d/live2dcubismcore.min.js` 或 `vendor/live2d/live2d.min.js`。

如果后续仓库提供了 `npm run build:live2d`，直接运行该命令即可；脚本内容应与上等价。
构建出的 bundle 仍包含 Live2D 相关代码，请仅在本机使用；不要提交，也不要在未确认
Live2D 条款前再分发。

## 4. 第三步：准备模型

### 4.1 官方示例模型（让“示例 moc3 / 示例 moc2”按钮可用）

1. 打开 Live2D 免费示例页：<https://www.live2d.com/en/learn/sample/>。
2. 阅读并同意 Live2D Free Material License Agreement 与 Terms of Use for Live2D Cubism
   Sample Data（<https://www.live2d.com/en/learn/sample/model-terms/>）。
3. 下载 Haru 与 Shizuku 示例。
4. 解压后放到应用期望的位置：

   ```text
   test/assets/live2d/haru/haru_greeter_t03.model3.json   ← “示例 moc3”
   test/assets/live2d/shizuku/shizuku.model.json          ← “示例 moc2”
   ```

   模型 JSON 中引用的贴图、物理、动作、表情、音频等相对路径资源必须与 JSON 位于同一
   模型目录树下；保持官方示例的目录结构即可。不同版本的示例包文件名可能略有差异，
   必要时调整目录，使上面两个 JSON 路径成立。

5. 若模型目录里没有 Shizuku 的 moc2 核心（`vendor/live2d/live2d.min.js`），moc2 示例仍会
   失败；moc3 示例只依赖 `live2dcubismcore.min.js` 与 `vendor/live2d4.js`。

### 4.2 使用自己的模型（模型库）

**最简单的用法：选“总文件夹”，一次加载里面所有模型。**

1. 在 Live2D 页点 **“选择文件夹（扫描全部模型）”**。桌面版 / 本机服务下会打开**应用内文件夹浏览器**（不是系统原生窗口，也不会触发浏览器权限请求）：
   - 直接把完整路径粘贴到地址栏（例如 `E:\Live2D模型`）后回车 / 点“打开”；
   - 或从磁盘（`C: 盘`、`D: 盘`、`E: 盘`…）、用户目录、项目目录、Live2D 测试模型快捷入口逐层点选；
   - 进入目标**总文件夹**后点“选择当前文件夹”即可（里面可以有 `haru/`、`shizuku/`、`my-model/` 等多个模型子文件夹，也可以嵌套多层）。
   - 想用回系统原生窗口时，点模态框左下角的“系统选择器”；静态托管 / 非本机访问没有本机 API 时会自动回退原生选择 / 拖入。
2. 应用会递归找出这个文件夹里所有模型 JSON：moc3（`model3.json` / `*.model3.json`）与 moc2（`model.json` / `*.model.json`），以及**自定义文件名但内容是合法模型定义的 JSON（例如 `rem.json`）**，
   在“模型库”列表中显示：`moc3 / moc2` 徽标、模型名、相对路径、动作组 / 表情数量。
   默认自动加载第一个模型；点列表里的其它模型即可切换，**不需要重新选文件夹**。
3. 每个文件夹单独显示一行（`N 个模型`），支持：
   - **扫描**：重新扫描这个文件夹（例如刚往里面加了模型）；
   - **移除**：只从模型库移除这个文件夹（当前已加载的模型仍留在舞台上）；
   - 继续点“选择文件夹”可以添加更多文件夹；同一个文件夹重复选择会自动去重；
   - 模型数量超过 5 个时出现搜索框，按模型名 / 路径 / 文件夹名过滤。
4. 也可以直接把模型文件夹（或多个文件夹 / 模型）**拖到 Live2D 页面**；走的是同一套扫描逻辑。
   浏览器不支持目录选择器时，会自动回退到普通文件夹选择（`<input webkitdirectory>`）。

**两种“总文件夹”的组织方式都可以：**

```text
我的Live2D/
├─ haru/            ← 官方 moc3 示例
│  ├─ haru_greeter_t03.model3.json
│  └─ ...
├─ shizuku/         ← 官方 moc2 示例
│  ├─ shizuku.model.json
│  └─ ...
├─ 我的角色/
│  ├─ 角色.model3.json
│  ├─ 角色.moc3
│  ├─ 角色.2048/texture_00.png
│  └─ ...
└─ 某 moc2 包/       ← 很多下载的 moc2 模型是裸 model.json
   ├─ model.json
   └─ data/
      ├─ model.moc
      ├─ textures/texture_00.png
      ├─ motions/*.mtn
      └─ expressions/*.exp.json
```

也可以只选某个模型自己的文件夹（例如直接选 `haru/`）；但如果模型 JSON 引用了**上级目录**的共享资源
（例如官方 Haru 的 Tap 音效在 `../shizuku/sounds/`），只选 `haru/` 会缺少跨目录音效（动作仍可播放）。
**想完整保留音效 / 共享资源，请选包含这些目录的上级总文件夹。**

**读取方式与边界：**

- 只读取所选模型 JSON 真正引用到的文件：`Moc/model`、`Textures`、`Physics`、`Pose`、
  `DisplayInfo`、`Expressions[].File`、`Motions[].File / Sound`（与模型同目录的相对路径，
  以及仍在所选根目录内的跨目录引用）。不会把总文件夹里其它模型的大贴图一起塞给一次加载；
  这不意味着每个文件都不读：同一个模型引用到的文件都会读取。
- 递归最多 8 层、最多列出 300 个模型；跳过 `node_modules`、`.git`、`vendor`、`dist`、`build`、
  `.certs`、隐藏目录等；损坏的 JSON 会跳过并提示，不会影响同一文件夹里的其它模型。
- 一个模型引用到所选根目录之外的文件会被跳过（通常只有跨目录音效）；如果缺的是 moc / 贴图 /
  动作等必需文件，卡片会标“加载失败”，状态栏会列出缺失原因，并提示改选上级总文件夹。
- **裸 `model.json` / `model3.json`** 是支持的（例如 `.../01/model.json` + `data/model.moc`）；显示名会用父文件夹名（如 `01`）。
- **中文 / 空格目录**也支持：交给我们本地构建的 pixi-live2d-display 之前，会把模型实际引用到的非 ASCII 路径段重映射成 ASCII 安全名，并同步改写模型 JSON 的相对引用（pixi 的文件夹 FileLoader 用 `encodeURI(webkitRelativePath)` 校验、`resolveURL` 却不编码，中文路径会被误判为文件不存在）。因此选 `中文目录/01`、`中文目录` 或更上级的中文总文件夹都能加载；模型内部文件仍从原目录读取。
- 本机文件夹浏览走 `http://127.0.0.1` 的本地 API（`/api/local/live2d/*`，见 `src/live2d-local.js`）：只接受回环地址 + 同源页面，不返回 CORS 头；列目录只返回子文件夹；扫描时签发随机 token，之后只能按 token 读取该根目录内的文件，并拒绝 `..` / 符号链接逃逸。模型内容不会上传、不会写入 IndexedDB；原生目录句柄模式只保存句柄。
- 也可以把模型放在站点目录下并通过 `?model=<相对或绝对 URL>` 加载，或使用示例按钮。
- 不要提交自己的模型，除非你拥有对应的分发权；私有 / 第三方角色模型尤其不要放入公开仓库
  或公开发布的截图中。

**记住文件夹 / 权限 / 回退：**

- **应用内文件夹浏览器（默认）**：添加的文件夹只记**路径**（本机 `localStorage` 的 `mocap.live2d.localRoots`）；下次进入 Live2D 页自动通过本机 API 重新扫描、恢复模型列表，**不需要任何授权 / “重新连接”**；文件夹被移动 / 删除时该行显示“路径不可用”，重新扫描或移除即可。
- **系统选择器（原生）**：Chrome / Edge / 应用内 WebView2 等支持 File System Access API（`showDirectoryPicker`）时，选过的文件夹句柄存入本机 IndexedDB；浏览器重启后可能要求重新确认读取权限，文件夹行会显示“需要重新授权 → 重新连接”。
- **应用内 WebView2 桌面壳会自动允许本地文件夹读写（`FileReadWrite`）**：在桌面版里用“系统选择器”或恢复句柄时也不会弹系统 / 浏览器权限确认；普通 Chrome / Edge 仍会显示浏览器自己的权限询问。
- 上次加载的模型会记在本机 `localStorage`（`mocap.live2d.lastModel`）：文件夹模型、示例
  (`example:moc3` / `example:moc2`) 或 URL 模型；下次打开 Live2D 页自动恢复。
  URL 上显式带 `?live2d=demo3` / `?live2d=demo2` / `?model=` 时以显式参数为准。
- 不支持目录句柄、也没有本机 API 的环境会回退到 `<input webkitdirectory>`：**本次仍会扫描并列出文件夹里的全部模型**，
  但无法在重启后记住文件夹，需要重新选择（模型库界面“模型怎么放 / 加载说明”中也会说明）。
- 如果模型始终加载失败：先确认所选文件夹里确实有 `.model3.json` / `.model.json`；再确认模型
  带齐 moc、贴图、动作、表情等相对资源；跨目录共享资源就选上级总文件夹；提示缺少运行时则回到
  本文第 1–3 节检查 Cubism Core / `live2d4.js`。

### 4.3 直接触发示例

当前实现支持在 URL 中带 `live2d=demo3`（moc3 / Haru）或 `live2d=demo2`（moc2 / Shizuku），
加载对应示例模型；具体参数以当前版本页面为准。缺少模型文件时会加载失败，请先完成 4.1。

### 4.4 缩放、画质与面部映射

**缩放：**

- 鼠标滚轮在舞台上滚动：以指针位置为锚点放大 / 缩小，范围 50%–600%；触屏支持双指捏合。
- 左侧面板“缩放”滑条、`−` / `+` 按钮（1.2 倍步进）、“适应”按钮；键盘 `+` / `-` / `0`（不在输入框时）。
- 放大后仍可按住拖动模型；双击模型、“适应”或“复位模型”回到 100% 与舞台中央。切换模型 / 刷新回到 100%；窗口尺寸变化时保留当前缩放。
- moc2 与 moc3 使用同一套缩放逻辑（都是对 PIXI 模型容器缩放，不改模型内部参数）。

**清晰度：**

- 画布按 `window.devicePixelRatio` 渲染，最高 2.5 倍（例如 Windows 150% 缩放 → 渲染分辨率 1.5；200% → 2.0）；`PIXI.Application` 的 `resolution` 与每帧 `renderer.resize` 都会同步，避免“1x 画完再被系统拉伸”的发虚。
- 贴图使用线性采样（`PIXI.SCALE_MODES.LINEAR`），关闭像素对齐取整（`ROUND_PIXELS = false`），模型不会出现阶梯状边缘。
- 清晰度上限仍受模型贴图原生分辨率影响：例如 1024×1024 贴图放大到 2 倍以上，细节不会凭空增加；想要 VTube 那种大屏也锐利，需要模型本身带更高分辨率贴图。此实现不修改模型文件、不做 AI 超分。

**面部映射（20 个语义角色）：**

- 角色：左右眼开合、左右眼笑、嘴张开、嘴形、左右眉上下 / 眉形、左右眼球、头角度 X/Y/Z、身体角度 X/Y/Z、呼吸、脸红。
- 匹配顺序：精确 ID → 标准别名 → `cdi3` 可读名称 → 模型 `Groups`（EyeBlink / LipSync 优先）→ 语义词根模糊匹配；**有界参数优先**于无范围的运行时参数。
- 支持非标准命名：`ParamEyeOpen` / `PARAM_EYE_OPEN_L/R` / `ParamEyeSmile` / `ParamBrowY` / `PARAM_MOUTH_OPEN` / `PARAM_MOUTH_SHAPE` / `PARAM_GAZE_X/Y` 等，以及 cdi3 里常见的英文自定义名 `eye_OC`（睁闭）/ `mouth_OC` / `eye_LR` / `eye_TB`（视线）/ `eyebrow_tb` / `eyebrow_rotation` / `bust_LR` / `bust_TB` / `fx_breath`；`*Blink*`（0=睁眼、1=闭眼）会反向写入；单眼 / 通用参数会让左右眼同时映射到同一个参数。
- **模型限制**：一些 moc2 模型（常见于只带固定表情 / 吉祥物形态的角色）的 moc 里根本没有眼睛、嘴部参数，只有头、身体、头发、衣服等；其动作 / 表情文件虽然写了 `PARAM_EYE_L_OPEN` 等，但 moc 没有绑定，写这些参数不会产生视觉效果。现在状态栏会提示“该模型 moc 里眼睛/嘴部参数不完整（无有效范围），闭眼/张嘴可能不生效”，`window.__demo.live2d.instance.mappingDebug.weakEyeMouth` 可确认。这类模型需要换带完整眼睛 / 嘴部参数 moc 的版本，软件侧无法凭空让固定贴图闭眼 / 张嘴。
- 状态栏“自动映射 20 个参数（模型参数 N）”中的 N 包含动作 / 表情引用出的运行时参数，不全是 moc 自带参数；判断眼睛 / 嘴部是否真实可用看上面的提示与 `weakEyeMouth`。

## 5. 验证

1. 启动本地服务：`npm start`，打开 <http://127.0.0.1:4173/>。
2. 进入 Live2D 页，点击“示例 moc3”。应显示模型；状态栏给出模型名、表情与动作组数量。
3. 点击“示例 moc2”（需要 Shizuku 与 `live2d.min.js`）。应能切换并显示 moc2 模型。
4. 选一个包含多个模型的总文件夹（例如同时有 `haru/` 与 `shizuku/` 的上级目录）：模型库应列出这个文件夹里的**全部模型**（不只是一个），每张卡有 moc3 / moc2 徽标、路径与动作组 / 表情数量；默认加载第一个，点列表可切换，无需重新选文件夹。
5. 在模型库里试：把文件夹行“扫描”/“移除”；重复选同一个文件夹应去重；模型超过 5 个时用搜索框过滤；移除另一个文件夹时当前模型不应中断。
6. 刷新页面：支持的浏览器应记住文件夹（必要时点“重新连接”授权）；上次加载的示例 / 文件夹模型应自动恢复；带 `?live2d=demo2` 时应以参数为准。
7. 开启面部捕捉后，头部与表情应驱动模型参数；没有摄像头时应进入待机表演：自动待机动作、鼠标看向、随机表情。
8. 不加载摄像头也可以互动：点击模型头 / 脸 / 身体（按模型命中区域）应摸头 / 戳一戳 / 捏脸并出现爱心；长按约 0.4 秒抚摸应触发害羞 / 开心表情；拖动模型可移动，双击或“复位模型”回中央；快捷互动按钮可直接播动作。
9. 缩放 / 清晰度：在 Live2D 页滚动鼠标滚轮或拖“缩放”滑条，模型应平滑放大 / 缩小（50%–600%）；“适应” / 双击 / `0` 复位。Windows 150% 缩放下，模型边缘应比旧版明显更清晰（画布 backing store 按 1.5 倍渲染）。切到 moc2 示例也应能缩放。
10. 映射：先试一个有完整眼睛 / 嘴部参数的模型（如 `haru/`、`shizuku/`，或 moc 里包含 `PARAM_EYE_L_OPEN` / `PARAM_MOUTH_OPEN_Y` 的 moc2 包）；闭眼 / 张嘴应生效。若加载只有固定表情的 moc2 模型（moc 只有头 / 身体参数），状态栏会出现“眼睛/嘴部参数不完整”的提示——这是模型自身限制，不是映射未加载。
11. 确认 Git 忽略生效：

   ```powershell
   git status --short
   git status --ignored --short
   ```

   `vendor/live2d/`、`vendor/live2d4.js`、`vendor/live2d2.js`、`test/assets/live2d/` 不应出现在
   已跟踪文件里；`git status --ignored` 中可见它们被忽略。

### 常见报错

- **“无法加载 Live2D 运行库：./vendor/live2d/live2dcubismcore.min.js”**：Core 文件缺失或
  路径不对；按第 2.1 节放置。
- **“Could not find Cubism 4 runtime / live2dcubismcore.js”**：`live2d4.js` 没加载或 Core 脚本
  加载失败；确认文件存在、文件名精确、浏览器控制台没有 404。
- **“Failed to start up Cubism 4 framework”**：Core 与 `live2d4.js` 中的 Cubism 4 框架版本
  不兼容；换用 Cubism 4 时代的 Core，或调整本地构建使用的框架版本。
- **moc2 模型报“无法加载 Live2D 运行库：./vendor/live2d/live2d.min.js”**：未放置遗留的
  Cubism 2.1 运行库；如不使用 moc2，可忽略。
- **模型加载失败 / 贴图空白**：检查 `.model3.json` / `.model.json` 是否与所有引用资源一起
  放在正确目录；路径区分大小写时需完全匹配。
- **替换文件后仍是旧效果**：`vendor/` 被静态服务设为长期缓存；硬刷新或重启 `npm start`。

### 测试

- `test/live2d.mjs` 使用官方示例（Haru / Shizuku），需要第 4.1 节的文件与相应 Core。
- `test/live2d-follow.mjs`、`test/auto-map.mjs`、`test/mic.mjs`、`test/perf.mjs` 使用
  Haru / Shizuku 示例模型，并且需要 `test/assets/face1.y4m` 假摄像头视频。
- `test/live2d-interactions.mjs` 使用 Haru / Shizuku 示例模型（不需要摄像头 / y4m）：验证语义表情标签、
  鼠标看向、命中区域摸头 / 戳一戳 / 捏脸、长按抚摸、拖动 / 双击复位、自动待机动作 / 随机表情、
  “待机表演”开关与 moc2 / moc3 兼容。
- `test/live2d-zoom.mjs` 使用 Haru / Shizuku 示例模型（不需要摄像头 / y4m）：在 1.5 倍 DPR 下验证画布
  backing store / 渲染分辨率、滚轮锚点缩放、50%–600% 边界、`+`/`−` 按钮、滑条、键盘 `+`/`-`/`0`、放大后拖动、
  双击复位，并分别在 moc3 与 moc2 上验证缩放。
- `test/auto-map.mjs` 还覆盖自定义 ID / 单眼通用 / `*Blink*` 反向 / 模糊别名匹配、有界优先与无范围
  眼睛 / 嘴部参数（`weakEyeMouth`）提示。
- `test/live2d-library.mjs` 使用 Haru / Shizuku 示例模型（不需要摄像头 / y4m）：纯 Node 单元验证递归扫描、
  跳过隐藏 / 依赖目录、坏 JSON 容错、按引用收集文件（含跨目录音效）、目录句柄读取；浏览器 E2E 验证
  一个总文件夹列出全部模型、切换 / 搜索 / 移除、模拟 `showDirectoryPicker` 走目录句柄加载、重复选同
  文件夹去重、IndexedDB 文件夹恢复与空文件夹状态、示例自动恢复和 `?live2d=` 显式参数优先；另用
  Shizuku 改名为 `model.json` 放在中文目录下模拟“中文总文件夹 + 裸 model.json”的 moc2 包，验证路径重映射；
  以及应用内文件夹浏览器 E2E（粘贴路径 / 进子目录 / 返回 / 错误路径提示 / 选择当前文件夹 / 刷新后按路径自动恢复）
  和本机 API 单元（列目录 / 扫描 / token 读取 / 越界拒绝）。
- 公开仓库同时不提供 `test/assets/*.y4m` 测试视频；请在本地按测试文件说明准备，或跳过依赖
  本地素材的用例。测试脚本已改用 `path.resolve('test/assets/...')` 与 `CHROME_PATH` 环境变量，
  不再硬编码本机路径；Chrome/Edge 仍需要本机安装。
- `npm test` 默认不包含 Live2D 用例（但包含若干需要 y4m 的假摄像头用例）；`npm run test:camera`
  包含 `test/live2d.mjs`、`test/live2d-follow.mjs` 与 `test/live2d-interactions.mjs`；`npm run test:all` 串行运行全部用例
  （含粒子库）。

## 5.1 待机表演与互动设计（参考与边界）

这一层的目标是让模型“自己活着”，而不是只做面部映射的镜像。交互设计参考了 VTuber / Live2D 生态里
常见的做法，**只借鉴思路与公开接口用法，没有复制第三方代码**：

- **VTube Studio**（商业软件）：待机动作、表情 / 动作快捷键、看向鼠标、触摸 / 摸头反射等交互模型；
  本项目用同样的“待机动作 + 随机表情 + 看向指针 + 命中区域反应 + 长按抚摸”组合，但不依赖 VTS。
- **live2d-widget**（<https://github.com/stevenjoezhang/live2d-widget>，MIT）：`Idle` 待机动作循环、
  点击触发 `TapBody`、随机表情、指针跟随的轻量桌宠模式。
- **pixi-live2d-display**（<https://github.com/guansss/pixi-live2d-display>，MIT；本项目已通过本地构建的
  `vendor/live2d4.js` / `live2d2.js` 使用其模型 / 动作 / 表情 / 物理 / 焦点 / hitTest 能力）：
  `model.tap(x, y)`、`model.focus(x, y)`、`model.expression()`、`model.motion(group)`、
  `internalModel.hitAreas` 等接口是本实现的基础。
- **Inochi2D**（<https://inochi2d.com/>，开源 2D 虚拟形象引擎）等项目的“待机 / 物理 / 表情层”思路：
  本项目把自动行为做成独立“待机导演”（默认开、可关），不侵入面部映射。

实现要点与边界：

- **自动行为不破坏面部跟随**：面部在场时，头 / 眼 / 嘴 / 眉 / 视线 / 呼吸等映射角色继续由 `afterMotionUpdate`
  钩子覆盖，自动只保留 `Idle` 动作（手臂等未映射参数）、并立即退出自动表情；`live2d-follow` /
  `auto-map` 的读回断言仍成立。无脸时才有随机表情、看向鼠标与空闲环视。
- **表情语义来自模型文件**：读取 `expressions/*.exp3.json` / `*.exp.json` 的参数值（去掉 `Param` / `PARAM_`
  前缀），按眼笑、眉眼、嘴形、脸红 `Tere` 等启发式生成“开心 / 害羞 / 惊讶 / 生气 / 难过 / 说话 /
  微张嘴 / 认真 / 闭眼 / 平静”标签；未知模型自动退化为“表情 N”，不影响原始表情文件。
- **命中区域**：使用模型自带 `HitAreas` / `hit_areas`；Haru 的 Head 网格只覆盖头顶，因此把模型高度 34%
  以上的点击也按“摸头”处理；Shizuku 的 `head+mouth` 重叠区优先“戳脸”（pinch_in）。没有命中区域的
  模型点击会按位置推断 `Head`（高度 34% 以上）/ `Body`，优先用 Tap / flick / shake / pinch，其次用
  开心 / 挥手 / 惊讶等自带动作兜底；仍没有可用动作时只显示爱心与提示。快捷按钮列前 5 个非待机动作 +
  待机，动作下拉列出全部动作组，所以 60+ 动作组的模型也能从按钮 / 下拉触达。
- **声音**：`model.motion(group)` 若配置了 Sound，会由 pixi-live2d-display 的 SoundManager 播放；
  无音频设备 / 自动播放被拦截时静默失败，不影响动作与页面；测试使用 `--autoplay-policy=no-user-gesture-required`。
- **开关**：`待机表演` 默认开（`mocap.live2dAuto`）；关闭后不自动播动作 / 随机表情 / 看向，但手动按钮、
  点击、抚摸、拖动、眨眼与呼吸保留。`?live2dAuto=0` 可临时关闭。
- **不承诺**：不同模型的待机 / Tap 动作质量、命中区域与是否有表情差异很大；本项目提供的是通用的
  “待机 + 互动”骨架，不会为每个模型手工调动作曲线或表情含义。

## 6. 目录与忽略关系

本地放好后，工作区大致如下（被忽略的文件在仓库中不存在）：

```text
vendor/
  live2d/
    live2dcubismcore.min.js   # 忽略（专有）
    live2d.min.js             # 忽略（遗留；可选）
  live2d4.js                  # 忽略（本机构建）
  live2d2.js                  # 忽略（本机构建）
test/assets/live2d/
  haru/...                    # 忽略（官方示例）
  shizuku/...                 # 忽略（官方示例）
  user/...                    # 忽略（自备 / 私有模型）
```

如果误把这些文件 `git add` 了，请用 `git rm --cached` 撤销并检查 `.gitignore`；相关条目见
`.gitignore` 与 [`docs/OPEN_SOURCE.md`](OPEN_SOURCE.md) 的“仓库里刻意不放的东西”。

## 7. 许可提醒

- **本仓库不包含 Live2D 运行库、框架打包或模型**，也不对它们提供任何授权。`LICENSE` 中的
  MIT 只覆盖 MOS 自有代码。
- **Cubism Core** 适用 Live2D Proprietary Software License Agreement；它是专有软件，不是
  开源软件。Live2D 对“Redistributable Code”的再分发有条件；对可加载任意模型的
  “Expandable Application”可能涉及事先审核与专门的出版许可。
  如果你要发布打包版、在线演示或商业产品，请以 Live2D 官方最新的出版 / 扩张应用条款为准。
- **Cubism Web Framework** 适用 Live2D Open Software License Agreement；它也不是 MIT。
  本地构建的 `live2d4.js` 仅用于本机运行，不要当作 MIT 代码再分发。
- **官方示例模型**（Haru / Shizuku）适用 Free Material License 与 Sample Data Terms：
  - 使用时需按条款标注版权声明。较长场景可用：
    “This content uses sample data owned and copyrighted by Live2D Inc. The sample data are
    utilized in accordance with terms and conditions set by Live2D Inc. This content itself
    is created at the author's sole discretion.”
    简短场景可用：“This content uses sample data owned and copyrighted by Live2D Inc.”
  - Shizuku 有单独条件：直接使用，不要修改名字或设定；示例中的音频数据另有使用 / 分发限制。
  - 示例数据是否可随项目再分发并不明确；本仓库选择不包含它们。
- **用户模型**的版权归原作者所有；请自行确认你获得的模型是否允许在 Live2D 运行、录制、
  直播或公开演示。不要提交、不要公开传播他人的私有模型。
- 若对许可有疑问，请直接咨询 Live2D 官方或专业法律顾问；不要仅凭本文做商业发布决定。
