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
): FitViewportResult {
  const safeW = Math.max(1, containerW);
  const safeH = Math.max(1, containerH);
  const safeCanvasW = Math.max(1, canvasW);
  const safeCanvasH = Math.max(1, canvasH);

  const fitScale = Math.min(
    (safeW * paddingRatio) / safeCanvasW,
    (safeH * paddingRatio) / safeCanvasH
  );
  const minScale = Math.min(0.3, fitScale * 0.9);
  const maxScale = 2.5;
  return {
    fitScale,
    minScale,
    maxScale,
    x: (safeW - safeCanvasW * fitScale) / 2,
    y: (safeH - safeCanvasH * fitScale) / 2,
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
