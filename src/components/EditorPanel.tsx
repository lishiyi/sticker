import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, Download } from 'lucide-react';
import type { LevelConfig, StickerDef } from '../types/level.ts';
import { validateLevelGraph } from '../utils/levelValidator.ts';

export interface EditorPanelProps {
  level: LevelConfig;
  rawLevel: LevelConfig;
  selectedStickerId: string | null;
  stageFilter: number | 'all';
  onStageFilterChange: (stage: number | 'all') => void;
  onSelectSticker: (stickerId: string | null) => void;
  onUpdateSticker: (stickerId: string, patch: Partial<StickerDef>) => void;
}

function clampScale(val: number): number {
  if (!Number.isFinite(val)) return 1;
  return Math.max(0.05, Math.min(3, Number(val.toFixed(2))));
}

function buildExportableLevelJson(
  level: LevelConfig,
  rawLevel: LevelConfig
): string {
  const rawImageById = new Map(rawLevel.stickers.map((s) => [s.id, s.image]));
  const exportConfig: LevelConfig = {
    ...level,
    baseImage:
      rawLevel.id === level.id ? rawLevel.baseImage : level.baseImage,
    stickers: level.stickers.map((s) => ({
      ...s,
      image:
        rawLevel.id === level.id
          ? (rawImageById.get(s.id) ?? s.image)
          : s.image,
    })),
  };
  return `${JSON.stringify(exportConfig, null, 2)}\n`;
}

export function EditorPanel({
  level,
  rawLevel,
  selectedStickerId,
  stageFilter,
  onStageFilterChange,
  onSelectSticker,
  onUpdateSticker,
}: EditorPanelProps) {
  const [copied, setCopied] = useState(false);

  const selectedSticker = useMemo(
    () => level.stickers.find((s) => s.id === selectedStickerId) ?? null,
    [level.stickers, selectedStickerId]
  );

  const maxStage = useMemo(() => {
    return Math.max(
      1,
      level.stickers.reduce((acc, s) => Math.max(acc, s.stage), 1)
    );
  }, [level.stickers]);

  const stages = useMemo(
    () => Array.from({ length: maxStage }, (_, idx) => idx + 1),
    [maxStage]
  );

  const validation = useMemo(() => validateLevelGraph(level), [level]);

  // 键盘方向键 1px / Shift+方向键 10px 像素微调（输入框聚焦时屏蔽）
  useEffect(() => {
    if (!selectedSticker) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' ||
          active.tagName === 'TEXTAREA' ||
          active.tagName === 'SELECT' ||
          active.isContentEditable)
      ) {
        return;
      }

      const step = e.shiftKey ? 10 : 1;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      else return;

      e.preventDefault();
      onUpdateSticker(selectedSticker.id, {
        targetX: Math.round(selectedSticker.targetX + dx),
        targetY: Math.round(selectedSticker.targetY + dy),
      });
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedSticker, onUpdateSticker]);

  const handleCopyJson = useCallback(async () => {
    const jsonText = buildExportableLevelJson(level, rawLevel);
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // 剪贴板不可用时退化为触发下载
      const blob = new Blob([jsonText], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'level.json';
      a.click();
      URL.revokeObjectURL(url);
    }
  }, [level, rawLevel]);

  const handleDownloadJson = useCallback(() => {
    const jsonText = buildExportableLevelJson(level, rawLevel);
    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'level.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [level, rawLevel]);

  const handleToggleDep = useCallback(
    (depId: string, checked: boolean) => {
      if (!selectedSticker) return;
      const nextDeps = checked
        ? Array.from(new Set([...selectedSticker.dependsOn, depId]))
        : selectedSticker.dependsOn.filter((id) => id !== depId);
      onUpdateSticker(selectedSticker.id, { dependsOn: nextDeps });
    },
    [selectedSticker, onUpdateSticker]
  );

  const visibleStickers = useMemo(() => {
    return level.stickers
      .filter((s) => stageFilter === 'all' || s.stage === stageFilter)
      .sort((a, b) => a.zIndex - b.zIndex || a.id.localeCompare(b.id));
  }, [level.stickers, stageFilter]);

  const currentScale = selectedSticker?.scale ?? 1;
  const currentBakedScale = selectedSticker?.bakedScale ?? 1;
  const effectiveTotalScale = Number(
    (currentBakedScale * currentScale).toFixed(4)
  );

  return (
    <aside className="editor-panel" data-testid="editor-panel">
      <div className="editor-panel-header">
        <div className="editor-panel-title">关卡编辑器</div>
        <div className="editor-export-actions">
          <button
            type="button"
            className="editor-action-btn"
            aria-label="复制 level.json"
            onClick={() => void handleCopyJson()}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            <span>{copied ? '已复制' : '复制 JSON'}</span>
          </button>
          <button
            type="button"
            className="editor-action-btn is-primary"
            aria-label="下载 level.json"
            onClick={handleDownloadJson}
          >
            <Download size={14} />
            <span>下载 level.json</span>
          </button>
        </div>
      </div>

      {/* 阶段过滤 */}
      <div className="editor-stage-tabs" role="tablist" aria-label="阶段过滤">
        <button
          type="button"
          className={`editor-stage-tab${stageFilter === 'all' ? ' is-active' : ''}`}
          onClick={() => onStageFilterChange('all')}
        >
          全部
        </button>
        {stages.map((st) => (
          <button
            key={st}
            type="button"
            className={`editor-stage-tab${stageFilter === st ? ' is-active' : ''}`}
            onClick={() => onStageFilterChange(st)}
          >
            Stage {st}
          </button>
        ))}
      </div>

      {/* 依赖图实时校验警告 */}
      {!validation.valid && (
        <div className="editor-validation-box" role="alert">
          <div className="editor-validation-title">
            <AlertTriangle size={14} />
            <span>依赖图校验异常（{validation.errors.length}）</span>
          </div>
          <ul className="editor-validation-list">
            {validation.errors.map((err, idx) => (
              <li key={`${err.code}-${err.stickerId}-${idx}`}>{err.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 贴纸快速选择下拉 */}
      <div className="editor-field-row">
        <label className="editor-label" htmlFor="editor-sticker-select">
          当前贴纸
        </label>
        <select
          id="editor-sticker-select"
          className="editor-select"
          value={selectedStickerId ?? ''}
          onChange={(e) => onSelectSticker(e.target.value || null)}
        >
          <option value="">-- 点击画布贴纸或在此选择 --</option>
          {visibleStickers.map((s) => (
            <option key={s.id} value={s.id}>
              [S{s.stage} · z{s.zIndex}] {s.name} ({s.id})
            </option>
          ))}
        </select>
      </div>

      {selectedSticker ? (
        <div className="editor-inspector">
          <div className="editor-selected-meta">
            <strong>{selectedSticker.name}</strong>
            <code>{selectedSticker.id}</code>
          </div>

          <div className="editor-grid-2">
            <label className="editor-num-field">
              <span>targetX</span>
              <input
                type="number"
                name="targetX"
                value={selectedSticker.targetX}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    onUpdateSticker(selectedSticker.id, {
                      targetX: Math.round(v),
                    });
                  }
                }}
              />
            </label>
            <label className="editor-num-field">
              <span>targetY</span>
              <input
                type="number"
                name="targetY"
                value={selectedSticker.targetY}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    onUpdateSticker(selectedSticker.id, {
                      targetY: Math.round(v),
                    });
                  }
                }}
              />
            </label>
            <label className="editor-num-field">
              <span>zIndex</span>
              <input
                type="number"
                name="zIndex"
                value={selectedSticker.zIndex}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    onUpdateSticker(selectedSticker.id, {
                      zIndex: Math.round(v),
                    });
                  }
                }}
              />
            </label>
            <label className="editor-num-field">
              <span>stage</span>
              <input
                type="number"
                name="stage"
                min={1}
                value={selectedSticker.stage}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 1) {
                    onUpdateSticker(selectedSticker.id, {
                      stage: Math.round(v),
                    });
                  }
                }}
              />
            </label>
            <label className="editor-num-field">
              <span>snapRadius</span>
              <input
                type="number"
                name="snapRadius"
                min={10}
                value={selectedSticker.snapRadius}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 1) {
                    onUpdateSticker(selectedSticker.id, {
                      snapRadius: Math.round(v),
                    });
                  }
                }}
              />
            </label>
          </div>

          {/* scale 滑块 (0.05 - 3.0) + 同步数字框 */}
          <div className="editor-scale-section">
            <div className="editor-scale-header">
              <span>scale（临时缩放）</span>
              <input
                type="number"
                name="scale"
                aria-label="scale 数值"
                className="editor-scale-number"
                min={0.05}
                max={3}
                step={0.01}
                value={currentScale}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) {
                    onUpdateSticker(selectedSticker.id, {
                      scale: clampScale(v),
                    });
                  }
                }}
              />
            </div>
            <input
              type="range"
              aria-label="scale 滑块"
              min={0.05}
              max={3}
              step={0.01}
              value={currentScale}
              onChange={(e) => {
                onUpdateSticker(selectedSticker.id, {
                  scale: clampScale(Number(e.target.value)),
                });
              }}
            />
            <div className="editor-scale-meta">
              <span>bakedScale: {currentBakedScale}</span>
              <span>有效总缩放: {effectiveTotalScale}</span>
            </div>
          </div>

          {/* flipX */}
          <label className="editor-checkbox-row">
            <input
              type="checkbox"
              name="flipX"
              checked={Boolean(selectedSticker.flipX)}
              onChange={(e) =>
                onUpdateSticker(selectedSticker.id, {
                  flipX: e.target.checked,
                })
              }
            />
            <div>
              <span>水平翻转（flipX）</span>
              <div className="editor-hint-text">
                仅建议用于对称或无强方向光物件
              </div>
            </div>
          </label>

          {/* dependsOn 多选 */}
          <div className="editor-deps-section">
            <div className="editor-label">前置依赖（dependsOn）</div>
            <div className="editor-deps-list">
              {level.stickers
                .filter((other) => other.id !== selectedSticker.id)
                .map((other) => {
                  const checked = selectedSticker.dependsOn.includes(other.id);
                  return (
                    <label key={other.id} className="editor-dep-item">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          handleToggleDep(other.id, e.target.checked)
                        }
                      />
                      <span>
                        [S{other.stage}] {other.name} ({other.id})
                      </span>
                    </label>
                  );
                })}
            </div>
          </div>

          <div className="editor-nudge-tip">
            方向键微调 1px · Shift + 方向键微调 10px
          </div>
        </div>
      ) : (
        <div className="editor-empty-tip">
          点击画布中的贴纸或从上方下拉框选择贴纸，即可校准坐标、缩放、层级与前置依赖。
        </div>
      )}
    </aside>
  );
}

export default EditorPanel;
