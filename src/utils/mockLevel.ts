import type { LevelConfig } from '../types/level.ts';

/**
 * 为任意矢量图形添加统一的 8px 实心白边（模拟贴纸模切边）并返回 DataURL
 */
function renderStickerWithWhiteBorder(
  width: number,
  height: number,
  drawShape: (ctx: CanvasRenderingContext2D) => void
): string {
  const pad = 12;
  const contentCanvas = document.createElement('canvas');
  contentCanvas.width = width;
  contentCanvas.height = height;
  const contentCtx = contentCanvas.getContext('2d');
  if (contentCtx) {
    drawShape(contentCtx);
  }

  const outW = width + pad * 2;
  const outH = height + pad * 2;
  const borderCanvas = document.createElement('canvas');
  borderCanvas.width = outW;
  borderCanvas.height = outH;
  const borderCtx = borderCanvas.getContext('2d');

  if (borderCtx) {
    const borderRadius = 8;
    const steps = 16;
    for (let i = 0; i < steps; i++) {
      const angle = (Math.PI * 2 * i) / steps;
      const dx = Math.cos(angle) * borderRadius;
      const dy = Math.sin(angle) * borderRadius;
      borderCtx.drawImage(contentCanvas, pad + dx, pad + dy);
    }
    borderCtx.globalCompositeOperation = 'source-in';
    borderCtx.fillStyle = '#FFFFFF';
    borderCtx.fillRect(0, 0, outW, outH);
  }

  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = outW;
  finalCanvas.height = outH;
  const finalCtx = finalCanvas.getContext('2d');
  if (finalCtx) {
    finalCtx.drawImage(borderCanvas, 0, 0);
    finalCtx.drawImage(contentCanvas, pad, pad);
  }

  return finalCanvas.toDataURL('image/png');
}

function createMockBaseImage(width: number, height: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // 浅奶油纸张底色
  ctx.fillStyle = '#FAF3E0';
  ctx.fillRect(0, 0, width, height);

  // 等距房间底板菱形
  const cx = width / 2;
  const topY = 230;
  const midY = 580;
  const botY = 980;
  const leftX = 160;
  const rightX = width - 160;

  // 左后墙
  ctx.beginPath();
  ctx.moveTo(cx, topY);
  ctx.lineTo(leftX, midY - 120);
  ctx.lineTo(leftX, midY + 120);
  ctx.lineTo(cx, midY + 40);
  ctx.closePath();
  ctx.fillStyle = '#FFF8EE';
  ctx.fill();
  ctx.strokeStyle = '#4A3728';
  ctx.lineWidth = 5;
  ctx.stroke();

  // 左后墙护墙板
  ctx.beginPath();
  ctx.moveTo(leftX, midY + 10);
  ctx.lineTo(cx, midY - 70);
  ctx.lineTo(cx, midY + 40);
  ctx.lineTo(leftX, midY + 120);
  ctx.closePath();
  ctx.fillStyle = '#E6C9A8';
  ctx.fill();
  ctx.stroke();

  // 右后墙（咖啡馆绿框大窗）
  ctx.beginPath();
  ctx.moveTo(cx, topY);
  ctx.lineTo(rightX, midY - 120);
  ctx.lineTo(rightX, midY + 120);
  ctx.lineTo(cx, midY + 40);
  ctx.closePath();
  ctx.fillStyle = '#7FA085';
  ctx.fill();
  ctx.stroke();

  // 玻璃窗内景
  ctx.beginPath();
  ctx.moveTo(cx + 80, topY + 60);
  ctx.lineTo(rightX - 70, midY - 105);
  ctx.lineTo(rightX - 70, midY + 40);
  ctx.lineTo(cx + 80, midY - 25);
  ctx.closePath();
  ctx.fillStyle = '#DFEFE6';
  ctx.fill();
  ctx.strokeStyle = '#4A3728';
  ctx.lineWidth = 4;
  ctx.stroke();

  // 木地板菱形
  ctx.beginPath();
  ctx.moveTo(cx, midY + 40);
  ctx.lineTo(rightX, midY + 120);
  ctx.lineTo(cx, botY);
  ctx.lineTo(leftX, midY + 120);
  ctx.closePath();
  ctx.fillStyle = '#D9B38C';
  ctx.fill();
  ctx.strokeStyle = '#4A3728';
  ctx.lineWidth = 5;
  ctx.stroke();

  // 地板纹理线
  ctx.strokeStyle = 'rgba(74, 55, 40, 0.18)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 6; i++) {
    const t = i / 6;
    const x1 = leftX + (cx - leftX) * t;
    const y1 = midY + 120 + (botY - (midY + 120)) * t;
    const x2 = cx + (rightX - cx) * t;
    const y2 = midY + 40 + (midY + 120 - (midY + 40)) * t;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  return canvas.toDataURL('image/png');
}

function createRugImage(): string {
  return renderStickerWithWhiteBorder(420, 220, (ctx) => {
    ctx.beginPath();
    ctx.moveTo(210, 14);
    ctx.lineTo(404, 110);
    ctx.lineTo(210, 206);
    ctx.lineTo(16, 110);
    ctx.closePath();
    ctx.fillStyle = '#D97757';
    ctx.fill();
    ctx.strokeStyle = '#4A3728';
    ctx.lineWidth = 5;
    ctx.stroke();

    // 内部几何菱形花纹
    ctx.beginPath();
    ctx.moveTo(210, 48);
    ctx.lineTo(340, 110);
    ctx.lineTo(210, 172);
    ctx.lineTo(80, 110);
    ctx.closePath();
    ctx.fillStyle = '#F2B84B';
    ctx.fill();
    ctx.strokeStyle = '#FFF8EE';
    ctx.lineWidth = 6;
    ctx.stroke();
  });
}

function createCounterImage(): string {
  return renderStickerWithWhiteBorder(380, 260, (ctx) => {
    // 台面
    ctx.beginPath();
    ctx.moveTo(190, 24);
    ctx.lineTo(356, 98);
    ctx.lineTo(200, 168);
    ctx.lineTo(34, 94);
    ctx.closePath();
    ctx.fillStyle = '#B88456';
    ctx.fill();
    ctx.strokeStyle = '#4A3728';
    ctx.lineWidth = 5;
    ctx.stroke();

    // 前立面
    ctx.beginPath();
    ctx.moveTo(34, 94);
    ctx.lineTo(200, 168);
    ctx.lineTo(200, 242);
    ctx.lineTo(34, 168);
    ctx.closePath();
    ctx.fillStyle = '#8C5E3C';
    ctx.fill();
    ctx.stroke();

    // 侧立面
    ctx.beginPath();
    ctx.moveTo(200, 168);
    ctx.lineTo(356, 98);
    ctx.lineTo(356, 172);
    ctx.lineTo(200, 242);
    ctx.closePath();
    ctx.fillStyle = '#6E472B';
    ctx.fill();
    ctx.stroke();
  });
}

function createCoffeeMachineImage(): string {
  return renderStickerWithWhiteBorder(170, 160, (ctx) => {
    // 机身
    ctx.fillStyle = '#C84B31';
    ctx.strokeStyle = '#4A3728';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(24, 24, 122, 112, 14);
    ctx.fill();
    ctx.stroke();

    // 金属面板
    ctx.fillStyle = '#E5E7EB';
    ctx.beginPath();
    ctx.roundRect(38, 42, 94, 48, 8);
    ctx.fill();
    ctx.stroke();

    // 压力表
    ctx.beginPath();
    ctx.arc(85, 66, 14, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF8EE';
    ctx.fill();
    ctx.stroke();

    // 咖啡杯
    ctx.fillStyle = '#FFF8EE';
    ctx.fillRect(66, 102, 38, 28);
    ctx.strokeRect(66, 102, 38, 28);
  });
}

function createCatImage(): string {
  return renderStickerWithWhiteBorder(160, 140, (ctx) => {
    ctx.strokeStyle = '#4A3728';
    ctx.lineWidth = 5;

    // 蜷缩身体
    ctx.beginPath();
    ctx.ellipse(84, 86, 54, 34, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF8EE';
    ctx.fill();
    ctx.stroke();

    // 三花橘色斑块
    ctx.beginPath();
    ctx.ellipse(98, 76, 22, 16, -0.3, 0, Math.PI * 2);
    ctx.fillStyle = '#E78A4E';
    ctx.fill();

    // 猫头
    ctx.beginPath();
    ctx.arc(52, 66, 26, 0, Math.PI * 2);
    ctx.fillStyle = '#FFF8EE';
    ctx.fill();
    ctx.stroke();

    // 猫耳
    ctx.beginPath();
    ctx.moveTo(34, 48);
    ctx.lineTo(36, 24);
    ctx.lineTo(52, 42);
    ctx.closePath();
    ctx.fillStyle = '#E78A4E';
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(56, 42);
    ctx.lineTo(70, 24);
    ctx.lineTo(72, 48);
    ctx.closePath();
    ctx.fillStyle = '#4A3728';
    ctx.fill();
    ctx.stroke();

    // 闭眼睡觉微笑
    ctx.beginPath();
    ctx.arc(44, 68, 5, 0.2, Math.PI - 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(60, 68, 5, 0.2, Math.PI - 0.2);
    ctx.stroke();
  });
}

let cachedMockLevel: LevelConfig | null = null;

/**
 * 零美术依赖 4 贴纸占位测试关：
 * Stage 1：rug、counter
 * Stage 2：coffee_machine (依赖 counter)、cat (依赖 rug)
 */
export function getMockLevel(): LevelConfig {
  if (cachedMockLevel) {
    return cachedMockLevel;
  }

  const canvasWidth = 1600;
  const canvasHeight = 1200;

  cachedMockLevel = {
    id: '__mock__',
    name: '咖啡角测试关',
    canvasWidth,
    canvasHeight,
    baseImage: createMockBaseImage(canvasWidth, canvasHeight),
    silhouetteColor: 'rgba(120, 113, 108, 0.34)',
    silhouetteStroke: 'rgba(255, 255, 255, 0.72)',
    stickers: [
      {
        id: 'rug',
        name: '编织大地毯',
        image: createRugImage(),
        targetX: 600,
        targetY: 790,
        zIndex: 10,
        stage: 1,
        dependsOn: [],
        snapRadius: 65,
        scale: 1,
        bakedScale: 1,
        flipX: false,
      },
      {
        id: 'counter',
        name: '原木咖啡吧台',
        image: createCounterImage(),
        targetX: 1030,
        targetY: 690,
        zIndex: 30,
        stage: 1,
        dependsOn: [],
        snapRadius: 65,
        scale: 1,
        bakedScale: 1,
        flipX: false,
      },
      {
        id: 'cat',
        name: '打盹三花猫',
        image: createCatImage(),
        targetX: 590,
        targetY: 765,
        zIndex: 25,
        stage: 2,
        dependsOn: ['rug'],
        snapRadius: 55,
        scale: 1,
        bakedScale: 1,
        flipX: false,
      },
      {
        id: 'coffee_machine',
        name: '复古咖啡机',
        image: createCoffeeMachineImage(),
        targetX: 1015,
        targetY: 590,
        zIndex: 35,
        stage: 2,
        dependsOn: ['counter'],
        snapRadius: 55,
        scale: 1,
        bakedScale: 1,
        flipX: false,
      },
    ],
  };

  return cachedMockLevel;
}
