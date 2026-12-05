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
