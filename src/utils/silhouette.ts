export const DEFAULT_SILHOUETTE_COLOR = 'rgba(120, 113, 108, 0.34)';
export const DEFAULT_SILHOUETTE_STROKE = 'rgba(255, 255, 255, 0.72)';

const STROKE_OFFSET = 2;
const EIGHT_DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [-STROKE_OFFSET, 0],
  [STROKE_OFFSET, 0],
  [0, -STROKE_OFFSET],
  [0, STROKE_OFFSET],
  [-STROKE_OFFSET, -STROKE_OFFSET],
  [STROKE_OFFSET, -STROKE_OFFSET],
  [-STROKE_OFFSET, STROKE_OFFSET],
  [STROKE_OFFSET, STROKE_OFFSET],
];

const silhouetteCache = new Map<string, HTMLCanvasElement>();

/**
 * 离屏生成贴纸剪影：
 * 采用 8 方向偏移叠绘 2px 实线外描边 + source-in 暖灰填充，并按图片与配色缓存。
 */
export function getOrCreateSilhouette(
  image: HTMLImageElement,
  fillColor = DEFAULT_SILHOUETTE_COLOR,
  strokeColor = DEFAULT_SILHOUETTE_STROKE
): HTMLCanvasElement {
  const key = `${image.src}::${fillColor}::${strokeColor}`;
  const cached = silhouetteCache.get(key);
  if (cached) {
    return cached;
  }

  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  const pad = STROKE_OFFSET;
  const canvasW = w + pad * 2;
  const canvasH = h + pad * 2;

  // 1. 8 方向叠绘外描边，并挖空原图内部以保持纯外描边
  const strokeCanvas = document.createElement('canvas');
  strokeCanvas.width = canvasW;
  strokeCanvas.height = canvasH;
  const strokeCtx = strokeCanvas.getContext('2d');
  if (strokeCtx) {
    for (const [dx, dy] of EIGHT_DIRECTIONS) {
      strokeCtx.drawImage(image, pad + dx, pad + dy, w, h);
    }
    strokeCtx.globalCompositeOperation = 'source-in';
    strokeCtx.fillStyle = strokeColor;
    strokeCtx.fillRect(0, 0, canvasW, canvasH);

    strokeCtx.globalCompositeOperation = 'destination-out';
    strokeCtx.drawImage(image, pad, pad, w, h);
  }

  // 2. source-in 暖灰内部填充
  const fillCanvas = document.createElement('canvas');
  fillCanvas.width = canvasW;
  fillCanvas.height = canvasH;
  const fillCtx = fillCanvas.getContext('2d');
  if (fillCtx) {
    fillCtx.drawImage(image, pad, pad, w, h);
    fillCtx.globalCompositeOperation = 'source-in';
    fillCtx.fillStyle = fillColor;
    fillCtx.fillRect(0, 0, canvasW, canvasH);
  }

  // 3. 合并外描边与填充
  const outCanvas = document.createElement('canvas');
  outCanvas.width = canvasW;
  outCanvas.height = canvasH;
  const outCtx = outCanvas.getContext('2d');
  if (outCtx) {
    outCtx.drawImage(strokeCanvas, 0, 0);
    outCtx.drawImage(fillCanvas, 0, 0);
  }

  silhouetteCache.set(key, outCanvas);
  return outCanvas;
}

export function clearSilhouetteCache(): void {
  silhouetteCache.clear();
}
