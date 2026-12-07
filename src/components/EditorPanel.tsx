import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FlipHorizontal2,
  Layers,
  LocateFixed,
  Minus,
  Move,
  Plus,
  Share2,
  SlidersHorizontal,
  Wrench,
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
  isCanvasDragging?: boolean;
  onToggleCollapsed?: () => void;
  onFocusSticker?: (stickerId: string) => void;
  onStageFilterChange: (stage: number | 'all') => void;
  onSelectSticker: (stickerId: string | null) => void;
  onUpdateSticker: (stickerId: string, patch: Partial<StickerDef>) => void;
  onReplaceStickers: (nextStickers: StickerDef[]) => void;
}

type MobileEditorTab = 'transform' | 'layers' | 'advanced' | 'export';

function clampScale(val: number): number {
  if (!Number.isFinite(val)) return 1;
  return Math.max(0.05, Math.min(3, Number(val.toFixed(2))));
}

function clampSnapRadius(val: number): number {
  if (!Number.isFinite(val)) return 60;
  return Math.max(10, Math.min(220, Math.round(val)));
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

function useCompactMobileEditor(): boolean {
  const [isCompact, setIsCompact] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(max-width: 767px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsCompact(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isCompact;
}

export function EditorPanel({
  level,
  rawLevel,
  selectedStickerId,
  stageFilter,
  collapsed = false,
  isCanvasDragging = false,
  onToggleCollapsed,
  onFocusSticker,
  onStageFilterChange,
  onSelectSticker,
  onUpdateSticker,
  onReplaceStickers,
}: EditorPanelProps) {
  const isCompactMobile = useCompactMobileEditor();
  const [copied, setCopied] = useState(false);
  const [nudgeStep, setNudgeStep] = useState<1 | 10>(1);
  const [mobileTab, setMobileTab] = useState<MobileEditorTab>(
    selectedStickerId ? 'transform' : 'layers'
  );
  const prevSelectedIdRef = useRef<string | null>(selectedStickerId);

  const canNativeShare = useMemo(
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    []
  );

  // 手机端：从未选中态点击画布选中贴纸时，自动切到「调整」分页减少操作步骤
  useEffect(() => {
    const prev = prevSelectedIdRef.current;
    prevSelectedIdRef.current = selectedStickerId;
    if (isCompactMobile && !prev && selectedStickerId) {
      setMobileTab('transform');
    }
  }, [isCompactMobile, selectedStickerId]);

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

  const handleStepSticker = useCallback(
    (direction: -1 | 1) => {
      if (layerListStickers.length === 0) return;
      const currentIdx = selectedStickerId
        ? layerListStickers.findIndex((s) => s.id === selectedStickerId)
        : -1;
      const nextIdx =
        currentIdx === -1
          ? 0
          : (currentIdx + direction + layerListStickers.length) %
            layerListStickers.length;
      const next = layerListStickers[nextIdx];
      if (next) {
        onSelectSticker(next.id);
        onFocusSticker?.(next.id);
      }
    },
    [layerListStickers, onFocusSticker, onSelectSticker, selectedStickerId]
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

  const handleShareJson = useCallback(async () => {
    const jsonText = buildExportableLevelJson(level, rawLevel);
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      handleDownloadJson();
      return;
    }
    try {
      const file = new File([jsonText], `${level.id}-level.json`, {
        type: 'application/json',
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `${level.name} level.json`,
        });
        return;
      }
      await navigator.share({
        title: `${level.name} level.json`,
        text: jsonText,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      handleDownloadJson();
    }
  }, [handleDownloadJson, level, rawLevel]);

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

  const handleAdjustScale = useCallback(
    (delta: number) => {
      if (!selectedSticker) return;
      const next = clampScale((selectedSticker.scale ?? 1) + delta);
      onUpdateSticker(selectedSticker.id, { scale: next });
    },
    [onUpdateSticker, selectedSticker]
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

  // ==================== 手机端极简分页底部编辑器 ====================
  if (isCompactMobile) {
    const mobileSheetClass = `editor-panel is-mobile-sheet${
      isCanvasDragging ? ' is-canvas-dragging' : ''
    }`;
    const selectableStages = Array.from(
      new Set([...stages, maxStage + 1])
    ).slice(0, 5);

    return (
      <aside className={mobileSheetClass} data-testid="editor-panel">
        {/* 顶部拖拽握把（点击即可收起，快速看完整画布） */}
        {onToggleCollapsed && (
          <button
            type="button"
            className="mobile-editor-handle-btn"
            aria-label="收起编辑器"
            onClick={onToggleCollapsed}
          >
            <span className="mobile-editor-handle-bar" />
          </button>
        )}

        {/* 紧凑选中贴纸切换栏 */}
        <div className="mobile-editor-topbar">
          <div className="mobile-sticker-switcher">
            <button
              type="button"
              className="mobile-icon-btn"
              data-testid="btn-editor-prev"
              aria-label="上一张贴纸"
              disabled={layerListStickers.length === 0}
              onClick={() => handleStepSticker(-1)}
            >
              <ChevronLeft size={16} />
            </button>
            <button
              type="button"
              className="mobile-selected-pill"
              onClick={() => setMobileTab('layers')}
              title="点击打开图层列表"
            >
              {selectedSticker ? (
                <>
                  <span className="mobile-selected-name">
                    {selectedSticker.name}
                  </span>
                  <span className="mobile-selected-meta">
                    S{selectedSticker.stage} · z{selectedSticker.zIndex}
                  </span>
                </>
              ) : (
                <span className="mobile-selected-placeholder">
                  点画布或选贴纸 ({layerListStickers.length})
                </span>
              )}
            </button>
            <button
              type="button"
              className="mobile-icon-btn"
              data-testid="btn-editor-next"
              aria-label="下一张贴纸"
              disabled={layerListStickers.length === 0}
              onClick={() => handleStepSticker(1)}
            >
              <ChevronRight size={16} />
            </button>
          </div>

          <div className="mobile-editor-quick-actions">
            {selectedSticker && onFocusSticker && (
              <button
                type="button"
                className="mobile-icon-btn"
                data-testid="btn-editor-focus"
                aria-label="画布定位到当前贴纸"
                title="定位到当前贴纸"
                onClick={() => onFocusSticker(selectedSticker.id)}
              >
                <LocateFixed size={16} />
              </button>
            )}
            {onToggleCollapsed && (
              <button
                type="button"
                className="mobile-icon-btn"
                data-testid="btn-collapse-editor"
                aria-label="收起关卡编辑器"
                title="收起编辑器"
                onClick={onToggleCollapsed}
              >
                <ChevronDown size={17} />
              </button>
            )}
          </div>
        </div>

        {/* 4 宫格底栏模式切换：调整 / 图层 / 高级 / 导出 */}
        <div
          className="mobile-editor-tabs"
          role="tablist"
          aria-label="编辑功能分区"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'transform'}
            data-testid="tab-transform"
            className={`mobile-editor-tab${mobileTab === 'transform' ? ' is-active' : ''}`}
            onClick={() => setMobileTab('transform')}
          >
            <Move size={14} />
            <span>调整</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'layers'}
            data-testid="tab-layers"
            className={`mobile-editor-tab${mobileTab === 'layers' ? ' is-active' : ''}`}
            onClick={() => setMobileTab('layers')}
          >
            <Layers size={14} />
            <span>图层</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'advanced'}
            data-testid="tab-advanced"
            className={`mobile-editor-tab${mobileTab === 'advanced' ? ' is-active' : ''}`}
            onClick={() => setMobileTab('advanced')}
          >
            <Wrench size={14} />
            <span>高级</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'export'}
            data-testid="tab-export"
            className={`mobile-editor-tab${mobileTab === 'export' ? ' is-active' : ''}`}
            onClick={() => setMobileTab('export')}
          >
            <Download size={14} />
            <span>导出</span>
            {!validation.valid && (
              <span className="mobile-tab-badge" aria-label="校验异常">
                {validation.errors.length}
              </span>
            )}
          </button>
        </div>

        {/* 仅渲染当前激活分区：告别冗长滚动 */}
        <div className="mobile-editor-body">
          {mobileTab === 'transform' && (
            selectedSticker ? (
              <div className="mobile-tab-stack">
                {/* 位置微调行 */}
                <div className="mobile-control-card">
                  <div className="mobile-control-row-head">
                    <span className="mobile-control-label">
                      位置 · X {selectedSticker.targetX} / Y{' '}
                      {selectedSticker.targetY}
                    </span>
                    <div
                      className="editor-step-toggle"
                      role="group"
                      aria-label="微调步长"
                    >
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
                      className="mobile-pad-btn"
                      data-testid="btn-nudge-left"
                      aria-label={`向左微调 ${nudgeStep} 像素`}
                      onClick={() => handleNudge(-1, 0)}
                    >
                      <ArrowLeft size={16} />
                    </button>
                    <button
                      type="button"
                      className="mobile-pad-btn"
                      data-testid="btn-nudge-up"
                      aria-label={`向上微调 ${nudgeStep} 像素`}
                      onClick={() => handleNudge(0, -1)}
                    >
                      <ArrowUp size={16} />
                    </button>
                    <button
                      type="button"
                      className="mobile-pad-btn"
                      data-testid="btn-nudge-down"
                      aria-label={`向下微调 ${nudgeStep} 像素`}
                      onClick={() => handleNudge(0, 1)}
                    >
                      <ArrowDown size={16} />
                    </button>
                    <button
                      type="button"
                      className="mobile-pad-btn"
                      data-testid="btn-nudge-right"
                      aria-label={`向右微调 ${nudgeStep} 像素`}
                      onClick={() => handleNudge(1, 0)}
                    >
                      <ArrowRight size={16} />
                    </button>
                  </div>
                </div>

                {/* 缩放与水平翻转行 */}
                <div className="mobile-control-card">
                  <div className="mobile-control-row-head">
                    <span className="mobile-control-label">
                      缩放 {currentScale.toFixed(2)}x
                    </span>
                    <button
                      type="button"
                      data-testid="btn-flip-x"
                      className={`mobile-toggle-chip${
                        selectedSticker.flipX ? ' is-active' : ''
                      }`}
                      onClick={() =>
                        onUpdateSticker(selectedSticker.id, {
                          flipX: !selectedSticker.flipX,
                        })
                      }
                    >
                      <FlipHorizontal2 size={14} />
                      <span>{selectedSticker.flipX ? '已翻转' : '水平翻转'}</span>
                    </button>
                  </div>
                  <div className="mobile-slider-row">
                    <button
                      type="button"
                      className="mobile-stepper-btn"
                      data-testid="btn-scale-dec"
                      aria-label="缩小贴纸"
                      onClick={() => handleAdjustScale(-0.05)}
                    >
                      <Minus size={15} />
                    </button>
                    <input
                      type="range"
                      aria-label="scale 滑块"
                      className="mobile-range-input"
                      min={0.05}
                      max={3}
                      step={0.01}
                      value={currentScale}
                      onChange={(e) =>
                        onUpdateSticker(selectedSticker.id, {
                          scale: clampScale(Number(e.target.value)),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="mobile-stepper-btn"
                      data-testid="btn-scale-inc"
                      aria-label="放大贴纸"
                      onClick={() => handleAdjustScale(0.05)}
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="mobile-empty-card">
                <p>在上方画布轻点任意贴纸即可直接拖动或精调位置与大小。</p>
                {layerListStickers.length > 0 && (
                  <button
                    type="button"
                    className="editor-action-btn is-primary"
                    onClick={() => {
                      const first = layerListStickers[0];
                      onSelectSticker(first.id);
                      onFocusSticker?.(first.id);
                    }}
                  >
                    选中第一张贴纸开始调整
                  </button>
                )}
              </div>
            )
          )}

          {mobileTab === 'layers' && (
            <div className="mobile-tab-stack">
              {selectedSticker && (
                <>
                  <div className="mobile-layer-actions-row">
                    <button
                      type="button"
                      className="mobile-layer-pill"
                      data-testid="btn-layer-top"
                      aria-label="置顶"
                      disabled={isAtTop}
                      onClick={() => handleReorderLayer('top')}
                    >
                      <ArrowUpToLine size={13} />
                      <span>置顶</span>
                    </button>
                    <button
                      type="button"
                      className="mobile-layer-pill"
                      data-testid="btn-layer-up"
                      aria-label="上移一层"
                      disabled={isAtTop}
                      onClick={() => handleReorderLayer('up')}
                    >
                      <ArrowUp size={13} />
                      <span>上移</span>
                    </button>
                    <button
                      type="button"
                      className="mobile-layer-pill"
                      data-testid="btn-layer-down"
                      aria-label="下移一层"
                      disabled={isAtBottom}
                      onClick={() => handleReorderLayer('down')}
                    >
                      <ArrowDown size={13} />
                      <span>下移</span>
                    </button>
                    <button
                      type="button"
                      className="mobile-layer-pill"
                      data-testid="btn-layer-bottom"
                      aria-label="置底"
                      disabled={isAtBottom}
                      onClick={() => handleReorderLayer('bottom')}
                    >
                      <ArrowDownToLine size={13} />
                      <span>置底</span>
                    </button>
                  </div>

                  <div className="mobile-stage-z-bar">
                    <div className="mobile-stage-pills" role="group" aria-label="贴纸所属阶段">
                      <span className="mobile-mini-label">阶段</span>
                      {selectableStages.map((st) => (
                        <button
                          key={st}
                          type="button"
                          data-testid={`btn-stage-${st}`}
                          className={`mobile-mini-pill${
                            selectedSticker.stage === st ? ' is-active' : ''
                          }`}
                          onClick={() =>
                            onUpdateSticker(selectedSticker.id, { stage: st })
                          }
                        >
                          S{st}
                        </button>
                      ))}
                    </div>
                    <div className="mobile-z-stepper">
                      <button
                        type="button"
                        className="mobile-stepper-btn is-sm"
                        aria-label="zIndex 减 1"
                        onClick={() =>
                          onUpdateSticker(selectedSticker.id, {
                            zIndex: selectedSticker.zIndex - 1,
                          })
                        }
                      >
                        <Minus size={13} />
                      </button>
                      <span className="mobile-z-val">
                        z{selectedSticker.zIndex}
                      </span>
                      <button
                        type="button"
                        className="mobile-stepper-btn is-sm"
                        aria-label="zIndex 加 1"
                        onClick={() =>
                          onUpdateSticker(selectedSticker.id, {
                            zIndex: selectedSticker.zIndex + 1,
                          })
                        }
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  </div>
                </>
              )}

              <div className="editor-stage-tabs" role="tablist" aria-label="阶段过滤">
                <button
                  type="button"
                  className={`editor-stage-tab${stageFilter === 'all' ? ' is-active' : ''}`}
                  onClick={() => onStageFilterChange('all')}
                >
                  全部 ({level.stickers.length})
                </button>
                {stages.map((st) => (
                  <button
                    key={st}
                    type="button"
                    className={`editor-stage-tab${stageFilter === st ? ' is-active' : ''}`}
                    onClick={() => onStageFilterChange(st)}
                  >
                    S{st}
                  </button>
                ))}
              </div>

              <div
                className="editor-layer-list is-mobile-list"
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
                      onClick={() => {
                        onSelectSticker(s.id);
                        onFocusSticker?.(s.id);
                      }}
                    >
                      <span className="editor-layer-stage">S{s.stage}</span>
                      <span className="editor-layer-name">{s.name}</span>
                      <span className="editor-layer-z">z{s.zIndex}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {mobileTab === 'advanced' && (
            selectedSticker ? (
              <div className="mobile-tab-stack">
                <div className="mobile-control-card">
                  <div className="mobile-control-row-head">
                    <span className="mobile-control-label">
                      吸附半径 · {selectedSticker.snapRadius}px
                    </span>
                    <span className="mobile-mini-label">
                      总缩放 {effectiveTotalScale}
                    </span>
                  </div>
                  <div className="mobile-slider-row">
                    <button
                      type="button"
                      className="mobile-stepper-btn"
                      aria-label="减小吸附半径"
                      onClick={() =>
                        onUpdateSticker(selectedSticker.id, {
                          snapRadius: clampSnapRadius(
                            selectedSticker.snapRadius - 5
                          ),
                        })
                      }
                    >
                      <Minus size={15} />
                    </button>
                    <input
                      type="range"
                      aria-label="吸附半径滑块"
                      className="mobile-range-input"
                      min={15}
                      max={180}
                      step={5}
                      value={selectedSticker.snapRadius}
                      onChange={(e) =>
                        onUpdateSticker(selectedSticker.id, {
                          snapRadius: clampSnapRadius(Number(e.target.value)),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="mobile-stepper-btn"
                      aria-label="增大吸附半径"
                      onClick={() =>
                        onUpdateSticker(selectedSticker.id, {
                          snapRadius: clampSnapRadius(
                            selectedSticker.snapRadius + 5
                          ),
                        })
                      }
                    >
                      <Plus size={15} />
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
                </div>

                <div className="mobile-control-card">
                  <div className="mobile-control-row-head">
                    <span className="mobile-control-label">
                      前置依赖（已选 {selectedSticker.dependsOn.length}）
                    </span>
                  </div>
                  <div className="mobile-dep-chips">
                    {level.stickers
                      .filter((other) => other.id !== selectedSticker.id)
                      .map((other) => {
                        const checked = selectedSticker.dependsOn.includes(
                          other.id
                        );
                        return (
                          <button
                            key={other.id}
                            type="button"
                            className={`mobile-dep-chip${checked ? ' is-selected' : ''}`}
                            onClick={() => handleToggleDep(other.id, !checked)}
                          >
                            <span>
                              S{other.stage} {other.name}
                            </span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mobile-empty-card">
                <p>请先选中一张贴纸，再配置吸附半径与前置依赖。</p>
              </div>
            )
          )}

          {mobileTab === 'export' && (
            <div className="mobile-tab-stack">
              {validation.valid ? (
                <div className="mobile-validation-ok">
                  <CheckCircle2 size={15} />
                  <span>依赖图与阶段顺序校验正常，可安全导出。</span>
                </div>
              ) : (
                <div className="editor-validation-box" role="alert">
                  <div className="editor-validation-title">
                    <AlertTriangle size={14} />
                    <span>依赖图校验异常（{validation.errors.length}）</span>
                  </div>
                  <ul className="editor-validation-list">
                    {validation.errors.map((err, idx) => (
                      <li key={`${err.code}-${err.stickerId}-${idx}`}>
                        {err.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="mobile-export-grid">
                <button
                  type="button"
                  className="mobile-export-btn"
                  aria-label="复制 level.json"
                  onClick={() => void handleCopyJson()}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  <span>{copied ? '已复制 JSON' : '复制 JSON'}</span>
                </button>
                <button
                  type="button"
                  className="mobile-export-btn is-primary"
                  aria-label="下载 level.json"
                  onClick={handleDownloadJson}
                >
                  <Download size={15} />
                  <span>下载 level.json</span>
                </button>
                {canNativeShare && (
                  <button
                    type="button"
                    className="mobile-export-btn is-full"
                    aria-label="系统分享 level.json"
                    onClick={() => void handleShareJson()}
                  >
                    <Share2 size={15} />
                    <span>通过系统分享发送 level.json</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    );
  }

  // ==================== 桌面与平板端完整侧边栏编辑器 ====================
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
            <div>
              <strong>{selectedSticker.name}</strong>{' '}
              <code>{selectedSticker.id}</code>
            </div>
            {onFocusSticker && (
              <button
                type="button"
                className="editor-action-btn"
                aria-label="定位到当前贴纸"
                title="画布居中定位到此贴纸"
                onClick={() => onFocusSticker(selectedSticker.id)}
              >
                <LocateFixed size={13} />
                <span>定位</span>
              </button>
            )}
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

          {/* 触屏友好微调按键（平板无物理键盘时可逐像素校准） */}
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
