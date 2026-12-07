import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Download,
  Film,
  Image as ImageIcon,
  Layers,
  Maximize2,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Square,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { GameMode } from './types/level.ts';
import { worldToScreen } from './utils/geometry.ts';
import { getNextLevelItem } from './utils/levelNavigation.ts';
import { soundEngine } from './utils/sound.ts';
import { generatePosterDataUrl } from './utils/poster.ts';
import {
  applyPendingUpdate,
  initIncrementalPwaUpdates,
} from './utils/swUpdate.ts';
import { useLevelLoader } from './hooks/useLevelLoader.ts';
import { useLevelGame } from './hooks/useLevelGame.ts';
import {
  SceneCanvas,
  type AssetLoadProgress,
  type SceneCanvasHandle,
} from './components/SceneCanvas.tsx';
import { StickerTray } from './components/StickerTray.tsx';
import { LevelSelector } from './components/LevelSelector.tsx';

const EditorPanel = lazy(() => import('./components/EditorPanel.tsx'));

const HINT_COOLDOWN_SECONDS = 5;
const FIRST_STEP_GUIDE_MS = 3000;
const STAGE_UNLOCK_BANNER_MS = 1400;
const COMPLETION_BANNER_DELAY_MS = 700;

function formatStageUnlockMessage(stage: number): string {
  if (stage === 2) return '✦ 阶段 2 解锁 · 细节陈设';
  if (stage === 3) return '✦ 阶段 3 解锁 · 点睛收官';
  return `✦ 阶段 ${stage} 解锁`;
}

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
  const { mode, isE2E, levelParam } = useMemo(() => parseUrlFlags(), []);

  const {
    level: loadedLevel,
    rawLevel,
    manifest,
    isLoading,
    usingMockFallback,
    selectLevel,
  } = useLevelLoader(levelParam);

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
    lastRunRecord,
    placeSticker,
    resetProgress,
    updateGlobalSettings,
    updateSticker,
    replaceStickers,
  } = useLevelGame(loadedLevel, mode);

  const canvasRef = useRef<SceneCanvasHandle | null>(null);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(
    null
  );
  const [editorStageFilter, setEditorStageFilter] = useState<number | 'all'>(
    'all'
  );
  const [isLevelSelectorOpen, setIsLevelSelectorOpen] = useState(false);
  const [isTimelapsing, setIsTimelapsing] = useState(false);
  const [posterDataUrl, setPosterDataUrl] = useState<string | null>(null);
  const [isGeneratingPoster, setIsGeneratingPoster] = useState(false);

  const [hintCooldown, setHintCooldown] = useState(0);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [stageUnlockBanner, setStageUnlockBanner] = useState<string | null>(
    null
  );
  const [isCompletionDelaying, setIsCompletionDelaying] = useState(false);
  const [isBannerCollapsed, setIsBannerCollapsed] = useState(false);
  const [isEditorCollapsed, setIsEditorCollapsed] = useState(false);
  const [isEditorCanvasDragging, setIsEditorCanvasDragging] = useState(false);
  const [hasPwaUpdate, setHasPwaUpdate] = useState(false);
  const [firstStepGuide, setFirstStepGuide] =
    useState<FirstStepGuideCoords | null>(null);
  const [assetProgress, setAssetProgress] = useState<AssetLoadProgress>({
    loading: true,
    loaded: 0,
    total: 0,
    failedCount: 0,
    retrying: false,
  });

  const otherThumbnails = useMemo(
    () =>
      manifest
        .filter((item) => item.id !== level.id)
        .map((item) => item.resolvedThumbnail),
    [manifest, level.id]
  );

  const nextLevel = useMemo(
    () => getNextLevelItem(manifest, level.id),
    [manifest, level.id]
  );

  const isOverlayLoading = isLoading || assetProgress.loading;
  const canNativeShare = useMemo(
    () => typeof navigator !== 'undefined' && typeof navigator.share === 'function',
    []
  );

  const toastTimerRef = useRef<number | null>(null);
  const stageSoundTimerRef = useRef<number | null>(null);
  const stageBannerTimerRef = useRef<number | null>(null);
  const completionBannerTimerRef = useRef<number | null>(null);
  const guideStartTimerRef = useRef<number | null>(null);
  const guideEndTimerRef = useRef<number | null>(null);
  const hasGuidedSessionRef = useRef(false);

  // 首次触控/点击全局解锁 iOS/iPadOS Web Audio
  useEffect(() => {
    const unlockAudio = () => {
      soundEngine.unlock();
    };
    window.addEventListener('pointerdown', unlockAudio, {
      once: true,
      passive: true,
    });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
    };
  }, []);

  // 注册 3 层增量缓存 Service Worker 与差量热更新检测
  useEffect(() => {
    return initIncrementalPwaUpdates(isE2E, () => {
      setHasPwaUpdate(true);
    });
  }, [isE2E]);

  const clearStageUnlockBanner = useCallback(() => {
    if (stageBannerTimerRef.current !== null) {
      window.clearTimeout(stageBannerTimerRef.current);
      stageBannerTimerRef.current = null;
    }
    setStageUnlockBanner(null);
  }, []);

  const clearCompletionBannerTimer = useCallback(() => {
    if (completionBannerTimerRef.current !== null) {
      window.clearTimeout(completionBannerTimerRef.current);
      completionBannerTimerRef.current = null;
    }
    setIsCompletionDelaying(false);
  }, []);

  const clearStageSoundTimer = useCallback(() => {
    if (stageSoundTimerRef.current !== null) {
      window.clearTimeout(stageSoundTimerRef.current);
      stageSoundTimerRef.current = null;
    }
  }, []);

  // 切关时重置局部 UI 状态并清理仪式定时器
  useEffect(() => {
    setSelectedStickerId(null);
    setEditorStageFilter('all');
    setPosterDataUrl(null);
    setIsTimelapsing(false);
    setIsBannerCollapsed(false);
    clearStageSoundTimer();
    clearStageUnlockBanner();
    clearCompletionBannerTimer();
    canvasRef.current?.stopTimelapse();
  }, [
    level.id,
    clearCompletionBannerTimer,
    clearStageSoundTimer,
    clearStageUnlockBanner,
  ]);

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
      if (stageBannerTimerRef.current !== null) {
        window.clearTimeout(stageBannerTimerRef.current);
      }
      if (completionBannerTimerRef.current !== null) {
        window.clearTimeout(completionBannerTimerRef.current);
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
      isOverlayLoading ||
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
  }, [
    isOverlayLoading,
    mode,
    isComplete,
    isE2E,
    save.placedIds.length,
    activeStickers,
  ]);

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

  const handleToggleBlindMode = useCallback(
    (nextBlindMode: boolean) => {
      updateGlobalSettings({ blindMode: nextBlindMode });
    },
    [updateGlobalSettings]
  );

  const handleResetProgress = useCallback(() => {
    canvasRef.current?.stopTimelapse();
    setIsTimelapsing(false);
    setPosterDataUrl(null);
    setIsBannerCollapsed(false);
    clearStageSoundTimer();
    clearStageUnlockBanner();
    clearCompletionBannerTimer();
    resetProgress();
  }, [
    clearCompletionBannerTimer,
    clearStageSoundTimer,
    clearStageUnlockBanner,
    resetProgress,
  ]);

  const handleNextLevel = useCallback(() => {
    if (!nextLevel) return;
    canvasRef.current?.stopTimelapse();
    setIsTimelapsing(false);
    setPosterDataUrl(null);
    setIsBannerCollapsed(false);
    clearStageSoundTimer();
    clearStageUnlockBanner();
    clearCompletionBannerTimer();
    selectLevel(nextLevel.id);
  }, [
    clearCompletionBannerTimer,
    clearStageSoundTimer,
    clearStageUnlockBanner,
    nextLevel,
    selectLevel,
  ]);

  const handleHint = useCallback(() => {
    if (hintCooldown > 0 || activeStickers.length === 0) return;
    dismissFirstStepGuide();
    const target = activeStickers[0];
    canvasRef.current?.focusHint(target.id);
    setHintCooldown(HINT_COOLDOWN_SECONDS);
  }, [activeStickers, dismissFirstStepGuide, hintCooldown]);

  const handleTimelapse = useCallback(() => {
    if (isTimelapsing) {
      canvasRef.current?.stopTimelapse();
      setIsTimelapsing(false);
      return;
    }
    setIsTimelapsing(true);
    canvasRef.current?.playTimelapse(save.placedIds, () => {
      setIsTimelapsing(false);
    });
  }, [isTimelapsing, save.placedIds]);

  const handleGeneratePoster = useCallback(async () => {
    if (isGeneratingPoster) return;
    setIsGeneratingPoster(true);
    try {
      const dataUrl = await generatePosterDataUrl({
        level,
        elapsedSeconds: save.elapsedSeconds,
        blindMode: save.blindMode,
        completedAt: save.completedAt,
      });
      setPosterDataUrl(dataUrl);
    } catch (err) {
      console.error('Failed to generate poster:', err);
      showToast('海报生成失败，请稍后重试');
    } finally {
      setIsGeneratingPoster(false);
    }
  }, [
    isGeneratingPoster,
    level,
    save.blindMode,
    save.completedAt,
    save.elapsedSeconds,
    showToast,
  ]);

  const handleDownloadPoster = useCallback(() => {
    if (!posterDataUrl) return;
    const a = document.createElement('a');
    a.href = posterDataUrl;
    a.download = `${level.id}-poster.jpg`;
    a.click();
  }, [level.id, posterDataUrl]);

  const handleSharePoster = useCallback(async () => {
    if (!posterDataUrl) return;
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      handleDownloadPoster();
      return;
    }
    try {
      const resp = await fetch(posterDataUrl);
      const blob = await resp.blob();
      const file = new File([blob], `${level.id}-poster.jpg`, {
        type: 'image/jpeg',
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: `${level.name} - 造景贴纸纪念明信片`,
        });
        return;
      }
      handleDownloadPoster();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      handleDownloadPoster();
    }
  }, [handleDownloadPoster, level.id, level.name, posterDataUrl]);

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
            clearStageUnlockBanner();
            soundEngine.playComplete();
            canvasRef.current?.resetView();
            canvasRef.current?.playCelebrationConfetti();
            const delayMs =
              isE2E || prefersReducedMotion() ? 0 : COMPLETION_BANNER_DELAY_MS;
            if (delayMs > 0) {
              if (completionBannerTimerRef.current !== null) {
                window.clearTimeout(completionBannerTimerRef.current);
              }
              setIsCompletionDelaying(true);
              completionBannerTimerRef.current = window.setTimeout(() => {
                completionBannerTimerRef.current = null;
                setIsCompletionDelaying(false);
              }, delayMs);
            } else {
              clearCompletionBannerTimer();
            }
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

              if (stageBannerTimerRef.current !== null) {
                window.clearTimeout(stageBannerTimerRef.current);
              }
              setStageUnlockBanner(formatStageUnlockMessage(nextStage));
              stageBannerTimerRef.current = window.setTimeout(() => {
                stageBannerTimerRef.current = null;
                setStageUnlockBanner(null);
              }, STAGE_UNLOCK_BANNER_MS);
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
    [
      clearCompletionBannerTimer,
      clearStageUnlockBanner,
      currentStage,
      isE2E,
      level.stickers,
      placedIdSet,
      placeSticker,
      showToast,
    ]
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

  const handleZoomIn = useCallback(() => {
    canvasRef.current?.zoomBy(1.25);
  }, []);

  const handleZoomOut = useCallback(() => {
    canvasRef.current?.zoomBy(0.8);
  }, []);

  const handleFocusSticker = useCallback((stickerId: string) => {
    canvasRef.current?.focusSticker(stickerId);
  }, []);

  const handleRetryFailedAssets = useCallback(() => {
    canvasRef.current?.retryFailedAssets();
  }, []);

  const hasVisibleTray = mode === 'play' && !isComplete && activeStickers.length > 0;
  const hasOpenEditorPanel = mode === 'editor' && !isEditorCollapsed;

  const loadPercent =
    assetProgress.total > 0
      ? Math.min(
          100,
          Math.round(
            ((assetProgress.loaded + assetProgress.failedCount) /
              assetProgress.total) *
              100
          )
        )
      : 0;

  return (
    <div className="app-shell">
      <SceneCanvas
        ref={canvasRef}
        level={level}
        mode={mode}
        blindMode={save.blindMode}
        isE2E={isE2E}
        currentStage={currentStage}
        placedIdSet={placedIdSet}
        activeStickers={activeStickers}
        otherThumbnails={otherThumbnails}
        selectedStickerId={selectedStickerId}
        editorStageFilter={editorStageFilter}
        hasOpenEditorPanel={hasOpenEditorPanel}
        onSelectSticker={setSelectedStickerId}
        onMoveSticker={handleMoveSticker}
        onEditorDragStateChange={setIsEditorCanvasDragging}
        onAssetLoadProgress={setAssetProgress}
      />

      {isOverlayLoading && (
        <div className="loading-overlay" data-testid="loading-overlay">
          <div className="loading-card">
            <div className="loading-label">
              {isLoading || assetProgress.total === 0
                ? '正在加载关卡素材…'
                : `正在加载关卡素材… ${assetProgress.loaded}/${assetProgress.total}`}
            </div>
            <div
              className="loading-progress-track"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={isLoading ? 0 : loadPercent}
            >
              <div
                className="loading-progress-bar"
                style={{ width: `${isLoading ? 12 : loadPercent}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {!isOverlayLoading && assetProgress.failedCount > 0 && (
        <div className="asset-retry-bar-wrap" role="alert">
          <button
            type="button"
            className="asset-retry-bar"
            data-testid="asset-retry-banner"
            disabled={assetProgress.retrying}
            onClick={handleRetryFailedAssets}
          >
            {assetProgress.retrying
              ? '正在重新加载失败素材…'
              : '部分素材加载失败，点击重试'}
          </button>
        </div>
      )}

      {hasPwaUpdate && (
        <div className="pwa-update-wrap" role="status" aria-live="polite">
          <button
            type="button"
            className="pwa-update-pill"
            onClick={() => void applyPendingUpdate()}
          >
            <RefreshCw size={14} />
            <span>发现新版本，点击增量更新</span>
          </button>
        </div>
      )}

      <header className="top-hud" data-testid="top-hud">
        <div className="hud-group hud-group-left">
          <button
            type="button"
            className="icon-btn"
            data-testid="btn-levels"
            aria-label="选择关卡"
            title="选择关卡"
            onClick={() => setIsLevelSelectorOpen(true)}
          >
            <Layers size={17} />
          </button>
          <span className="level-title" title={level.name}>
            {level.name}
          </span>
          {mode === 'editor' ? (
            <span className="mode-pill">编辑校准</span>
          ) : (
            <>
              <span className="stage-pill">
                <span className="stage-pill-prefix">阶段 </span>
                {currentStage}/{maxStage}
              </span>
              {save.blindMode && <span className="blind-pill">盲拼</span>}
            </>
          )}
        </div>

        <div className="hud-group hud-group-right">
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
            onClick={handleResetProgress}
          >
            <RotateCcw size={18} />
          </button>
        </div>
      </header>

      <div
        className={`canvas-controls${hasVisibleTray ? '' : ' is-tray-hidden'}${
          hasOpenEditorPanel ? ' is-editor-open' : ''
        }`}
        role="group"
        aria-label="画布视角控制"
      >
        <button
          type="button"
          className="canvas-ctrl-btn"
          data-testid="btn-zoom-in"
          aria-label="放大画布"
          title="放大画布"
          onClick={handleZoomIn}
        >
          <ZoomIn size={18} />
        </button>
        <button
          type="button"
          className="canvas-ctrl-btn"
          data-testid="btn-zoom-out"
          aria-label="缩小画布"
          title="缩小画布"
          onClick={handleZoomOut}
        >
          <ZoomOut size={18} />
        </button>
        <button
          type="button"
          className="canvas-ctrl-btn recenter-btn"
          data-testid="btn-recenter"
          aria-label="回正视角"
          title="回正视角"
          onClick={handleRecenter}
        >
          <Maximize2 size={18} />
        </button>
      </div>

      {toastMessage && (
        <div className="gentle-toast" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}

      {mode === 'play' && stageUnlockBanner && (
        <div
          className="stage-unlock-banner"
          data-testid="stage-unlock-banner"
          role="status"
          aria-live="polite"
        >
          {stageUnlockBanner}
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
        <Suspense
          fallback={
            <aside className="editor-panel" data-testid="editor-panel">
              正在加载编辑器面板…
            </aside>
          }
        >
          <EditorPanel
            level={level}
            rawLevel={rawLevel}
            selectedStickerId={selectedStickerId}
            stageFilter={editorStageFilter}
            collapsed={isEditorCollapsed}
            isCanvasDragging={isEditorCanvasDragging}
            onToggleCollapsed={() => setIsEditorCollapsed((v) => !v)}
            onFocusSticker={handleFocusSticker}
            onStageFilterChange={setEditorStageFilter}
            onSelectSticker={setSelectedStickerId}
            onUpdateSticker={updateSticker}
            onReplaceStickers={replaceStickers}
          />
        </Suspense>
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

      {mode === 'play' &&
        isComplete &&
        !isCompletionDelaying &&
        (isBannerCollapsed ? (
          <button
            type="button"
            className="expand-banner-pill"
            data-testid="btn-expand-banner"
            onClick={() => setIsBannerCollapsed(false)}
          >
            <ChevronUp size={16} />
            <span>查看通关卡片</span>
          </button>
        ) : (
          <div className="complete-banner" data-testid="complete-banner">
            <button
              type="button"
              className="icon-btn complete-collapse-btn"
              data-testid="btn-collapse-banner"
              aria-label="收起通关卡片，欣赏完整场景"
              title="收起通关卡片，欣赏完整场景"
              onClick={() => setIsBannerCollapsed(true)}
            >
              <ChevronDown size={17} />
            </button>
            <div className="complete-title-row">
              <div className="complete-title">造景完成！</div>
              {lastRunRecord && (
                <span className="record-badge" data-testid="record-badge">
                  {lastRunRecord === 'first' ? '✦ 首次通关' : '★ 新纪录'}
                </span>
              )}
            </div>
            <div className="complete-meta">
              共还原 {level.stickers.length} 张贴纸 · 用时{' '}
              {formatElapsed(save.elapsedSeconds)}
              {save.blindMode ? ' · 盲拼模式' : ''}
            </div>
            <div className="complete-actions">
              <button
                type="button"
                className="secondary-btn"
                data-testid="btn-timelapse"
                onClick={handleTimelapse}
              >
                {isTimelapsing ? <Square size={15} /> : <Film size={15} />}
                <span>{isTimelapsing ? '停止回放' : '延时回放'}</span>
              </button>
              <button
                type="button"
                className="secondary-btn"
                data-testid="btn-poster"
                disabled={isGeneratingPoster}
                onClick={() => void handleGeneratePoster()}
              >
                <ImageIcon size={15} />
                <span>{isGeneratingPoster ? '生成中…' : '纪念海报'}</span>
              </button>
              <button
                type="button"
                className={nextLevel ? 'secondary-btn' : 'primary-btn'}
                onClick={handleResetProgress}
              >
                再玩一次
              </button>
              {nextLevel ? (
                <button
                  type="button"
                  className="primary-btn next-level-btn"
                  data-testid="btn-next-level"
                  onClick={handleNextLevel}
                >
                  <span className="next-level-label">
                    下一关：{nextLevel.name}
                  </span>
                  <ArrowRight size={15} className="next-level-icon" />
                </button>
              ) : (
                manifest.length > 1 && (
                  <button
                    type="button"
                    className="secondary-btn"
                    data-testid="btn-more-levels"
                    onClick={() => setIsLevelSelectorOpen(true)}
                  >
                    <Layers size={15} />
                    <span>选择其他关卡</span>
                  </button>
                )
              )}
            </div>
          </div>
        ))}

      {posterDataUrl && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="纪念海报预览"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPosterDataUrl(null);
          }}
        >
          <div className="poster-modal">
            <div className="poster-modal-header">
              <h3>纪念明信片</h3>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭海报预览"
                onClick={() => setPosterDataUrl(null)}
              >
                <X size={18} />
              </button>
            </div>
            <img
              src={posterDataUrl}
              alt={`${level.name} 纪念海报`}
              className="poster-preview-img"
              data-testid="poster-preview"
            />
            <div className="poster-modal-footer">
              <span className="poster-save-tip">
                长按图片可保存（适配微信/iOS/iPadOS）
              </span>
              <div className="poster-modal-actions">
                {canNativeShare && (
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={() => void handleSharePoster()}
                  >
                    <Share2 size={15} />
                    <span>分享 / 保存</span>
                  </button>
                )}
                <button
                  type="button"
                  className="primary-btn"
                  onClick={handleDownloadPoster}
                >
                  <Download size={15} />
                  <span>下载海报</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <LevelSelector
        open={isLevelSelectorOpen}
        manifest={manifest}
        currentLevel={level}
        usingMockFallback={usingMockFallback}
        globalSettings={globalSettings}
        onSelectLevel={selectLevel}
        onToggleBlindMode={handleToggleBlindMode}
        onClose={() => setIsLevelSelectorOpen(false)}
      />
    </div>
  );
}

export default App;
