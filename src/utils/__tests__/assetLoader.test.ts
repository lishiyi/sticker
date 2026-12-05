import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LevelConfig, StickerDef } from '../../types/level.ts';
import {
  BASE_IMAGE_ASSET_ID,
  clearImageCache,
  getCachedImage,
  isAbortError,
  loadAssetBatch,
  loadImageWithRetry,
  runConcurrentQueue,
  splitLevelAssetTiers,
} from '../assetLoader.ts';

function makeSticker(
  id: string,
  overrides: Partial<StickerDef> = {}
): StickerDef {
  return {
    id,
    name: id,
    image: `https://example.com/levels/cafe/stickers/${id}.webp`,
    targetX: 100,
    targetY: 100,
    zIndex: 10,
    stage: 1,
    dependsOn: [],
    snapRadius: 50,
    ...overrides,
  };
}

function makeLevel(stickers: StickerDef[]): LevelConfig {
  return {
    id: 'cozy-cafe-01',
    name: '街角咖啡馆',
    canvasWidth: 1600,
    canvasHeight: 1200,
    baseImage: 'https://example.com/levels/cafe/bg.webp',
    stickers,
  };
}

describe('splitLevelAssetTiers', () => {
  const sampleLevel = makeLevel([
    makeSticker('rug', { stage: 1, dependsOn: [] }),
    // 同阶段有前置依赖，仍必须进入 Tier 0，杜绝同阶段解锁白框
    makeSticker('sofa', { stage: 1, dependsOn: ['rug'] }),
    makeSticker('espresso', { stage: 2, dependsOn: ['rug'] }),
    makeSticker('chair', { stage: 2, dependsOn: ['sofa'] }),
    makeSticker('lights', { stage: 3, dependsOn: ['espresso'] }),
  ]);

  it('groups play mode Tier 0 with __bg__, placed stickers, and all stage <= currentStage stickers regardless of dependsOn', () => {
    const { tier0, tier1 } = splitLevelAssetTiers({
      level: sampleLevel,
      mode: 'play',
      placedIdSet: new Set<string>(),
      currentStage: 1,
      otherThumbnails: [
        'https://example.com/levels/bakery/thumb.webp',
        'https://example.com/levels/bakery/thumb.webp',
        '',
        'https://example.com/levels/bookshop/thumb.webp',
      ],
    });

    expect(tier0.map((a) => a.id)).toEqual([
      BASE_IMAGE_ASSET_ID,
      'rug',
      'sofa',
    ]);
    expect(tier1.map((a) => a.id)).toEqual([
      'espresso',
      'chair',
      'lights',
      '__thumb__:0',
      '__thumb__:1',
    ]);
    expect(tier1.filter((a) => a.kind === 'thumbnail').map((a) => a.url)).toEqual([
      'https://example.com/levels/bakery/thumb.webp',
      'https://example.com/levels/bookshop/thumb.webp',
    ]);
  });

  it('keeps placed stickers and stage <= currentStage stickers in Tier 0 when resuming at Stage 2', () => {
    const { tier0, tier1 } = splitLevelAssetTiers({
      level: sampleLevel,
      mode: 'play',
      placedIdSet: new Set(['rug', 'sofa']),
      currentStage: 2,
    });

    expect(tier0.map((a) => a.id)).toEqual([
      BASE_IMAGE_ASSET_ID,
      'rug',
      'sofa',
      'espresso',
      'chair',
    ]);
    expect(tier1.map((a) => a.id)).toEqual(['lights']);
  });

  it('includes base image and all stickers in Tier 0 for editor mode', () => {
    const { tier0, tier1 } = splitLevelAssetTiers({
      level: sampleLevel,
      mode: 'editor',
      placedIdSet: new Set<string>(),
      currentStage: 1,
      otherThumbnails: ['https://example.com/levels/bakery/thumb.webp'],
    });

    expect(tier0.map((a) => a.id)).toEqual([
      BASE_IMAGE_ASSET_ID,
      'rug',
      'sofa',
      'espresso',
      'chair',
      'lights',
    ]);
    expect(tier1.map((a) => a.kind)).toEqual(['thumbnail']);
    expect(tier1).toHaveLength(1);
  });
});

describe('runConcurrentQueue', () => {
  it('enforces max concurrency limit across queued tasks', async () => {
    let active = 0;
    let maxObserved = 0;
    const finished: number[] = [];

    await runConcurrentQueue([1, 2, 3, 4, 5, 6], 2, async (item) => {
      active += 1;
      maxObserved = Math.max(maxObserved, active);
      await new Promise((r) => setTimeout(r, 5));
      finished.push(item);
      active -= 1;
    });

    expect(maxObserved).toBeLessThanOrEqual(2);
    expect(finished.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('stops dispatching new tasks when AbortSignal aborts', async () => {
    const controller = new AbortController();
    const started: number[] = [];

    await runConcurrentQueue(
      [1, 2, 3, 4, 5],
      1,
      async (item) => {
        started.push(item);
        if (item === 2) {
          controller.abort();
        }
      },
      controller.signal
    );

    expect(started).toEqual([1, 2]);
  });
});

describe('loadImageWithRetry & loadAssetBatch', () => {
  const originalImage = globalThis.Image;

  beforeEach(() => {
    clearImageCache();
  });

  afterEach(() => {
    globalThis.Image = originalImage;
    vi.useRealTimers();
    clearImageCache();
  });

  it('loads, decodes, caches image in memory, and never mutates URL with timestamps', async () => {
    const requestedUrls: string[] = [];
    let decodeCalls = 0;

    class MockSuccessImage {
      crossOrigin = '';
      complete = true;
      naturalWidth = 128;
      naturalHeight = 96;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';

      get src() {
        return this._src;
      }

      set src(value: string) {
        this._src = value;
        requestedUrls.push(value);
        queueMicrotask(() => {
          this.onload?.();
        });
      }

      decode(): Promise<void> {
        decodeCalls += 1;
        return Promise.resolve();
      }
    }

    globalThis.Image = MockSuccessImage as unknown as typeof Image;

    const url = 'https://example.com/levels/cafe/bg.webp';
    const img1 = await loadImageWithRetry(url);
    const img2 = await loadImageWithRetry(url);

    expect(img1).toBe(img2);
    expect(getCachedImage(url)).toBe(img1);
    expect(requestedUrls).toEqual([url]);
    expect(decodeCalls).toBe(1);
  });

  it('retries twice with 500ms -> 1000ms exponential backoff and succeeds on 3rd attempt', async () => {
    vi.useFakeTimers();
    let attempts = 0;
    const requestedUrls: string[] = [];

    class MockFlakyImage {
      crossOrigin = '';
      complete = true;
      naturalWidth = 64;
      naturalHeight = 64;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';

      get src() {
        return this._src;
      }

      set src(value: string) {
        this._src = value;
        requestedUrls.push(value);
        attempts += 1;
        const currentAttempt = attempts;
        queueMicrotask(() => {
          if (currentAttempt < 3) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }

      decode(): Promise<void> {
        return Promise.resolve();
      }
    }

    globalThis.Image = MockFlakyImage as unknown as typeof Image;

    const url = 'https://example.com/levels/cafe/stickers/cat.webp';
    const promise = loadImageWithRetry(url);

    // 第 1 次失败，推进 499ms 尚不应发起第 2 次
    await vi.advanceTimersByTimeAsync(499);
    expect(attempts).toBe(1);

    // 到达 500ms，发起第 2 次并失败
    await vi.advanceTimersByTimeAsync(1);
    expect(attempts).toBe(2);

    // 再推进 999ms 尚不应发起第 3 次
    await vi.advanceTimersByTimeAsync(999);
    expect(attempts).toBe(2);

    // 到达 1000ms，发起第 3 次并成功
    await vi.advanceTimersByTimeAsync(1);
    const img = await promise;
    expect(img).toBeTruthy();
    expect(attempts).toBe(3);
    // 重试期间绝不给 URL 拼随机参数
    expect(requestedUrls).toEqual([url, url, url]);
  });

  it('rejects with AbortError when aborted during retry backoff', async () => {
    vi.useFakeTimers();

    class MockFailImage {
      crossOrigin = '';
      complete = false;
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      set src(_value: string) {
        queueMicrotask(() => {
          this.onerror?.();
        });
      }
    }

    globalThis.Image = MockFailImage as unknown as typeof Image;

    const controller = new AbortController();
    const promise = loadImageWithRetry(
      'https://example.com/levels/cafe/stickers/broken.webp',
      { signal: controller.signal }
    );
    const caught = promise.catch((err) => err);

    await vi.advanceTimersByTimeAsync(100);
    controller.abort();

    const err = await caught;
    expect(isAbortError(err)).toBe(true);
  });

  it('reports progress and separates loaded and failed items in loadAssetBatch', async () => {
    class MockSelectiveImage {
      crossOrigin = '';
      complete = true;
      naturalWidth = 80;
      naturalHeight = 80;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';

      get src() {
        return this._src;
      }

      set src(value: string) {
        this._src = value;
        queueMicrotask(() => {
          if (value.includes('fail')) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }

      decode(): Promise<void> {
        return Promise.resolve();
      }
    }

    globalThis.Image = MockSelectiveImage as unknown as typeof Image;

    const progressEvents: Array<[number, number, number]> = [];
    const result = await loadAssetBatch(
      [
        { id: BASE_IMAGE_ASSET_ID, url: 'https://example.com/bg.webp', kind: 'base' },
        { id: 'ok', url: 'https://example.com/ok.webp', kind: 'sticker' },
        { id: 'bad', url: 'https://example.com/fail.webp', kind: 'sticker' },
      ],
      {
        concurrency: 6,
        retryDelaysMs: [1, 1],
        onProgress: (loaded, total, failed) => {
          progressEvents.push([loaded, total, failed]);
        },
      }
    );

    expect(result.aborted).toBe(false);
    expect(result.loaded.has(BASE_IMAGE_ASSET_ID)).toBe(true);
    expect(result.loaded.has('ok')).toBe(true);
    expect(result.failed.map((f) => f.id)).toEqual(['bad']);
    expect(progressEvents[0]).toEqual([0, 3, 0]);
    expect(progressEvents[progressEvents.length - 1]).toEqual([2, 3, 1]);
  });
});
