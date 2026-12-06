import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { StickerDef } from '../types/level.ts';
import { computePreviewSize, getDragOffsetY } from '../utils/geometry.ts';
import { soundEngine } from '../utils/sound.ts';

export interface StickerTrayProps {
  stickers: StickerDef[];
  isE2E: boolean;
  getStageScale: () => number;
  getStickerNaturalSize: (
    stickerId: string
  ) => { width: number; height: number } | null;
  isCanvasPinching: () => boolean;
  onDragStart?: (stickerId: string) => void;
  onDragMove?: (
    stickerId: string,
    effectiveClientX: number,
    effectiveClientY: number,
    pointerType: string
  ) => void;
  onDragEnd?: (stickerId: string) => void;
  onDropSticker: (
    stickerId: string,
    effectiveClientX: number,
    effectiveClientY: number,
    pointerType: string
  ) => boolean;
}

const DIRECTION_LOCK_THRESHOLD = 8;
const FLYBACK_DURATION_MS = 240;

interface DragSession {
  phase: 'pending' | 'dragging';
  sticker: StickerDef;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  clientX: number;
  clientY: number;
  offsetY: number;
  previewWidth: number;
  previewHeight: number;
  capturedElement: HTMLButtonElement | null;
}

interface DragViewState {
  sticker: StickerDef;
  clientX: number;
  clientY: number;
  offsetY: number;
  previewWidth: number;
  previewHeight: number;
}

interface FlybackState {
  sticker: StickerDef;
  x: number;
  y: number;
  width: number;
  height: number;
  returning: boolean;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function StickerTray({
  stickers,
  isE2E,
  getStageScale,
  getStickerNaturalSize,
  isCanvasPinching,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDropSticker,
}: StickerTrayProps) {
  const trayContainerRef = useRef<HTMLDivElement | null>(null);
  // 使用 ref 同步持有拖拽会话，严禁在 React state updater 内部触发任何副作用
  const dragSessionRef = useRef<DragSession | null>(null);
  const touchMoveBlockerRef = useRef<((e: TouchEvent) => void) | null>(null);
  const flybackTimerRef = useRef<number | null>(null);
  const flybackRafRef = useRef<number | null>(null);
  const onDragEndRef = useRef(onDragEnd);
  onDragEndRef.current = onDragEnd;

  const [dragView, setDragView] = useState<DragViewState | null>(null);
  const [flyback, setFlyback] = useState<FlybackState | null>(null);

  const detachTouchMoveBlocker = useCallback(() => {
    const blocker = touchMoveBlockerRef.current;
    const container = trayContainerRef.current;
    if (blocker && container) {
      container.removeEventListener('touchmove', blocker);
    }
    touchMoveBlockerRef.current = null;
  }, []);

  const attachTouchMoveBlocker = useCallback(() => {
    detachTouchMoveBlocker();
    const container = trayContainerRef.current;
    if (!container) return;
    // iOS Safari 兜底：进入 dragging 态后在托盘容器临时阻止系统 touchmove 滚动
    const blocker = (ev: TouchEvent) => {
      if (ev.cancelable) {
        ev.preventDefault();
      }
    };
    container.addEventListener('touchmove', blocker, { passive: false });
    touchMoveBlockerRef.current = blocker;
  }, [detachTouchMoveBlocker]);

  const clearFlyback = useCallback(() => {
    if (flybackRafRef.current !== null) {
      cancelAnimationFrame(flybackRafRef.current);
      flybackRafRef.current = null;
    }
    if (flybackTimerRef.current !== null) {
      window.clearTimeout(flybackTimerRef.current);
      flybackTimerRef.current = null;
    }
    setFlyback(null);
  }, []);

  const computeMetrics = useCallback(
    (sticker: StickerDef, pointerType: string) => {
      const stageScale = getStageScale();
      const natural = getStickerNaturalSize(sticker.id) ?? {
        width: 140,
        height: 140,
      };
      const { width, height } = computePreviewSize(
        natural.width,
        natural.height,
        sticker.scale ?? 1,
        stageScale,
        window.innerWidth
      );
      const offsetY = getDragOffsetY(pointerType, height);
      return { width, height, offsetY };
    },
    [getStageScale, getStickerNaturalSize]
  );

  // 组件卸载清理：移除临时 touchmove 监听、取消回弹定时器并通知画布结束拖拽
  useEffect(() => {
    return () => {
      detachTouchMoveBlocker();
      if (flybackRafRef.current !== null) {
        cancelAnimationFrame(flybackRafRef.current);
        flybackRafRef.current = null;
      }
      if (flybackTimerRef.current !== null) {
        window.clearTimeout(flybackTimerRef.current);
        flybackTimerRef.current = null;
      }
      const active = dragSessionRef.current;
      dragSessionRef.current = null;
      if (active?.phase === 'dragging') {
        onDragEndRef.current?.(active.sticker.id);
      }
    };
  }, [detachTouchMoveBlocker]);

  const startFlyback = useCallback(
    (
      sticker: StickerDef,
      fromX: number,
      fromY: number,
      toX: number,
      toY: number,
      width: number,
      height: number
    ) => {
      if (isE2E || prefersReducedMotion()) {
        return;
      }
      clearFlyback();
      setFlyback({
        sticker,
        x: fromX,
        y: fromY,
        width,
        height,
        returning: false,
      });
      flybackRafRef.current = requestAnimationFrame(() => {
        flybackRafRef.current = null;
        setFlyback((prev) =>
          prev
            ? {
                ...prev,
                x: toX,
                y: toY,
                returning: true,
              }
            : null
        );
      });
      flybackTimerRef.current = window.setTimeout(() => {
        flybackTimerRef.current = null;
        setFlyback(null);
      }, FLYBACK_DURATION_MS + 20);
    },
    [clearFlyback, isE2E]
  );

  const handlePointerDown = useCallback(
    (sticker: StickerDef, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // 严格互斥：画布正在双指缩放期间禁止托盘撕贴
      if (isCanvasPinching()) return;
      // 已有活跃指针拖拽时忽略额外触点
      if (dragSessionRef.current !== null) return;

      clearFlyback();

      const rect = e.currentTarget.getBoundingClientRect();
      const originX = rect.left + rect.width / 2;
      const originY = rect.top + rect.height / 2;
      const { width, height, offsetY } = computeMetrics(sticker, e.pointerType);

      if (e.pointerType === 'mouse') {
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 某些合成事件环境可能不支持 pointer capture
        }

        const session: DragSession = {
          phase: 'dragging',
          sticker,
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          startX: e.clientX,
          startY: e.clientY,
          originX,
          originY,
          clientX: e.clientX,
          clientY: e.clientY,
          offsetY,
          previewWidth: width,
          previewHeight: height,
          capturedElement: e.currentTarget,
        };
        dragSessionRef.current = session;
        setDragView({
          sticker,
          clientX: e.clientX,
          clientY: e.clientY,
          offsetY,
          previewWidth: width,
          previewHeight: height,
        });
        soundEngine.playPickup();
        onDragStart?.(sticker.id);
        onDragMove?.(sticker.id, e.clientX, e.clientY - offsetY, e.pointerType);
        return;
      }

      // 触屏 / 触控笔先进入 pending 态，位移超 8px 后再判定方向锁
      dragSessionRef.current = {
        phase: 'pending',
        sticker,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        originX,
        originY,
        clientX: e.clientX,
        clientY: e.clientY,
        offsetY,
        previewWidth: width,
        previewHeight: height,
        capturedElement: null,
      };
    },
    [
      clearFlyback,
      computeMetrics,
      isCanvasPinching,
      onDragMove,
      onDragStart,
    ]
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      if (session.phase === 'pending') {
        if (isCanvasPinching()) {
          dragSessionRef.current = null;
          return;
        }

        const dx = e.clientX - session.startX;
        const dy = e.clientY - session.startY;
        if (Math.hypot(dx, dy) < DIRECTION_LOCK_THRESHOLD) {
          return;
        }

        const absDx = Math.abs(dx);
        const upwardDy = -dy;
        // 纵向向上位移 > 横向位移才锁定进入 dragging 态；否则放弃拖拽让位给托盘横向滚动
        if (upwardDy <= absDx) {
          dragSessionRef.current = null;
          return;
        }

        const { width, height, offsetY } = computeMetrics(
          session.sticker,
          session.pointerType
        );

        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // 忽略合成事件环境不支持 capture 的异常
        }
        attachTouchMoveBlocker();

        session.phase = 'dragging';
        session.clientX = e.clientX;
        session.clientY = e.clientY;
        session.offsetY = offsetY;
        session.previewWidth = width;
        session.previewHeight = height;
        session.capturedElement = e.currentTarget;

        setDragView({
          sticker: session.sticker,
          clientX: e.clientX,
          clientY: e.clientY,
          offsetY,
          previewWidth: width,
          previewHeight: height,
        });
        soundEngine.playPickup();
        onDragStart?.(session.sticker.id);
        onDragMove?.(
          session.sticker.id,
          e.clientX,
          e.clientY - offsetY,
          session.pointerType
        );
        return;
      }

      // dragging 态：全程以 (clientX, clientY - offsetY) 统一视觉与判定坐标
      session.clientX = e.clientX;
      session.clientY = e.clientY;
      setDragView({
        sticker: session.sticker,
        clientX: e.clientX,
        clientY: e.clientY,
        offsetY: session.offsetY,
        previewWidth: session.previewWidth,
        previewHeight: session.previewHeight,
      });
      onDragMove?.(
        session.sticker.id,
        e.clientX,
        e.clientY - session.offsetY,
        session.pointerType
      );
    },
    [
      attachTouchMoveBlocker,
      computeMetrics,
      isCanvasPinching,
      onDragMove,
      onDragStart,
    ]
  );

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;

      // 同步清空 ref 再执行回调，彻底杜绝 state updater 副作用与重复触发
      dragSessionRef.current = null;
      detachTouchMoveBlocker();

      const captureEl = session.capturedElement ?? e.currentTarget;
      try {
        if (captureEl.hasPointerCapture(e.pointerId)) {
          captureEl.releasePointerCapture(e.pointerId);
        }
      } catch {
        // 忽略释放异常
      }

      if (session.phase !== 'dragging') {
        return;
      }

      setDragView(null);
      onDragEnd?.(session.sticker.id);

      if (!cancelled) {
        const effectiveX = e.clientX;
        const effectiveY = e.clientY - session.offsetY;
        const placed = onDropSticker(
          session.sticker.id,
          effectiveX,
          effectiveY,
          session.pointerType
        );
        if (!placed) {
          startFlyback(
            session.sticker,
            effectiveX,
            effectiveY,
            session.originX,
            session.originY,
            session.previewWidth,
            session.previewHeight
          );
        }
      }
    },
    [detachTouchMoveBlocker, onDragEnd, onDropSticker, startFlyback]
  );

  const handleLostPointerCapture = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      const session = dragSessionRef.current;
      if (!session || session.pointerId !== e.pointerId) return;
      finishDrag(e, true);
    },
    [finishDrag]
  );

  if (stickers.length === 0) {
    return null;
  }

  return (
    <>
      <div className="tray-wrapper">
        <div
          ref={trayContainerRef}
          className={`tray-container${isE2E ? ' is-e2e' : ''}`}
          data-testid="tray-container"
          role="region"
          aria-label="贴纸托盘"
        >
          {stickers.map((sticker, index) => {
            // 元素挂载保活：拖拽期间通过 visibility: hidden 占位，防 lostpointercapture
            const isHidden =
              dragView?.sticker.id === sticker.id ||
              flyback?.sticker.id === sticker.id;
            const itemStyle = {
              visibility: isHidden ? 'hidden' : 'visible',
              '--item-index': Math.min(index, 10),
            } as CSSProperties;
            return (
              <button
                key={sticker.id}
                type="button"
                className="tray-item"
                data-testid={`tray-item-${sticker.id}`}
                aria-label={`拖拽贴纸：${sticker.name}`}
                style={itemStyle}
                onPointerDown={(e) => handlePointerDown(sticker, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => finishDrag(e, false)}
                onPointerCancel={(e) => finishDrag(e, true)}
                onLostPointerCapture={handleLostPointerCapture}
              >
                <img
                  src={sticker.image}
                  alt={sticker.name}
                  className="tray-item-img"
                  draggable={false}
                />
                <span className="tray-item-label">{sticker.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      {dragView && dragView.offsetY > 0 && (
        <div
          className="touch-drag-guide"
          style={{
            left: dragView.clientX,
            top: dragView.clientY - dragView.offsetY,
            height: dragView.offsetY,
          }}
          aria-hidden="true"
        >
          <span className="touch-drag-guide-line" />
          <span className="touch-drag-guide-dot" />
        </div>
      )}

      {dragView && (
        <div
          className="drag-preview"
          style={{
            left: dragView.clientX,
            top: dragView.clientY - dragView.offsetY,
            width: dragView.previewWidth,
            height: dragView.previewHeight,
            transform: `translate(-50%, -50%) scaleX(${dragView.sticker.flipX ? -1 : 1})`,
          }}
        >
          <img
            src={dragView.sticker.image}
            alt=""
            className="drag-preview-img"
            draggable={false}
          />
        </div>
      )}

      {flyback && (
        <div
          className={`drag-preview drag-preview-flyback${flyback.returning ? ' is-returning' : ''}`}
          style={{
            left: flyback.x,
            top: flyback.y,
            width: flyback.width,
            height: flyback.height,
            transform: `translate(-50%, -50%) scale(${flyback.returning ? 0.52 : 1}) scaleX(${flyback.sticker.flipX ? -1 : 1})`,
          }}
        >
          <img
            src={flyback.sticker.image}
            alt=""
            className="drag-preview-img"
            draggable={false}
          />
        </div>
      )}
    </>
  );
}
