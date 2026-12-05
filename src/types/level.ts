export type GameMode = 'play' | 'editor';

export interface StickerDef {
  id: string;
  name: string;
  image: string; // 相对于 level.json 的路径（如 "stickers/counter_main.webp"）或 DataURL
  targetX: number; // 画布世界坐标系中心 X
  targetY: number; // 画布世界坐标系中心 Y
  zIndex: number; // 渲染层级，越大越靠前
  stage: number; // 解锁阶段（1, 2, 3...）
  dependsOn: string[]; // 前置依赖贴纸 ID 列表
  snapRadius: number; // 吸附判定半径（世界像素）
  scale?: number; // 运行时相对上次烘焙的临时缩放增量（默认 1；烘焙后归 1）
  bakedScale?: number; // 原始 raw PNG 到当前 WebP 世界像素的累计缩放比例（默认 1）
  flipX?: boolean; // 水平翻转（默认 false；仅用于对称或无明显方向高光物件）
}

export interface LevelConfig {
  id: string;
  name: string;
  canvasWidth: number;
  canvasHeight: number;
  baseImage: string; // 相对于 level.json 的路径（如 "bg.webp"）或 DataURL
  silhouetteColor?: string; // 可选自定义剪影填充色，默认 "rgba(120, 113, 108, 0.34)"
  silhouetteStroke?: string; // 可选自定义剪影描边色，默认 "rgba(255, 255, 255, 0.72)"
  stickers: StickerDef[];
}

export interface LevelManifestItem {
  id: string;
  name: string;
  subtitle?: string;
  thumbnail: string; // 相对于 manifest.json 的路径
  configUrl: string; // 相对于 manifest.json 的路径
  stickerCount: number;
  difficulty: 1 | 2 | 3;
}

/** 从 Phase 1 起直接采用的最终存档结构，避免无意义的格式迁移 */
export interface LevelSaveData {
  version: 1;
  placedIds: string[]; // 按玩家实际粘贴先后顺序排列（同时驱动延时回放）
  elapsedSeconds: number; // 本局累计活跃游玩秒数
  completedAt: string | null; // ISO 时间戳，首次通关写入
  blindMode: boolean; // 本局是否开启盲拼（开局时从全局设置锁定复制）
  bestSeconds: {
    normal: number | null;
    blind: number | null;
  };
}

export interface GlobalSettings {
  muted: boolean;
  blindMode: boolean; // 新开局/重玩时的默认盲拼开关
}

export interface StickerTestBridge {
  getTargetScreenPoint: (stickerId: string) => {
    clientX: number;
    clientY: number;
    scale: number;
    renderedHeight: number;
  } | null;
  isTimelapsing: () => boolean;
  getStageTransform: () => { x: number; y: number; scale: number } | null;
}

declare global {
  interface Window {
    __STICKER_TEST__?: StickerTestBridge;
  }
}
