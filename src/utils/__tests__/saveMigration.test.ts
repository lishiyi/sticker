import { describe, expect, it } from 'vitest';
import {
  createEmptySave,
  parseGlobalSettings,
  parseLevelSave,
} from '../saveMigration.ts';

describe('saveMigration', () => {
  it('creates an empty v1 save with requested blindMode', () => {
    expect(createEmptySave()).toEqual({
      version: 1,
      placedIds: [],
      elapsedSeconds: 0,
      completedAt: null,
      blindMode: false,
      bestSeconds: { normal: null, blind: null },
    });

    expect(createEmptySave(true).blindMode).toBe(true);
  });

  it('falls back safely on null, corrupt JSON, wrong type, or unsupported version', () => {
    const fallback = createEmptySave(true);
    expect(parseLevelSave(null, undefined, true)).toEqual(fallback);
    expect(parseLevelSave('{bad json', undefined, true)).toEqual(fallback);
    expect(parseLevelSave('[]', undefined, true)).toEqual(fallback);
    expect(
      parseLevelSave(JSON.stringify({ version: 2, placedIds: ['rug'] }), undefined, true)
    ).toEqual(fallback);
  });

  it('filters unknown sticker IDs and deduplicates while preserving order', () => {
    const raw = JSON.stringify({
      version: 1,
      placedIds: ['rug', 'removed_old', 'counter', 'rug', 123, '', 'cat'],
      elapsedSeconds: 42.9,
      completedAt: '2026-12-01T10:00:00.000Z',
      blindMode: false,
      bestSeconds: { normal: 38.7, blind: -5 },
    });

    const validIds = new Set(['rug', 'counter', 'coffee_machine', 'cat']);
    const parsed = parseLevelSave(raw, validIds);

    expect(parsed).toEqual({
      version: 1,
      placedIds: ['rug', 'counter', 'cat'],
      elapsedSeconds: 42,
      completedAt: '2026-12-01T10:00:00.000Z',
      blindMode: false,
      bestSeconds: {
        normal: 38,
        blind: null,
      },
    });
  });

  it('sanitizes malformed numeric and optional fields', () => {
    const raw = JSON.stringify({
      version: 1,
      placedIds: ['rug'],
      elapsedSeconds: -10,
      completedAt: '',
      bestSeconds: 'invalid',
    });

    const parsed = parseLevelSave(raw, undefined, true);
    expect(parsed.elapsedSeconds).toBe(0);
    expect(parsed.completedAt).toBeNull();
    expect(parsed.blindMode).toBe(true);
    expect(parsed.bestSeconds).toEqual({ normal: null, blind: null });
  });

  it('parses global settings with safe defaults', () => {
    expect(parseGlobalSettings(null)).toEqual({ muted: false, blindMode: false });
    expect(parseGlobalSettings('{oops')).toEqual({ muted: false, blindMode: false });
    expect(parseGlobalSettings(JSON.stringify({ muted: true }))).toEqual({
      muted: true,
      blindMode: false,
    });
    expect(
      parseGlobalSettings(JSON.stringify({ muted: true, blindMode: true }))
    ).toEqual({
      muted: true,
      blindMode: true,
    });
  });
});
