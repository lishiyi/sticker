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
  isSnapHit,
  screenToWorld,
  worldToScreen,
  type ViewportTransform,
  type WorldBox,
} from '../utils/geometry.ts';
import {
  DEFAULT_SILHOUETTE_COLOR,
  DEFAULT_SILHOUETTE_STROKE,
  getOrCreateSilhouette,
} from '../utils/silhouette.ts';

export interface SceneCanvasHandle {
  resetView: () => void;
  getViewportTransform: () => ViewportTransform | null;
  getStageScale: () => number;
  getStickerNaturalSize: (
    stickerId: string
  ) => { width: number; height: number } | null;
  tryDropSticker: (
    stickerId: string,
    effectiveClientX: number,
    effectiveClientY: number,
    pointerType: string
  ) => boolean;
}

export interface SceneCanvasProps {
  level: LevelConfig;
  mode: GameMode;
  blindMode: boolean;
  isE2E: boolean;
  placedIdSet: Set<string>;
  activeStickers: StickerDef[];
  selectedStickerId?: string | null;
  onSelectSticker?: (stickerId: string | null) => void;
  onMoveSticker?: (stickerId: string, targetX: number, targetY: number) => void;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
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
      placedIdSet,
      activeStickers,
      selectedStickerId,
      onSelectSticker,
      onMoveSticker,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<Konva.Stage | null>(null);
    const baseLayerRef = useRef<Konva.Layer | null>(null);
    const stickersLayerRef = useRef<Konva.Layer | null>(null);
    const baseImageNodeRef = useRef<Konva.Image | null>(null);

    // 增量节点映射表：按贴纸 ID 复用 Konva.Image，严禁 layer.destroyChildren()
    const stickerNodesRef = useRef<Map<string, Konva.Image>>(new Map());
    const loadedImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
    const tweenRef = useRef<Konva.Tween | null>(null);
    const viewportBoundsRef = useRef({ minScale: 0.2, maxScale: 2.5 });
    const hasInitialFitRef = useRef<string | null>(null);
    const [assetsVersion, setAssetsVersion] = useState(0);

    const latestPropsRef = useRef({
      level,
      mode,
      blindMode,
      isE2E,
      placedIdSet,
      activeStickers,
      onSelectSticker,
      onMoveSticker,
    });
    latestPropsRef.current = {
      level,
      mode,
      blindMode,
      isE2E,
      placedIdSet,
      activeStickers,
      onSelectSticker,
      onMoveSticker,
    };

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

        const fit = computeFitViewport(
          containerW,
          containerH,
          curLevel.canvasWidth,
          curLevel.canvasHeight
        );
        viewportBoundsRef.current = {
          minScale: fit.minScale,
          maxScale: fit.maxScale,
        };

        const target =
          usePortraitFocus && containerW < containerH
            ? computePortraitFocusViewport(
                containerW,
                containerH,
                curLevel.canvasWidth,
                curLevel.canvasHeight,
                getFocusBox()
              )
            : { scale: fit.fitScale, x: fit.x, y: fit.y };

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
      [getFocusBox]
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

    useImperativeHandle(
      ref,
      () => ({
        resetView: () => {
          applyInitialOrResetViewport(true, false);
        },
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
        tryDropSticker: (
          stickerId: string,
          effectiveClientX: number,
          effectiveClientY: number,
          pointerType: string
        ) => {
          const view = getViewportTransform();
          if (!view) return false;
          const sticker = latestPropsRef.current.level.stickers.find(
            (s) => s.id === stickerId
          );
          if (!sticker) return false;
          const worldPt = screenToWorld(effectiveClientX, effectiveClientY, view);
          return isSnapHit(
            sticker,
            worldPt.x,
            worldPt.y,
            view.scale,
            pointerType
          );
        },
      }),
      [applyInitialOrResetViewport, getViewportTransform]
    );

    // 1. 初始化原生 Konva Stage（StrictMode 安全：清理时 stage.destroy()）
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const stage = new Konva.Stage({
        container,
        width: container.clientWidth || window.innerWidth,
        height: container.clientHeight || window.innerHeight,
        draggable: true,
      });

      const baseLayer = new Konva.Layer({ listening: false });
      const stickersLayer = new Konva.Layer();
      stage.add(baseLayer);
      stage.add(stickersLayer);

      stageRef.current = stage;
      baseLayerRef.current = baseLayer;
      stickersLayerRef.current = stickersLayer;

      // 滚轮以指针为中心缩放
      const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
        e.evt.preventDefault();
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

        stage.scale({ x: nextScale, y: nextScale });
        stage.position({
          x: pointer.x - mousePointTo.x * nextScale,
          y: pointer.y - mousePointTo.y * nextScale,
        });
        stage.batchDraw();
      };

      // 双击空白处平滑回正视角
      const handleDblClick = (e: Konva.KonvaEventObject<MouseEvent | TouchEvent>) => {
        if (e.target === stage) {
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

      const resizeObserver = new ResizeObserver(() => {
        const w = container.clientWidth;
        const h = container.clientHeight;
        if (w <= 0 || h <= 0) return;
        stage.size({ width: w, height: h });
        const curLevel = latestPropsRef.current.level;
        const fit = computeFitViewport(
          w,
          h,
          curLevel.canvasWidth,
          curLevel.canvasHeight
        );
        viewportBoundsRef.current = {
          minScale: fit.minScale,
          maxScale: fit.maxScale,
        };
        if (stage.scaleX() < fit.minScale) {
          stage.scale({ x: fit.fitScale, y: fit.fitScale });
          stage.position({ x: fit.x, y: fit.y });
        }
        stage.batchDraw();
      });
      resizeObserver.observe(container);

      return () => {
        resizeObserver.disconnect();
        if (tweenRef.current) {
          tweenRef.current.destroy();
          tweenRef.current = null;
        }
        stickerNodesRef.current.clear();
        baseImageNodeRef.current = null;
        stage.destroy();
        stageRef.current = null;
        baseLayerRef.current = null;
        stickersLayerRef.current = null;
      };
    }, [applyInitialOrResetViewport]);

    // 2. 加载底图与贴纸图片资源
    useEffect(() => {
      let cancelled = false;

      async function loadLevelAssets() {
        try {
          const [baseImg, ...stickerEntries] = await Promise.all([
            loadImage(level.baseImage),
            ...level.stickers.map(async (s) => {
              const img = await loadImage(s.image);
              return [s.id, img] as const;
            }),
          ]);

          if (cancelled) return;

          const baseLayer = baseLayerRef.current;
          if (baseLayer) {
            if (!baseImageNodeRef.current) {
              const node = new Konva.Image({
                image: baseImg,
                x: 0,
                y: 0,
                width: level.canvasWidth,
                height: level.canvasHeight,
                listening: false,
              });
              baseLayer.add(node);
              baseImageNodeRef.current = node;
            } else {
              baseImageNodeRef.current.image(baseImg);
              baseImageNodeRef.current.width(level.canvasWidth);
              baseImageNodeRef.current.height(level.canvasHeight);
            }
            baseLayer.batchDraw();
          }

          loadedImagesRef.current.clear();
          for (const [id, img] of stickerEntries) {
            loadedImagesRef.current.set(id, img);
          }

          setAssetsVersion((v) => v + 1);

          if (hasInitialFitRef.current !== level.id) {
            hasInitialFitRef.current = level.id;
            applyInitialOrResetViewport(false, true);
          }
        } catch (err) {
          console.error('Failed to load level assets:', err);
        }
      }

      void loadLevelAssets();
      return () => {
        cancelled = true;
      };
    }, [level.id, level.baseImage, level.canvasWidth, level.canvasHeight, level.stickers.length, applyInitialOrResetViewport]);

    // 3. 增量节点 Diff：按贴纸 ID 更新 Konva.Image 属性与混排 zIndex
    useEffect(() => {
      const stickersLayer = stickersLayerRef.current;
      if (!stickersLayer) return;

      const activeIdSet = new Set(activeStickers.map((s) => s.id));
      const nodesMap = stickerNodesRef.current;
      const validIds = new Set(level.stickers.map((s) => s.id));

      // 移除不再属于当前关卡的旧节点
      for (const [id, node] of nodesMap.entries()) {
        if (!validIds.has(id)) {
          node.destroy();
          nodesMap.delete(id);
        }
      }

      // 将全部可见节点按 zIndex 统一排序（已贴贴纸与当前剪影混排）
      const sortedStickers = [...level.stickers].sort((a, b) => {
        if (a.zIndex !== b.zIndex) return a.zIndex - b.zIndex;
        return a.id.localeCompare(b.id);
      });

      const fillColor = level.silhouetteColor ?? DEFAULT_SILHOUETTE_COLOR;
      const strokeColor = level.silhouetteStroke ?? DEFAULT_SILHOUETTE_STROKE;

      let layerOrderIndex = 0;

      for (const sticker of sortedStickers) {
        const rawImage = loadedImagesRef.current.get(sticker.id);
        if (!rawImage) continue;

        const isPlaced = placedIdSet.has(sticker.id);
        const isActiveSilhouette = !isPlaced && activeIdSet.has(sticker.id);
        const isVisible =
          mode === 'editor'
            ? true
            : isPlaced || (isActiveSilhouette && !blindMode);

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
          node.on('dragstart', () => {
            if (latestPropsRef.current.mode === 'editor') {
              latestPropsRef.current.onSelectSticker?.(sticker.id);
            }
          });
          node.on('dragend', () => {
            if (latestPropsRef.current.mode === 'editor' && node) {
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
          visible: isVisible,
          listening: mode === 'editor',
          draggable: mode === 'editor',
          opacity:
            mode === 'editor' &&
            selectedStickerId &&
            selectedStickerId !== sticker.id
              ? 0.72
              : 1,
        });

        node.zIndex(layerOrderIndex);
        layerOrderIndex += 1;
      }

      stickersLayer.batchDraw();
    }, [
      level,
      mode,
      blindMode,
      placedIdSet,
      activeStickers,
      selectedStickerId,
      assetsVersion,
    ]);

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
          const naturalH = img ? img.naturalHeight || img.height : 120;
          const renderedHeight =
            naturalH * (sticker.scale ?? 1) * view.scale;
          return {
            clientX: screenPt.clientX,
            clientY: screenPt.clientY,
            scale: view.scale,
            renderedHeight,
          };
        },
        isTimelapsing: () => false,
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
