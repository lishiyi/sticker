/**
 * 根据关卡清单顺序查找当前关卡的下一关（零 DOM/Konva 依赖，兼容 Node 24 原生 TS 剥离）：
 * - 若 currentLevelId 存在于 manifest 且不是最后一关，返回 manifest[index + 1]；
 * - 若已是最后一关、未找到或 manifest 为空（如 ?level=__mock__），返回 null。
 */
export function getNextLevelItem<T extends { id: string }>(
  manifest: readonly T[],
  currentLevelId: string
): T | null {
  if (manifest.length === 0) return null;
  const currentIndex = manifest.findIndex((item) => item.id === currentLevelId);
  if (currentIndex === -1 || currentIndex >= manifest.length - 1) {
    return null;
  }
  return manifest[currentIndex + 1];
}
