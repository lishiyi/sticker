import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import Konva from 'konva';
import type { GameMode, LevelConfig, StickerDef } from '../types/level.ts';
import {
  computeFitViewport,
  computePortraitFocusViewport,
  computePreviewSize,
  computeViewportInsets,
  getEffectiveSnapRadius,
  isSnapHit,
  screenToWorld,
  worldToScreen,
  type ViewportInsets,
  type ViewportTransform,
  type WorldBox,
} from '../utils/geometry.ts';
import {
  DEFAULT_SILHOUETTE_COLOR,
  DEFAULT_SILHOUETTE_STROKE,
  getOrCreateSilhouette,
} from '../utils/silhouette.ts';
import {
  spawnCelebrationConfetti,
  spawnSnapParticles,
} from '../utils/particles.ts';
import {
  BASE_IMAGE_ASSET_ID,
  TIER0_CONCURRENCY,
  TIER1_CONCURRENCY,
  loadAssetBatch,
  splitLevelAssetTiers,
  type AssetItem,
} from '../utils/assetLoader.ts';

const HIGHLIGHT_SILHOUETTE_COLOR = 'rgba(242, 184, 75, 0.44)';
const HIGHLIGHT_SILHOUETTE_STROKE = 'rgba(255, 255, 255, 0.98)';
const EDGE_PAN_MAX_SPEED = 420; // px/sec

export interface DropStickerResult {
  hit: boolean;
  nearWrongStickerId: string | null;
}

export interface AssetLoadProgress {
  loading: boolean;
  loaded: number;
  total: number;
  failedCount: number;
  retrying?: boolean;
}

export interface SceneCanvasHandle {
  resetView: () => void;
  zoomBy: (factor: number) => void;
  getViewportTransform: () => ViewportTransform | null;
  getStageScale: () => number;
  getStickerNaturalSize: (
    stickerId: string
  ) => { width: number; height: number } | null;
  isPinching: () => boolean;
  beginStickerDrag: (stickerId: string) => void;
  updateStickerDrag: (
    stickerId: string,
    effectiveClientX: number,
    effectiveClientY: number,
    pointerType: string
  ) => void;
  endStickerDrag: () => void;
  tryDropSticker: (
    stickerId: string,
    effectiveClientX: number,
    effectiveClientY: number,
    pointerType: string
  ) => DropStickerResult;
  focusHint: (stickerId: string) => void;
  focusSticker: (stickerId: string) => void;
  playTimelapse: (orderedPlacedIds: string[], onComplete?: () => void) => void;
  stopTimelapse: () => void;
  playCelebrationConfetti: () => void;
  retryFailedAssets: () => void;
}

export interface SceneCanvasProps {
  level: LevelConfig;
  mode: GameMode;
  blindMode: boolean;
  isE2E: boolean;
  currentStage: number;
  placedIdSet: Set<string>;
  activeStickers: StickerDef[];
  otherThumbnails?: readonly string[];
  selectedStickerId?: string | null;
  editorStageFilter?: number | 'all';
  hasOpenEditorPanel?: boolean;
  onSelectSticker?: (stickerId: string | null) => void;
  onMoveSticker?: (stickerId: string, targetX: number, targetY: number) => void;
  onEditorDragStateChange?: (isDraggingSticker: boolean) => void;
  onAssetLoadProgress?: (progress: AssetLoadProgress) => void;
}

interface ActiveDragInfo {
  stickerId: string;
  clientX: number;
  clientY: number;
  pointerType: string;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export const SceneCanvas = forwardRef<SceneCanvasHandle, SceneCanvasProps>(
  function SceneCanvas(
    {
      level,
      mode,
      blindMode,
      isE2E,
      currentStage,
      placedIdSet,
      activeStickers,
      otherThumbnails,
      selectedStickerId,
      editorStageFilter = 'all',
      hasOpenEditorPanel = true,
      onSelectSticker,
      onMoveSticker,
      onEditorDragStateChange,
      onAssetLoadProgress,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<Konva.Stage | null>(null);
    const baseLayerRef = useRef<Konva.Layer | null>(null);
    const stickersLayerRef = useRef<Konva.Layer | null>(null);
    const fxLayerRef = useRef<Konva.Layer | null>(null);
    const editorOverlayGroupRef = useRef<Konva.Group | null>(null);
    const baseImageNodeRef = useRef<Konva.Image | null>(null);

    // 增量节点映射表：按贴纸 ID 复用 Konva.Image，严禁 layer.destroyChildren()
    const stickerNodesRef = useRef<Map<string, Konva.Image>>(new Map());
    const loadedImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
    const nodeTweensRef = useRef<Map<string, Konva.Tween>>(new Map());
    const particleCleanupsRef = useRef<Set<() => void>>(new Set());
    const shakeRafsRef = useRef<Map<string, number>>(new Map());
    const cachedHitKeysRef = useRef<Map<string, string>>(new Map());

    // 延时回放状态与定时器集合
    const isTimelapsingRef = useRef(false);
    const timelapseTimersRef = useRef<number[]>([]);
    const timelapseTweensRef = useRef<Set<Konva.Tween>>(new Set());

    const tweenRef = useRef<Konva.Tween | null>(null);
    const viewportBoundsRef = useRef({ minScale: 0.2, maxScale: 2.5 });
    const hasInitialFitRef = useRef<string | null>(null);
    const [assetsVersion, setAssetsVersion] = useState(0);

    // 两级渐进预加载状态与中止句柄
    const assetAbortRef = useRef<AbortController | null>(null);
    const failedAssetsRef = useRef<AssetItem[]>([]);
    const loadedLevelKeyRef = useRef<string | null>(null);
    const isRetryingAssetsRef = useRef(false);

    // 多点触控与拖拽严格互斥状态
    const isStickerDraggingRef = useRef(false);
    const isPinchingRef = useRef(false);
    const activeDragInfoRef = useRef<ActiveDragInfo | null>(null);
    const snapReadyStickerIdRef = useRef<string | null>(null);

    // 边缘滚屏 rAF 句柄
    const edgePanRafRef = useRef<number | null>(null);
    const edgePanLastTimeRef = useRef<number>(0);

    // 放大镜提示脉冲状态
    const hintStateRef = useRef<{
      stickerId: string;
      tween: Konva.Tween | null;
      timerId: number | null;
    } | null>(null);

    // 记录上一次已放置集合与关卡 ID，仅对新粘贴的贴纸播放弹跳与粒子
    const prevPlacedRef = useRef<{ levelId: string; ids: Set<string> }>({
      levelId: level.id,
      ids: new Set(placedIdSet),
    });

    const lastContainerSizeRef = useRef<{ width: number; height: number } | null>(
      null
    );

    const latestPropsRef = useRef({
      level,
      mode,
      blindMode,
      isE2E,
      currentStage,
      placedIdSet,
      activeStickers,
      otherThumbnails,
      selectedStickerId,
      editorStageFilter,
      hasOpenEditorPanel,
      onSelectSticker,
      onMoveSticker,
      onEditorDragStateChange,
      onAssetLoadProgress,
    });
    latestPropsRef.current = {
      level,
      mode,
      blindMode,
      isE2E,
      currentStage,
      placedIdSet,
      activeStickers,
      otherThumbnails,
      selectedStickerId,
      editorStageFilter,
      hasOpenEditorPanel,
      onSelectSticker,
      onMoveSticker,
      onEditorDragStateChange,
      onAssetLoadProgress,
    };

    const getActiveViewportInsets = useCallback(
      (containerW: number, containerH: number): ViewportInsets => {
        const {
          mode: curMode,
          activeStickers: curActive,
          hasOpenEditorPanel: editorOpen,
        } = latestPropsRef.current;
        return computeViewportInsets(containerW, containerH, {
          mode: curMode,
          hasTray: curMode === 'play' && curActive.length > 0,
          hasOpenEditorPanel: curMode === 'editor' && Boolean(editorOpen),
        });
      },
      []
    );

    const clampStagePosition = useCallback(
      (x: number, y: number, scale: number): { x: number; y: number } => {
        const container = containerRef.current;
        const curLevel = latestPropsRef.current.level;
        const containerW = container?.clientWidth || window.innerWidth;
        const containerH = container?.clientHeight || window.innerHeight;
        const scaledW = curLevel.canvasWidth * scale;
        const scaledH = curLevel.canvasHeight * scale;
        const marginX = Math.min(160, scaledW * 0.25);
        const marginY = Math.min(160, scaledH * 0.25);

        const minX = Math.min(containerW - marginX - scaledW, marginX - scaledW);
        const maxX = Math.max(containerW - marginX, marginX);
        const minY = Math.min(containerH - marginY - scaledH, marginY - scaledH);
        const maxY = Math.max(containerH - marginY, marginY);

        return {
          x: Math.max(minX, Math.min(maxX, x)),
          y: Math.max(minY, Math.min(maxY, y)),
        };
      },
      []
    );

    const getViewportTransform = useCallback((): ViewportTransform | null => {
      const stage = stageRef.current;
      const container = containerRef.current;
      if (!stage || !container) return null;
      const rect = container.getBoundingClientRect();
      return {
        rectLeft: rect.left,
        rectTop: rect.top,
        stageX: stage.x(),
        stageY: stage.y(),
        scale: stage.scaleX(),
      };
    }, []);

    const syncStickerLayerZOrder = useCallback(() => {
      const stickersLayer = stickersLayerRef.current;
      if (!stickersLayer) return;
      const { level: curLevel } = latestPropsRef.current;
      const sorted = [...curLevel.stickers].sort((a, b) => {
        if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
        return a.id.localeCompare(b.id);
      });

      let orderIdx = 0;
      for (const s of sorted) {
        const node = stickerNodesRef.current.get(s.id);
        if (node) {
          node.zIndex(orderIdx);
          orderIdx += 1;
        }
      }
      stickersLayer.batchDraw();
    }, []);

    const restoreStickerVisual = useCallback((stickerId: string) => {
      const node = stickerNodesRef.current.get(stickerId);
      const rawImage = loadedImagesRef.current.get(stickerId);
      const {
        level: curLevel,
        mode: curMode,
        blindMode: curBlind,
        placedIdSet: curPlaced,
        activeStickers: curActive,
      } = latestPropsRef.current;
      const sticker = curLevel.stickers.find((s) => s.id === stickerId);
      if (!node || !rawImage || !sticker) return;

      const isPlaced = curPlaced.has(sticker.id);
      const isActive = curActive.some((a) => a.id === sticker.id);
      const isVisible =
        curMode === 'editor' ? true : isPlaced || (isActive && !curBlind);

      const fillColor = curLevel.silhouetteColor ?? DEFAULT_SILHOUETTE_COLOR;
      const strokeColor = curLevel.silhouetteStroke ?? DEFAULT_SILHOUETTE_STROKE;
      const useFullColor = curMode === 'editor' || isPlaced;
      const imageSource: HTMLImageElement | HTMLCanvasElement = useFullColor
        ? rawImage
        : getOrCreateSilhouette(rawImage, fillColor, strokeColor);

      const sourceW =
        imageSource instanceof HTMLImageElement
          ? imageSource.naturalWidth || imageSource.width
          : imageSource.width;
      const sourceH =
        imageSource instanceof HTMLImageElement
          ? imageSource.naturalHeight || imageSource.height
          : imageSource.height;
      const baseScale = sticker.scale ?? 1;
      const scaleX = baseScale * (sticker.flipX ? -1 : 1);

      node.setAttrs({
        image: imageSource,
        x: sticker.targetX,
        y: sticker.targetY,
        offsetX: sourceW / 2,
        offsetY: sourceH / 2,
        scaleX,
        scaleY: baseScale,
        opacity: 1,
        visible: isVisible,
      });
      stickersLayerRef.current?.batchDraw();
    }, []);

    const stopHintAnimation = useCallback(() => {
      const hint = hintStateRef.current;
      if (!hint) return;
      hintStateRef.current = null;

      if (hint.tween) {
        try {
          hint.tween.destroy();
        } catch {
          // 忽略已销毁补间
        }
      }
      if (hint.timerId !== null) {
        window.clearTimeout(hint.timerId);
      }
      restoreStickerVisual(hint.stickerId);
      syncStickerLayerZOrder();
    }, [restoreStickerVisual, syncStickerLayerZOrder]);

    const applySnapReadyVisual = useCallback(
      (stickerId: string, highlighted: boolean) => {
        const {
          level: curLevel,
          mode: curMode,
          blindMode: curBlind,
          placedIdSet: curPlaced,
        } = latestPropsRef.current;
        if (curMode !== 'play' || curPlaced.has(stickerId)) return;
        // 盲拼模式拖拽时不提前暴露轮廓
        if (curBlind && hintStateRef.current?.stickerId !== stickerId) return;

        const node = stickerNodesRef.current.get(stickerId);
        const rawImage = loadedImagesRef.current.get(stickerId);
        const sticker = curLevel.stickers.find((s) => s.id === stickerId);
        if (!node || !rawImage || !sticker) return;

        if (!highlighted) {
          restoreStickerVisual(stickerId);
          return;
        }

        const highlightSilhouette = getOrCreateSilhouette(
          rawImage,
          HIGHLIGHT_SILHOUETTE_COLOR,
          HIGHLIGHT_SILHOUETTE_STROKE
        );
        const baseScale = (sticker.scale ?? 1) * 1.06;
        const scaleX = baseScale * (sticker.flipX ? -1 : 1);

        node.setAttrs({
          image: highlightSilhouette,
          offsetX: highlightSilhouette.width / 2,
          offsetY: highlightSilhouette.height / 2,
          scaleX,
          scaleY: baseScale,
          opacity: 1,
        });
        stickersLayerRef.current?.batchDraw();
      },
      [restoreStickerVisual]
    );

    const updateSnapReadyHighlight = useCallback(
      (
        stickerId: string,
        effectiveClientX: number,
        effectiveClientY: number,
        pointerType: string
      ) => {
        const view = getViewportTransform();
        if (!view) return;
        const sticker = latestPropsRef.current.level.stickers.find(
          (s) => s.id === stickerId
        );
        if (!sticker) return;

        const worldPt = screenToWorld(effectiveClientX, effectiveClientY, view);
        const ready = isSnapHit(
          sticker,
          worldPt.x,
          worldPt.y,
          view.scale,
          pointerType
        );

        const prevReadyId = snapReadyStickerIdRef.current;
        if (ready) {
          if (prevReadyId && prevReadyId !== stickerId) {
            applySnapReadyVisual(prevReadyId, false);
          }
          if (prevReadyId !== stickerId) {
            snapReadyStickerIdRef.current = stickerId;
            applySnapReadyVisual(stickerId, true);
            try {
              navigator.vibrate?.(12);
            } catch {
              // 忽略不支持震动的平台
            }
          }
        } else if (prevReadyId) {
          snapReadyStickerIdRef.current = null;
          applySnapReadyVisual(prevReadyId, false);
        }
      },
      [applySnapReadyVisual, getViewportTransform]
    );

    const cancelEdgePan = useCallback(() => {
      if (edgePanRafRef.current !== null) {
        cancelAnimationFrame(edgePanRafRef.current);
        edgePanRafRef.current = null;
      }
      edgePanLastTimeRef.current = 0;
    }, []);

    const computeEdgeVelocity = useCallback(
      (clientX: number, clientY: number): { vx: number; vy: number } => {
        const container = containerRef.current;
        if (!container) return { vx: 0, vy: 0 };
        const rect = container.getBoundingClientRect();
        const insets = getActiveViewportInsets(rect.width, rect.height);
        const edgeZoneX = Math.min(56, Math.max(32, rect.width * 0.11));
        const edgeZoneTop = Math.min(72, Math.max(44, insets.top + 10));
        const edgeZoneBottom = Math.min(
          140,
          Math.max(84, insets.bottom + 10)
        );
        const localX = clientX - rect.left;
        const localY = clientY - rect.top;

        let vx = 0;
        let vy = 0;

        if (localX < edgeZoneX) {
          const factor = Math.min(
            1,
            Math.max(0, (edgeZoneX - localX) / edgeZoneX)
          );
          vx = EDGE_PAN_MAX_SPEED * factor;
        } else if (localX > rect.width - edgeZoneX) {
          const factor = Math.min(
            1,
            Math.max(0, (localX - (rect.width - edgeZoneX)) / edgeZoneX)
          );
          vx = -EDGE_PAN_MAX_SPEED * factor;
        }

        if (localY < edgeZoneTop) {
          const factor = Math.min(
            1,
            Math.max(0, (edgeZoneTop - localY) / edgeZoneTop)
          );
          vy = EDGE_PAN_MAX_SPEED * factor;
        } else if (localY > rect.height - edgeZoneBottom) {
          const factor = Math.min(
            1,
            Math.max(
              0,
              (localY - (rect.height - edgeZoneBottom)) / edgeZoneBottom
            )
          );
          vy = -EDGE_PAN_MAX_SPEED * factor;
        }

        return { vx, vy };
      },
      [getActiveViewportInsets]
    );

    const runEdgePanLoop = useCallback(
      (timestamp: number) => {
        const drag = activeDragInfoRef.current;
        const stage = stageRef.current;
        if (!isStickerDraggingRef.current || !drag || !stage) {
          cancelEdgePan();
          return;
        }

        const { vx, vy } = computeEdgeVelocity(drag.clientX, drag.clientY);
        if (vx === 0 && vy === 0) {
          cancelEdgePan();
          return;
        }

        const prevTime = edgePanLastTimeRef.current || timestamp;
        const dt = Math.min(0.05, Math.max(0.008, (timestamp - prevTime) / 1000));
        edgePanLastTimeRef.current = timestamp;

        const nextPos = clampStagePosition(
          stage.x() + vx * dt,
          stage.y() + vy * dt,
          stage.scaleX()
        );
        if (nextPos.x !== stage.x() || nextPos.y !== stage.y()) {
          stage.position(nextPos);
          stage.batchDraw();
          updateSnapReadyHighlight(
            drag.stickerId,
            drag.clientX,
            drag.clientY,
            drag.pointerType
          );
        }

        edgePanRafRef.current = requestAnimationFrame(runEdgePanLoop);
      },
      [cancelEdgePan, clampStagePosition, computeEdgeVelocity, updateSnapReadyHighlight]
    );

    const shakeStickerNode = useCallback((stickerId: string, baseX: number) => {
      const { isE2E: e2e } = latestPropsRef.current;
      if (e2e || prefersReducedMotion()) return;
      const node = stickerNodesRef.current.get(stickerId);
      if (!node || !node.visible()) return;

      const existingRaf = shakeRafsRef.current.get(stickerId);
      if (existingRaf !== undefined) {
        cancelAnimationFrame(existingRaf);
        shakeRafsRef.current.delete(stickerId);
      }

      const startTime = performance.now();
      const durationMs = 260;

      const step = (now: number) => {
        const currentNode = stickerNodesRef.current.get(stickerId);
        if (!currentNode) {
          shakeRafsRef.current.delete(stickerId);
          return;
        }
        const elapsed = now - startTime;
        if (elapsed >= durationMs) {
          currentNode.x(baseX);
          stickersLayerRef.current?.batchDraw();
          shakeRafsRef.current.delete(stickerId);
          return;
        }
        const progress = elapsed / durationMs;
        const decay = 1 - progress;
        const offset = Math.sin(progress * Math.PI * 4) * 9 * decay;
        currentNode.x(baseX + offset);
        stickersLayerRef.current?.batchDraw();
        shakeRafsRef.current.set(stickerId, requestAnimationFrame(step));
      };

      shakeRafsRef.current.set(stickerId, requestAnimationFrame(step));
    }, []);

    const getFocusBox = useCallback((): WorldBox | null => {
      const { activeStickers: active, level: curLevel } = latestPropsRef.current;
      const targets = active.length > 0 ? active : curLevel.stickers;
      if (targets.length === 0) return null;

      let minX = Number.POSITIVE_INFINITY;
      let minY = Number.POSITIVE_INFINITY;
      let maxX = Number.NEGATIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;

      for (const s of targets) {
        const img = loadedImagesRef.current.get(s.id);
        const scale = s.scale ?? 1;
        const halfW = ((img?.naturalWidth ?? 200) * scale) / 2;
        const halfH = ((img?.naturalHeight ?? 200) * scale) / 2;
        minX = Math.min(minX, s.targetX - halfW);
        minY = Math.min(minY, s.targetY - halfH);
        maxX = Math.max(maxX, s.targetX + halfW);
        maxY = Math.max(maxY, s.targetY + halfH);
      }

      return { minX, minY, maxX, maxY };
    }, []);

    const applyInitialOrResetViewport = useCallback(
      (animate: boolean, usePortraitFocus: boolean) => {
        const stage = stageRef.current;
        const container = containerRef.current;
        if (!stage || !container) return;

        const containerW = container.clientWidth || window.innerWidth;
        const containerH = container.clientHeight || window.innerHeight;
        const { level: curLevel, isE2E: e2e } = latestPropsRef.current;
        const insets = getActiveViewportInsets(containerW, containerH);

        const fit = computeFitViewport(
          containerW,
          containerH,
          curLevel.canvasWidth,
          curLevel.canvasHeight,
          0.9,
          insets
        );
        viewportBoundsRef.current = {
          minScale: fit.minScale,
          maxScale: fit.maxScale,
        };

        const rawTarget =
          usePortraitFocus && containerW < containerH
            ? computePortraitFocusViewport(
                containerW,
                containerH,
                curLevel.canvasWidth,
                curLevel.canvasHeight,
                getFocusBox(),
                insets.top,
                insets.bottom
              )
            : { scale: fit.fitScale, x: fit.x, y: fit.y };

        const clampedPos = clampStagePosition(
          rawTarget.x,
          rawTarget.y,
          rawTarget.scale
        );
        const target = {
          scale: rawTarget.scale,
          x: clampedPos.x,
          y: clampedPos.y,
        };

        if (tweenRef.current) {
          tweenRef.current.destroy();
          tweenRef.current = null;
        }

        const shouldAnimate = animate && !e2e && !prefersReducedMotion();
        if (shouldAnimate) {
          tweenRef.current = new Konva.Tween({
            node: stage,
            duration: 0.28,
            easing: Konva.Easings.EaseOut,
            x: target.x,
            y: target.y,
            scaleX: target.scale,
            scaleY: target.scale,
            onFinish: () => {
              tweenRef.current = null;
            },
          });
          tweenRef.current.play();
        } else {
          stage.position({ x: target.x, y: target.y });
          stage.scale({ x: target.scale, y: target.scale });
          stage.batchDraw();
        }
      },
      [clampStagePosition, getActiveViewportInsets, getFocusBox]
    );

    const zoomBy = useCallback(
      (factor: number) => {
        const stage = stageRef.current;
        const container = containerRef.current;
        if (!stage || !container || isStickerDraggingRef.current) return;

        const containerW = container.clientWidth || window.innerWidth;
        const containerH = container.clientHeight || window.innerHeight;
        const insets = getActiveViewportInsets(containerW, containerH);
        const anchorX = insets.left + (containerW - insets.left - insets.right) / 2;
        const anchorY = insets.top + (containerH - insets.top - insets.bottom) / 2;

        const oldScale = stage.scaleX();
        const { minScale, maxScale } = viewportBoundsRef.current;
        const nextScale = Math.max(
          minScale,
          Math.min(maxScale, oldScale * factor)
        );
        if (Math.abs(nextScale - oldScale) < 0.001) return;

        const worldCenter = {
          x: (anchorX - stage.x()) / oldScale,
          y: (anchorY - stage.y()) / oldScale,
        };
        const clamped = clampStagePosition(
          anchorX - worldCenter.x * nextScale,
          anchorY - worldCenter.y * nextScale,
          nextScale
        );

        if (tweenRef.current) {
          tweenRef.current.destroy();
          tweenRef.current = null;
        }

        const { isE2E: e2e } = latestPropsRef.current;
        if (!e2e && !prefersReducedMotion()) {
          tweenRef.current = new Konva.Tween({
            node: stage,
            duration: 0.18,
            easing: Konva.Easings.EaseOut,
            x: clamped.x,
            y: clamped.y,
            scaleX: nextScale,
            scaleY: nextScale,
            onFinish: () => {
              tweenRef.current = null;
            },
          });
          tweenRef.current.play();
        } else {
          stage.position(clamped);
          stage.scale({ x: nextScale, y: nextScale });
          stage.batchDraw();
        }
      },
      [clampStagePosition, getActiveViewportInsets]
    );

    const focusSticker = useCallback(
      (stickerId: string) => {
        const stage = stageRef.current;
        const container = containerRef.current;
        if (!stage || !container) return;

        const { level: curLevel, isE2E: e2e } = latestPropsRef.current;
        const sticker = curLevel.stickers.find((s) => s.id === stickerId);
        if (!sticker) return;

        const containerW = container.clientWidth || window.innerWidth;
        const containerH = container.clientHeight || window.innerHeight;
        const insets = getActiveViewportInsets(containerW, containerH);
        const fit = computeFitViewport(
          containerW,
          containerH,
          curLevel.canvasWidth,
          curLevel.canvasHeight,
          0.9,
          insets
        );
        const targetScale = Math.max(
          fit.minScale,
          Math.min(
            fit.maxScale,
            Math.max(stage.scaleX(), Math.min(fit.fitScale * 1.45, 1.25))
          )
        );
        const targetCenterX =
          insets.left + (containerW - insets.left - insets.right) / 2;
        const targetCenterY =
          insets.top + (containerH - insets.top - insets.bottom) / 2;
        const clamped = clampStagePosition(
          targetCenterX - sticker.targetX * targetScale,
          targetCenterY - sticker.targetY * targetScale,
          targetScale
        );

        if (tweenRef.current) {
          tweenRef.current.destroy();
          tweenRef.current = null;
        }

        if (!e2e && !prefersReducedMotion()) {
          tweenRef.current = new Konva.Tween({
            node: stage,
            duration: 0.26,
            easing: Konva.Easings.EaseOut,
            x: clamped.x,
            y: clamped.y,
            scaleX: targetScale,
            scaleY: targetScale,
            onFinish: () => {
              tweenRef.current = null;
            },
          });
          tweenRef.current.play();
        } else {
          stage.position(clamped);
          stage.scale({ x: targetScale, y: targetScale });
          stage.batchDraw();
        }
      },
      [clampStagePosition, getActiveViewportInsets]
    );

    const focusHint = useCallback(
      (stickerId: string) => {
        const stage = stageRef.current;
        const container = containerRef.current;
        const stickersLayer = stickersLayerRef.current;
        if (!stage || !container || !stickersLayer) return;

        const { level: curLevel, isE2E: e2e } = latestPropsRef.current;
        const sticker = curLevel.stickers.find((s) => s.id === stickerId);
        const node = stickerNodesRef.current.get(stickerId);
        const rawImage = loadedImagesRef.current.get(stickerId);
        if (!sticker || !node || !rawImage) return;

        stopHintAnimation();

        // 1. 镜头平滑居中聚焦至目标贴纸（基于安全可用区中心，避免被 HUD/托盘遮挡）
        const containerW = container.clientWidth || window.innerWidth;
        const containerH = container.clientHeight || window.innerHeight;
        const insets = getActiveViewportInsets(containerW, containerH);
        const fit = computeFitViewport(
          containerW,
          containerH,
          curLevel.canvasWidth,
          curLevel.canvasHeight,
          0.9,
          insets
        );
        const targetScale = Math.max(
          fit.minScale,
          Math.min(
            fit.maxScale,
            Math.max(stage.scaleX(), Math.min(fit.fitScale * 1.55, 1.35))
          )
        );
        const targetCenterX =
          insets.left + (containerW - insets.left - insets.right) / 2;
        const targetCenterY =
          insets.top + (containerH - insets.top - insets.bottom) / 2;
        const clamped = clampStagePosition(
          targetCenterX - sticker.targetX * targetScale,
          targetCenterY - sticker.targetY * targetScale,
          targetScale
        );

        if (tweenRef.current) {
          tweenRef.current.destroy();
          tweenRef.current = null;
        }

        const reduced = prefersReducedMotion();
        if (!e2e && !reduced) {
          tweenRef.current = new Konva.Tween({
            node: stage,
            duration: 0.32,
            easing: Konva.Easings.EaseOut,
            x: clamped.x,
            y: clamped.y,
            scaleX: targetScale,
            scaleY: targetScale,
            onFinish: () => {
              tweenRef.current = null;
            },
          });
          tweenRef.current.play();
        } else {
          stage.position(clamped);
          stage.scale({ x: targetScale, y: targetScale });
          stage.batchDraw();
        }

        // 2. 临时提至顶层并强制显形（盲拼模式下同样临时显形），脉冲 3 次后还原
        const highlightSilhouette = getOrCreateSilhouette(
          rawImage,
          HIGHLIGHT_SILHOUETTE_COLOR,
          HIGHLIGHT_SILHOUETTE_STROKE
        );
        const baseScale = sticker.scale ?? 1;
        const flipSign = sticker.flipX ? -1 : 1;

        node.setAttrs({
          image: highlightSilhouette,
          offsetX: highlightSilhouette.width / 2,
          offsetY: highlightSilhouette.height / 2,
          scaleX: baseScale * flipSign,
          scaleY: baseScale,
          opacity: 1,
          visible: true,
        });
        node.moveToTop();
        stickersLayer.batchDraw();

        if (e2e || reduced) {
          const timerId = window.setTimeout(
            () => {
              stopHintAnimation();
            },
            e2e ? 40 : 1200
          );
          hintStateRef.current = { stickerId, tween: null, timerId };
          return;
        }

        let remainingPulses = 3;
        const runPulse = (expanding: boolean) => {
          const currentHint = hintStateRef.current;
          if (!currentHint || currentHint.stickerId !== stickerId) return;
          const targetFactor = expanding ? 1.12 : 1;
          const targetOpacity = expanding ? 1 : 0.45;
          const pulseTween = new Konva.Tween({
            node,
            duration: 0.24,
            easing: Konva.Easings.EaseInOut,
            scaleX: baseScale * targetFactor * flipSign,
            scaleY: baseScale * targetFactor,
            opacity: targetOpacity,
            onFinish: () => {
              pulseTween.destroy();
              if (hintStateRef.current?.stickerId !== stickerId) return;
              if (expanding) {
                runPulse(false);
              } else {
                remainingPulses -= 1;
                if (remainingPulses > 0) {
                  runPulse(true);
                } else {
                  stopHintAnimation();
                }
              }
            },
          });
          currentHint.tween = pulseTween;
          pulseTween.play();
        };

        hintStateRef.current = { stickerId, tween: null, timerId: null };
        runPulse(true);
      },
      [clampStagePosition, getActiveViewportInsets, stopHintAnimation]
    );

    const beginStickerDrag = useCallback((_stickerId: string) => {
      isStickerDraggingRef.current = true;
      const stage = stageRef.current;
      if (stage) {
        stage.stopDrag();
        stage.draggable(false);
      }
    }, []);

    const updateStickerDrag = useCallback(
      (
        stickerId: string,
        effectiveClientX: number,
        effectiveClientY: number,
        pointerType: string
      ) => {
        activeDragInfoRef.current = {
          stickerId,
          clientX: effectiveClientX,
          clientY: effectiveClientY,
          pointerType,
        };

        updateSnapReadyHighlight(
          stickerId,
          effectiveClientX,
          effectiveClientY,
          pointerType
        );

        const { vx, vy } = computeEdgeVelocity(effectiveClientX, effectiveClientY);
        if (vx !== 0 || vy !== 0) {
          if (edgePanRafRef.current === null) {
            edgePanLastTimeRef.current = 0;
            edgePanRafRef.current = requestAnimationFrame(runEdgePanLoop);
          }
        } else {
          cancelEdgePan();
        }
      },
      [cancelEdgePan, computeEdgeVelocity, runEdgePanLoop, updateSnapReadyHighlight]
    );

    const endStickerDrag = useCallback(() => {
      isStickerDraggingRef.current = false;
      activeDragInfoRef.current = null;
      cancelEdgePan();

      const prevReadyId = snapReadyStickerIdRef.current;
      snapReadyStickerIdRef.current = null;
      if (prevReadyId) {
        applySnapReadyVisual(prevReadyId, false);
      }

      const stage = stageRef.current;
      if (stage && !isPinchingRef.current) {
        stage.draggable(true);
      }
    }, [applySnapReadyVisual, cancelEdgePan]);

    const emitSnapParticles = useCallback(
      (worldX: number, worldY: number, count = 10) => {
        const fxLayer = fxLayerRef.current;
        if (!fxLayer) return;
        const reduced = prefersReducedMotion();
        const e2e = latestPropsRef.current.isE2E;
        if (reduced || count <= 0) return;

        let finished = false;
        let cleanupFn: (() => void) | null = null;
        cleanupFn = spawnSnapParticles(fxLayer, worldX, worldY, {
          reducedMotion: reduced,
          isE2E: e2e,
          count,
          onAllFinished: () => {
            finished = true;
            if (cleanupFn) {
              particleCleanupsRef.current.delete(cleanupFn);
            }
          },
        });
        if (!finished && cleanupFn) {
          particleCleanupsRef.current.add(cleanupFn);
        }
      },
      []
    );

    const playCelebrationConfetti = useCallback(() => {
      const fxLayer = fxLayerRef.current;
      if (!fxLayer) return;
      const reduced = prefersReducedMotion();
      const e2e = latestPropsRef.current.isE2E;
      if (reduced || e2e) return;

      const { canvasWidth, canvasHeight } = latestPropsRef.current.level;
      let finished = false;
      let cleanupFn: (() => void) | null = null;
      cleanupFn = spawnCelebrationConfetti(fxLayer, canvasWidth, canvasHeight, {
        reducedMotion: reduced,
        isE2E: e2e,
        onAllFinished: () => {
          finished = true;
          if (cleanupFn) {
            particleCleanupsRef.current.delete(cleanupFn);
          }
        },
      });
      if (!finished && cleanupFn) {
        particleCleanupsRef.current.add(cleanupFn);
      }
    }, []);

    const stopTimelapse = useCallback(() => {
      for (const timerId of timelapseTimersRef.current) {
        window.clearTimeout(timerId);
      }
      timelapseTimersRef.current = [];

      for (const tlTween of timelapseTweensRef.current) {
        try {
          tlTween.destroy();
        } catch {
          // 忽略已销毁补间
        }
      }
      timelapseTweensRef.current.clear();

      const wasRunning = isTimelapsingRef.current;
      isTimelapsingRef.current = false;

      if (wasRunning) {
        const { level: curLevel } = latestPropsRef.current;
        for (const s of curLevel.stickers) {
          restoreStickerVisual(s.id);
        }
        syncStickerLayerZOrder();
      }
    }, [restoreStickerVisual, syncStickerLayerZOrder]);

    const playTimelapse = useCallback(
      (orderedPlacedIds: string[], onComplete?: () => void) => {
        stopTimelapse();
        stopHintAnimation();

        const stickersLayer = stickersLayerRef.current;
        if (!stickersLayer) {
          onComplete?.();
          return;
        }

        const { level: curLevel, isE2E: e2e } = latestPropsRef.current;
        const stickerById = new Map(curLevel.stickers.map((s) => [s.id, s]));
        const validIds = orderedPlacedIds.filter(
          (id) => stickerById.has(id) && stickerNodesRef.current.has(id)
        );
        if (validIds.length === 0) {
          onComplete?.();
          return;
        }

        // 开始回放时同步置 true，保证 E2E 可稳定观察到 true -> false
        isTimelapsingRef.current = true;
        applyInitialOrResetViewport(true, false);

        // 先隐藏全部贴纸节点，随后按真实粘贴顺序依次显现（zIndex 保持不变防穿帮）
        for (const id of validIds) {
          const node = stickerNodesRef.current.get(id);
          if (node) {
            node.visible(false);
          }
        }
        syncStickerLayerZOrder();

        const stepMs = e2e ? 20 : 130;
        const reduced = prefersReducedMotion();
        const timers: number[] = [];

        validIds.forEach((id, idx) => {
          const timerId = window.setTimeout(() => {
            if (!isTimelapsingRef.current) return;
            const node = stickerNodesRef.current.get(id);
            const sticker = stickerById.get(id);
            const rawImage = loadedImagesRef.current.get(id);
            if (!node || !sticker || !rawImage) return;

            const baseScale = sticker.scale ?? 1;
            const flipSign = sticker.flipX ? -1 : 1;
            const scaleX = baseScale * flipSign;
            const srcW = rawImage.naturalWidth || rawImage.width;
            const srcH = rawImage.naturalHeight || rawImage.height;

            node.setAttrs({
              image: rawImage,
              x: sticker.targetX,
              y: sticker.targetY,
              offsetX: srcW / 2,
              offsetY: srcH / 2,
              visible: true,
            });

            if (reduced) {
              node.setAttrs({
                scaleX,
                scaleY: baseScale,
                opacity: e2e ? 1 : 0,
              });
              if (!e2e) {
                const fadeTween = new Konva.Tween({
                  node,
                  duration: 0.16,
                  easing: Konva.Easings.EaseOut,
                  opacity: 1,
                  onFinish: () => {
                    fadeTween.destroy();
                    timelapseTweensRef.current.delete(fadeTween);
                  },
                });
                timelapseTweensRef.current.add(fadeTween);
                fadeTween.play();
              }
            } else if (!e2e) {
              node.setAttrs({
                scaleX: scaleX * 1.12,
                scaleY: baseScale * 1.12,
                opacity: 1,
              });
              const popTween = new Konva.Tween({
                node,
                duration: 0.24,
                easing: Konva.Easings.EaseOut,
                scaleX,
                scaleY: baseScale,
                onFinish: () => {
                  popTween.destroy();
                  timelapseTweensRef.current.delete(popTween);
                },
              });
              timelapseTweensRef.current.add(popTween);
              popTween.play();
              emitSnapParticles(sticker.targetX, sticker.targetY, 4);
            } else {
              node.setAttrs({
                scaleX,
                scaleY: baseScale,
                opacity: 1,
              });
              emitSnapParticles(sticker.targetX, sticker.targetY, 4);
            }

            stickersLayer.batchDraw();
          }, (idx + 1) * stepMs);

          timers.push(timerId);
        });

        const finishTimerId = window.setTimeout(
          () => {
            timelapseTimersRef.current = [];
            isTimelapsingRef.current = false;
            syncStickerLayerZOrder();
            onComplete?.();
          },
          (validIds.length + 1) * stepMs + (e2e ? 20 : 180)
        );
        timers.push(finishTimerId);
        timelapseTimersRef.current = timers;
      },
      [
        applyInitialOrResetViewport,
        emitSnapParticles,
        stopHintAnimation,
        stopTimelapse,
        syncStickerLayerZOrder,
      ]
    );

    const applyLoadedAsset = useCallback(
      (item: AssetItem, img: HTMLImageElement, warmSilhouette: boolean) => {
        const curLevel = latestPropsRef.current.level;
        if (item.id === BASE_IMAGE_ASSET_ID) {
          const baseLayer = baseLayerRef.current;
          if (baseLayer) {
            if (!baseImageNodeRef.current) {
              const node = new Konva.Image({
                image: img,
                x: 0,
                y: 0,
                width: curLevel.canvasWidth,
                height: curLevel.canvasHeight,
                listening: false,
              });
              baseLayer.add(node);
              baseImageNodeRef.current = node;
            } else {
              baseImageNodeRef.current.image(img);
              baseImageNodeRef.current.width(curLevel.canvasWidth);
              baseImageNodeRef.current.height(curLevel.canvasHeight);
            }
            baseLayer.batchDraw();
          }
          return;
        }

        if (item.kind === 'sticker') {
          loadedImagesRef.current.set(item.id, img);
          if (warmSilhouette) {
            getOrCreateSilhouette(
              img,
              curLevel.silhouetteColor ?? DEFAULT_SILHOUETTE_COLOR,
              curLevel.silhouetteStroke ?? DEFAULT_SILHOUETTE_STROKE
            );
          }
        }
      },
      []
    );

    const retryFailedAssets = useCallback(() => {
      if (isRetryingAssetsRef.current || failedAssetsRef.current.length === 0) {
        return;
      }

      const toRetry = [...failedAssetsRef.current];
      const signal = assetAbortRef.current?.signal;
      isRetryingAssetsRef.current = true;

      latestPropsRef.current.onAssetLoadProgress?.({
        loading: false,
        loaded: 0,
        total: toRetry.length,
        failedCount: toRetry.length,
        retrying: true,
      });

      void loadAssetBatch(toRetry, {
        concurrency: TIER0_CONCURRENCY,
        signal,
        onItemSuccess: (item, img) => {
          if (signal?.aborted) return;
          applyLoadedAsset(item, img, item.kind === 'sticker');
        },
      }).then((result) => {
        if (result.aborted || signal?.aborted) {
          isRetryingAssetsRef.current = false;
          return;
        }
        isRetryingAssetsRef.current = false;
        failedAssetsRef.current = result.failed;
        setAssetsVersion((v) => v + 1);
        latestPropsRef.current.onAssetLoadProgress?.({
          loading: false,
          loaded: result.loaded.size,
          total: toRetry.length,
          failedCount: result.failed.length,
          retrying: false,
        });
      });
    }, [applyLoadedAsset]);

    useImperativeHandle(
      ref,
      () => ({
        resetView: () => {
          applyInitialOrResetViewport(true, false);
        },
        zoomBy,
        getViewportTransform,
        getStageScale: () => stageRef.current?.scaleX() ?? 1,
        getStickerNaturalSize: (stickerId: string) => {
          const img = loadedImagesRef.current.get(stickerId);
          if (!img) return null;
          return {
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
          };
        },
        isPinching: () => isPinchingRef.current,
        beginStickerDrag,
        updateStickerDrag,
        endStickerDrag,
        tryDropSticker: (
          stickerId: string,
          effectiveClientX: number,
          effectiveClientY: number,
          pointerType: string
        ): DropStickerResult => {
          const view = getViewportTransform();
          if (!view) return { hit: false, nearWrongStickerId: null };
          const {
            level: curLevel,
            activeStickers: curActive,
            placedIdSet: curPlaced,
          } = latestPropsRef.current;
          const sticker = curLevel.stickers.find((s) => s.id === stickerId);
          if (!sticker) return { hit: false, nearWrongStickerId: null };

          const worldPt = screenToWorld(effectiveClientX, effectiveClientY, view);
          if (
            isSnapHit(sticker, worldPt.x, worldPt.y, view.scale, pointerType)
          ) {
            return { hit: true, nearWrongStickerId: null };
          }

          // 未命中自身目标时，检查是否落在另一张未贴贴纸 1.5 倍有效吸附半径内
          let closestWrong: StickerDef | null = null;
          let closestDist = Number.POSITIVE_INFINITY;
          for (const other of curActive) {
            if (other.id === stickerId || curPlaced.has(other.id)) continue;
            const otherRadius =
              getEffectiveSnapRadius(other.snapRadius, view.scale, pointerType) *
              1.5;
            const dist = Math.hypot(
              worldPt.x - other.targetX,
              worldPt.y - other.targetY
            );
            if (dist <= otherRadius && dist < closestDist) {
              closestDist = dist;
              closestWrong = other;
            }
          }

          if (closestWrong) {
            shakeStickerNode(closestWrong.id, closestWrong.targetX);
            return { hit: false, nearWrongStickerId: closestWrong.id };
          }

          return { hit: false, nearWrongStickerId: null };
        },
        focusHint,
        focusSticker,
        playTimelapse,
        stopTimelapse,
        playCelebrationConfetti,
        retryFailedAssets,
      }),
      [
        applyInitialOrResetViewport,
        beginStickerDrag,
        endStickerDrag,
        focusHint,
        focusSticker,
        getViewportTransform,
        playCelebrationConfetti,
        playTimelapse,
        retryFailedAssets,
        shakeStickerNode,
        stopTimelapse,
        updateStickerDrag,
        zoomBy,
      ]
    );

    // 1. 初始化原生 Konva Stage（StrictMode 安全：清理时 stage.destroy() 并清理全部 rAF 与定时器）
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const initW = container.clientWidth || window.innerWidth;
      const initH = container.clientHeight || window.innerHeight;
      lastContainerSizeRef.current = { width: initW, height: initH };

      const stage = new Konva.Stage({
        container,
        width: initW,
        height: initH,
        draggable: true,
      });
      stage.dragBoundFunc((pos) =>
        clampStagePosition(pos.x, pos.y, stage.scaleX())
      );

      const baseLayer = new Konva.Layer({ listening: false });
      const stickersLayer = new Konva.Layer();
      const fxLayer = new Konva.Layer({ listening: false });
      const editorOverlayGroup = new Konva.Group({ listening: false });
      fxLayer.add(editorOverlayGroup);
      stage.add(baseLayer);
      stage.add(stickersLayer);
      stage.add(fxLayer);

      stageRef.current = stage;
      baseLayerRef.current = baseLayer;
      stickersLayerRef.current = stickersLayer;
      fxLayerRef.current = fxLayer;
      editorOverlayGroupRef.current = editorOverlayGroup;

      // 滚轮以指针为中心缩放（附带边界钳制）
      const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
        e.evt.preventDefault();
        if (isStickerDraggingRef.current) return;
        const pointer = stage.getPointerPosition();
        if (!pointer) return;

        const oldScale = stage.scaleX();
        const scaleBy = 1.08;
        const direction = e.evt.deltaY > 0 ? -1 : 1;
        const rawNextScale =
          direction > 0 ? oldScale * scaleBy : oldScale / scaleBy;
        const { minScale, maxScale } = viewportBoundsRef.current;
        const nextScale = Math.max(minScale, Math.min(maxScale, rawNextScale));

        const mousePointTo = {
          x: (pointer.x - stage.x()) / oldScale,
          y: (pointer.y - stage.y()) / oldScale,
        };

        const clamped = clampStagePosition(
          pointer.x - mousePointTo.x * nextScale,
          pointer.y - mousePointTo.y * nextScale,
          nextScale
        );
        stage.scale({ x: nextScale, y: nextScale });
        stage.position(clamped);
        stage.batchDraw();
      };

      // 双击空白处平滑回正视角
      const handleDblClick = (
        e: Konva.KonvaEventObject<MouseEvent | TouchEvent>
      ) => {
        if (e.target === stage && !isStickerDraggingRef.current) {
          applyInitialOrResetViewport(true, false);
        }
      };

      // 编辑模式下点击空白取消选中
      const handleStageClick = (
        e: Konva.KonvaEventObject<MouseEvent | TouchEvent>
      ) => {
        if (e.target === stage && latestPropsRef.current.mode === 'editor') {
          latestPropsRef.current.onSelectSticker?.(null);
        }
      };

      stage.on('wheel', handleWheel);
      stage.on('dblclick dbltap', handleDblClick);
      stage.on('click tap', handleStageClick);

      // 拦截 iOS / iPadOS Safari 原生网页级双指缩放手势，确保全部交给画布处理
      const preventSafariGesture = (ev: Event) => {
        if (ev.cancelable) {
          ev.preventDefault();
        }
      };

      // 双指捏合缩放 + 双指平移（与托盘拖拽严格互斥）
      let lastPinchCenter: { x: number; y: number } | null = null;
      let lastPinchDist = 0;

      const getPinchMetrics = (touches: TouchList) => {
        const rect = container.getBoundingClientRect();
        const p1 = {
          x: touches[0].clientX - rect.left,
          y: touches[0].clientY - rect.top,
        };
        const p2 = {
          x: touches[1].clientX - rect.left,
          y: touches[1].clientY - rect.top,
        };
        return {
          center: { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
          dist: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        };
      };

      const handleTouchStart = (e: TouchEvent) => {
        // 严格互斥：拖拽贴纸期间忽略全部双指手势
        if (isStickerDraggingRef.current) return;
        if (e.touches.length >= 2) {
          isPinchingRef.current = true;
          stage.stopDrag();
          stage.draggable(false);
          if (tweenRef.current) {
            tweenRef.current.destroy();
            tweenRef.current = null;
          }
          const metrics = getPinchMetrics(e.touches);
          lastPinchCenter = metrics.center;
          lastPinchDist = metrics.dist;
        }
      };

      const handleTouchMove = (e: TouchEvent) => {
        // 严格互斥：拖拽贴纸期间忽略全部双指手势
        if (isStickerDraggingRef.current) return;
        if (e.touches.length < 2) return;

        if (e.cancelable) {
          e.preventDefault();
        }

        if (!isPinchingRef.current) {
          isPinchingRef.current = true;
          stage.stopDrag();
          stage.draggable(false);
        }

        const { center, dist } = getPinchMetrics(e.touches);
        if (lastPinchCenter && lastPinchDist > 0 && dist > 0) {
          const oldScale = stage.scaleX();
          const { minScale, maxScale } = viewportBoundsRef.current;
          const nextScale = Math.max(
            minScale,
            Math.min(maxScale, oldScale * (dist / lastPinchDist))
          );

          const pointTo = {
            x: (center.x - stage.x()) / oldScale,
            y: (center.y - stage.y()) / oldScale,
          };
          const dx = center.x - lastPinchCenter.x;
          const dy = center.y - lastPinchCenter.y;

          const clamped = clampStagePosition(
            center.x - pointTo.x * nextScale + dx,
            center.y - pointTo.y * nextScale + dy,
            nextScale
          );

          stage.scale({ x: nextScale, y: nextScale });
          stage.position(clamped);
          stage.batchDraw();
        }

        lastPinchCenter = center;
        lastPinchDist = dist;
      };

      const handleTouchEnd = (e: TouchEvent) => {
        if (e.touches.length < 2) {
          lastPinchCenter = null;
          lastPinchDist = 0;
        }
        if (e.touches.length === 0) {
          isPinchingRef.current = false;
          if (!isStickerDraggingRef.current) {
            stage.draggable(true);
          }
        }
      };

      container.addEventListener('touchstart', handleTouchStart, { passive: true });
      container.addEventListener('touchmove', handleTouchMove, { passive: false });
      container.addEventListener('touchend', handleTouchEnd, { passive: true });
      container.addEventListener('touchcancel', handleTouchEnd, { passive: true });
      container.addEventListener('gesturestart', preventSafariGesture, {
        passive: false,
      });
      container.addEventListener('gesturechange', preventSafariGesture, {
        passive: false,
      });

      const resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;

        const prev = lastContainerSizeRef.current;
        lastContainerSizeRef.current = { width: w, height: h };
        stage.size({ width: w, height: h });

        const curLevel = latestPropsRef.current.level;
        const insets = getActiveViewportInsets(w, h);
        const fit = computeFitViewport(
          w,
          h,
          curLevel.canvasWidth,
          curLevel.canvasHeight,
          0.9,
          insets
        );
        viewportBoundsRef.current = {
          minScale: fit.minScale,
          maxScale: fit.maxScale,
        };

        if (!hasInitialFitRef.current) {
          stage.batchDraw();
          return;
        }

        const orientationFlipped =
          prev !== null && prev.width < prev.height !== w < h;
        const majorResize =
          prev !== null &&
          (Math.abs(w - prev.width) / Math.max(1, prev.width) > 0.22 ||
            Math.abs(h - prev.height) / Math.max(1, prev.height) > 0.22);

        // 手机/平板横竖屏切换或 iPad 分屏大幅改变视口时，自动重新居中适配
        if (orientationFlipped || majorResize) {
          applyInitialOrResetViewport(false, true);
          return;
        }

        // 轻量高度变化（如手机浏览器地址栏收起/展开）：保持当前视口中心世界点并钳制边界
        const oldScale = stage.scaleX();
        const clampedScale = Math.max(
          fit.minScale,
          Math.min(fit.maxScale, oldScale)
        );
        if (prev) {
          const prevCenterWorldX = (prev.width / 2 - stage.x()) / oldScale;
          const prevCenterWorldY = (prev.height / 2 - stage.y()) / oldScale;
          const clampedPos = clampStagePosition(
            w / 2 - prevCenterWorldX * clampedScale,
            h / 2 - prevCenterWorldY * clampedScale,
            clampedScale
          );
          stage.scale({ x: clampedScale, y: clampedScale });
          stage.position(clampedPos);
        } else if (oldScale < fit.minScale) {
          stage.scale({ x: fit.fitScale, y: fit.fitScale });
          stage.position({ x: fit.x, y: fit.y });
        }
        stage.batchDraw();
      });
      resizeObserver.observe(container);

      return () => {
        container.removeEventListener('touchstart', handleTouchStart);
        container.removeEventListener('touchmove', handleTouchMove);
        container.removeEventListener('touchend', handleTouchEnd);
        container.removeEventListener('touchcancel', handleTouchEnd);
        container.removeEventListener('gesturestart', preventSafariGesture);
        container.removeEventListener('gesturechange', preventSafariGesture);
        resizeObserver.disconnect();

        // 卸载时彻底取消边缘滚屏 rAF、晃动 rAF、提示脉冲、延时回放、粒子与补间
        cancelEdgePan();
        stopHintAnimation();
        stopTimelapse();
        for (const rafId of shakeRafsRef.current.values()) {
          cancelAnimationFrame(rafId);
        }
        shakeRafsRef.current.clear();

        for (const nodeTween of nodeTweensRef.current.values()) {
          try {
            nodeTween.destroy();
          } catch {
            // 忽略已销毁补间
          }
        }
        nodeTweensRef.current.clear();

        for (const cleanup of particleCleanupsRef.current) {
          cleanup();
        }
        particleCleanupsRef.current.clear();

        if (tweenRef.current) {
          tweenRef.current.destroy();
          tweenRef.current = null;
        }
        isPinchingRef.current = false;
        isStickerDraggingRef.current = false;
        activeDragInfoRef.current = null;
        snapReadyStickerIdRef.current = null;

        cachedHitKeysRef.current.clear();
        stickerNodesRef.current.clear();
        baseImageNodeRef.current = null;
        editorOverlayGroupRef.current = null;
        stage.destroy();
        stageRef.current = null;
        baseLayerRef.current = null;
        stickersLayerRef.current = null;
        fxLayerRef.current = null;
      };
    }, [
      applyInitialOrResetViewport,
      cancelEdgePan,
      clampStagePosition,
      getActiveViewportInsets,
      stopHintAnimation,
      stopTimelapse,
    ]);

    // 2. 两级渐进预加载：Tier 0（并发 6）完成后立即解除遮罩并居中，后台静默预热 Tier 1（并发 3）并缓存剪影
    useEffect(() => {
      assetAbortRef.current?.abort();
      const controller = new AbortController();
      assetAbortRef.current = controller;
      const { signal } = controller;

      if (loadedLevelKeyRef.current !== level.id) {
        loadedLevelKeyRef.current = level.id;
        loadedImagesRef.current.clear();
      }
      failedAssetsRef.current = [];
      isRetryingAssetsRef.current = false;

      const {
        placedIdSet: curPlacedIdSet,
        currentStage: curStage,
        otherThumbnails: curOtherThumbnails,
      } = latestPropsRef.current;

      const { tier0, tier1 } = splitLevelAssetTiers({
        level,
        mode,
        placedIdSet: curPlacedIdSet,
        currentStage: curStage,
        otherThumbnails: curOtherThumbnails,
      });

      async function loadLevelAssets() {
        latestPropsRef.current.onAssetLoadProgress?.({
          loading: true,
          loaded: 0,
          total: tier0.length,
          failedCount: 0,
          retrying: false,
        });

        const tier0Result = await loadAssetBatch(tier0, {
          concurrency: TIER0_CONCURRENCY,
          signal,
          onItemSuccess: (item, img) => {
            if (signal.aborted) return;
            applyLoadedAsset(item, img, false);
          },
          onProgress: (loaded, total, failed) => {
            if (signal.aborted) return;
            latestPropsRef.current.onAssetLoadProgress?.({
              loading: true,
              loaded,
              total,
              failedCount: failed,
              retrying: false,
            });
          },
        });

        if (signal.aborted || tier0Result.aborted) return;

        failedAssetsRef.current = tier0Result.failed;
        setAssetsVersion((v) => v + 1);

        if (hasInitialFitRef.current !== level.id) {
          hasInitialFitRef.current = level.id;
          applyInitialOrResetViewport(false, true);
        }

        // Tier 0 完成即刻解除加载遮罩进入游玩
        latestPropsRef.current.onAssetLoadProgress?.({
          loading: false,
          loaded: tier0Result.loaded.size,
          total: tier0.length,
          failedCount: tier0Result.failed.length,
          retrying: false,
        });

        // 后台静默预热 Tier 1（剩余阶段贴纸 + 选关缩略图），贴纸完成即提前缓存剪影
        if (tier1.length > 0 && !signal.aborted) {
          void loadAssetBatch(tier1, {
            concurrency: TIER1_CONCURRENCY,
            signal,
            onItemSuccess: (item, img) => {
              if (signal.aborted) return;
              applyLoadedAsset(item, img, item.kind === 'sticker');
              if (item.kind === 'sticker') {
                setAssetsVersion((v) => v + 1);
              }
            },
          });
        }
      }

      void loadLevelAssets();
      return () => {
        controller.abort();
        if (assetAbortRef.current === controller) {
          assetAbortRef.current = null;
        }
      };
    }, [
      level.id,
      level.baseImage,
      level.canvasWidth,
      level.canvasHeight,
      level.stickers.length,
      mode,
      applyInitialOrResetViewport,
      applyLoadedAsset,
    ]);

    // 3. 增量节点 Diff：按贴纸 ID 更新 Konva.Image 属性、混排 zIndex、落位弹跳、编辑态透明像素命中缓存
    useEffect(() => {
      const stickersLayer = stickersLayerRef.current;
      if (!stickersLayer) return;

      // 切关或重玩时若正在延时回放则安全中止
      if (
        isTimelapsingRef.current &&
        (prevPlacedRef.current.levelId !== level.id ||
          placedIdSet.size < prevPlacedRef.current.ids.size)
      ) {
        stopTimelapse();
      }

      const activeIdSet = new Set(activeStickers.map((s) => s.id));
      const nodesMap = stickerNodesRef.current;
      const validIds = new Set(level.stickers.map((s) => s.id));

      // 移除不再属于当前关卡的旧节点
      for (const [id, node] of nodesMap.entries()) {
        if (!validIds.has(id)) {
          node.destroy();
          nodesMap.delete(id);
          cachedHitKeysRef.current.delete(id);
        }
      }

      // 检测本次新粘贴的贴纸（同关卡内新增）
      const newlyPlacedIds = new Set<string>();
      if (prevPlacedRef.current.levelId === level.id) {
        for (const id of placedIdSet) {
          if (!prevPlacedRef.current.ids.has(id)) {
            newlyPlacedIds.add(id);
          }
        }
      }
      prevPlacedRef.current = {
        levelId: level.id,
        ids: new Set(placedIdSet),
      };

      // 若正在脉冲提示的贴纸已被贴上，先停止提示动画
      if (
        hintStateRef.current &&
        placedIdSet.has(hintStateRef.current.stickerId)
      ) {
        stopHintAnimation();
      }

      // 延时回放期间由回放定时器控制可见性，避免 React 重渲染覆盖
      if (isTimelapsingRef.current) {
        return;
      }

      // 将全部可见节点按 zIndex 统一排序（已贴贴纸与当前剪影混排）
      const sortedStickers = [...level.stickers].sort((a, b) => {
        if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
        return a.id.localeCompare(b.id);
      });

      const fillColor = level.silhouetteColor ?? DEFAULT_SILHOUETTE_COLOR;
      const strokeColor = level.silhouetteStroke ?? DEFAULT_SILHOUETTE_STROKE;
      const reduced = prefersReducedMotion();

      let layerOrderIndex = 0;

      for (const sticker of sortedStickers) {
        const rawImage = loadedImagesRef.current.get(sticker.id);
        if (!rawImage) continue;

        const isPlaced = placedIdSet.has(sticker.id);
        const isActiveSilhouette = !isPlaced && activeIdSet.has(sticker.id);
        const isHintingThis = hintStateRef.current?.stickerId === sticker.id;
        const isVisible =
          mode === 'editor'
            ? true
            : isPlaced || isHintingThis || (isActiveSilhouette && !blindMode);

        let node = nodesMap.get(sticker.id);
        if (!node) {
          node = new Konva.Image({
            id: sticker.id,
            image: rawImage,
          });

          // 编辑模式拖拽校准事件绑定一次即可，通过 latestPropsRef 读取最新回调
          node.on('click tap', () => {
            if (latestPropsRef.current.mode === 'editor') {
              latestPropsRef.current.onSelectSticker?.(sticker.id);
            }
          });
          node.on('dragstart', (ev) => {
            ev.cancelBubble = true;
            if (latestPropsRef.current.mode === 'editor') {
              latestPropsRef.current.onSelectSticker?.(sticker.id);
              latestPropsRef.current.onEditorDragStateChange?.(true);
            }
          });
          node.on('dragend', (ev) => {
            ev.cancelBubble = true;
            if (latestPropsRef.current.mode === 'editor' && node) {
              latestPropsRef.current.onEditorDragStateChange?.(false);
              latestPropsRef.current.onMoveSticker?.(
                sticker.id,
                Math.round(node.x()),
                Math.round(node.y())
              );
            }
          });

          stickersLayer.add(node);
          nodesMap.set(sticker.id, node);
        }

        const useFullColor = mode === 'editor' || isPlaced;
        const isHighlighted =
          !useFullColor &&
          (isHintingThis || snapReadyStickerIdRef.current === sticker.id);
        const imageSource: HTMLImageElement | HTMLCanvasElement = useFullColor
          ? rawImage
          : getOrCreateSilhouette(
              rawImage,
              isHighlighted ? HIGHLIGHT_SILHOUETTE_COLOR : fillColor,
              isHighlighted ? HIGHLIGHT_SILHOUETTE_STROKE : strokeColor
            );

        const sourceW =
          imageSource instanceof HTMLImageElement
            ? imageSource.naturalWidth || imageSource.width
            : imageSource.width;
        const sourceH =
          imageSource instanceof HTMLImageElement
            ? imageSource.naturalHeight || imageSource.height
            : imageSource.height;

        const baseScale = sticker.scale ?? 1;
        const flipSign = sticker.flipX ? -1 : 1;
        const scaleX = baseScale * flipSign;

        const isStageDimmed =
          mode === 'editor' &&
          editorStageFilter !== 'all' &&
          sticker.stage !== editorStageFilter;

        const editorOpacity = isStageDimmed
          ? 0.25
          : selectedStickerId && selectedStickerId !== sticker.id
            ? 0.72
            : 1;

        const hasActiveBounce = nodeTweensRef.current.has(sticker.id);

        if (!isHintingThis) {
          node.setAttrs({
            image: imageSource,
            width: sourceW,
            height: sourceH,
            x: sticker.targetX,
            y: sticker.targetY,
            offsetX: sourceW / 2,
            offsetY: sourceH / 2,
            visible: isVisible,
            listening: mode === 'editor' && !isStageDimmed,
            draggable: mode === 'editor' && !isStageDimmed,
            opacity: mode === 'editor' ? editorOpacity : 1,
          });

          if (!hasActiveBounce) {
            node.setAttrs({
              scaleX: isHighlighted ? scaleX * 1.06 : scaleX,
              scaleY: isHighlighted ? baseScale * 1.06 : baseScale,
            });
          }

          node.zIndex(layerOrderIndex);

          // 仅编辑态对贴纸节点启用透明像素精准命中缓存；scale/flipX/图片变化时必须重建
          if (mode === 'editor') {
            const hitKey = `${sticker.image}|${baseScale}|${Boolean(sticker.flipX)}|${sourceW}x${sourceH}`;
            if (cachedHitKeysRef.current.get(sticker.id) !== hitKey) {
              node.clearCache();
              if (sourceW > 0 && sourceH > 0) {
                node.cache();
                node.drawHitFromCache();
              }
              cachedHitKeysRef.current.set(sticker.id, hitKey);
            }
          } else if (cachedHitKeysRef.current.has(sticker.id)) {
            node.clearCache();
            cachedHitKeysRef.current.delete(sticker.id);
          }
        }
        layerOrderIndex += 1;

        // 新落位贴纸：弹性回弹补间 + fxLayer 星光粒子（结束后自动从 particleCleanupsRef 删除）
        if (mode === 'play' && newlyPlacedIds.has(sticker.id)) {
          const prevTween = nodeTweensRef.current.get(sticker.id);
          if (prevTween) {
            prevTween.destroy();
            nodeTweensRef.current.delete(sticker.id);
          }

          if (!reduced && !isE2E) {
            node.scaleX(scaleX * 1.18);
            node.scaleY(baseScale * 1.18);
            const bounceTween = new Konva.Tween({
              node,
              duration: 0.34,
              easing: Konva.Easings.ElasticEaseOut,
              scaleX,
              scaleY: baseScale,
              onFinish: () => {
                bounceTween.destroy();
                if (nodeTweensRef.current.get(sticker.id) === bounceTween) {
                  nodeTweensRef.current.delete(sticker.id);
                }
              },
            });
            nodeTweensRef.current.set(sticker.id, bounceTween);
            bounceTween.play();
          }

          emitSnapParticles(sticker.targetX, sticker.targetY, 10);
        }
      }

      if (hintStateRef.current) {
        const hintNode = nodesMap.get(hintStateRef.current.stickerId);
        hintNode?.moveToTop();
      }

      stickersLayer.batchDraw();
    }, [
      level,
      mode,
      blindMode,
      isE2E,
      placedIdSet,
      activeStickers,
      selectedStickerId,
      editorStageFilter,
      assetsVersion,
      emitSnapParticles,
      stopHintAnimation,
      stopTimelapse,
    ]);

    // 3.5 编辑态 fxLayer 辅助线：选中贴纸的蓝虚线吸附圈与前置依赖半透明箭头
    useEffect(() => {
      const overlayGroup = editorOverlayGroupRef.current;
      const fxLayer = fxLayerRef.current;
      if (!overlayGroup || !fxLayer) return;

      overlayGroup.destroyChildren();

      if (mode === 'editor' && selectedStickerId) {
        const selected = level.stickers.find((s) => s.id === selectedStickerId);
        if (selected) {
          const snapCircle = new Konva.Circle({
            x: selected.targetX,
            y: selected.targetY,
            radius: Math.max(4, selected.snapRadius),
            stroke: '#2563eb',
            strokeWidth: 2,
            dash: [8, 6],
            fill: 'rgba(37, 99, 235, 0.06)',
            listening: false,
          });
          overlayGroup.add(snapCircle);

          for (const depId of selected.dependsOn) {
            const dep = level.stickers.find((s) => s.id === depId);
            if (!dep) continue;
            const arrow = new Konva.Arrow({
              points: [
                dep.targetX,
                dep.targetY,
                selected.targetX,
                selected.targetY,
              ],
              pointerLength: 12,
              pointerWidth: 10,
              fill: 'rgba(217, 119, 87, 0.72)',
              stroke: 'rgba(217, 119, 87, 0.72)',
              strokeWidth: 3,
              dash: [6, 4],
              listening: false,
            });
            overlayGroup.add(arrow);
          }
        }
      }

      fxLayer.batchDraw();
    }, [level.stickers, mode, selectedStickerId]);

    // 4. 仅在 ?e2e=1 时挂载只读测试桥 window.__STICKER_TEST__
    useEffect(() => {
      if (!isE2E) {
        delete window.__STICKER_TEST__;
        return;
      }

      window.__STICKER_TEST__ = {
        getTargetScreenPoint: (stickerId: string) => {
          const view = getViewportTransform();
          if (!view) return null;
          const sticker = latestPropsRef.current.level.stickers.find(
            (s) => s.id === stickerId
          );
          if (!sticker) return null;
          const screenPt = worldToScreen(sticker.targetX, sticker.targetY, view);
          const img = loadedImagesRef.current.get(stickerId);
          const naturalW = img ? img.naturalWidth || img.width : 140;
          const naturalH = img ? img.naturalHeight || img.height : 140;
          // 与 StickerTray 共用同一份纯函数 computePreviewSize，确保 offsetY 100% 像素对齐
          const { height: renderedHeight } = computePreviewSize(
            naturalW,
            naturalH,
            sticker.scale ?? 1,
            view.scale,
            window.innerWidth
          );
          return {
            clientX: screenPt.clientX,
            clientY: screenPt.clientY,
            scale: view.scale,
            renderedHeight,
          };
        },
        isTimelapsing: () => isTimelapsingRef.current,
        getStageTransform: () => {
          const stage = stageRef.current;
          if (!stage) return null;
          return {
            x: stage.x(),
            y: stage.y(),
            scale: stage.scaleX(),
          };
        },
      };

      return () => {
        delete window.__STICKER_TEST__;
      };
    }, [isE2E, getViewportTransform]);

    return (
      <div
        ref={containerRef}
        className="scene-canvas-container"
        aria-label="贴纸造景画布"
      />
    );
  }
);
