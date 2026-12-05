import type { StickerDef } from '../types/level.ts';

export type LayerReorderAction = 'up' | 'down' | 'top' | 'bottom';

/**
 * 画布统一渲染排序比较器：zIndex 升序，相同则按 id 字典序升序。
 * 排在后面的贴纸在视觉上覆盖排在前面的贴纸。
 */
export function compareStickerRenderOrder(
  a: StickerDef,
  b: StickerDef
): number {
  if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
  return a.id.localeCompare(b.id);
}

/**
 * 纯函数图层重排器（零 DOM/Konva 依赖，兼容 Node 24 原生 TS 剥离）：
 * 按画布渲染序调整指定贴纸的 zIndex，不改动除 zIndex 以外的任何字段。
 */
export function reorderStickerLayer(
  stickers: StickerDef[],
  stickerId: string,
  action: LayerReorderAction,
  visibleIds?: Set<string>
): StickerDef[] {
  if (stickers.length <= 1) return stickers;

  const target = stickers.find((s) => s.id === stickerId);
  if (!target) return stickers;

  const allSorted = [...stickers].sort(compareStickerRenderOrder);
  const visibleSorted = visibleIds
    ? allSorted.filter((s) => visibleIds.has(s.id))
    : allSorted;

  const visibleIndex = visibleSorted.findIndex((s) => s.id === stickerId);
  if (visibleIndex === -1) return stickers;

  const nextZById = new Map<string, number>();

  if (action === 'top') {
    if (visibleIndex >= visibleSorted.length - 1) return stickers;
    let maxZ = Number.NEGATIVE_INFINITY;
    for (const s of stickers) {
      if (s.zIndex > maxZ) maxZ = s.zIndex;
    }
    nextZById.set(target.id, maxZ + 1);
  } else if (action === 'bottom') {
    if (visibleIndex <= 0) return stickers;
    let minZ = Number.POSITIVE_INFINITY;
    for (const s of stickers) {
      if (s.zIndex < minZ) minZ = s.zIndex;
    }
    if (minZ > 0) {
      nextZById.set(target.id, Math.max(0, minZ - 1));
    } else {
      const shift = 1 - minZ;
      for (const s of stickers) {
        if (s.id === target.id) {
          nextZById.set(s.id, 0);
        } else {
          nextZById.set(s.id, s.zIndex + shift);
        }
      }
    }
  } else if (action === 'up') {
    if (visibleIndex >= visibleSorted.length - 1) return stickers;
    const above = visibleSorted[visibleIndex + 1];
    const aboveAllIndex = allSorted.findIndex((s) => s.id === above.id);

    const newZ = above.zIndex + 1;
    nextZById.set(target.id, newZ);

    let floorZ = newZ;
    for (let i = aboveAllIndex + 1; i < allSorted.length; i += 1) {
      const current = allSorted[i];
      if (current.id === target.id) continue;
      if (current.zIndex <= floorZ) {
        floorZ += 1;
        nextZById.set(current.id, floorZ);
      } else {
        break;
      }
    }
  } else if (action === 'down') {
    if (visibleIndex <= 0) return stickers;
    const below = visibleSorted[visibleIndex - 1];
    const belowAllIndex = allSorted.findIndex((s) => s.id === below.id);

    const newZ = below.zIndex - 1;
    nextZById.set(target.id, newZ);

    let ceilZ = newZ;
    for (let i = belowAllIndex - 1; i >= 0; i -= 1) {
      const current = allSorted[i];
      if (current.id === target.id) continue;
      if (current.zIndex >= ceilZ) {
        ceilZ -= 1;
        nextZById.set(current.id, ceilZ);
      } else {
        break;
      }
    }

    // 保持所有 zIndex 非负：若顺推后出现负数，则全体贴纸平移至最小值为 0
    let minResultZ = Number.POSITIVE_INFINITY;
    for (const s of stickers) {
      const z = nextZById.get(s.id) ?? s.zIndex;
      if (z < minResultZ) minResultZ = z;
    }
    if (minResultZ < 0) {
      const lift = -minResultZ;
      for (const s of stickers) {
        const z = nextZById.get(s.id) ?? s.zIndex;
        nextZById.set(s.id, z + lift);
      }
    }
  }

  let changed = false;
  const result = stickers.map((s) => {
    const nextZ = nextZById.get(s.id);
    if (nextZ === undefined || nextZ === s.zIndex) {
      return s;
    }
    changed = true;
    return { ...s, zIndex: nextZ };
  });

  return changed ? result : stickers;
}
