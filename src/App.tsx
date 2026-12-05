import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, RotateCcw, Search, Volume2, VolumeX } from 'lucide-react';
import type { GameMode } from './types/level.ts';
import { getMockLevel } from './utils/mockLevel.ts';
import { worldToScreen } from './utils/geometry.ts';
import { soundEngine } from './utils/sound.ts';
import { useLevelGame } from './hooks/useLevelGame.ts';
import { SceneCanvas, type SceneCanvasHandle } from './components/SceneCanvas.tsx';
import { StickerTray } from './components/StickerTray.tsx';

const HINT_COOLDOWN_SECONDS = 5;
const FIRST_STEP_GUIDE_MS = 3000;

interface FirstStepGuideCoords {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
}

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseUrlFlags(): {
  mode: GameMode;
  isE2E: boolean;
  levelParam: string | null;
} {
  const params = new URLSearchParams(window.location.search);
  const mode: GameMode = params.get('editor') === '1' ? 'editor' : 'play';
  const isE2E = params.get('e2e') === '1';
  const levelParam = params.get('level');
  return { mode, isE2E, levelParam };
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function App() {
  const { mode, isE2E } = useMemo(() => parseUrlFlags(), []);
  // Phase 2 使用零美术依赖 4 贴纸占位测试关（支持 ?level=__mock__ 与默认进入）
  const initialLevel = useMemo(() => getMockLevel(), []);

  const {
    level,
    save,
    globalSettings,
    currentStage,
    maxStage,
    placedIdSet,
    placedStickers,
    activeStickers,
    isComplete,
    placeSticker,
    resetProgress,
    updateGlobalSettings,
    updateSticker,
  } = useLevelGame(initialLevel, mode);

  const canvasRef = useRef<SceneCanvasHandle | null>(null);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(
    null
  );
  const [hintCooldown, setHintCooldown] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [firstStepGuide, setFirstStepGuide] =
    useState<FirstStepGuideCoords | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const stageSoundTimerRef = useRef<number | null>(null);
  const guideStartTimerRef = useRef<number | null>(null);
  const guideEndTimerRef = useRef<number | null>(null);
  const hasGuidedSessionRef = useRef(false);

  // 同步全局静音设置至 Web Audio 音效引擎
  useEffect(() => {
    soundEngine.setMuted(globalSettings.muted);
  }, [globalSettings.muted]);

  // 放大镜提示 5 秒冷却倒计时
  useEffect(() => {
    if (hintCooldown <= 0) return;
    const timerId = window.setTimeout(() => {
      setHintCooldown((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearTimeout(timerId);
  }, [hintCooldown]);

  // 清理所有 App 级定时器
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (stageSoundTimerRef.current !== null) {
        window.clearTimeout(stageSoundTimerRef.current);
      }
      if (guideStartTimerRef.current !== null) {
        window.clearTimeout(guideStartTimerRef.current);
      }
      if (guideEndTimerRef.current !== null) {
        window.clearTimeout(guideEndTimerRef.current);
      }
    };
  }, []);

  const dismissFirstStepGuide = useCallback(() => {
    if (guideStartTimerRef.current !== null) {
      window.clearTimeout(guideStartTimerRef.current);
      guideStartTimerRef.current = null;
    }
    if (guideEndTimerRef.current !== null) {
      window.clearTimeout(guideEndTimerRef.current);
      guideEndTimerRef.current = null;
    }
    setFirstStepGuide(null);
  }, []);

  // 任意贴纸贴上后永久关闭本会话首步引导
  useEffect(() => {
    if (placedStickers.length > 0) {
      hasGuidedSessionRef.current = true;
      dismissFirstStepGuide();
    }
  }, [placedStickers.length, dismissFirstStepGuide]);

  // 零文字 3 秒首步引导：placedIds 为空且本会话尚未引导过时展示
  useEffect(() => {
    if (
      mode !== 'play' ||
      isComplete ||
      isE2E ||
      prefersReducedMotion() ||
      hasGuidedSessionRef.current ||
      save.placedIds.length > 0 ||
      activeStickers.length === 0
    ) {
      return;
    }

    const firstSticker = activeStickers[0];
    guideStartTimerRef.current = window.setTimeout(() => {
      guideStartTimerRef.current = null;
      if (hasGuidedSessionRef.current) return;

      const view = canvasRef.current?.getViewportTransform();
      const trayEl = document.querySelector<HTMLElement>(
        `[data-testid="tray-item-${firstSticker.id}"]`
      );
      if (!view || !trayEl) return;

      const trayRect = trayEl.getBoundingClientRect();
      const targetPt = worldToScreen(
        firstSticker.targetX,
        firstSticker.targetY,
        view
      );

      hasGuidedSessionRef.current = true;
      setFirstStepGuide({
        startX: trayRect.left + trayRect.width / 2,
        startY: trayRect.top + trayRect.height / 2,
        endX: targetPt.clientX,
        endY: targetPt.clientY,
      });

      guideEndTimerRef.current = window.setTimeout(() => {
        guideEndTimerRef.current = null;
        setFirstStepGuide(null);
      }, FIRST_STEP_GUIDE_MS);
    }, 450);

    return () => {
      if (guideStartTimerRef.current !== null) {
        window.clearTimeout(guideStartTimerRef.current);
        guideStartTimerRef.current = null;
      }
    };
  }, [mode, isComplete, isE2E, save.placedIds.length, activeStickers]);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 1800);
  }, []);

  const handleToggleMute = useCallback(() => {
    const nextMuted = !globalSettings.muted;
    soundEngine.setMuted(nextMuted);
    updateGlobalSettings({ muted: nextMuted });
  }, [globalSettings.muted, updateGlobalSettings]);

  const handleHint = useCallback(() => {
    if (hintCooldown > 0 || activeStickers.length === 0) return;
    dismissFirstStepGuide();
    const target = activeStickers[0];
    canvasRef.current?.focusHint(target.id);
    setHintCooldown(HINT_COOLDOWN_SECONDS);
  }, [activeStickers, dismissFirstStepGuide, hintCooldown]);

  const handleDragStart = useCallback(
    (stickerId: string) => {
      dismissFirstStepGuide();
      canvasRef.current?.beginStickerDrag(stickerId);
    },
    [dismissFirstStepGuide]
  );

  const handleDragMove = useCallback(
    (
      stickerId: string,
      effectiveClientX: number,
      effectiveClientY: number,
      pointerType: string
    ) => {
      canvasRef.current?.updateStickerDrag(
        stickerId,
        effectiveClientX,
        effectiveClientY,
        pointerType
      );
    },
    []
  );

  const handleDragEnd = useCallback(() => {
    canvasRef.current?.endStickerDrag();
  }, []);

  const handleDropSticker = useCallback(
    (
      stickerId: string,
      effectiveClientX: number,
      effectiveClientY: number,
      pointerType: string
    ): boolean => {
      const result = canvasRef.current?.tryDropSticker(
        stickerId,
        effectiveClientX,
        effectiveClientY,
        pointerType
      );

      if (result?.hit) {
        const prevStage = currentStage;
        const placed = placeSticker(stickerId);
        if (placed) {
          const nextPlacedSet = new Set(placedIdSet);
          nextPlacedSet.add(stickerId);
          const remaining = level.stickers.filter(
            (s) => !nextPlacedSet.has(s.id)
          );

          if (remaining.length === 0) {
            soundEngine.playComplete();
          } else {
            soundEngine.playSnap();
            const nextStage = remaining.reduce(
              (min, s) => Math.min(min, s.stage),
              Number.POSITIVE_INFINITY
            );
            if (nextStage > prevStage) {
              if (stageSoundTimerRef.current !== null) {
                window.clearTimeout(stageSoundTimerRef.current);
              }
              stageSoundTimerRef.current = window.setTimeout(() => {
                stageSoundTimerRef.current = null;
                soundEngine.playStageUnlock();
              }, 120);
            }
          }
          return true;
        }
      }

      soundEngine.playMiss();
      if (result?.nearWrongStickerId) {
        showToast('方向或位置不太对哦');
      }
      return false;
    },
    [currentStage, level.stickers, placedIdSet, placeSticker, showToast]
  );

  const handleMoveSticker = useCallback(
    (stickerId: string, targetX: number, targetY: number) => {
      updateSticker(stickerId, { targetX, targetY });
    },
    [updateSticker]
  );

  const handleRecenter = useCallback(() => {
    canvasRef.current?.resetView();
  }, []);

  const selectedSticker = useMemo(
    () => level.stickers.find((s) => s.id === selectedStickerId) ?? null,
    [level.stickers, selectedStickerId]
  );

  return (
    <div className="app-shell">
      <SceneCanvas
        ref={canvasRef}
        level={level}
        mode={mode}
        blindMode={save.blindMode}
        isE2E={isE2E}
        placedIdSet={placedIdSet}
        activeStickers={activeStickers}
        selectedStickerId={selectedStickerId}
        onSelectSticker={setSelectedStickerId}
        onMoveSticker={handleMoveSticker}
      />

      <header className="top-hud">
        <div className="hud-group">
          <span className="level-title">{level.name}</span>
          {mode === 'editor' ? (
            <span className="mode-pill">编辑校准模式</span>
          ) : (
            <span className="stage-pill">
              阶段 {currentStage} / {maxStage}
            </span>
          )}
        </div>

        <div className="hud-group">
          <span className="progress-badge" data-testid="progress-badge">
            {placedStickers.length} / {level.stickers.length}
          </span>
          {mode === 'play' && (
            <span className="timer-badge" aria-label="游玩用时">
              {formatElapsed(save.elapsedSeconds)}
            </span>
          )}
          {mode === 'play' && !isComplete && (
            <button
              type="button"
              className="icon-btn"
              data-testid="btn-hint"
              aria-label={
                hintCooldown > 0
                  ? `提示冷却中（${hintCooldown}秒）`
                  : '放大镜提示'
              }
              title={
                hintCooldown > 0
                  ? `提示冷却中（${hintCooldown}秒）`
                  : '放大镜提示'
              }
              disabled={hintCooldown > 0 || activeStickers.length === 0}
              onClick={handleHint}
            >
              {hintCooldown > 0 ? (
                <span className="hint-cooldown-num">{hintCooldown}</span>
              ) : (
                <Search size={17} />
              )}
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            data-testid="btn-mute"
            aria-label={globalSettings.muted ? '取消静音' : '静音'}
            title={globalSettings.muted ? '取消静音' : '静音'}
            onClick={handleToggleMute}
          >
            {globalSettings.muted ? (
              <VolumeX size={18} />
            ) : (
              <Volume2 size={18} />
            )}
          </button>
          <button
            type="button"
            className="icon-btn"
            data-testid="btn-reset"
            aria-label="重新开始"
            title="重新开始"
            onClick={resetProgress}
          >
            <RotateCcw size={18} />
          </button>
        </div>
      </header>

      <button
        type="button"
        className="recenter-btn"
        data-testid="btn-recenter"
        aria-label="回正视角"
        title="回正视角"
        onClick={handleRecenter}
      >
        <Maximize2 size={18} />
      </button>

      {toastMessage && (
        <div className="gentle-toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}

      {firstStepGuide && (
        <div className="first-step-guide" aria-hidden="true">
          <svg className="first-step-guide-svg">
            <line
              x1={firstStepGuide.startX}
              y1={firstStepGuide.startY}
              x2={firstStepGuide.endX}
              y2={firstStepGuide.endY}
              className="first-step-guide-path"
            />
          </svg>
          <span
            className="first-step-guide-dot"
            style={
              {
                '--guide-start-x': `${firstStepGuide.startX}px`,
                '--guide-start-y': `${firstStepGuide.startY}px`,
                '--guide-end-x': `${firstStepGuide.endX}px`,
                '--guide-end-y': `${firstStepGuide.endY}px`,
              } as React.CSSProperties
            }
          />
        </div>
      )}

      {mode === 'editor' && (
        <aside className="editor-bar" data-testid="editor-panel">
          {selectedSticker ? (
            <span>
              已选中 <strong>{selectedSticker.name}</strong> (
              {selectedSticker.id}) · X: {selectedSticker.targetX} · Y:{' '}
              {selectedSticker.targetY} · zIndex: {selectedSticker.zIndex}
            </span>
          ) : (
            <span>拖拽画布中的贴纸可校准坐标</span>
          )}
        </aside>
      )}

      {mode === 'play' && !isComplete && (
        <StickerTray
          stickers={activeStickers}
          isE2E={isE2E}
          getStageScale={() => canvasRef.current?.getStageScale() ?? 1}
          getStickerNaturalSize={(id) =>
            canvasRef.current?.getStickerNaturalSize(id) ?? null
          }
          isCanvasPinching={() => canvasRef.current?.isPinching() ?? false}
          onDragStart={handleDragStart}
          onDragMove={handleDragMove}
          onDragEnd={handleDragEnd}
          onDropSticker={handleDropSticker}
        />
      )}

      {mode === 'play' && isComplete && (
        <div className="complete-banner" data-testid="complete-banner">
          <div className="complete-title">造景完成！</div>
          <div className="complete-meta">
            共还原 {level.stickers.length} 张贴纸 · 用时{' '}
            {formatElapsed(save.elapsedSeconds)}
          </div>
          <button
            type="button"
            className="primary-btn"
            onClick={resetProgress}
          >
            再玩一次
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
