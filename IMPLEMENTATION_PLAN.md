# 轮廓还原造景贴纸游戏（Sticker Diorama）工程实施计划（v4.1）

> **定位**：纯前端无后端 Web 轮廓还原造景贴纸游戏，托管于 GitHub Pages。玩家通过从底部托盘拖出分层贴纸并磁吸还原至等距场景底图，按阶段解锁空间遮挡层次，通关后支持延时回放与纪念海报保存。
> **读者**：本计划面向 AI 编程助手（agy / 云端编码 Agent）直接执行，请严格遵循第 0 节的执行护栏逐阶段落地。
> **当前进度**：**Phase 1–4 全部完成**（Phase 1 PR #1、Phase 2 PR #2、Phase 3 PR #3 已合并至 `main`；Phase 4 两级渐进预加载器、关卡自动化校验门禁与社交元信息已在 `feat/phase-4` 落地，代码层收官）。

---

## 0. 执行护栏与工程铁律（agy 必读）

1. **严禁跨 Phase 一次写完**：严格按 `Phase 1 → Phase 2 → Phase 3 → Phase 4` 逐阶段推进。每阶段从 `main` 切出独立分支（`feat/phase-1`、`feat/phase-2`、`feat/phase-3`、`feat/phase-4`），完成后运行本阶段验收命令并提交 PR 至 `main`，**严禁直接 push 到 `main`**。
2. **云端沙盒命令纪律**：
   * 开工前先检查 `node -v`，要求 **Node 24 LTS**（支持原生 TypeScript 类型剥离）。若沙盒默认版本低于 24，请先尝试通过 `nvm` 或环境工具切换；若无法切换，立即停止并汇报，**不要私自安装 `tsx` 或 `ts-node`**。
   * 所有 CLI 命令必须非交互且会自动退出（严禁运行无参交互式脚手架、严禁后台常驻 `npm run dev` 或 `vitest` watch 模式）。
   * 若云端容器缺少 root 权限导致 Playwright 系统依赖安装失败，先完成代码、单元测试与 `npm run build` 验证并提交 PR，把完整 E2E 交由 GitHub Actions runner 验收。
   * **两轮止损**：同一编译或测试报错连续修复 2 轮仍未解决时，停止试错并输出根因摘要。
3. **锁定依赖白名单（严禁私自新增白名单外的包）**：
   * **生产依赖**：`react`、`react-dom`、`konva`、`lucide-react`。
   * **开发依赖**：`vite`、`typescript`、`@vitejs/plugin-react`、`@types/react`、`@types/react-dom`、`@types/node`、`vitest`、`@playwright/test`、`sharp`（仅用于本地 `scripts/` 素材批处理，严禁被 `src/` 导入打包）。
   * **显式禁止**：`react-konva`、`zustand`、`redux`、`framer-motion`、`tailwindcss`。初始化 Vite `react-ts` 模板后，**删除模板自带的 ESLint 相关依赖与配置文件**以保持零额外工具链干扰。
4. **Node 24 原生 TS 剥离约定**：
   * 确认 `tsconfig.app.json` 已开启 `"allowImportingTsExtensions": true` 与 `"erasableSyntaxOnly": true`（Vite 新版模板通常默认包含，确认即可，无需在根 `tsconfig.json` 重复添加）。
   * `src/utils/` 内各纯函数模块互相导入时**必须带 `.ts` 扩展名**，类型导入一律使用 `import type`，严禁使用 `enum`、`namespace` 或类构造参数属性等不可擦除语法，确保 `scripts/validate-levels.mjs` 可由 Node 24 直接 `import` 复用。
5. **纯函数隔离**：`src/utils/geometry.ts`、`src/utils/levelValidator.ts`、`src/utils/saveMigration.ts` 严禁导入 `konva`、`react` 或访问 `window`/`document`，保证在纯 Node 环境下毫秒级执行。
6. **React + 原生 Konva 生命周期铁律**：
   * React 仅负责状态与外围 DOM UI（顶部栏、托盘、选关抽屉、编辑器面板），原生 `konva` 负责画布渲染与动画。
   * 兼容 React StrictMode 双重挂载：`SceneCanvas.tsx` 的初始化 `useEffect` 清理函数必须调用 `stage.destroy()`，并清理全部 `requestAnimationFrame` 与定时器。
   * **增量节点 Diff**：画布内维护 `Map<string, Konva.Image>` 映射表按贴纸 ID 增量更新属性与层级，**严禁在每次 React state 变化时 `layer.destroyChildren()` 全量重建节点**（否则会中断正在播放的弹性缩放与脉冲补间）。
7. **iOS Safari 显存与移动端适配红线**：
   * 在 `src/main.tsx` 顶部（渲染 React 之前）强制设置：`Konva.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);`。
   * 外层全屏容器统一使用 `height: 100dvh`，底部托盘使用 `bottom: calc(16px + env(safe-area-inset-bottom))`，所有贴纸图片与画布设置 `user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;`。
8. **无障碍与动效降级**：
   * 监听并尊重 `window.matchMedia('(prefers-reduced-motion: reduce)')`：启用时关闭弹性缩放与粒子动画，延时回放改为简洁渐显。
   * 所有纯图标按钮（静音、提示、回正视角、重玩、选关等）必须提供清晰的中文 `aria-label`。

---

## 1. 目标目录结构

```text
sticker-diorama/
├── .github/
│   └── workflows/
│       └── deploy.yml                  # CI 测试门禁 + GitHub Pages 自动部署（逐阶段扩充）
├── raw-assets/                         # 原始高清透明 PNG 与 seed.json（提交进仓库，支持幂等重烘焙）
│   └── cozy-cafe-01/
│       ├── bg.png
│       ├── seed.json
│       └── stickers/*.png
├── public/
│   └── levels/
│       ├── manifest.json               # 关卡索引清单
│       └── cozy-cafe-01/
│           ├── level.json              # 已入库贴纸的唯一真相源（坐标/层级/依赖/bakedScale）
│           ├── thumb.webp              # 400x300 选关缩略图
│           ├── bg.webp                 # 1:1 匹配 canvasWidth x canvasHeight 底图
│           └── stickers/*.webp         # 经 scripts/build-stickers.mjs 统一描白边输出
├── scripts/
│   ├── build-stickers.mjs              # Phase 3: 裁边 + 幂等烘焙缩放 + 8px 白边 + WebP + level.json 增量合并
│   └── validate-levels.mjs             # Phase 4: DAG 死锁 + 大小写路径 + 体积红线校验（挂入 prebuild）
├── src/
│   ├── types/
│   │   └── level.ts                    # 全量数据结构定义
│   ├── utils/
│   │   ├── geometry.ts                 # 纯函数：坐标互转、预览尺寸钳制、触屏抬升、动态吸附半径、视口自适应
│   │   ├── saveMigration.ts            # 纯函数：version:1 存档容错解析与未知 ID 过滤
│   │   ├── levelValidator.ts           # 纯函数：DAG 环路、阶段倒挂、重名/缺失依赖校验
│   │   ├── silhouette.ts               # 离屏 Canvas 8方向实线描边 + 暖灰填充剪影生成器
│   │   ├── mockLevel.ts                # 零美术依赖 4 贴纸测试关生成器
│   │   ├── sound.ts                    # Phase 2: 零依赖 Web Audio 合成音效引擎
│   │   ├── particles.ts                # Phase 2: fxLayer 星光粒子特效
│   │   ├── poster.ts                   # Phase 3: 离屏全分辨率 JPEG 明信片海报合成器
│   │   ├── assetLoader.ts              # Phase 4: 两级预加载 + img.decode() + 指数退避重试
│   │   └── __tests__/
│   │       ├── geometry.test.ts        # Phase 1 单元测试（Phase 2 补充 computePreviewSize 用例）
│   │       ├── saveMigration.test.ts   # Phase 1 单元测试
│   │       └── levelValidator.test.ts  # Phase 3 单元测试
│   ├── hooks/
│   │   ├── useLevelGame.ts             # 阶段解锁、存档持久化、计时器、编辑态更新
│   │   └── useLevelLoader.ts           # Phase 3: manifest 加载、相对路径解析、404 降级 mock
│   ├── components/
│   │   ├── SceneCanvas.tsx             # Konva 核心画布（增量 Diff / 混排 / 手势 / 提示 / 回放）
│   │   ├── StickerTray.tsx             # 跨端拖拽托盘（pan-x + setPointerCapture 方向锁 + 抬升预览）
│   │   ├── LevelSelector.tsx           # Phase 3: 选关抽屉与盲拼模式切换
│   │   └── EditorPanel.tsx             # Phase 3: React.lazy 懒加载关卡编辑器面板
│   ├── App.tsx
│   └── main.tsx                        # 入口 + Konva.pixelRatio 显存上限设置
├── e2e/
│   ├── helpers/
│   │   └── touchDrag.ts                # Chromium CDP 真实触屏事件派发工具
│   ├── mobile-playthrough.spec.ts      # 移动端核心闭环 E2E（P2 基础 + P3 扩展）
│   ├── editor-mode.spec.ts             # Phase 3: 桌面端 /?editor=1 冒烟与属性修改 E2E
│   └── webkit-smoke.spec.ts            # Phase 2: mobile-webkit 首屏渲染与零 pageerror 冒烟
├── playwright.config.ts
├── vite.config.ts
├── tsconfig.app.json
├── index.html
└── package.json
```

---

## 2. 核心数据模型与可测试性契约

### 2.1 类型定义（`src/types/level.ts`）

所有贴纸坐标均以**贴纸中心点**为准（渲染时 `offsetX = naturalWidth / 2`、`offsetY = naturalHeight / 2`）。

```ts
export type GameMode = 'play' | 'editor';

export interface StickerDef {
  id: string;
  name: string;
  image: string;          // 相对于 level.json 的路径（如 "stickers/counter_main.webp"）或 DataURL
  targetX: number;        // 画布世界坐标系中心 X
  targetY: number;        // 画布世界坐标系中心 Y
  zIndex: number;         // 渲染层级，越大越靠前
  stage: number;          // 解锁阶段（1, 2, 3...）
  dependsOn: string[];    // 前置依赖贴纸 ID 列表
  snapRadius: number;     // 吸附判定半径（世界像素）
  scale?: number;         // 运行时相对上次烘焙的临时缩放增量（默认 1；烘焙后归 1）
  bakedScale?: number;    // 原始 raw PNG 到当前 WebP 世界像素的累计缩放比例（默认 1）
  flipX?: boolean;        // 水平翻转（默认 false；仅用于对称或无明显方向高光物件）
}

export interface LevelConfig {
  id: string;
  name: string;
  canvasWidth: number;
  canvasHeight: number;
  baseImage: string;          // 相对于 level.json 的路径（如 "bg.webp"）或 DataURL
  silhouetteColor?: string;   // 可选自定义剪影填充色，默认 "rgba(120, 113, 108, 0.34)"
  silhouetteStroke?: string;  // 可选自定义剪影描边色，默认 "rgba(255, 255, 255, 0.72)"
  stickers: StickerDef[];
}

export interface LevelManifestItem {
  id: string;
  name: string;
  subtitle?: string;
  thumbnail: string;          // 相对于 manifest.json 的路径
  configUrl: string;          // 相对于 manifest.json 的路径
  stickerCount: number;
  difficulty: 1 | 2 | 3;
}

/** 从 Phase 1 起直接采用的最终存档结构，避免无意义的格式迁移 */
export interface LevelSaveData {
  version: 1;
  placedIds: string[];        // 按玩家实际粘贴先后顺序排列（同时驱动延时回放）
  elapsedSeconds: number;     // 本局累计活跃游玩秒数
  completedAt: string | null; // ISO 时间戳，首次通关写入
  blindMode: boolean;         // 本局是否开启盲拼（开局时从全局设置锁定复制）
  bestSeconds: {
    normal: number | null;
    blind: number | null;
  };
}

export interface GlobalSettings {
  muted: boolean;
  blindMode: boolean;         // 新开局/重玩时的默认盲拼开关
}
```

### 2.2 统一资源路径解析规则

* `manifest.json` 的绝对地址：`const manifestUrl = new URL('./levels/manifest.json', window.location.href).href;`
* 解析 `thumbnail` 与 `configUrl`：`new URL(item.configUrl, manifestUrl).href`
* 解析 `level.json` 内的 `baseImage` 与 `sticker.image`：若以 `data:`、`http://`、`https://` 开头则原样返回，否则一律 `new URL(relativePath, absoluteConfigUrl).href`。

### 2.3 URL 查询参数与 E2E 测试契约

| URL 参数 | 行为 |
| :--- | :--- |
| `?editor=1` | 进入关卡编辑模式（隐藏托盘，动态懒加载 `EditorPanel`，启用全部贴纸透明像素精准命中与拖拽校准） |
| `?level=__mock__` | 强制加载 4 贴纸零美术占位测试关（不受 `manifest.json` 存在与否影响，供 E2E 确定性运行） |
| `?e2e=1` | ① 将补间、粒子与延时回放动画时长压缩至 `~0ms`（回放步长 `20ms`）；② 向 `window.__STICKER_TEST__` 挂载只读坐标桥（**未带 `?e2e=1` 时绝不挂载**） |

**必配 `data-testid` 清单**：
* `tray-container`、`tray-item-${sticker.id}`
* `progress-badge`、`complete-banner`
* `btn-reset`、`btn-hint`、`btn-mute`、`btn-recenter`、`btn-levels`、`btn-timelapse`、`btn-poster`
* `poster-preview`、`editor-panel`、`level-selector`、`loading-overlay`

```ts
// 仅在 ?e2e=1 时由 SceneCanvas 挂载
declare global {
  interface Window {
    __STICKER_TEST__?: {
      getTargetScreenPoint: (stickerId: string) => {
        clientX: number;
        clientY: number;
        scale: number;
        renderedHeight: number;
      } | null;
      isTimelapsing: () => boolean;
      getStageTransform: () => { x: number; y: number; scale: number } | null;
    };
  }
}
```

---

## 3. 核心纯函数规范（`src/utils/`）

### 3.1 坐标换算、触屏偏移与视口公式（`src/utils/geometry.ts`）

```ts
export interface ViewportTransform {
  rectLeft: number;
  rectTop: number;
  stageX: number;
  stageY: number;
  scale: number;
}

export function screenToWorld(
  clientX: number,
  clientY: number,
  view: ViewportTransform
): { x: number; y: number } {
  return {
    x: (clientX - view.rectLeft - view.stageX) / view.scale,
    y: (clientY - view.rectTop - view.stageY) / view.scale,
  };
}

export function worldToScreen(
  worldX: number,
  worldY: number,
  view: ViewportTransform
): { clientX: number; clientY: number } {
  return {
    clientX: worldX * view.scale + view.stageX + view.rectLeft,
    clientY: worldY * view.scale + view.stageY + view.rectTop,
  };
}

/** 悬浮预览尺寸钳制（纯函数：显式传入 viewportWidth，供 StickerTray 与 __STICKER_TEST__ 共享） */
export function computePreviewSize(
  naturalWidth: number,
  naturalHeight: number,
  stickerScale: number,
  stageScale: number,
  viewportWidth: number
): { width: number; height: number } {
  let w = naturalWidth * stickerScale * stageScale;
  let h = naturalHeight * stickerScale * stageScale;
  const minSide = Math.min(w, h);
  if (minSide < 44 && minSide > 0) {
    const ratio = 44 / minSide;
    w *= ratio;
    h *= ratio;
  }
  const maxAllowed = Math.max(120, viewportWidth * 0.55);
  const maxSide = Math.max(w, h);
  if (maxSide > maxAllowed) {
    const ratio = maxAllowed / maxSide;
    w *= ratio;
    h *= ratio;
  }
  return { width: Math.round(w), height: Math.round(h) };
}

/** 触屏向上抬升避免指肚遮挡；鼠标尖端精准，零偏移 */
export function getDragOffsetY(
  pointerType: string,
  renderedStickerHeight: number
): number {
  if (pointerType === 'mouse') return 0;
  return Math.round(
    Math.max(64, Math.min(108, renderedStickerHeight * 0.42 + 44))
  );
}

/** 屏幕空间最小吸附容差，防止缩小画布时吸附圈过小难以命中 */
export function getEffectiveSnapRadius(
  baseSnapRadius: number,
  stageScale: number,
  pointerType: string
): number {
  const minScreenPx = pointerType === 'mouse' ? 22 : 34;
  return Math.max(baseSnapRadius, minScreenPx / Math.max(stageScale, 0.05));
}

export function isSnapHit(
  sticker: { targetX: number; targetY: number; snapRadius: number },
  worldX: number,
  worldY: number,
  stageScale: number,
  pointerType: string
): boolean {
  const radius = getEffectiveSnapRadius(
    sticker.snapRadius,
    stageScale,
    pointerType
  );
  return Math.hypot(worldX - sticker.targetX, worldY - sticker.targetY) <= radius;
}

/** 计算自适应居中缩放及动态 minScale（解决竖屏 412px 宽下 fitScale≈0.26 < 0.3 的冲突） */
export function computeFitViewport(
  containerW: number,
  containerH: number,
  canvasW: number,
  canvasH: number,
  paddingRatio = 0.9
): { fitScale: number; minScale: number; maxScale: number; x: number; y: number } {
  const fitScale = Math.min(
    (containerW * paddingRatio) / canvasW,
    (containerH * paddingRatio) / canvasH
  );
  const minScale = Math.min(0.3, fitScale * 0.9);
  const maxScale = 2.5;
  return {
    fitScale,
    minScale,
    maxScale,
    x: (containerW - canvasW * fitScale) / 2,
    y: (containerH - canvasH * fitScale) / 2,
  };
}
```

### 3.2 存档容错解析（`src/utils/saveMigration.ts`）

* `createEmptySave(blindMode = false): LevelSaveData`
* `parseLevelSave(raw: string | null, validStickerIds?: Set<string>, defaultBlindMode = false): LevelSaveData`：
  * `try/catch` 解析 JSON，损坏或结构异常时安全降级为空存档。
  * 若传入 `validStickerIds`，自动过滤掉 `placedIds` 中已不存在的旧贴纸 ID（防止关卡改版后死锁），同时去重保序。
  * 任何 `localStorage.getItem` / `setItem` 均需外包 `try/catch`（防 Safari 隐私模式或配额溢出崩溃）。

### 3.3 关卡依赖图校验（`src/utils/levelValidator.ts`）

导出 `validateLevelGraph(level: LevelConfig): { valid: boolean; errors: ValidationError[] }`，检测 4 类错误：
* `DUPLICATE_ID`：同一关卡内存在重名贴纸 ID。
* `MISSING_DEPENDENCY`：`dependsOn` 引用了不存在的 ID 或自依赖。
* `STAGE_INVERSION`：某贴纸的 `stage` 小于其任意前置依赖贴纸的 `stage`（必致死锁）。
* `CYCLE_DETECTED`：基于 Kahn 拓扑排序（或三色 DFS）检测到依赖环路。

---

## 4. Phase 1：基础骨架、纯函数单测与 GitHub Pages 部署（已完成，PR #1 已合并）

### 4.1 交付清单

1. **项目初始化与配置**：
   * 初始化 Vite + React + TypeScript 项目，移除模板自带 ESLint 依赖，安装 `konva`、`lucide-react`、`vitest`。
   * `vite.config.ts` 设置 `base: './'`。
   * 确认 `tsconfig.app.json` 含 `allowImportingTsExtensions: true` 与 `erasableSyntaxOnly: true`。
   * `src/main.tsx` 顶部设置 `Konva.pixelRatio = Math.min(window.devicePixelRatio || 1, 2)`。
2. **核心纯函数与占位关卡**：
   * 实现 `src/types/level.ts`、`src/utils/geometry.ts`、`src/utils/saveMigration.ts`。
   * 实现 `src/utils/silhouette.ts`：采用 **8 方向偏移叠绘实线外描边（偏移 2px）+ `source-in` 暖灰填充** 缓存离屏剪影（无需复杂 marching squares 虚线，支持 `silhouetteColor` 与 `silhouetteStroke` 定制）。
   * 实现 `src/utils/mockLevel.ts`：动态生成带白边的 4 贴纸测试关卡（Stage 1：`rug`、`counter`；Stage 2：`coffee_machine` 依赖 `counter`、`cat` 依赖 `rug`）。
3. **状态管理与存档（`src/hooks/useLevelGame.ts`）**：
   * 存档 Key：`sticker_diorama_save_${levelId}`；全局设置 Key：`sticker_diorama_settings`。
   * 计算 `currentStage`（未贴贴纸最小 `stage`）、`activeStickers`（未贴且 `stage <= currentStage` 且 `dependsOn` 全部已贴，**固定按 `stage` 升序、`zIndex` 升序排列**）、`placedStickers`。
   * 活跃游玩计时器：仅在 `!isComplete && mode === 'play' && !document.hidden` 时每秒累加 `elapsedSeconds`；在贴纸落位、`visibilitychange`（切后台）和 `pagehide` 时立即持久化存档。
   * 重玩（`resetProgress`）：清空 `placedIds` 与 `elapsedSeconds`，**保留 `bestSeconds`**，并从全局设置复制最新 `blindMode` 锁定为本局模式。
4. **核心画布与基础交互**：
   * `SceneCanvas.tsx`：使用 `Map<string, Konva.Image>` 增量更新节点；**游玩态将已贴贴纸与当前剪影合并按 `zIndex` 统一排序渲染**；支持 `scale` 与 `flipX`；实现 `computeFitViewport` 初始居中与动态 `minScale`；支持滚轮以指针为中心缩放、空白处拖拽平移、双击空白处与右下角「回正视角」按钮平滑复位；竖屏模式下初始视角适当放大居中于当前阶段贴纸包围盒。
   * `StickerTray.tsx`：Phase 1 实现基础 Pointer 拖拽落点吸附与进度更新。
   * `App.tsx`：识别 `?editor=1`、`?level=__mock__`、`?e2e=1`，展示顶部进度条（`progress-badge`）、重玩按钮与基础编辑模式拖拽校准。
5. **Phase 1 单元测试与 CI**：
   * 编写 `src/utils/__tests__/geometry.test.ts` 与 `src/utils/__tests__/saveMigration.test.ts`。
   * 创建 `.github/workflows/deploy.yml`：锁定 `node-version: 24`，执行 `npm ci` → `npm run test:unit` → `npm run build` → `actions/upload-pages-artifact@v3` + `actions/deploy-pages@v4`。

### 4.2 Phase 1 验收标准

* `npm run test:unit` 全绿通过。
* `npm run build` TypeScript 严格模式零报错。
* 本地验证 4 贴纸占位关的阶段解锁、刷新恢复存档、双击/按钮回正视角、竖屏小视口（393×852）无缩放打架。

---

## 5. Phase 2：移动端手势方向锁、视听反馈与 Phase 2 E2E

### 5.0 Phase 1 审查遗留修正（Phase 2 开工前优先完成）

在实现 Phase 2 新功能前，先修复 PR #1 代码审查中发现的 3 个隐患，避免干扰音效触发与触屏 E2E 判定：

1. **`useLevelGame.ts` 的 `placeSticker` 同步返回值修复**：严禁在 `setSave((prev) => ...)` updater 内赋值 `didPlace = true` 作为外部返回值（React 19 异步批处理会导致返回值不可靠，进而导致吸附成功却误播错位回弹音效）。请先基于 `saveRef.current` 同步校验「未放置且前置依赖全部满足」，同步确定布尔值后再调用 `setSave` 更新并持久化。
2. **`StickerTray.tsx` 避免在 state updater 内触发副作用**：严禁在 `setDragState((prev) => ...)` 内部调用 `onDropSticker`（React StrictMode 开发态会执行两次副作用）。请改用 ref 同步持有当前拖拽态，在 `finishDrag` 顶层读取 ref 后调用回调并清空状态。
3. **预览高度计算抽离共用**：将 `computePreviewSize` 抽离为纯函数放入 `src/utils/geometry.ts`（显式传入 `viewportWidth` 保持纯 Node 隔离），让 `StickerTray.tsx` 与 `SceneCanvas.tsx` 的 `window.__STICKER_TEST__.getTargetScreenPoint` 共用同一份 `renderedHeight`（确保触屏 E2E 计算出的 `offsetY` 与组件内部 100% 像素对齐），并在 `geometry.test.ts` 中补充单元测试。

### 5.1 交付清单

1. **零依赖音效与粒子**：
   * `src/utils/sound.ts`：Web Audio API 实时合成 5 类音效（`playPickup`、`playSnap`、`playMiss`、`playStageUnlock`、`playComplete`），首次用户交互惰性恢复 `AudioContext`，支持静音开关同步至 `sticker_diorama_settings`。
   * `src/utils/particles.ts`：在 `SceneCanvas` 顶层独立挂载 `fxLayer`（`listening: false`），吸附成功时发射 10 颗星光/圆点粒子，补间结束自动 `destroy()`；若开启 `prefers-reduced-motion` 则跳过粒子与弹性回弹。
2. **托盘方向锁定 + 触屏抬升偏移 + 预览尺寸同步（`StickerTray.tsx`）**：
   * **手势方向锁硬性要求**：
     * 托盘滚动容器与条目设置 `touch-action: pan-x`，将横向滑动交给浏览器原生滚动，纵向指针继续派发给 JS。
     * `onPointerDown` 记录起点进入 `pending` 态；鼠标（`pointerType === 'mouse'`）可直接进入 `dragging` 态，触屏在位移超过 `8px` 后判定：横向位移 ≥ 纵向位移则放弃拖拽让位给滚动；纵向向上位移 > 横向位移则正式进入 `dragging` 态，立即在触发元素上调用 `e.currentTarget.setPointerCapture(e.pointerId)`，并播放 `soundEngine.playPickup()`。
     * **元素挂载保活（防 `lostpointercapture`）**：拖拽期间被拖起的托盘条目**必须保持挂载**，仅通过 `visibility: hidden` 占位；待吸附成功写入 `placedIds` 后再从列表移除。
     * **iOS Safari 兜底**：进入 `dragging` 态后，在托盘容器临时绑定 `{ passive: false }` 的 `touchmove` 监听调用 `e.preventDefault()`，拖拽结束立即移除。
   * **视觉与判定坐标严格统一**：
     * 通过 `SceneCanvasHandle.getStageScale()` 与 `computePreviewSize` 实时同步悬浮贴纸显示尺寸（最小边不小于 `44px`，最大边不超过视口宽度 `55%`）。
     * 全程使用 `offsetY = getDragOffsetY(pointerType, renderedHeight)` 计算 `effectiveX = clientX`、`effectiveY = clientY - offsetY`；悬浮图中心、边缘滚屏检测、吸附判定**三者统一使用 `(effectiveX, effectiveY)`**。触屏 `offsetY > 0` 时在真实手指点渲染淡虚线与小圆点引导提示。
   * **错位回弹飞回动画**：未命中目标时播放 `playMiss()`，利用 CSS transition 240ms 平滑飞回原托盘槽位中心。
3. **画布多指手势、边缘滚屏、吸附反馈与提示引导（`SceneCanvas.tsx`）**：
   * **双指捏合缩放 + 双指平移**：监听 `touchmove`/`touchend`，双指时立即 `stage.stopDrag()` + `stage.draggable(false)`，全手指离开恢复；严格执行多点触控互斥（托盘拖拽中忽略双指缩放；双指缩放中托盘拒绝撕贴）。
   * **边缘自动滚屏（Edge Panning）**：拖拽贴纸靠近四边（`edgeZone = 64px`，底边 `bottomZone = 110px`）时由 `rAF` 平滑反向平移 `stage.position` 并钳制安全边界，松手或卸载立即 `cancelAnimationFrame`。
   * **吸附就绪高亮 + 相近误放提示**：
     * 拖入自身目标 `effectiveWorldRadius` 范围内：剪影切换高亮放大并触发 `navigator.vibrate?.(12)`。
     * 松手未命中自身目标，但落在**另一张未贴贴纸目标 `effectiveWorldRadius * 1.5` 范围内**（如两把长相相似的椅子）：让该误触剪影左右轻晃一次并弹出短暂轻提示「方向或位置不太对哦」，再回弹。
   * **放大镜提示聚焦（5 秒冷却）**：默认选取 `activeStickers[0]`（已按 `stage`、`zIndex` 升序排好，优先底层大件）；镜头平滑居中缩放至目标；临时将该剪影提至顶层脉冲 3 次（**盲拼模式下同样临时显形该剪影再脉冲**，动画结束恢复原层级与盲拼隐藏状态）。
   * **零文字 3 秒首步引导**：`placedIds.length === 0` 且当前会话未引导过时，用半透明轨迹动画示意从首张托盘贴纸拖向对应轮廓，任意贴纸贴上后永久关闭。
4. **Phase 2 Playwright E2E 与 CI 扩充**：
   * 安装 `@playwright/test`，配置 `playwright.config.ts` 包含三个项目并通过 `testMatch` 隔离：
     * `mobile-chromium`（`Pixel 7`，`hasTouch: true`，匹配 `mobile-playthrough.spec.ts`）
     * `desktop-chromium`（`Desktop Chrome`，匹配 `editor-mode.spec.ts`）
     * `mobile-webkit`（`iPhone 14`，匹配 `webkit-smoke.spec.ts`：验证页面正常打开、首屏画布渲染、`pageerror` 为空）
   * 编写 `e2e/helpers/touchDrag.ts`（Chromium CDP `Input.dispatchTouchEvent` 真实触屏拖拽；**方向锁防呆约束**：模拟触屏向上撕出贴纸时，前两步 `touchMove` 必须先纯垂直向上移动至少 `16px`，确保稳定通过 `8px` 方向锁定进入 `dragging` 态，再平滑移向目标坐标，避免目标在斜侧方时首帧横向位移偏大被误判为托盘横向滚动）与 `e2e/mobile-playthrough.spec.ts`（访问 `/?level=__mock__&e2e=1`，覆盖：横向滑托盘不误拖 → 错位回弹 → 触屏向上抬升偏移精准吸附 → Stage 2 自动解锁）。
   * 更新 `.github/workflows/deploy.yml`：缓存 `~/.cache/ms-playwright`，命中缓存时仍执行 `npx playwright install-deps chromium webkit`，未命中执行 `npx playwright install --with-deps chromium webkit`，随后跑 `npm run test:e2e`。

### 5.2 Phase 2 验收标准

* `npm run test:unit` 与 `npm run test:e2e`（含 `mobile-chromium` 与 `mobile-webkit`）在 CI 全绿。
* **提交 PR 前 3 处高风险自查**：
  * `SceneCanvas.tsx` 中双指缩放与托盘拖拽严格互斥（拖拽贴纸期间忽略双指，双指缩放期间禁止托盘撕贴）；
  * 边缘滚屏的 `requestAnimationFrame` 在松手、取消拖拽及组件卸载清理函数中全部彻底 `cancelAnimationFrame`；
  * `.github/workflows/deploy.yml` 命中 `~/.cache/ms-playwright` 缓存时，仍须执行 `npx playwright install-deps chromium webkit`。
* **iOS 真机手势验证**：确认 Safari 底部托盘可流畅左右滑动、向上拉能稳定撕出贴纸且不触发系统滚屏或长按保存弹窗。

---

## 6. Phase 3：多关卡加载、资产烘焙流水线、通关仪式与编辑器升级

### 6.1 多关卡加载与选关（`src/hooks/useLevelLoader.ts` & `src/components/LevelSelector.tsx`）

* 启动时按 `?level=` 参数路由：若为 `__mock__` 直接返回占位关；否则拉取 `./levels/manifest.json`，若 404 或失败则自动无缝降级为占位关（确保零素材状态下永不白屏）。
* 统一通过 `new URL(..., absoluteConfigUrl)` 解析全部图片路径。
* `LevelSelector.tsx` 抽屉展示所有关卡缩略图、完成进度（如 `18 / 25`）、普通/盲拼最快通关用时，并提供「盲拼模式（隐藏轮廓）」开关（仅对新开局或重玩生效，不影响进行中的其他关卡进度）。

### 6.2 资产数据流与幂等烘焙流水线（`scripts/build-stickers.mjs`）

为了杜绝「白边粗细被 `scale` 拉伸」「`seed.json` 与 `level.json` 双真相源打架」「二次运行重置校准结果」三类问题，全项目严格遵循以下**单向幂等资产数据流**：

```text
 [1. 原始素材与种子（提交进 Git 仓库）]
   raw-assets/<level-id>/
     ├── bg.png          (底图，输出 1:1 匹配 canvasWidth × canvasHeight，不拉伸放大)
     ├── seed.json       (仅用于「初始化新贴纸」的元数据与预估初始 bakedScale)
     └── stickers/*.png  (AI 生成的高清透明原图，如 1024px)
            │
            ▼  npm run assets:build -- <level-id>         (增量：仅处理新增贴纸，保留已有烘焙)
            ▼  npm run assets:build -- <level-id> --bake-scale  (烘焙：按累计 bakedScale 重生全部贴纸)
 [2. 构建产物与唯一真相源]
   public/levels/<level-id>/
     ├── bg.webp & thumb.webp (400×300)
     ├── stickers/*.webp (先按 bakedScale 缩放到目标世界尺寸 → 再统一描 8px 实心白边)
     └── level.json      ◄─── 贴纸一旦写入，所有字段（坐标/层级/依赖/scale/bakedScale）均以此为准
            │
            ▼  开发期在网页打开 /?editor=1 拖拽摆位、调 scale (0.05–3.0) 与依赖
 [3. 编辑器闭环回写]
   点击「下载 level.json」→ 覆盖 public/levels/<level-id>/level.json
            │
            ▼  npm run assets:build -- <level-id> --bake-scale
               脚本执行幂等公式：
                 nextBakedScale = (sticker.bakedScale ?? 1) * (sticker.scale ?? 1)
                 sticker.bakedScale = Number(nextBakedScale.toFixed(4))
                 sticker.scale = 1
               始终从 raw PNG 按 nextBakedScale 缩放后再描 8px 白边 → 再次提交 Git
```

**脚本实现要点（依赖 `sharp`）**：
1. **底图 1:1 尺寸铁律**：读取 `bg.png` 原始宽高直接作为 `level.json` 的 `canvasWidth` 与 `canvasHeight`（若 AI 原图分辨率为 `1200×900` 或 `1408×1056`，直接 1:1 使用，绝不强行拉伸放大至 1600 导致发糊）。
2. **先缩放、后描边**：对原始 PNG 先 `trim()` 裁去透明冗余边，再乘以 `bakedScale` 缩放到最终世界尺寸，四周 `extend(10px)` 留白后提取 Alpha 通道经 `blur(5.2)` + `threshold(18)` 扩张生成 8px 纯白描边底板，原图叠于上方导出透明 WebP（`quality: 90, alphaQuality: 100`）。
3. **新贴纸默认网格错开排布**：首次向 `level.json` 写入新贴纸时，优先读取 `seed.json` 中同 `id` 的元数据（`name`、`zIndex`、`stage`、`dependsOn`、`snapRadius`、预估初始 `bakedScale`、`flipX`），**并将默认 `(targetX, targetY)` 按 5 列网格错开分布在画布安全区**（`x ∈ [200, canvasWidth - 200]`、`y ∈ [180, canvasHeight - 180]`，按新增序号均匀分布），避免 25 张贴纸叠在画布中心无法点选。
4. **增量保护**：不带 `--bake-scale` 运行时，仅对 `level.json` 中尚不存在的新 PNG 文件执行烘焙与追加，绝不覆盖已有贴纸的 WebP 与坐标配置。

### 6.3 通关仪式：延时回放与 JPEG 纪念海报

1. **延时回放（`SceneCanvasHandle.playTimelapse` / `stopTimelapse`）**：
   * 镜头平滑复位至 `fitScale` 居中全览；隐藏全部已贴节点后，按 `placedIds` 真实粘贴顺序依次显现（渲染层级仍严格遵守 `zIndex` 防穿帮），每步间隔 `130ms`（`?e2e=1` 下 `20ms`，且开始回放时同步将 `isTimelapsing` 置为 `true`），触发轻弹跳与少量粒子（`spawnSnapParticles` 支持 `count` 默认 10 / 回放传 4 与 `onAllFinished` 自动回收 `particleCleanupsRef`；`prefers-reduced-motion` 下改为淡入）。
   * 全部定时器存入 ref，支持随时安全中断并恢复完整成品图。
2. **离线全分辨率 JPEG 海报（`src/utils/poster.ts`）**：
   * **防黑角铁律**：离屏 Canvas 第一步先用明信片纸张底色 `#fffdf8` 填满整张画布（JPEG 无 Alpha 通道，避免圆角裁切外变黑），再绘制圆角裁切底图与按 `zIndex` 排序的全量贴纸（完整应用 `scale` 与 `flipX`），底部绘制关卡名、贴纸数、用时、模式徽章（普通/盲拼）与完成日期。
   * 导出 `canvas.toDataURL('image/jpeg', 0.92)`（体积仅为 PNG 的 1/5）。通关弹窗内直接展示 `<img data-testid="poster-preview" src={dataUrl} />` 并提示「长按图片可保存（适配微信/iOS）」，同时提供桌面端「下载海报」按钮。

### 6.4 懒加载关卡编辑器升级（`src/components/EditorPanel.tsx`）

* 通过 `React.lazy(() => import('./components/EditorPanel'))` 仅在 `?editor=1` 时加载，不进入普通玩家首屏包。
* **透明像素精准点选**：仅编辑模式下对每个贴纸节点执行 `node.cache(); node.drawHitFromCache();`。每当用户修改该贴纸的 `scale`、`flipX` 或图片更新后，必须依次调用 `node.clearCache(); node.cache(); node.drawHitFromCache();` 重建命中缓存。
* **完整编辑能力**：
  * 数值输入：`targetX`、`targetY`、`zIndex`（`name="zIndex"`）、`stage`、`snapRadius`。
  * **缩放与翻转**：`scale` 滑块范围 **`0.05`–`3.0`**（步长 `0.01`，同步数字框），展示当前只读 `bakedScale` 与有效总缩放；`flipX` 勾选框（附注：仅建议用于对称或无强方向光物件）。
  * **依赖与防错**：`dependsOn` 多选列表、画布上绘制前置依赖半透明箭头，实时调用 `validateLevelGraph` 展示环路或阶段倒挂警告。
  * **高效校准**：顶部阶段过滤（全部 / Stage 1 / Stage 2 / Stage 3，非当前阶段降为 25% 透明且 `listening: false`）、键盘方向键 `1px` / `Shift + 方向键` `10px` 像素微调（输入框聚焦时屏蔽）、选中态在 `fxLayer` 绘制 `snapRadius` 蓝虚线吸附圈、一键复制与下载 `level.json`。

### 6.5 Phase 3 测试与验收

* 新增 `src/utils/__tests__/levelValidator.test.ts`（合法 DAG、环路、阶段倒挂、重名与缺失依赖）。
* 扩展 `e2e/mobile-playthrough.spec.ts`：追加刷新续玩、延时回放（校验 `isTimelapsing()` true → false）与海报预览（断言 `^data:image/(png|jpeg);base64,`）。
* 新增 `e2e/editor-mode.spec.ts`：桌面端访问 `/?editor=1&level=__mock__&e2e=1`，验证隐藏托盘、点击贴纸唤出 `editor-panel`、修改 `zIndex` 与 `scale` 生效。
* 验证 `scripts/build-stickers.mjs` 幂等烘焙与网格默认排布，确认 `sharp` 未被打包入 `dist/`。

---

## 7. Phase 4：两级渐进预加载、关卡校验门禁与上线自检

### 7.1 两级渐进式预加载器（`src/utils/assetLoader.ts`）

单关 25 张 WebP 总计约 1.5 MB，采用简洁稳健的**两级优先级队列 + 离屏解码 + 指数退避重试**：

| 级别 | 资源范围 | 加载行为 | 并发上限 |
| :--- | :--- | :--- | :---: |
| **Tier 0（首屏必需）** | `bg.webp` + 已贴贴纸 + **`stage <= currentStage` 的全部未贴贴纸（不考虑依赖是否满足）** | 展示加载进度条；完成且 `img.decode()` 后立即进入游玩，彻底避免同阶段中途解锁出现白框 | 6 |
| **Tier 1（后台静默预热）** | 剩余阶段贴纸（`stage > currentStage`）+ 选关列表其余关卡缩略图 | Tier 0 完成后后台静默拉取并提前缓存剪影，切阶段零延迟 | 3 |

* 切换关卡时通过 `AbortController` 中止上一关尚未完成的 Tier 1 请求。
* 单张图片失败自动指数退避重试 2 次（`500ms → 1000ms`）；若 Tier 0 仍有失败项，画布顶部展示轻提示条「部分素材加载失败，点击重试」，仅重拉失败项，不丢失存档。
* 严禁给静态图片 URL 拼接随机时间戳，充分利用 GitHub Pages 浏览器缓存。

### 7.2 关卡自动化校验脚本（`scripts/validate-levels.mjs`）

在 `package.json` 中挂载 `"prebuild": "node scripts/validate-levels.mjs"` 并加入 CI 门禁：

1. **空资产宽容**：若 `public/levels/manifest.json` 尚不存在，打印提示信息并以退出码 `0` 正常结束，不阻塞纯代码阶段构建。
2. **复用同源校验逻辑**：在 Node 24 下直接 `import { validateLevelGraph } from '../src/utils/levelValidator.ts'` 校验每个关卡的 DAG 环路、阶段倒挂、重名与悬空依赖。
3. **严格大小写文件存在性校验**：通过读取父目录 `fs.readdir` 真实文件名集合进行**大小写敏感**比对，拦截 macOS 本地正常但 Linux GitHub Pages 404 的隐患。
4. **资源体积红线告警**：单张贴纸超过 `80 KB` 或底图超过 `450 KB` 打印黄色警告。

### 7.3 社交元信息与上线前检查清单

* `index.html` 配置完整 `<title>`、`description`、`og:title`、`og:description`、`og:image` 与 `favicon`。
* **上线前必检清单**：
  * [ ] GitHub 仓库 Settings → Pages → Source 已设为 **GitHub Actions**，仓库为 Public（或 Pro 支持私有 Pages）。
  * [ ] Actions 完整绿灯（`validate-levels` + `test:unit` + `test:e2e` 含 `mobile-webkit` + `deploy-pages`），线上子路径无 404。
  * [ ] DevTools `Slow 3G` 下验证 Tier 0 进度条平滑推进，切 Stage 2 无白框。
  * [ ] iOS Safari 与微信内置浏览器真机测试：单指平移、双指缩放、托盘横向滚动、向上撕贴抬升不遮挡、长按预览图保存 JPEG 纪念海报、无意外弹出系统菜单。
  * [ ] 刷新页面恢复计时与进度；多关卡存档隔离；普通与盲拼模式独立计分。

> **上线后可选增强（不阻塞 Phase 1–4）**：后续可按需补充轻量本地 `src/utils/telemetry.ts`，记录每张贴纸错位与提示次数，提供「一键复制内测诊断文本」方便收集朋友试玩反馈。

---

## 8. 第一关「街角咖啡馆（`cozy-cafe-01`）」美术规范与 25 张贴纸清单

### 8.1 分阶段 25 张贴纸清单与初始 `bakedScale`

采用 4:3 标准 2:1 等距切面空间，按 **8 → 9 → 8** 拆分三个阶段（所有依赖均通过 DAG 校验）。表中预估的 `bakedScale` 基于 AI 常见 `1024px` 原始方图与 `1600×1200` 参考底图比例给出，入库后可在编辑器内以 `0.05–3.0` 滑块微调并一键烘焙。

#### Stage 1：空间骨架与主家具（8 张）

| # | `id` | 名称 | `zIndex` | `dependsOn` | `snapRadius` | 预估 `bakedScale` | 朝向与空间作用 |
| :---: | :--- | :--- | :---: | :--- | :---: | :---: | :--- |
| 1 | `rug_lounge` | 几何编织大地毯 | 10 | `[]` | 65 | 0.48 | 室内休闲区最底层，承托卡座与圆桌 |
| 2 | `wall_shelf` | 后墙三层原木挂架 | 15 | `[]` | 55 | 0.28 | 朝向右前（左后墙），承托咖啡豆罐 |
| 3 | `menu_board` | 手写黑板菜单墙牌 | 16 | `[]` | 55 | 0.24 | 朝向右前（左后墙右侧），大轮廓易辨识 |
| 4 | `bookshelf_corner` | 角落窄木书柜 | 20 | `[]` | 55 | 0.30 | 朝向左前（右侧墙角），承托书本黑胶 |
| 5 | `sofa_booth` | 焦糖皮质双人卡座 | 26 | `["rug_lounge"]` | 60 | 0.36 | 朝向右前，压在地毯后缘上方 |
| 6 | `counter_main` | L 型原木咖啡吧台 | 30 | `[]` | 65 | 0.44 | 视觉中心锚点，遮挡咖啡师下半身 |
| 7 | `table_round` | 室内原木小圆桌 | 40 | `["rug_lounge"]` | 55 | 0.24 | 居中对称，位于地毯中央承托餐点 |
| 8 | `outdoor_table` | 街角铁艺露天小桌 | 52 | `[]` | 55 | 0.22 | 居中对称，开启门外石板路街角线 |

#### Stage 2：中型设备、座椅与大型绿植（9 张）

| # | `id` | 名称 | `zIndex` | `dependsOn` | `snapRadius` | 预估 `bakedScale` | 朝向与空间作用 |
| :---: | :--- | :--- | :---: | :--- | :---: | :---: | :--- |
| 9 | `espresso_machine` | 复古双头意式咖啡机 | 34 | `["counter_main"]` | 50 | 0.16 | 朝向右前，立于吧台左侧台面 |
| 10 | `pastry_case` | 玻璃可颂甜品展示柜 | 35 | `["counter_main"]` | 55 | 0.18 | 朝向右前，立于吧台前段台面 |
| 11 | `cash_register` | 复古木纹点单收银台 | 36 | `["counter_main"]` | 48 | 0.13 | 朝向左前，立于吧台拐角右侧 |
| 12 | `bar_stools` | 高脚木吧台凳（双只组） | 46 | `["counter_main"]` | 55 | 0.24 | 摆于吧台外侧，层级高于吧台 |
| 13 | `cafe_chair_back` | 藤编餐椅（桌后侧） | 38 | `["table_round"]` | 48 | 0.18 | 朝向右前，**层级小于圆桌(40)**形成夹层 |
| 14 | `cafe_chair_front` | 藤编餐椅（桌前侧） | 48 | `["table_round"]` | 48 | 0.18 | 朝向左后，层级高于圆桌及餐具 |
| 15 | `monstera_pot` | 奶油陶瓷盆大龟背竹 | 28 | `["bookshelf_corner"]` | 50 | 0.24 | 居中对称，填补书柜与橱窗间留白 |
| 16 | `outdoor_chairs` | 露天铁艺折叠椅（双只组） | 56 | `["outdoor_table"]` | 55 | 0.26 | 环绕室外铁艺桌摆放 |
| 17 | `a_frame_sign` | 街角木质 A 字黑板立牌 | 60 | `["outdoor_table"]` | 50 | 0.16 | 朝向左前，立于门外石板路前缘 |

#### Stage 3：小物件、角色与灯光点睛（8 张）

| # | `id` | 名称 | `zIndex` | `dependsOn` | `snapRadius` | 预估 `bakedScale` | 朝向与空间作用 |
| :---: | :--- | :--- | :---: | :--- | :---: | :---: | :--- |
| 18 | `coffee_jars` | 挂架咖啡豆罐与手冲壶组 | 18 | `["wall_shelf"]` | 45 | 0.16 | 朝向右前，排列在后墙挂架层板 |
| 19 | `books_and_vinyl` | 黑胶唱片与精装书组 | 22 | `["bookshelf_corner"]` | 45 | 0.15 | 朝向左前，嵌入角落书柜格内 |
| 20 | `barista` | 墨绿围裙咖啡师 | 24 | `["counter_main", "espresso_machine"]` | 50 | 0.24 | 朝向右前，**层级(24)小于吧台(30)**，上半身露于台面上方 |
| 21 | `sleeping_cat` | 蜷缩打盹三花店猫 | 29 | `["sofa_booth"]` | 45 | 0.12 | 趴卧于焦糖皮质卡座坐垫 |
| 22 | `table_vase` | 迷你陶瓷干花小瓶 | 42 | `["table_round"]` | 45 | 0.09 | 置于圆木桌偏后侧桌面 |
| 23 | `latte_set` | 拉花拿铁与可颂木托盘 | 44 | `["table_round", "espresso_machine"]` | 45 | 0.10 | 置于圆木桌中央 |
| 24 | `vintage_bike` | 街角薄荷绿复古单车 | 64 | `["a_frame_sign"]` | 55 | 0.28 | 朝向左前，停靠于室外人行道最前端 |
| 25 | `pendant_lights` | 暖黄玻璃复古吊灯与木梁组 | 90 | `["counter_main", "pastry_case"]` | 55 | 0.34 | 挂于吧台正上方最高层级，收官点亮暖光 |

### 8.2 配置文件示例

#### `public/levels/manifest.json` 示例

```json
[
  {
    "id": "cozy-cafe-01",
    "name": "街角咖啡馆",
    "subtitle": "午后暖阳与手冲香气",
    "thumbnail": "cozy-cafe-01/thumb.webp",
    "configUrl": "cozy-cafe-01/level.json",
    "stickerCount": 25,
    "difficulty": 1
  }
]
```

#### `raw-assets/cozy-cafe-01/seed.json` 示例（节选，构建时合并全部 25 条）

```json
{
  "id": "cozy-cafe-01",
  "name": "街角咖啡馆",
  "silhouetteColor": "rgba(120, 113, 108, 0.34)",
  "silhouetteStroke": "rgba(255, 255, 255, 0.75)",
  "stickers": {
    "rug_lounge": { "name": "几何编织大地毯", "zIndex": 10, "stage": 1, "dependsOn": [], "snapRadius": 65, "bakedScale": 0.48 },
    "counter_main": { "name": "L 型原木咖啡吧台", "zIndex": 30, "stage": 1, "dependsOn": [], "snapRadius": 65, "bakedScale": 0.44 },
    "espresso_machine": { "name": "复古双头意式咖啡机", "zIndex": 34, "stage": 2, "dependsOn": ["counter_main"], "snapRadius": 50, "bakedScale": 0.16 },
    "latte_set": { "name": "拉花拿铁与可颂木托盘", "zIndex": 44, "stage": 3, "dependsOn": ["table_round", "espresso_machine"], "snapRadius": 45, "bakedScale": 0.10 }
  }
}
```

### 8.3 统一画风与透视的 AI 绘图提示词模板

**出图四条原则**：① 先生成空房底图 `bg.png`，后续全部贴纸将其设为风格参考图；② 强制 `strict 2:1 isometric projection` 与 `orthographic camera`；③ 禁止 AI 自带白边和地面投影（交由脚本统一生成）；④ 慎用 `flipX`，避免把左上光照翻成右上，仅用于对称或无强方向高光物件；⑤ `pendant_lights` 必须自带顶部原木横梁或让吊线延伸至画面顶部边缘外，避免在无天花板切面中悬空穿帮。

#### 全局风格锁定块（`{STYLE_LOCK}`）

```text
strict 2:1 isometric projection, orthographic camera, no perspective vanishing point, cozy hand-drawn 2D Japanese stationery illustration style, clean uniform warm dark-brown ink outlines (#4A3728), soft matte gouache coloring, warm pastel palette (cream #FFF8EE, walnut wood #8C5E3C, sage green #7FA085, terracotta #D97757, warm amber #F2B84B), consistent soft afternoon sunlight from upper-left at 45 degrees with subtle cel-shaded highlights on top-left edges and gentle shadows on bottom-right faces, crisp clean details, flat 2D game art, no photorealism, no 3D plastic gloss, no blurry textures
```

#### 空房底图提示词（4:3）

```text
An isometric cutaway architectural shell of a COMPLETELY EMPTY cozy corner cafe room, 4:3 composition, centered diorama slab floating on a clean solid pale cream background (#FAF3E0).
Left-back wall: warm cream plaster upper wall with warm oak wainscot paneling, completely bare.
Right-back wall: forest-green wooden framed storefront glass windows and entrance door with soft golden sunlight streaks across the floor.
Interior floor: herringbone oak wooden floorboards, completely bare.
Exterior corner sidewalk: narrow L-shaped light-gray cobblestone strip along the outer front-right edge.
CRITICAL: completely empty interior and empty sidewalk, zero furniture, no tables, no chairs, no counter, no shelves, no plants, no lamps, no people, no animals, no text, {STYLE_LOCK}
```

#### 单张贴纸提示词模板（1:1）

* `{FACING_AXIS}`：`aligned along the isometric top-left to bottom-right axis, facing front-right` / `aligned along the isometric top-right to bottom-left axis, facing front-left` / `centered symmetrical isometric view`
* `{BG_COLOR}`：深色物件用 `solid pure flat #FFFFFF white background`；白色陶瓷/奶油色/半透明玻璃物件用 `solid flat neutral slate-gray background (#64748B)`。

```text
Single isolated game prop sticker asset: {OBJECT_DESC}, {FACING_AXIS}, centered with generous empty margin around the object, on a {BG_COLOR}.
STRICT ISOLATION RULES: no floor, no room, no cast shadow on the ground, no drop shadow, no white die-cut sticker border, no text labels, complete uncropped object, {STYLE_LOCK}
```
