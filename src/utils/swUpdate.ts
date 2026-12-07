export interface VersionManifest {
  buildId: string;
  builtAt: string;
  assetHashes: Record<string, string>;
}

const SYNC_HANDSHAKE_TIMEOUT_MS = 1200;

let pendingVersionPayload: VersionManifest | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;

function isServiceWorkerSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    import.meta.env.PROD
  );
}

async function fetchVersionManifest(): Promise<VersionManifest | null> {
  try {
    const resp = await fetch('./version.json', { cache: 'no-store' });
    if (!resp.ok) return null;
    const data = (await resp.json()) as Partial<VersionManifest>;
    if (typeof data.buildId !== 'string' || !data.buildId) return null;
    return {
      buildId: data.buildId,
      builtAt: typeof data.builtAt === 'string' ? data.builtAt : '',
      assetHashes:
        data.assetHashes && typeof data.assetHashes === 'object'
          ? data.assetHashes
          : {},
    };
  } catch {
    return null;
  }
}

async function sendSyncDelta(payload: VersionManifest): Promise<void> {
  const sw =
    swRegistration?.active ?? navigator.serviceWorker?.controller ?? null;
  if (!sw) return;

  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => {
      resolve();
    }, SYNC_HANDSHAKE_TIMEOUT_MS);

    channel.port1.onmessage = () => {
      window.clearTimeout(timer);
      resolve();
    };

    try {
      sw.postMessage({ type: 'SYNC_DELTA', payload }, [channel.port2]);
    } catch {
      window.clearTimeout(timer);
      resolve();
    }
  });
}

/**
 * 在生产环境注册 3 层增量缓存 Service Worker，并在启动/切回前台时静默检测 version.json。
 * 若检测到新 buildId，立即后台向 SW 发送 SYNC_DELTA 预热变更差量，并回调通知 UI 展示更新提示。
 */
export function initIncrementalPwaUpdates(
  isE2E: boolean,
  onUpdateAvailable: (manifest: VersionManifest) => void
): () => void {
  if (isE2E || !isServiceWorkerSupported()) {
    return () => {};
  }

  let disposed = false;
  const currentBuildId =
    typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : '';

  const checkForUpdate = async () => {
    if (disposed) return;
    const remote = await fetchVersionManifest();
    if (disposed || !remote) return;

    if (currentBuildId && remote.buildId !== currentBuildId) {
      pendingVersionPayload = remote;
      void sendSyncDelta(remote);
      onUpdateAvailable(remote);
    } else if (remote.assetHashes && Object.keys(remote.assetHashes).length > 0) {
      // 首次初始化时写入当前资源哈希基线，避免下次更新重复下载未变更资源
      void sendSyncDelta(remote);
    }
  };

  void navigator.serviceWorker
    .register('./sw.js', { scope: './' })
    .then((reg) => {
      if (disposed) return;
      swRegistration = reg;
      void checkForUpdate();
    })
    .catch(() => {
      // 忽略不支持或受限的 WebView 环境
    });

  const handleVisibility = () => {
    if (!document.hidden) {
      void checkForUpdate();
    }
  };
  document.addEventListener('visibilitychange', handleVisibility);

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibility);
  };
}

/** 点击“立即更新”：等待短超时差量同步握手后原地平滑刷新 */
export async function applyPendingUpdate(): Promise<void> {
  if (pendingVersionPayload) {
    await sendSyncDelta(pendingVersionPayload);
  }
  window.location.reload();
}
