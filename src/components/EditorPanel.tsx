import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  Check,
  ChevronDown,
  Copy,
  Download,
  SlidersHorizontal,
} from 'lucide-react';
import type { LevelConfig, StickerDef } from '../types/level.ts';
import {
  compareStickerRenderOrder,
  reorderStickerLayer,
  type LayerReorderAction,
} from '../utils/layerOrder.ts';
import { validateLevelGraph } from '../utils/levelValidator.ts';

export interface EditorPanelProps {
  level: LevelConfig;
  rawLevel: LevelConfig;
  selectedStickerId: string | null;
  stageFilter: number | 'all';
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
  onStageFilterChange: (stage: number | 'all') => void;
  onSelectSticker: (stickerId: string | null) => void;
  onUpdateSticker: (stickerId: string, patch: Partial<StickerDef>) => void;
  onReplaceStickers: (nextStickers: StickerDef[]) => void;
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
  collapsed = false,
  onToggleCollapsed,
  onStageFilterChange,
  onSelectSticker,
  onUpdateSticker,
  onReplaceStickers,
}: EditorPanelProps) {
  const [copied, setCopied] = useState(false);
  const [nudgeStep, setNudgeStep] = useState<1 | 10>(1);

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

  const visibleStickers = useMemo(() => {
    return level.stickers
      .filter((s) => stageFilter === 'all' || s.stage === stageFilter)
      .sort(compareStickerRenderOrder);
  }, [level.stickers, stageFilter]);

  const visibleStickerIds = useMemo(
    () => new Set(visibleStickers.map((s) => s.id)),
    [visibleStickers]
  );

  const layerListStickers = useMemo(
    () => [...visibleStickers].reverse(),
    [visibleStickers]
  );

  const selectedVisibleIndex = useMemo(() => {
    if (!selectedStickerId) return -1;
    return visibleStickers.findIndex((s) => s.id === selectedStickerId);
  }, [visibleStickers, selectedStickerId]);

  const isAtTop =
    selectedVisibleIndex === -1 ||
    selectedVisibleIndex >= visibleStickers.length - 1;
  const isAtBottom = selectedVisibleIndex <= 0;

  const handleReorderLayer = useCallback(
    (action: LayerReorderAction) => {
      if (!selectedSticker) return;
      const nextStickers = reorderStickerLayer(
        level.stickers,
        selectedSticker.id,
        action,
        stageFilter === 'all' ? undefined : visibleStickerIds
      );
      if (nextStickers !== level.stickers) {
        onReplaceStickers(nextStickers);
      }
    },
    [
      level.stickers,
      onReplaceStickers,
      selectedSticker,
      stageFilter,
      visibleStickerIds,
    ]
  );

  // 键盘微调（方向键 1px / Shift+方向键 10px）与图层快捷调整（[ / ] / Shift+[ / Shift+]），输入框聚焦时屏蔽
  useEffect(() => {
    if (!selectedSticker) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;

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

      if (e.key === '}' || (e.code === 'BracketRight' && e.shiftKey)) {
        e.preventDefault();
        handleReorderLayer('top');
        return;
      }
      if (e.key === '{' || (e.code === 'BracketLeft' && e.shiftKey)) {
        e.preventDefault();
        handleReorderLayer('bottom');
        return;
      }
      if (e.key === ']' || (e.code === 'BracketRight' && !e.shiftKey)) {
        e.preventDefault();
        handleReorderLayer('up');
        return;
      }
      if (e.key === '[' || (e.code === 'BracketLeft' && !e.shiftKey)) {
        e.preventDefault();
        handleReorderLayer('down');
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
  }, [selectedSticker, onUpdateSticker, handleReorderLayer]);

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

  const handleNudge = useCallback(
    (dx: number, dy: number) => {
      if (!selectedSticker) return;
      onUpdateSticker(selectedSticker.id, {
        targetX: Math.round(selectedSticker.targetX + dx * nudgeStep),
        targetY: Math.round(selectedSticker.targetY + dy * nudgeStep),
      });
    },
    [nudgeStep, onUpdateSticker, selectedSticker]
  );

  const currentScale = selectedSticker?.scale ?? 1;
  const currentBakedScale = selectedSticker?.bakedScale ?? 1;
  const effectiveTotalScale = Number(
    (currentBakedScale * currentScale).toFixed(4)
  );

  if (collapsed) {
    return (
      <button
        type="button"
        className="editor-expand-pill"
        data-testid="btn-expand-editor"
        aria-label="展开关卡编辑器"
        onClick={onToggleCollapsed}
      >
        <SlidersHorizontal size={16} />
        <span>
          {selectedSticker ? `编辑：${selectedSticker.name}` : '展开编辑器'}
        </span>
      </button>
    );
  }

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
          {onToggleCollapsed && (
            <button
              type="button"
              className="editor-action-btn editor-collapse-btn"
              data-testid="btn-collapse-editor"
              aria-label="收起关卡编辑器"
              title="收起面板以查看完整画布"
              onClick={onToggleCollapsed}
            >
              <ChevronDown size={15} />
            </button>
          )}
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

      {/* 图层列表（按渲染顶层 → 底层倒序展示） */}
      <div className="editor-field-row">
        <div className="editor-layer-list-header">
          <span className="editor-label">图层列表（顶层 → 底层）</span>
          <span className="editor-layer-count">{layerListStickers.length}</span>
        </div>
        <div
          className="editor-layer-list"
          role="listbox"
          aria-label="图层列表"
          data-testid="editor-layer-list"
        >
          {layerListStickers.map((s) => {
            const isSelected = s.id === selectedStickerId;
            return (
              <button
                key={s.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                className={`editor-layer-item${isSelected ? ' is-selected' : ''}`}
                data-testid={`layer-item-${s.id}`}
                onClick={() => onSelectSticker(s.id)}
              >
                <span className="editor-layer-stage">[S{s.stage}]</span>
                <span className="editor-layer-name">{s.name}</span>
                <span className="editor-layer-z">z{s.zIndex}</span>
              </button>
            );
          })}
        </div>
      </div>

      {selectedSticker ? (
        <div className="editor-inspector">
          <div className="editor-selected-meta">
            <strong>{selectedSticker.name}</strong>
            <code>{selectedSticker.id}</code>
          </div>

          {/* 图层层级 (zIndex) 与一键重排按钮 */}
          <div className="editor-layer-section">
            <label className="editor-num-field editor-layer-input-row">
              <span>图层层级 (zIndex)</span>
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
            <div className="editor-layer-actions">
              <button
                type="button"
                className="editor-layer-btn"
                data-testid="btn-layer-top"
                aria-label="置顶"
                title="置顶 (Shift + ])"
                disabled={isAtTop}
                onClick={() => handleReorderLayer('top')}
              >
                <ArrowUpToLine size={13} />
                <span>置顶</span>
              </button>
              <button
                type="button"
                className="editor-layer-btn"
                data-testid="btn-layer-up"
                aria-label="上移一层"
                title="上移一层 (])"
                disabled={isAtTop}
                onClick={() => handleReorderLayer('up')}
              >
                <ArrowUp size={13} />
                <span>上移一层</span>
              </button>
              <button
                type="button"
                className="editor-layer-btn"
                data-testid="btn-layer-down"
                aria-label="下移一层"
                title="下移一层 ([)"
                disabled={isAtBottom}
                onClick={() => handleReorderLayer('down')}
              >
                <ArrowDown size={13} />
                <span>下移一层</span>
              </button>
              <button
                type="button"
                className="editor-layer-btn"
                data-testid="btn-layer-bottom"
                aria-label="置底"
                title="置底 (Shift + [)"
                disabled={isAtBottom}
                onClick={() => handleReorderLayer('bottom')}
              >
                <ArrowDownToLine size={13} />
                <span>置底</span>
              </button>
            </div>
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

          {/* 触屏友好微调按键（手机/平板无物理键盘时可逐像素校准） */}
          <div className="editor-nudge-section">
            <div className="editor-nudge-header">
              <span className="editor-label">位置微调</span>
              <div className="editor-step-toggle" role="group" aria-label="微调步长">
                <button
                  type="button"
                  className={`editor-step-btn${nudgeStep === 1 ? ' is-active' : ''}`}
                  onClick={() => setNudgeStep(1)}
                >
                  1px
                </button>
                <button
                  type="button"
                  className={`editor-step-btn${nudgeStep === 10 ? ' is-active' : ''}`}
                  onClick={() => setNudgeStep(10)}
                >
                  10px
                </button>
              </div>
            </div>
            <div className="editor-nudge-pad">
              <button
                type="button"
                className="editor-layer-btn"
                aria-label={`向左微调 ${nudgeStep} 像素`}
                onClick={() => handleNudge(-1, 0)}
              >
                <ArrowLeft size={14} />
              </button>
              <button
                type="button"
                className="editor-layer-btn"
                aria-label={`向上微调 ${nudgeStep} 像素`}
                onClick={() => handleNudge(0, -1)}
              >
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                className="editor-layer-btn"
                aria-label={`向下微调 ${nudgeStep} 像素`}
                onClick={() => handleNudge(0, 1)}
              >
                <ArrowDown size={14} />
              </button>
              <button
                type="button"
                className="editor-layer-btn"
                aria-label={`向右微调 ${nudgeStep} 像素`}
                onClick={() => handleNudge(1, 0)}
              >
                <ArrowRight size={14} />
              </button>
            </div>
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
            方向键微调 1px · Shift + 方向键微调 10px · ] / [ 上移/下移一层 ·
            Shift + ] / [ 置顶/置底
          </div>
        </div>
      ) : (
        <div className="editor-empty-tip">
          点击画布中的贴纸或从上方图层列表选择贴纸，即可校准坐标、缩放、层级与前置依赖。
        </div>
      )}
    </aside>
  );
}

export default EditorPanel;
