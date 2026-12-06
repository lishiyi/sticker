import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  GameMode,
  GlobalSettings,
  LevelConfig,
  LevelSaveData,
  StickerDef,
} from '../types/level.ts';
import {
  createEmptySave,
  parseGlobalSettings,
  parseLevelSave,
} from '../utils/saveMigration.ts';

export const GLOBAL_SETTINGS_KEY = 'sticker_diorama_settings';

export function getLevelSaveKey(levelId: string): string {
  return `sticker_diorama_save_${levelId}`;
}

function safeReadStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeWriteStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 忽略 Safari 隐私模式或配额溢出异常
  }
}

export interface UseLevelGameResult {
  level: LevelConfig;
  save: LevelSaveData;
  globalSettings: GlobalSettings;
  currentStage: number;
  maxStage: number;
  placedIdSet: Set<string>;
  placedStickers: StickerDef[];
  activeStickers: StickerDef[];
  isComplete: boolean;
  lastRunRecord: 'first' | 'new-best' | null;
  placeSticker: (stickerId: string) => boolean;
  resetProgress: () => void;
  updateGlobalSettings: (patch: Partial<GlobalSettings>) => void;
  updateSticker: (stickerId: string, patch: Partial<StickerDef>) => void;
  replaceStickers: (nextStickers: StickerDef[]) => void;
}

export function useLevelGame(
  initialLevel: LevelConfig,
  mode: GameMode
): UseLevelGameResult {
  const [level, setLevel] = useState<LevelConfig>(initialLevel);

  // 当外部切换关卡时同步本地可编辑关卡状态
  useEffect(() => {
    setLevel(initialLevel);
  }, [initialLevel]);

  const [globalSettings, setGlobalSettings] = useState<GlobalSettings>(() =>
    parseGlobalSettings(safeReadStorage(GLOBAL_SETTINGS_KEY))
  );

  const validStickerIds = useMemo(
    () => new Set(level.stickers.map((s) => s.id)),
    [level.stickers]
  );

  const [save, setSave] = useState<LevelSaveData>(() => {
    const raw = safeReadStorage(getLevelSaveKey(initialLevel.id));
    const initialValidIds = new Set(initialLevel.stickers.map((s) => s.id));
    return parseLevelSave(raw, initialValidIds, globalSettings.blindMode);
  });

  const [lastRunRecord, setLastRunRecord] = useState<
    'first' | 'new-best' | null
  >(null);

  // 关卡 ID 变化时重新加载对应存档
  const prevLevelIdRef = useRef<string>(initialLevel.id);
  useEffect(() => {
    if (prevLevelIdRef.current !== level.id) {
      prevLevelIdRef.current = level.id;
      const raw = safeReadStorage(getLevelSaveKey(level.id));
      const latestSettings = parseGlobalSettings(
        safeReadStorage(GLOBAL_SETTINGS_KEY)
      );
      setSave(parseLevelSave(raw, validStickerIds, latestSettings.blindMode));
      setLastRunRecord(null);
    }
  }, [level.id, validStickerIds]);

  const saveRef = useRef<LevelSaveData>(save);
  saveRef.current = save;

  const levelIdRef = useRef<string>(level.id);
  levelIdRef.current = level.id;

  const persistSave = useCallback((nextSave: LevelSaveData, levelId: string) => {
    safeWriteStorage(getLevelSaveKey(levelId), JSON.stringify(nextSave));
  }, []);

  const placedIdSet = useMemo(() => new Set(save.placedIds), [save.placedIds]);

  const placedStickers = useMemo(
    () => level.stickers.filter((s) => placedIdSet.has(s.id)),
    [level.stickers, placedIdSet]
  );

  const unplacedStickers = useMemo(
    () => level.stickers.filter((s) => !placedIdSet.has(s.id)),
    [level.stickers, placedIdSet]
  );

  const maxStage = useMemo(() => {
    if (level.stickers.length === 0) return 1;
    return level.stickers.reduce((acc, s) => Math.max(acc, s.stage), 1);
  }, [level.stickers]);

  const currentStage = useMemo(() => {
    if (unplacedStickers.length === 0) return maxStage;
    return unplacedStickers.reduce(
      (min, s) => Math.min(min, s.stage),
      Number.POSITIVE_INFINITY
    );
  }, [unplacedStickers, maxStage]);

  const activeStickers = useMemo(() => {
    return unplacedStickers
      .filter(
        (s) =>
          s.stage <= currentStage &&
          s.dependsOn.every((depId) => placedIdSet.has(depId))
      )
      .sort((a, b) => {
        if (a.stage !== b.stage) return a.stage - b.stage;
        if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
        return a.id.localeCompare(b.id);
      });
  }, [unplacedStickers, currentStage, placedIdSet]);

  const isComplete =
    level.stickers.length > 0 && placedStickers.length === level.stickers.length;

  // 活跃游玩计时器：仅在 !isComplete && mode === 'play' && !document.hidden 时每秒累加
  useEffect(() => {
    if (isComplete || mode !== 'play') return;

    const timerId = window.setInterval(() => {
      if (document.hidden) return;
      setSave((prev) => ({
        ...prev,
        elapsedSeconds: prev.elapsedSeconds + 1,
      }));
    }, 1000);

    return () => {
      window.clearInterval(timerId);
    };
  }, [isComplete, mode]);

  // 切后台（visibilitychange）和离页（pagehide）时立即持久化存档
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden) {
        persistSave(saveRef.current, levelIdRef.current);
      }
    };
    const handlePageHide = () => {
      persistSave(saveRef.current, levelIdRef.current);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [persistSave]);

  const placeSticker = useCallback(
    (stickerId: string): boolean => {
      const target = level.stickers.find((s) => s.id === stickerId);
      if (!target) return false;

      const current = saveRef.current;
      if (current.placedIds.includes(stickerId)) {
        return false;
      }

      const prevSet = new Set(current.placedIds);
      const depsSatisfied = target.dependsOn.every((dep) => prevSet.has(dep));
      if (!depsSatisfied) {
        return false;
      }

      const nextPlacedIds = [...current.placedIds, stickerId];
      const nowComplete = nextPlacedIds.length === level.stickers.length;
      const completedAt = nowComplete
        ? current.completedAt ?? new Date().toISOString()
        : current.completedAt;

      let nextBestSeconds = current.bestSeconds;
      if (nowComplete) {
        const modeKey = current.blindMode ? 'blind' : 'normal';
        const prevBest = current.bestSeconds[modeKey];
        if (prevBest === null) {
          nextBestSeconds = {
            ...current.bestSeconds,
            [modeKey]: current.elapsedSeconds,
          };
          setLastRunRecord('first');
        } else if (current.elapsedSeconds < prevBest) {
          nextBestSeconds = {
            ...current.bestSeconds,
            [modeKey]: current.elapsedSeconds,
          };
          setLastRunRecord('new-best');
        } else {
          setLastRunRecord(null);
        }
      }

      const nextSave: LevelSaveData = {
        ...current,
        placedIds: nextPlacedIds,
        completedAt,
        bestSeconds: nextBestSeconds,
      };

      saveRef.current = nextSave;
      persistSave(nextSave, level.id);
      setSave(nextSave);
      return true;
    },
    [level.id, level.stickers, persistSave]
  );

  const resetProgress = useCallback(() => {
    const latestSettings = parseGlobalSettings(
      safeReadStorage(GLOBAL_SETTINGS_KEY)
    );
    const current = saveRef.current;
    const nextSave: LevelSaveData = {
      ...createEmptySave(latestSettings.blindMode),
      bestSeconds: { ...current.bestSeconds },
    };
    saveRef.current = nextSave;
    persistSave(nextSave, level.id);
    setSave(nextSave);
    setLastRunRecord(null);
  }, [level.id, persistSave]);

  const updateGlobalSettings = useCallback(
    (patch: Partial<GlobalSettings>) => {
      setGlobalSettings((prev) => {
        const next = { ...prev, ...patch };
        safeWriteStorage(GLOBAL_SETTINGS_KEY, JSON.stringify(next));
        return next;
      });
    },
    []
  );

  const updateSticker = useCallback(
    (stickerId: string, patch: Partial<StickerDef>) => {
      setLevel((prev) => ({
        ...prev,
        stickers: prev.stickers.map((s) =>
          s.id === stickerId ? { ...s, ...patch } : s
        ),
      }));
    },
    []
  );

  const replaceStickers = useCallback((nextStickers: StickerDef[]) => {
    setLevel((prev) => ({
      ...prev,
      stickers: nextStickers,
    }));
  }, []);

  return {
    level,
    save,
    globalSettings,
    currentStage,
    maxStage,
    placedIdSet,
    placedStickers,
    activeStickers,
    isComplete,
    lastRunRecord,
    placeSticker,
    resetProgress,
    updateGlobalSettings,
    updateSticker,
    replaceStickers,
  };
}
