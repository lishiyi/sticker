import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function resolveBuildId(): string {
  let sha = 'local';
  try {
    sha = execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim();
  } catch {
    // Fallback when git metadata is unavailable
  }
  return `${sha}-${Date.now().toString(36)}`;
}

function collectPublicAssetHashes(publicDir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === 'sw.js' || name === 'version.json') continue;
      const fullPath = join(dir, name);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        walk(fullPath);
      } else if (stat.isFile()) {
        const relPath = relative(publicDir, fullPath).split('\\').join('/');
        const digest = createHash('sha256')
          .update(readFileSync(fullPath))
          .digest('hex')
          .slice(0, 8);
        hashes[relPath] = digest;
      }
    }
  };
  walk(publicDir);
  return Object.fromEntries(
    Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b))
  );
}

function versionManifestPlugin(buildId: string): Plugin {
  let outDir = 'dist';
  let publicDir = resolve(process.cwd(), 'public');
  return {
    name: 'sticker-version-manifest',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      publicDir = config.publicDir;
    },
    closeBundle() {
      const payload = {
        buildId,
        builtAt: new Date().toISOString(),
        assetHashes: collectPublicAssetHashes(publicDir),
      };
      writeFileSync(
        join(outDir, 'version.json'),
        `${JSON.stringify(payload, null, 2)}\n`,
        'utf-8'
      );
    },
  };
}

const APP_BUILD_ID = resolveBuildId();

export default defineConfig({
  base: './',
  define: {
    __APP_BUILD_ID__: JSON.stringify(APP_BUILD_ID),
  },
  plugins: [react(), versionManifestPlugin(APP_BUILD_ID)],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/konva')) {
            return 'vendor-konva';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-icons';
          }
          return undefined;
        },
      },
    },
  },
});
