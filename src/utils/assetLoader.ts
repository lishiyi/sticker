import type { GameMode, LevelConfig } from '../types/level.ts';

export const BASE_IMAGE_ASSET_ID = '__bg__';
export const TIER0_CONCURRENCY = 6;
export const TIER1_CONCURRENCY = 3;
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [500, 1000];

export type AssetKind = 'base' | 'sticker' | 'thumbnail';

export interface AssetItem {
  id: string;
  url: string;
  kind: AssetKind;
}

export interface LevelAssetTiers {
  tier0: AssetItem[];
  tier1: AssetItem[];
}

export interface SplitLevelAssetTiersOptions {
  level: LevelConfig;
  mode: GameMode;
  placedIdSet: ReadonlySet<string>;
  currentStage: number;
  otherThumbnails?: readonly string[];
}

export interface LoadImageOptions {
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
}

export interface LoadAssetBatchOptions {
  concurrency: number;
  signal?: AbortSignal;
  retryDelaysMs?: readonly number[];
  onItemSuccess?: (item: AssetItem, image: HTMLImageElement) => void;
  onItemError?: (item: AssetItem, error: unknown) => void;
  onProgress?: (loaded: number, total: number, failed: number) => void;
}

export interface LoadAssetBatchResult {
  loaded: Map<string, HTMLImageElement>;
  failed: AssetItem[];
  aborted: boolean;
}

const imageCache = new Map<string, HTMLImageElement>();

/**
 * 纯函数：将关卡资源切分为 Tier 0（首屏必需）与 Tier 1（后台静默预热）。
 * 零 DOM 依赖，可在纯 Node / Vitest 环境下直接测试。
 */
export function splitLevelAssetTiers(
  options: SplitLevelAssetTiersOptions
): LevelAssetTiers {
  const { level, mode, placedIdSet, currentStage, otherThumbnails = [] } =
    options;

  const tier0: AssetItem[] = [
    {
      id: BASE_IMAGE_ASSET_ID,
      url: level.baseImage,
      kind: 'base',
    },
  ];
  const tier1: AssetItem[] = [];

  if (mode === 'editor') {
    for (const sticker of level.stickers) {
      tier0.push({
        id: sticker.id,
        url: sticker.image,
        kind: 'sticker',
      });
    }
  } else {
    for (const sticker of level.stickers) {
      const item: AssetItem = {
        id: sticker.id,
        url: sticker.image,
        kind: 'sticker',
      };
      // 游玩态 Tier 0：已贴贴纸 + stage <= currentStage 的全部未贴贴纸（不考虑 dependsOn）
      if (placedIdSet.has(sticker.id) || sticker.stage <= currentStage) {
        tier0.push(item);
      } else {
        tier1.push(item);
      }
    }
  }

  const seenThumbUrls = new Set<string>();
  let thumbIndex = 0;
  for (const thumbUrl of otherThumbnails) {
    if (!thumbUrl || seenThumbUrls.has(thumbUrl)) continue;
    seenThumbUrls.add(thumbUrl);
    tier1.push({
      id: `__thumb__:${thumbIndex}`,
      url: thumbUrl,
      kind: 'thumbnail',
    });
    thumbIndex += 1;
  }

  return { tier0, tier1 };
}

export function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Asset loading aborted', 'AbortError');
  }
  const err = new Error('Asset loading aborted');
  err.name = 'AbortError';
  return err;
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.name === 'AbortError'
  );
}

function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timerId);
      reject(createAbortError());
    };
    const timerId = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function loadAndDecodeImageOnce(
  url: string,
  signal?: AbortSignal
): Promise<HTMLImageElement> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const cleanup = () => {
      img.onload = null;
      img.onerror = null;
      signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      cleanup();
      reject(createAbortError());
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    img.onload = () => {
      if (signal?.aborted) {
        cleanup();
        reject(createAbortError());
        return;
      }

      const finalize = () => {
        cleanup();
        if (signal?.aborted) {
          reject(createAbortError());
          return;
        }
        resolve(img);
      };

      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(finalize)
          .catch((decodeErr) => {
            if (signal?.aborted) {
              cleanup();
              reject(createAbortError());
              return;
            }
            // 某些浏览器对内联 SVG / 已解码图片可能抛出 decode 异常；仅在未完整加载时视为失败
            if (img.complete && img.naturalWidth > 0) {
              finalize();
            } else {
              cleanup();
              reject(decodeErr);
            }
          });
      } else {
        finalize();
      }
    };

    img.onerror = () => {
      cleanup();
      reject(new Error(`Failed to load image: ${url}`));
    };

    // 严禁给 URL 拼接随机时间戳，充分利用浏览器与 GitHub Pages 静态缓存
    img.src = url;
  });
}

export function getCachedImage(url: string): HTMLImageElement | undefined {
  return imageCache.get(url);
}

export function clearImageCache(): void {
  imageCache.clear();
}

/**
 * 带内存缓存、异步 img.decode()、AbortSignal 中止与指数退避重试（默认 500ms -> 1000ms）的图片加载器。
 */
export async function loadImageWithRetry(
  url: string,
  options: LoadImageOptions = {}
): Promise<HTMLImageElement> {
  const { signal, retryDelaysMs = DEFAULT_RETRY_DELAYS_MS } = options;

  if (signal?.aborted) {
    throw createAbortError();
  }

  const cached = imageCache.get(url);
  if (cached) {
    return cached;
  }

  let lastError: unknown;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    if (signal?.aborted) {
      throw createAbortError();
    }

    try {
      const img = await loadAndDecodeImageOnce(url, signal);
      imageCache.set(url, img);
      return img;
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) {
        throw createAbortError();
      }
      lastError = err;
      if (attempt < retryDelaysMs.length) {
        await waitWithAbort(retryDelaysMs[attempt], signal);
      }
    }
  }

  throw lastError ?? new Error(`Failed to load image: ${url}`);
}

/**
 * 并发受控异步队列执行器（支持 AbortSignal 立即停止派发后续任务）。
 */
export async function runConcurrentQueue<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>,
  signal?: AbortSignal
): Promise<void> {
  if (items.length === 0 || signal?.aborted) {
    return;
  }

  const workerCount = Math.min(Math.max(1, Math.floor(concurrency)), items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < items.length) {
      if (signal?.aborted) {
        return;
      }
      const currentIndex = nextIndex;
      nextIndex += 1;
      await worker(items[currentIndex], currentIndex);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
}

/**
 * 按指定并发上限批量加载一组资源，并实时汇报进度与失败项。
 */
export async function loadAssetBatch(
  items: readonly AssetItem[],
  options: LoadAssetBatchOptions
): Promise<LoadAssetBatchResult> {
  const {
    concurrency,
    signal,
    retryDelaysMs,
    onItemSuccess,
    onItemError,
    onProgress,
  } = options;

  const loaded = new Map<string, HTMLImageElement>();
  const failed: AssetItem[] = [];
  const total = items.length;

  if (total === 0) {
    onProgress?.(0, 0, 0);
    return { loaded, failed, aborted: Boolean(signal?.aborted) };
  }

  let settledSuccess = 0;
  let settledFailed = 0;
  onProgress?.(0, total, 0);

  await runConcurrentQueue(
    items,
    concurrency,
    async (item) => {
      if (signal?.aborted) return;
      try {
        const img = await loadImageWithRetry(item.url, {
          signal,
          retryDelaysMs,
        });
        if (signal?.aborted) return;
        loaded.set(item.id, img);
        settledSuccess += 1;
        onItemSuccess?.(item, img);
        onProgress?.(settledSuccess, total, settledFailed);
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) {
          return;
        }
        failed.push(item);
        settledFailed += 1;
        onItemError?.(item, err);
        onProgress?.(settledSuccess, total, settledFailed);
      }
    },
    signal
  );

  return {
    loaded,
    failed,
    aborted: Boolean(signal?.aborted),
  };
}
