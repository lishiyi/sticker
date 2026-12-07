export interface ViewportTransform {
  rectLeft: number;
  rectTop: number;
  stageX: number;
  stageY: number;
  scale: number;
}

export interface FitViewportResult {
  fitScale: number;
  minScale: number;
  maxScale: number;
  x: number;
  y: number;
}

export interface WorldBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ViewportInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface ViewportInsetOptions {
  mode: 'play' | 'editor';
  hasTray: boolean;
  hasOpenEditorPanel: boolean;
}

/**
 * 根据视口尺寸与当前 UI 状态计算安全可用区边距，
 * 确保手机（竖屏/横屏）、平板（竖屏/横屏）及桌面端画布回正时不被 HUD、托盘或编辑面板遮挡。
 */
export function computeViewportInsets(
  containerW: number,
  containerH: number,
  options: ViewportInsetOptions
): ViewportInsets {
  const w = Math.max(1, containerW);
  const h = Math.max(1, containerH);
  const isLandscapeShortPhone = h <= 500 && w > h;

  if (isLandscapeShortPhone) {
    const right =
      options.mode === 'editor' && options.hasOpenEditorPanel
        ? Math.min(300, Math.round(w * 0.42))
        : 16;
    return {
      top: 52,
      right,
      bottom: options.mode === 'play' && options.hasTray ? 90 : 16,
      left: 16,
    };
  }

  // 竖屏手机或窄屏窗口：编辑器以紧凑分页底部抽屉展示，为画布留出充足视野
  if (w < 768) {
    const isBottomEditor =
      options.mode === 'editor' && options.hasOpenEditorPanel;
    const isPhone = w < 600;
    return {
      top: isPhone ? 60 : 66,
      right: isPhone ? 12 : 18,
      bottom:
        options.mode === 'play' && options.hasTray
          ? isPhone
            ? 122
            : 132
          : isBottomEditor
            ? Math.min(290, Math.round(h * 0.35))
            : 22,
      left: isPhone ? 12 : 18,
    };
  }

  // 平板（768–1199px）：右侧可折叠编辑面板，底部更舒适的触控托盘
  if (w < 1200) {
    return {
      top: 68,
      right: options.mode === 'editor' && options.hasOpenEditorPanel ? 324 : 20,
      bottom: options.mode === 'play' && options.hasTray ? 136 : 24,
      left: 20,
    };
  }

  // 桌面端（>= 1200px）
  return {
    top: 68,
    right: options.mode === 'editor' && options.hasOpenEditorPanel ? 360 : 24,
    bottom: options.mode === 'play' && options.hasTray ? 130 : 24,
    left: 24,
  };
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

/** 计算自适应居中缩放及动态 minScale（支持可选安全边距 insets） */
export function computeFitViewport(
  containerW: number,
  containerH: number,
  canvasW: number,
  canvasH: number,
  paddingRatio = 0.9,
  insets?: Partial<ViewportInsets>
): FitViewportResult {
  const safeW = Math.max(1, containerW);
  const safeH = Math.max(1, containerH);
  const safeCanvasW = Math.max(1, canvasW);
  const safeCanvasH = Math.max(1, canvasH);

  const top = Math.max(0, insets?.top ?? 0);
  const right = Math.max(0, insets?.right ?? 0);
  const bottom = Math.max(0, insets?.bottom ?? 0);
  const left = Math.max(0, insets?.left ?? 0);

  const usableW = Math.max(1, safeW - left - right);
  const usableH = Math.max(1, safeH - top - bottom);

  const fitScale = Math.min(
    (usableW * paddingRatio) / safeCanvasW,
    (usableH * paddingRatio) / safeCanvasH
  );
  const minScale = Math.min(0.3, fitScale * 0.9);
  const maxScale = 2.5;
  return {
    fitScale,
    minScale,
    maxScale,
    x: left + (usableW - safeCanvasW * fitScale) / 2,
    y: top + (usableH - safeCanvasH * fitScale) / 2,
  };
}

/**
 * 竖屏模式（containerW < containerH）下围绕目标包围盒适当放大居中，
 * 避免 4:3 场景在竖屏上只占 1/3 高度，同时确保缩放不越界。
 */
export function computePortraitFocusViewport(
  containerW: number,
  containerH: number,
  canvasW: number,
  canvasH: number,
  focusBox: WorldBox | null,
  topInset = 64,
  bottomInset = 140
): { scale: number; x: number; y: number } {
  const fit = computeFitViewport(containerW, containerH, canvasW, canvasH);
  if (!focusBox || containerW >= containerH) {
    return { scale: fit.fitScale, x: fit.x, y: fit.y };
  }

  const usableW = Math.max(1, containerW * 0.88);
  const usableH = Math.max(1, (containerH - topInset - bottomInset) * 0.88);
  const boxW = Math.max(260, focusBox.maxX - focusBox.minX);
  const boxH = Math.max(220, focusBox.maxY - focusBox.minY);

  const rawScale = Math.min(usableW / boxW, usableH / boxH);
  // 适度放大：至少不小于 fitScale，且上限不超过 fitScale * 1.75 或 maxScale
  const scale = Math.max(
    fit.fitScale,
    Math.min(rawScale, fit.fitScale * 1.75, fit.maxScale)
  );

  const centerX = (focusBox.minX + focusBox.maxX) / 2;
  const centerY = (focusBox.minY + focusBox.maxY) / 2;
  const targetScreenCenterX = containerW / 2;
  const targetScreenCenterY = topInset + (containerH - topInset - bottomInset) / 2;

  return {
    scale,
    x: targetScreenCenterX - centerX * scale,
    y: targetScreenCenterY - centerY * scale,
  };
}
