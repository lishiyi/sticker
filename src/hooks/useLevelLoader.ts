import { useCallback, useEffect, useState } from 'react';
import type { LevelConfig, LevelManifestItem } from '../types/level.ts';
import { getMockLevel } from '../utils/mockLevel.ts';

export interface ResolvedManifestItem extends LevelManifestItem {
  resolvedThumbnail: string;
  resolvedConfigUrl: string;
}

export interface UseLevelLoaderResult {
  level: LevelConfig;
  rawLevel: LevelConfig;
  manifest: ResolvedManifestItem[];
  isLoading: boolean;
  usingMockFallback: boolean;
  selectLevel: (levelId: string) => void;
}

function isAbsoluteAssetUrl(url: string): boolean {
  return (
    url.startsWith('data:') ||
    url.startsWith('http://') ||
    url.startsWith('https://')
  );
}

export function resolveAssetUrl(
  relativeOrAbsolute: string,
  baseUrl: string
): string {
  if (isAbsoluteAssetUrl(relativeOrAbsolute)) {
    return relativeOrAbsolute;
  }
  return new URL(relativeOrAbsolute, baseUrl).href;
}

function resolveLevelConfigUrls(
  raw: LevelConfig,
  absoluteConfigUrl: string
): LevelConfig {
  return {
    ...raw,
    baseImage: resolveAssetUrl(raw.baseImage, absoluteConfigUrl),
    stickers: raw.stickers.map((s) => ({
      ...s,
      image: resolveAssetUrl(s.image, absoluteConfigUrl),
    })),
  };
}

/**
 * 多关卡加载 Hook：
 * - ?level=__mock__ 直接返回 4 贴纸零美术占位关（供 E2E 确定性运行）
 * - 否则拉取 ./levels/manifest.json，若 404 或失败则无缝降级到占位关
 * - 统一使用 new URL(..., manifestUrl / absoluteConfigUrl) 解析全部相对图片路径
 */
export function useLevelLoader(initialLevelParam: string | null): UseLevelLoaderResult {
  const [requestedLevelId, setRequestedLevelId] = useState<string | null>(
    initialLevelParam
  );
  const [manifest, setManifest] = useState<ResolvedManifestItem[]>([]);
  const [level, setLevel] = useState<LevelConfig>(() => getMockLevel());
  const [rawLevel, setRawLevel] = useState<LevelConfig>(() => getMockLevel());
  const [isLoading, setIsLoading] = useState<boolean>(
    initialLevelParam !== '__mock__'
  );
  const [usingMockFallback, setUsingMockFallback] = useState<boolean>(
    initialLevelParam === '__mock__'
  );

  useEffect(() => {
    if (requestedLevelId === '__mock__') {
      const mock = getMockLevel();
      setLevel(mock);
      setRawLevel(mock);
      setManifest([]);
      setUsingMockFallback(true);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);

    async function load() {
      try {
        const manifestUrl = new URL(
          './levels/manifest.json',
          window.location.href
        ).href;
        const manifestResp = await fetch(manifestUrl);
        if (!manifestResp.ok) {
          throw new Error(`manifest HTTP ${manifestResp.status}`);
        }
        const manifestJson = (await manifestResp.json()) as unknown;
        if (!Array.isArray(manifestJson) || manifestJson.length === 0) {
          throw new Error('manifest is empty or invalid');
        }

        const resolvedItems: ResolvedManifestItem[] = manifestJson.map(
          (item: LevelManifestItem) => ({
            ...item,
            resolvedThumbnail: resolveAssetUrl(item.thumbnail, manifestUrl),
            resolvedConfigUrl: resolveAssetUrl(item.configUrl, manifestUrl),
          })
        );

        const targetItem =
          (requestedLevelId
            ? resolvedItems.find((item) => item.id === requestedLevelId)
            : null) ?? resolvedItems[0];

        const configResp = await fetch(targetItem.resolvedConfigUrl);
        if (!configResp.ok) {
          throw new Error(`level config HTTP ${configResp.status}`);
        }
        const rawConfig = (await configResp.json()) as LevelConfig;
        const resolvedConfig = resolveLevelConfigUrls(
          rawConfig,
          targetItem.resolvedConfigUrl
        );

        if (cancelled) return;
        setManifest(resolvedItems);
        setRawLevel(rawConfig);
        setLevel(resolvedConfig);
        setUsingMockFallback(false);
        setIsLoading(false);
      } catch {
        if (cancelled) return;
        const mock = getMockLevel();
        setManifest([]);
        setRawLevel(mock);
        setLevel(mock);
        setUsingMockFallback(true);
        setIsLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [requestedLevelId]);

  const selectLevel = useCallback((levelId: string) => {
    setRequestedLevelId(levelId);
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('level', levelId);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // 忽略受限环境 history 异常
    }
  }, []);

  return {
    level,
    rawLevel,
    manifest,
    isLoading,
    usingMockFallback,
    selectLevel,
  };
}
