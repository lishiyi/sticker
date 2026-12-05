import type { GlobalSettings, LevelSaveData } from '../types/level.ts';

export function createEmptySave(blindMode = false): LevelSaveData {
  return {
    version: 1,
    placedIds: [],
    elapsedSeconds: 0,
    completedAt: null,
    blindMode,
    bestSeconds: {
      normal: null,
      blind: null,
    },
  };
}

function toNonNegativeIntOrNull(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

export function parseLevelSave(
  raw: string | null,
  validStickerIds?: Set<string>,
  defaultBlindMode = false
): LevelSaveData {
  if (!raw) {
    return createEmptySave(defaultBlindMode);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createEmptySave(defaultBlindMode);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return createEmptySave(defaultBlindMode);
  }

  const record = parsed as Record<string, unknown>;
  if (record.version !== 1) {
    return createEmptySave(defaultBlindMode);
  }

  const placedIds: string[] = [];
  const seen = new Set<string>();
  if (Array.isArray(record.placedIds)) {
    for (const item of record.placedIds) {
      if (typeof item !== 'string' || item.length === 0) continue;
      if (seen.has(item)) continue;
      if (validStickerIds && !validStickerIds.has(item)) continue;
      seen.add(item);
      placedIds.push(item);
    }
  }

  const elapsedSeconds =
    typeof record.elapsedSeconds === 'number' &&
    Number.isFinite(record.elapsedSeconds) &&
    record.elapsedSeconds >= 0
      ? Math.floor(record.elapsedSeconds)
      : 0;

  const completedAt =
    typeof record.completedAt === 'string' && record.completedAt.length > 0
      ? record.completedAt
      : null;

  const blindMode =
    typeof record.blindMode === 'boolean' ? record.blindMode : defaultBlindMode;

  let normalBest: number | null = null;
  let blindBest: number | null = null;
  if (
    typeof record.bestSeconds === 'object' &&
    record.bestSeconds !== null &&
    !Array.isArray(record.bestSeconds)
  ) {
    const best = record.bestSeconds as Record<string, unknown>;
    normalBest = toNonNegativeIntOrNull(best.normal);
    blindBest = toNonNegativeIntOrNull(best.blind);
  }

  return {
    version: 1,
    placedIds,
    elapsedSeconds,
    completedAt,
    blindMode,
    bestSeconds: {
      normal: normalBest,
      blind: blindBest,
    },
  };
}

export function createDefaultGlobalSettings(): GlobalSettings {
  return {
    muted: false,
    blindMode: false,
  };
}

export function parseGlobalSettings(raw: string | null): GlobalSettings {
  if (!raw) return createDefaultGlobalSettings();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return createDefaultGlobalSettings();
    }
    const record = parsed as Record<string, unknown>;
    return {
      muted: typeof record.muted === 'boolean' ? record.muted : false,
      blindMode: typeof record.blindMode === 'boolean' ? record.blindMode : false,
    };
  } catch {
    return createDefaultGlobalSettings();
  }
}
