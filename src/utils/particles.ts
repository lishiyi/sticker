import Konva from 'konva';

const PARTICLE_COLORS = [
  '#F2B84B',
  '#D97757',
  '#FFF8EE',
  '#7FA085',
  '#FDE68A',
];

const DEFAULT_PARTICLE_COUNT = 10;

export interface SnapParticleOptions {
  reducedMotion?: boolean;
  isE2E?: boolean;
  count?: number;
  onAllFinished?: () => void;
}

/**
 * 在独立的 fxLayer（listening: false）上发射星光/圆点粒子，
 * 补间结束后自动 destroy 节点与补间，并在全部粒子结束后触发 onAllFinished，
 * 同时返回即时清理函数供组件卸载时调用。
 */
export function spawnSnapParticles(
  fxLayer: Konva.Layer,
  worldX: number,
  worldY: number,
  options: SnapParticleOptions = {}
): () => void {
  const particleCount = options.count ?? DEFAULT_PARTICLE_COUNT;
  if (options.reducedMotion || particleCount <= 0) {
    options.onAllFinished?.();
    return () => {};
  }

  const duration = options.isE2E ? 0.01 : 0.48;
  const shapes: Konva.Shape[] = [];
  const tweens: Konva.Tween[] = [];
  let cleanedUp = false;
  let remaining = particleCount;

  for (let i = 0; i < particleCount; i++) {
    const angle =
      (Math.PI * 2 * i) / particleCount + (Math.random() - 0.5) * 0.35;
    const distance = 42 + Math.random() * 48;
    const color = PARTICLE_COLORS[i % PARTICLE_COLORS.length];
    const isStar = i % 2 === 0;

    const shape: Konva.Shape = isStar
      ? new Konva.Star({
          x: worldX,
          y: worldY,
          numPoints: 4,
          innerRadius: 3.5,
          outerRadius: 9 + Math.random() * 4,
          fill: color,
          stroke: '#FFFFFF',
          strokeWidth: 1,
          opacity: 1,
          listening: false,
          rotation: Math.random() * 90,
        })
      : new Konva.Circle({
          x: worldX,
          y: worldY,
          radius: 4.5 + Math.random() * 3,
          fill: color,
          stroke: '#FFFFFF',
          strokeWidth: 1,
          opacity: 1,
          listening: false,
        });

    fxLayer.add(shape);
    shapes.push(shape);

    const targetX = worldX + Math.cos(angle) * distance;
    const targetY = worldY + Math.sin(angle) * distance - 10;

    const tween = new Konva.Tween({
      node: shape,
      duration: duration + (options.isE2E ? 0 : Math.random() * 0.14),
      easing: Konva.Easings.EaseOut,
      x: targetX,
      y: targetY,
      scaleX: 0.2,
      scaleY: 0.2,
      rotation: shape.rotation() + (isStar ? 110 : 0),
      opacity: 0,
      onFinish: () => {
        tween.destroy();
        shape.destroy();
        fxLayer.batchDraw();
        remaining -= 1;
        if (remaining === 0 && !cleanedUp) {
          cleanedUp = true;
          options.onAllFinished?.();
        }
      },
    });
    tweens.push(tween);
    tween.play();
  }

  fxLayer.batchDraw();

  return () => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (const tween of tweens) {
      try {
        tween.destroy();
      } catch {
        // 忽略已销毁补间
      }
    }
    for (const shape of shapes) {
      try {
        shape.destroy();
      } catch {
        // 忽略已销毁节点
      }
    }
    fxLayer.batchDraw();
  };
}

export interface CelebrationConfettiOptions {
  reducedMotion?: boolean;
  isE2E?: boolean;
  onAllFinished?: () => void;
}

const CONFETTI_COLORS = [
  '#F2B84B',
  '#D97757',
  '#FFF8EE',
  '#7FA085',
  '#FDE68A',
  '#E8927C',
];

/**
 * 通关礼花彩带：在画布左/中/右中上部连放 3 簇暖色彩带与星光粒子，
 * 补间结束后自动销毁节点并触发 onAllFinished 回收清理句柄；
 * reducedMotion 或 isE2E 下直接跳过。
 */
export function spawnCelebrationConfetti(
  fxLayer: Konva.Layer,
  canvasWidth: number,
  canvasHeight: number,
  options: CelebrationConfettiOptions = {}
): () => void {
  if (options.reducedMotion || options.isE2E) {
    options.onAllFinished?.();
    return () => {};
  }

  const clusters = [
    { x: canvasWidth * 0.24, y: canvasHeight * 0.34, delayMs: 0 },
    { x: canvasWidth * 0.5, y: canvasHeight * 0.25, delayMs: 140 },
    { x: canvasWidth * 0.76, y: canvasHeight * 0.34, delayMs: 280 },
  ];
  const perClusterCount = 14;
  const totalParticles = clusters.length * perClusterCount;
  const spreadBase = Math.max(120, Math.min(canvasWidth, canvasHeight) * 0.22);

  const shapes: Konva.Shape[] = [];
  const tweens: Konva.Tween[] = [];
  const timerIds: number[] = [];
  let cleanedUp = false;
  let remaining = totalParticles;

  const launchCluster = (originX: number, originY: number, clusterIdx: number) => {
    if (cleanedUp) return;

    for (let i = 0; i < perClusterCount; i++) {
      const color =
        CONFETTI_COLORS[(i + clusterIdx * 2) % CONFETTI_COLORS.length];
      const isStar = i % 3 === 0;
      const angle =
        -Math.PI * 0.92 +
        ((Math.PI * 0.84) * i) / (perClusterCount - 1) +
        (Math.random() - 0.5) * 0.28;
      const distance = spreadBase * (0.55 + Math.random() * 0.65);
      const gravityDrop = 75 + Math.random() * 95;

      const shape: Konva.Shape = isStar
        ? new Konva.Star({
            x: originX,
            y: originY,
            numPoints: 4,
            innerRadius: 4,
            outerRadius: 10 + Math.random() * 5,
            fill: color,
            stroke: '#FFFFFF',
            strokeWidth: 1,
            opacity: 1,
            listening: false,
            rotation: Math.random() * 180,
          })
        : new Konva.Rect({
            x: originX,
            y: originY,
            width: 11 + Math.random() * 7,
            height: 6 + Math.random() * 4,
            offsetX: 6,
            offsetY: 4,
            cornerRadius: 2,
            fill: color,
            stroke: 'rgba(255, 255, 255, 0.7)',
            strokeWidth: 0.8,
            opacity: 1,
            listening: false,
            rotation: Math.random() * 360,
          });

      fxLayer.add(shape);
      shapes.push(shape);

      const targetX = originX + Math.cos(angle) * distance;
      const targetY = originY + Math.sin(angle) * distance + gravityDrop;
      const spin = (Math.random() > 0.5 ? 1 : -1) * (180 + Math.random() * 240);

      const tween = new Konva.Tween({
        node: shape,
        duration: 0.95 + Math.random() * 0.4,
        easing: Konva.Easings.EaseOut,
        x: targetX,
        y: targetY,
        scaleX: isStar ? 0.35 : 0.75,
        scaleY: isStar ? 0.35 : 0.75,
        rotation: shape.rotation() + spin,
        opacity: 0,
        onFinish: () => {
          tween.destroy();
          shape.destroy();
          fxLayer.batchDraw();
          remaining -= 1;
          if (remaining === 0 && !cleanedUp) {
            cleanedUp = true;
            options.onAllFinished?.();
          }
        },
      });
      tweens.push(tween);
      tween.play();
    }

    fxLayer.batchDraw();
  };

  clusters.forEach((cluster, idx) => {
    if (cluster.delayMs === 0) {
      launchCluster(cluster.x, cluster.y, idx);
    } else {
      const timerId = window.setTimeout(() => {
        launchCluster(cluster.x, cluster.y, idx);
      }, cluster.delayMs);
      timerIds.push(timerId);
    }
  });

  return () => {
    if (cleanedUp) return;
    cleanedUp = true;
    for (const timerId of timerIds) {
      window.clearTimeout(timerId);
    }
    for (const tween of tweens) {
      try {
        tween.destroy();
      } catch {
        // 忽略已销毁补间
      }
    }
    for (const shape of shapes) {
      try {
        shape.destroy();
      } catch {
        // 忽略已销毁节点
      }
    }
    fxLayer.batchDraw();
  };
}

