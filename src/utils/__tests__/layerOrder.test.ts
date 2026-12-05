import { describe, expect, it } from 'vitest';
import type { StickerDef } from '../../types/level.ts';
import {
  compareStickerRenderOrder,
  reorderStickerLayer,
} from '../layerOrder.ts';

function makeSticker(
  id: string,
  zIndex: number,
  overrides: Partial<StickerDef> = {}
): StickerDef {
  return {
    id,
    name: `name_${id}`,
    image: `stickers/${id}.webp`,
    targetX: 120,
    targetY: 240,
    zIndex,
    stage: 1,
    dependsOn: [],
    snapRadius: 50,
    scale: 1,
    bakedScale: 0.75,
    flipX: false,
    ...overrides,
  };
}

function sortedIds(stickers: StickerDef[]): string[] {
  return [...stickers].sort(compareStickerRenderOrder).map((s) => s.id);
}

describe('reorderStickerLayer', () => {
  it('moves a sticker up past the immediately above sticker even with a large zIndex gap', () => {
    const stickers = [
      makeSticker('a', 10),
      makeSticker('b', 20),
      makeSticker('c', 30),
    ];

    const next = reorderStickerLayer(stickers, 'a', 'up');
    expect(sortedIds(next)).toEqual(['b', 'a', 'c']);
    expect(next.find((s) => s.id === 'a')?.zIndex).toBe(21);
    expect(next.find((s) => s.id === 'b')?.zIndex).toBe(20);
    expect(next.find((s) => s.id === 'c')?.zIndex).toBe(30);
  });

  it('moves a sticker up when adjacent stickers share identical zIndex and pushes colliding items', () => {
    const stickers = [
      makeSticker('a', 10),
      makeSticker('b', 10),
      makeSticker('c', 10),
    ];

    const next = reorderStickerLayer(stickers, 'a', 'up');
    expect(sortedIds(next)).toEqual(['b', 'a', 'c']);
    expect(next.find((s) => s.id === 'b')?.zIndex).toBe(10);
    expect(next.find((s) => s.id === 'a')?.zIndex).toBe(11);
    expect(next.find((s) => s.id === 'c')?.zIndex).toBe(12);
  });

  it('moves a sticker down past the immediately below sticker even with a large zIndex gap', () => {
    const stickers = [
      makeSticker('a', 10),
      makeSticker('b', 20),
      makeSticker('c', 30),
    ];

    const next = reorderStickerLayer(stickers, 'c', 'down');
    expect(sortedIds(next)).toEqual(['a', 'c', 'b']);
    expect(next.find((s) => s.id === 'a')?.zIndex).toBe(10);
    expect(next.find((s) => s.id === 'c')?.zIndex).toBe(19);
    expect(next.find((s) => s.id === 'b')?.zIndex).toBe(20);
  });

  it('moves a sticker down cleanly when zIndex hits 0 and keeps all zIndex non-negative', () => {
    const stickers = [
      makeSticker('a', 0),
      makeSticker('b', 0),
      makeSticker('c', 5),
    ];

    const next = reorderStickerLayer(stickers, 'b', 'down');
    expect(sortedIds(next)).toEqual(['b', 'a', 'c']);
    expect(Math.min(...next.map((s) => s.zIndex))).toBe(0);
    expect(next.find((s) => s.id === 'b')?.zIndex).toBe(0);
    expect(next.find((s) => s.id === 'a')?.zIndex).toBe(1);
    expect(next.find((s) => s.id === 'c')?.zIndex).toBe(6);
  });

  it('moves a sticker to top using max(zIndex) + 1 across the entire level', () => {
    const stickers = [
      makeSticker('a', 10),
      makeSticker('b', 25),
      makeSticker('c', 40),
    ];

    const next = reorderStickerLayer(stickers, 'a', 'top');
    expect(sortedIds(next)).toEqual(['b', 'c', 'a']);
    expect(next.find((s) => s.id === 'a')?.zIndex).toBe(41);
    expect(next.find((s) => s.id === 'b')?.zIndex).toBe(25);
    expect(next.find((s) => s.id === 'c')?.zIndex).toBe(40);
  });

  it('moves a sticker to bottom using min(zIndex) - 1 when min > 0', () => {
    const stickers = [
      makeSticker('a', 10),
      makeSticker('b', 25),
      makeSticker('c', 40),
    ];

    const next = reorderStickerLayer(stickers, 'c', 'bottom');
    expect(sortedIds(next)).toEqual(['c', 'a', 'b']);
    expect(next.find((s) => s.id === 'c')?.zIndex).toBe(9);
    expect(next.find((s) => s.id === 'a')?.zIndex).toBe(10);
    expect(next.find((s) => s.id === 'b')?.zIndex).toBe(25);
  });

  it('moves a sticker to bottom and shifts others by +1 when min(zIndex) is already 0', () => {
    const stickers = [
      makeSticker('a', 0),
      makeSticker('b', 10),
      makeSticker('c', 20),
    ];

    const next = reorderStickerLayer(stickers, 'c', 'bottom');
    expect(sortedIds(next)).toEqual(['c', 'a', 'b']);
    expect(next.find((s) => s.id === 'c')?.zIndex).toBe(0);
    expect(next.find((s) => s.id === 'a')?.zIndex).toBe(1);
    expect(next.find((s) => s.id === 'b')?.zIndex).toBe(11);
  });

  it('respects visibleIds filter when stepping up/down', () => {
    const stickers = [
      makeSticker('a', 10, { stage: 1 }),
      makeSticker('hidden', 15, { stage: 2 }),
      makeSticker('b', 20, { stage: 1 }),
      makeSticker('c', 30, { stage: 1 }),
    ];
    const visibleIds = new Set(['a', 'b', 'c']);

    const up = reorderStickerLayer(stickers, 'a', 'up', visibleIds);
    expect(sortedIds(up.filter((s) => visibleIds.has(s.id)))).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(up.find((s) => s.id === 'a')?.zIndex).toBe(21);
    expect(up.find((s) => s.id === 'hidden')?.zIndex).toBe(15);

    const down = reorderStickerLayer(up, 'a', 'down', visibleIds);
    expect(sortedIds(down.filter((s) => visibleIds.has(s.id)))).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(down.find((s) => s.id === 'a')?.zIndex).toBe(19);
  });

  it('is a no-op at boundaries or for unknown/invisible sticker IDs', () => {
    const stickers = [makeSticker('a', 10), makeSticker('b', 20)];

    expect(reorderStickerLayer(stickers, 'b', 'up')).toBe(stickers);
    expect(reorderStickerLayer(stickers, 'b', 'top')).toBe(stickers);
    expect(reorderStickerLayer(stickers, 'a', 'down')).toBe(stickers);
    expect(reorderStickerLayer(stickers, 'a', 'bottom')).toBe(stickers);
    expect(reorderStickerLayer(stickers, 'missing', 'up')).toBe(stickers);
    expect(reorderStickerLayer(stickers, 'a', 'up', new Set(['b']))).toBe(
      stickers
    );
  });

  it('never mutates input stickers or modifies any field other than zIndex', () => {
    const original = [
      makeSticker('a', 10, {
        name: '地毯',
        targetX: 333,
        targetY: 444,
        stage: 1,
        dependsOn: [],
        snapRadius: 65,
        scale: 1.25,
        bakedScale: 0.5,
        flipX: true,
      }),
      makeSticker('b', 20, {
        name: '吧台',
        targetX: 555,
        targetY: 666,
        stage: 2,
        dependsOn: ['a'],
        snapRadius: 45,
        scale: 0.9,
        bakedScale: 0.8,
        flipX: false,
      }),
    ];
    const snapshot = structuredClone(original);

    const next = reorderStickerLayer(original, 'a', 'up');
    expect(original).toEqual(snapshot);

    for (let i = 0; i < original.length; i += 1) {
      const { zIndex: _oz, ...origRest } = original[i];
      const { zIndex: _nz, ...nextRest } = next[i];
      expect(nextRest).toEqual(origRest);
    }
  });
});
