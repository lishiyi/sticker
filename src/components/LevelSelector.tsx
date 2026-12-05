import { CheckCircle2, EyeOff, Layers, X } from 'lucide-react';
import type { GlobalSettings, LevelConfig } from '../types/level.ts';
import type { ResolvedManifestItem } from '../hooks/useLevelLoader.ts';
import { getLevelSaveKey } from '../hooks/useLevelGame.ts';
import { parseLevelSave } from '../utils/saveMigration.ts';

export interface LevelSelectorProps {
  open: boolean;
  manifest: ResolvedManifestItem[];
  currentLevel: LevelConfig;
  usingMockFallback: boolean;
  globalSettings: GlobalSettings;
  onSelectLevel: (levelId: string) => void;
  onToggleBlindMode: (nextBlindMode: boolean) => void;
  onClose: () => void;
}

function formatBestTime(seconds: number | null): string {
  if (seconds === null) return '--:--';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function readLevelSummary(levelId: string, totalCount: number) {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(getLevelSaveKey(levelId));
  } catch {
    raw = null;
  }
  const save = parseLevelSave(raw);
  const placedCount = Math.min(save.placedIds.length, totalCount);
  const completed = totalCount > 0 && placedCount >= totalCount;
  return {
    placedCount,
    completed,
    bestNormal: save.bestSeconds.normal,
    bestBlind: save.bestSeconds.blind,
  };
}

function renderDifficultyStars(difficulty: 1 | 2 | 3): string {
  return '★'.repeat(difficulty) + '☆'.repeat(3 - difficulty);
}

export function LevelSelector({
  open,
  manifest,
  currentLevel,
  usingMockFallback,
  globalSettings,
  onSelectLevel,
  onToggleBlindMode,
  onClose,
}: LevelSelectorProps) {
  if (!open) return null;

  const items: ResolvedManifestItem[] =
    manifest.length > 0
      ? manifest
      : [
          {
            id: currentLevel.id,
            name: currentLevel.name,
            subtitle: usingMockFallback ? '内置占位体验关' : undefined,
            thumbnail: currentLevel.baseImage,
            configUrl: '',
            stickerCount: currentLevel.stickers.length,
            difficulty: 1,
            resolvedThumbnail: currentLevel.baseImage,
            resolvedConfigUrl: '',
          },
        ];

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="选择关卡"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="level-selector-drawer" data-testid="level-selector">
        <div className="drawer-header">
          <div className="drawer-title-row">
            <Layers size={18} />
            <h2>选择关卡</h2>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭选关抽屉"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <label className="blind-mode-toggle">
          <div className="blind-mode-text">
            <span className="blind-mode-title">
              <EyeOff size={15} />
              盲拼模式（隐藏轮廓）
            </span>
            <span className="blind-mode-hint">
              仅对新开局或点击「重玩」生效，不影响进行中的关卡
            </span>
          </div>
          <input
            type="checkbox"
            checked={globalSettings.blindMode}
            onChange={(e) => onToggleBlindMode(e.target.checked)}
          />
        </label>

        <div className="level-list">
          {items.map((item) => {
            const isCurrent = item.id === currentLevel.id;
            const summary = readLevelSummary(item.id, item.stickerCount);

            return (
              <button
                key={item.id}
                type="button"
                className={`level-card${isCurrent ? ' is-active' : ''}`}
                onClick={() => {
                  if (!isCurrent && manifest.length > 0) {
                    onSelectLevel(item.id);
                  }
                  onClose();
                }}
              >
                <img
                  src={item.resolvedThumbnail}
                  alt={item.name}
                  className="level-card-thumb"
                />
                <div className="level-card-body">
                  <div className="level-card-top">
                    <span className="level-card-name">{item.name}</span>
                    <span className="level-card-stars" aria-label={`难度 ${item.difficulty} 星`}>
                      {renderDifficultyStars(item.difficulty)}
                    </span>
                  </div>
                  {item.subtitle && (
                    <div className="level-card-sub">{item.subtitle}</div>
                  )}
                  <div className="level-card-stats">
                    <span className="level-card-progress">
                      {summary.completed && <CheckCircle2 size={13} />}
                      {summary.placedCount} / {item.stickerCount}
                    </span>
                    <span className="level-card-best">
                      普通 {formatBestTime(summary.bestNormal)} · 盲拼{' '}
                      {formatBestTime(summary.bestBlind)}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
