import type { LevelConfig } from '../types/level.ts';

export interface PosterOptions {
  level: LevelConfig;
  elapsedSeconds: number;
  blindMode: boolean;
  completedAt: string | null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDate(iso: string | null): string {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) {
    return new Date().toISOString().slice(0, 10);
  }
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/**
 * 离线全分辨率 JPEG 明信片海报合成器：
 * 1. 先以 #fffdf8 填满整张画布，杜绝 JPEG 圆角裁切外黑角；
 * 2. 在圆角裁切区域内绘制底图与按 zIndex 排序的全量贴纸（完整应用 scale 与 flipX）；
 * 3. 在底部留白绘制关卡名、贴纸数、用时、模式徽章（普通/盲拼）与完成日期。
 */
export async function generatePosterDataUrl(
  options: PosterOptions
): Promise<string> {
  const { level, elapsedSeconds, blindMode, completedAt } = options;

  const [baseImg, ...stickerEntries] = await Promise.all([
    loadImage(level.baseImage),
    ...level.stickers.map(async (s) => {
      const img = await loadImage(s.image);
      return [s.id, img] as const;
    }),
  ]);

  const stickerImageMap = new Map<string, HTMLImageElement>(stickerEntries);

  const sceneW = level.canvasWidth;
  const sceneH = level.canvasHeight;
  const pad = Math.round(Math.max(36, Math.min(56, sceneW * 0.035)));
  const footerH = Math.round(Math.max(120, Math.min(168, sceneH * 0.14)));
  const posterW = sceneW + pad * 2;
  const posterH = sceneH + pad * 2 + footerH;
  const cornerRadius = Math.round(Math.max(20, Math.min(36, sceneW * 0.022)));

  const canvas = document.createElement('canvas');
  canvas.width = posterW;
  canvas.height = posterH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('无法创建 2D Canvas 上下文');
  }

  // 防黑角铁律：第一步先用明信片纸张底色填满整张离屏画布
  ctx.fillStyle = '#fffdf8';
  ctx.fillRect(0, 0, posterW, posterH);

  // 圆角裁切绘制完整造景场景
  ctx.save();
  traceRoundedRect(ctx, pad, pad, sceneW, sceneH, cornerRadius);
  ctx.clip();

  ctx.fillStyle = '#faf3e0';
  ctx.fillRect(pad, pad, sceneW, sceneH);
  ctx.drawImage(baseImg, pad, pad, sceneW, sceneH);

  const sortedStickers = [...level.stickers].sort((a, b) => {
    if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
    return a.id.localeCompare(b.id);
  });

  for (const sticker of sortedStickers) {
    const img = stickerImageMap.get(sticker.id);
    if (!img) continue;

    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const scale = sticker.scale ?? 1;
    const flipSign = sticker.flipX ? -1 : 1;

    ctx.save();
    ctx.translate(pad + sticker.targetX, pad + sticker.targetY);
    ctx.scale(scale * flipSign, scale);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }
  ctx.restore();

  // 场景细边框
  ctx.save();
  traceRoundedRect(ctx, pad, pad, sceneW, sceneH, cornerRadius);
  ctx.strokeStyle = 'rgba(74, 55, 40, 0.14)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  // 底部明信片信息区
  const footerTop = pad + sceneH + Math.round(footerH * 0.24);
  const titleSize = Math.round(Math.max(28, Math.min(44, sceneW * 0.028)));
  const metaSize = Math.round(Math.max(18, Math.min(26, sceneW * 0.017)));

  ctx.fillStyle = '#4a3728';
  ctx.font = `800 ${titleSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(level.name, pad + 6, footerTop);

  // 模式徽章
  const badgeText = blindMode ? '盲拼模式' : '普通模式';
  ctx.font = `700 ${Math.round(metaSize * 0.9)}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
  const titleWidth = ctx.measureText(level.name).width;
  const badgeTextWidth = ctx.measureText(badgeText).width;
  const badgePadX = 16;
  const badgeH = Math.round(metaSize * 1.55);
  const badgeW = badgeTextWidth + badgePadX * 2;
  const badgeX = Math.min(
    posterW - pad - badgeW,
    pad + 6 + titleWidth + 20
  );
  const badgeY = footerTop + Math.max(0, Math.round((titleSize - badgeH) / 2));

  ctx.save();
  traceRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
  ctx.fillStyle = blindMode ? '#4a3728' : '#f2e4cc';
  ctx.fill();
  ctx.fillStyle = blindMode ? '#fff8ee' : '#6b4b32';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + badgeH / 2 + 1);
  ctx.restore();

  // 左下统计元数据
  ctx.fillStyle = '#7c5e46';
  ctx.font = `600 ${metaSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `共 ${level.stickers.length} 张贴纸 · 用时 ${formatDuration(elapsedSeconds)}`,
    pad + 6,
    footerTop + titleSize + 14
  );

  // 右下日期与落款
  ctx.textAlign = 'right';
  ctx.fillStyle = '#9c7f67';
  ctx.fillText(
    `完成于 ${formatDate(completedAt)}`,
    posterW - pad - 6,
    footerTop + titleSize + 14
  );

  return canvas.toDataURL('image/jpeg', 0.92);
}
