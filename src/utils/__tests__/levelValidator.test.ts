import { describe, expect, it } from 'vitest';
import type { LevelConfig, StickerDef } from '../../types/level.ts';
import { validateLevelGraph } from '../levelValidator.ts';
import cozyCafeSeed from '../../../raw-assets/cozy-cafe-01/seed.json' with { type: 'json' };

function makeSticker(
  id: string,
  overrides: Partial<StickerDef> = {}
): StickerDef {
  return {
    id,
    name: id,
    image: `stickers/${id}.webp`,
    targetX: 100,
    targetY: 100,
    zIndex: 10,
    stage: 1,
    dependsOn: [],
    snapRadius: 50,
    ...overrides,
  };
}

function makeLevel(stickers: StickerDef[]): LevelConfig {
  return {
    id: 'test-level',
    name: 'Test Level',
    canvasWidth: 1200,
    canvasHeight: 900,
    baseImage: 'bg.webp',
    stickers,
  };
}

describe('validateLevelGraph', () => {
  it('accepts a valid multi-stage DAG', () => {
    const level = makeLevel([
      makeSticker('rug', { stage: 1, dependsOn: [] }),
      makeSticker('sofa', { stage: 1, dependsOn: ['rug'] }),
      makeSticker('cat', { stage: 2, dependsOn: ['sofa'] }),
      makeSticker('lamp', { stage: 3, dependsOn: ['rug', 'cat'] }),
    ]);

    const result = validateLevelGraph(level);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it('detects duplicate sticker IDs', () => {
    const level = makeLevel([
      makeSticker('counter', { stage: 1 }),
      makeSticker('counter', { stage: 2 }),
    ]);

    const result = validateLevelGraph(level);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === 'DUPLICATE_ID')).toBe(true);
  });

  it('detects missing dependency and self-dependency', () => {
    const level = makeLevel([
      makeSticker('a', { stage: 1, dependsOn: ['ghost'] }),
      makeSticker('b', { stage: 1, dependsOn: ['b'] }),
    ]);

    const result = validateLevelGraph(level);
    expect(result.valid).toBe(false);
    const missingErrors = result.errors.filter(
      (e) => e.code === 'MISSING_DEPENDENCY'
    );
    expect(missingErrors).toHaveLength(2);
  });

  it('detects stage inversion (earlier stage depending on later stage)', () => {
    const level = makeLevel([
      makeSticker('table', { stage: 2, dependsOn: [] }),
      makeSticker('cup', { stage: 1, dependsOn: ['table'] }),
    ]);

    const result = validateLevelGraph(level);
    expect(result.valid).toBe(false);
    expect(
      result.errors.some(
        (e) =>
          e.code === 'STAGE_INVERSION' &&
          e.stickerId === 'cup' &&
          e.relatedId === 'table'
      )
    ).toBe(true);
  });

  it('detects dependency cycles via topological sort', () => {
    const level = makeLevel([
      makeSticker('a', { stage: 1, dependsOn: ['c'] }),
      makeSticker('b', { stage: 1, dependsOn: ['a'] }),
      makeSticker('c', { stage: 1, dependsOn: ['b'] }),
      makeSticker('independent', { stage: 1, dependsOn: [] }),
    ]);

    const result = validateLevelGraph(level);
    expect(result.valid).toBe(false);
    const cycleErrors = result.errors.filter((e) => e.code === 'CYCLE_DETECTED');
    expect(cycleErrors.map((e) => e.stickerId).sort()).toEqual(['a', 'b', 'c']);
  });

  it('validates the full 25-sticker cozy-cafe-01 seed graph', () => {
    const stickers: StickerDef[] = Object.entries(cozyCafeSeed.stickers).map(
      ([id, meta]) =>
        makeSticker(id, {
          name: meta.name,
          zIndex: meta.zIndex,
          stage: meta.stage,
          dependsOn: meta.dependsOn,
          snapRadius: meta.snapRadius,
          bakedScale: meta.bakedScale,
        })
    );

    expect(stickers).toHaveLength(25);
    const result = validateLevelGraph(makeLevel(stickers));
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });
});
