import type { LevelConfig, StickerDef } from '../types/level.ts';

export type ValidationErrorCode =
  | 'DUPLICATE_ID'
  | 'MISSING_DEPENDENCY'
  | 'STAGE_INVERSION'
  | 'CYCLE_DETECTED';

export interface ValidationError {
  code: ValidationErrorCode;
  stickerId: string;
  relatedId?: string;
  message: string;
}

export interface LevelValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

/**
 * 纯函数关卡依赖图校验器（Node 24 原生 TS 剥离兼容，零 DOM/Konva 依赖）：
 * 检测 DUPLICATE_ID、MISSING_DEPENDENCY（含自依赖）、STAGE_INVERSION、CYCLE_DETECTED。
 */
export function validateLevelGraph(level: LevelConfig): LevelValidationResult {
  const errors: ValidationError[] = [];
  const byId = new Map<string, StickerDef>();

  // 1. 检测重名 ID
  for (const sticker of level.stickers) {
    if (byId.has(sticker.id)) {
      errors.push({
        code: 'DUPLICATE_ID',
        stickerId: sticker.id,
        message: `重复的贴纸 ID: "${sticker.id}"`,
      });
    } else {
      byId.set(sticker.id, sticker);
    }
  }

  // 2. 检测缺失依赖、自依赖与阶段倒挂
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const id of byId.keys()) {
    inDegree.set(id, 0);
    dependents.set(id, []);
  }

  for (const sticker of byId.values()) {
    const seenDeps = new Set<string>();
    for (const depId of sticker.dependsOn) {
      if (depId === sticker.id) {
        errors.push({
          code: 'MISSING_DEPENDENCY',
          stickerId: sticker.id,
          relatedId: depId,
          message: `贴纸 "${sticker.id}" 不能依赖自身`,
        });
        continue;
      }

      const dep = byId.get(depId);
      if (!dep) {
        errors.push({
          code: 'MISSING_DEPENDENCY',
          stickerId: sticker.id,
          relatedId: depId,
          message: `贴纸 "${sticker.id}" 引用了不存在的前置依赖 "${depId}"`,
        });
        continue;
      }

      if (sticker.stage < dep.stage) {
        errors.push({
          code: 'STAGE_INVERSION',
          stickerId: sticker.id,
          relatedId: depId,
          message: `阶段倒挂：贴纸 "${sticker.id}" (Stage ${sticker.stage}) 依赖于更晚阶段的 "${depId}" (Stage ${dep.stage})`,
        });
      }

      if (!seenDeps.has(depId)) {
        seenDeps.add(depId);
        inDegree.set(sticker.id, (inDegree.get(sticker.id) ?? 0) + 1);
        dependents.get(depId)?.push(sticker.id);
      }
    }
  }

  // 3. Kahn 拓扑排序检测依赖环路
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) {
      queue.push(id);
    }
  }

  let visitedCount = 0;
  let head = 0;
  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    visitedCount += 1;

    const nextIds = dependents.get(current) ?? [];
    for (const nextId of nextIds) {
      const nextDeg = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0) {
        queue.push(nextId);
      }
    }
  }

  if (visitedCount < byId.size) {
    const cycleIds: string[] = [];
    for (const [id, deg] of inDegree.entries()) {
      if (deg > 0) {
        cycleIds.push(id);
      }
    }
    for (const id of cycleIds) {
      errors.push({
        code: 'CYCLE_DETECTED',
        stickerId: id,
        message: `检测到依赖环路，涉及贴纸: ${cycleIds.join(', ')}`,
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
