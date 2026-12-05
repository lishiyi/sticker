import { useCallback, useMemo, useRef, useState } from 'react';
import { Maximize2, RotateCcw } from 'lucide-react';
import type { GameMode } from './types/level.ts';
import { getMockLevel } from './utils/mockLevel.ts';
import { useLevelGame } from './hooks/useLevelGame.ts';
import { SceneCanvas, type SceneCanvasHandle } from './components/SceneCanvas.tsx';
import { StickerTray } from './components/StickerTray.tsx';

function formatElapsed(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseUrlFlags(): { mode: GameMode; isE2E: boolean; levelParam: string | null } {
  const params = new URLSearchParams(window.location.search);
  const mode: GameMode = params.get('editor') === '1' ? 'editor' : 'play';
  const isE2E = params.get('e2e') === '1';
  const levelParam = params.get('level');
  return { mode, isE2E, levelParam };
}

export function App() {
  const { mode, isE2E } = useMemo(() => parseUrlFlags(), []);
  // Phase 1 使用零美术依赖 4 贴纸占位测试关（支持 ?level=__mock__ 与默认进入）
  const initialLevel = useMemo(() => getMockLevel(), []);

  const {
    level,
    save,
    currentStage,
    maxStage,
    placedIdSet,
    placedStickers,
    activeStickers,
    isComplete,
    placeSticker,
    resetProgress,
    updateSticker,
  } = useLevelGame(initialLevel, mode);

  const canvasRef = useRef<SceneCanvasHandle | null>(null);
  const [selectedStickerId, setSelectedStickerId] = useState<string | null>(null);

  const handleDropSticker = useCallback(
    (
      stickerId: string,
      effectiveClientX: number,
      effectiveClientY: number,
      pointerType: string
    ): boolean => {
      const hit =
        canvasRef.current?.tryDropSticker(
          stickerId,
          effectiveClientX,
          effectiveClientY,
          pointerType
        ) ?? false;
      if (hit) {
        return placeSticker(stickerId);
      }
      return false;
    },
    [placeSticker]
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

      {mode === 'editor' && (
        <aside className="editor-bar" data-testid="editor-panel">
          {selectedSticker ? (
            <span>
              已选中 <strong>{selectedSticker.name}</strong> ({selectedSticker.id}) · X:{' '}
              {selectedSticker.targetX} · Y: {selectedSticker.targetY} · zIndex:{' '}
              {selectedSticker.zIndex}
            </span>
          ) : (
            <span>拖拽画布中的贴纸可校准坐标</span>
          )}
        </aside>
      )}

      {mode === 'play' && !isComplete && (
        <StickerTray
          stickers={activeStickers}
          getStageScale={() => canvasRef.current?.getStageScale() ?? 1}
          getStickerNaturalSize={(id) =>
            canvasRef.current?.getStickerNaturalSize(id) ?? null
          }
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
