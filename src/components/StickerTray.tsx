import { useCallback, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type { StickerDef } from '../types/level.ts';
import { getDragOffsetY } from '../utils/geometry.ts';

export interface StickerTrayProps {
  stickers: StickerDef[];
  getStageScale: () => number;
  getStickerNaturalSize: (
    stickerId: string
  ) => { width: number; height: number } | null;
  onDropSticker: (
    stickerId: string,
    effectiveClientX: number,
    effectiveClientY: number,
    pointerType: string
  ) => boolean;
}

interface DragState {
  sticker: StickerDef;
  pointerId: number;
  pointerType: string;
  clientX: number;
  clientY: number;
  offsetY: number;
  previewWidth: number;
  previewHeight: number;
}

function computePreviewSize(
  naturalWidth: number,
  naturalHeight: number,
  stickerScale: number,
  stageScale: number
): { width: number; height: number } {
  let w = naturalWidth * stickerScale * stageScale;
  let h = naturalHeight * stickerScale * stageScale;
  const minSide = Math.min(w, h);
  if (minSide < 44 && minSide > 0) {
    const ratio = 44 / minSide;
    w *= ratio;
    h *= ratio;
  }
  const maxAllowed = Math.max(120, window.innerWidth * 0.55);
  const maxSide = Math.max(w, h);
  if (maxSide > maxAllowed) {
    const ratio = maxAllowed / maxSide;
    w *= ratio;
    h *= ratio;
  }
  return { width: Math.round(w), height: Math.round(h) };
}

export function StickerTray({
  stickers,
  getStageScale,
  getStickerNaturalSize,
  onDropSticker,
}: StickerTrayProps) {
  const [dragState, setDragState] = useState<DragState | null>(null);

  const handlePointerDown = useCallback(
    (sticker: StickerDef, e: ReactPointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;

      const stageScale = getStageScale();
      const natural = getStickerNaturalSize(sticker.id) ?? {
        width: 140,
        height: 140,
      };
      const { width, height } = computePreviewSize(
        natural.width,
        natural.height,
        sticker.scale ?? 1,
        stageScale
      );
      const offsetY = getDragOffsetY(e.pointerType, height);

      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // 某些合成事件环境可能不支持 pointer capture
      }

      setDragState({
        sticker,
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        clientX: e.clientX,
        clientY: e.clientY,
        offsetY,
        previewWidth: width,
        previewHeight: height,
      });
    },
    [getStageScale, getStickerNaturalSize]
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>) => {
      setDragState((prev) => {
        if (!prev || prev.pointerId !== e.pointerId) return prev;
        return {
          ...prev,
          clientX: e.clientX,
          clientY: e.clientY,
        };
      });
    },
    []
  );

  const finishDrag = useCallback(
    (e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
      setDragState((prev) => {
        if (!prev || prev.pointerId !== e.pointerId) return prev;
        if (!cancelled) {
          const effectiveX = e.clientX;
          const effectiveY = e.clientY - prev.offsetY;
          onDropSticker(prev.sticker.id, effectiveX, effectiveY, prev.pointerType);
        }
        return null;
      });
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // 忽略释放异常
      }
    },
    [onDropSticker]
  );

  if (stickers.length === 0) {
    return null;
  }

  return (
    <>
      <div className="tray-wrapper">
        <div
          className="tray-container"
          data-testid="tray-container"
          role="region"
          aria-label="贴纸托盘"
        >
          {stickers.map((sticker) => {
            const isDraggingThis = dragState?.sticker.id === sticker.id;
            return (
              <button
                key={sticker.id}
                type="button"
                className="tray-item"
                data-testid={`tray-item-${sticker.id}`}
                aria-label={`拖拽贴纸：${sticker.name}`}
                style={{ visibility: isDraggingThis ? 'hidden' : 'visible' }}
                onPointerDown={(e) => handlePointerDown(sticker, e)}
                onPointerMove={handlePointerMove}
                onPointerUp={(e) => finishDrag(e, false)}
                onPointerCancel={(e) => finishDrag(e, true)}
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

      {dragState && (
        <div
          className="drag-preview"
          style={{
            left: dragState.clientX,
            top: dragState.clientY - dragState.offsetY,
            width: dragState.previewWidth,
            height: dragState.previewHeight,
            transform: `translate(-50%, -50%) scaleX(${dragState.sticker.flipX ? -1 : 1})`,
          }}
        >
          <img
            src={dragState.sticker.image}
            alt=""
            className="drag-preview-img"
            draggable={false}
          />
        </div>
      )}
    </>
  );
}
