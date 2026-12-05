import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateLevelGraph } from '../src/utils/levelValidator.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const BASE_IMAGE_WARN_BYTES = 450 * 1024;
const STICKER_WARN_BYTES = 80 * 1024;

const ANSI_YELLOW = '\x1b[33m';
const ANSI_RED = '\x1b[31m';
const ANSI_GREEN = '\x1b[32m';
const ANSI_RESET = '\x1b[0m';

function parseLevelsDir(argv) {
  const idx = argv.indexOf('--levels-dir');
  if (idx !== -1 && argv[idx + 1]) {
    return path.resolve(process.cwd(), argv[idx + 1]);
  }
  return path.resolve(REPO_ROOT, 'public/levels');
}

function isExternalOrDataUrl(assetPath) {
  return (
    typeof assetPath === 'string' &&
    (assetPath.startsWith('data:') ||
      assetPath.startsWith('http://') ||
      assetPath.startsWith('https://'))
  );
}

function formatKB(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * 通过逐级 fs.readdir 做严格大小写敏感的文件存在性校验，
 * 拦截 macOS 本地不报错但 Linux / GitHub Pages 线上 404 的隐患。
 */
async function checkCaseSensitiveFile(baseDir, relPath, dirCache) {
  if (!relPath || typeof relPath !== 'string') {
    return { ok: false, reason: '路径为空或非字符串' };
  }
  if (isExternalOrDataUrl(relPath)) {
    return { ok: true, skipped: true, size: 0 };
  }
  if (relPath.startsWith('/')) {
    return {
      ok: false,
      reason: `禁止使用根路径 "${relPath}"，请改用相对路径以适配 GitHub Pages 子路径`,
    };
  }

  const normalized = relPath.replaceAll('\\', '/');
  const segments = normalized.split('/').filter((s) => s.length > 0 && s !== '.');
  let currentDir = baseDir;

  for (const segment of segments) {
    if (segment === '..') {
      currentDir = path.dirname(currentDir);
      continue;
    }

    let entries = dirCache.get(currentDir);
    if (!entries) {
      try {
        const list = await fs.readdir(currentDir);
        entries = new Set(list);
        dirCache.set(currentDir, entries);
      } catch {
        return {
          ok: false,
          reason: `父目录不存在: ${path.relative(REPO_ROOT, currentDir) || currentDir}`,
        };
      }
    }

    if (!entries.has(segment)) {
      const lower = segment.toLowerCase();
      const caseMatch = [...entries].find((e) => e.toLowerCase() === lower);
      if (caseMatch) {
        return {
          ok: false,
          reason: `路径大小写不匹配: "${relPath}"（配置为 "${segment}"，磁盘实际为 "${caseMatch}"）`,
        };
      }
      return {
        ok: false,
        reason: `文件或目录不存在: "${relPath}"（缺少 "${segment}"）`,
      };
    }

    currentDir = path.join(currentDir, segment);
  }

  try {
    const stat = await fs.stat(currentDir);
    if (!stat.isFile()) {
      return { ok: false, reason: `目标不是文件: "${relPath}"` };
    }
    return { ok: true, skipped: false, fullPath: currentDir, size: stat.size };
  } catch {
    return { ok: false, reason: `无法读取文件状态: "${relPath}"` };
  }
}

async function main() {
  const levelsDir = parseLevelsDir(process.argv.slice(2));
  const manifestPath = path.join(levelsDir, 'manifest.json');

  // 1. 空资产宽容：manifest.json 不存在时打印提示并以退出码 0 正常结束
  let manifestRaw;
  try {
    manifestRaw = await fs.readFile(manifestPath, 'utf-8');
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      console.log(
        `[validate-levels] 未找到 ${path.relative(REPO_ROOT, manifestPath) || manifestPath}，跳过关卡资产校验（空资产宽容）。`
      );
      process.exit(0);
    }
    console.error(
      `${ANSI_RED}[validate-levels] 读取 manifest.json 失败: ${err instanceof Error ? err.message : String(err)}${ANSI_RESET}`
    );
    process.exit(1);
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestRaw);
  } catch (err) {
    console.error(
      `${ANSI_RED}[validate-levels] manifest.json JSON 解析失败: ${err instanceof Error ? err.message : String(err)}${ANSI_RESET}`
    );
    process.exit(1);
  }

  if (!Array.isArray(manifest)) {
    console.error(
      `${ANSI_RED}[validate-levels] manifest.json 顶层必须为数组。${ANSI_RESET}`
    );
    process.exit(1);
  }

  const errors = [];
  const warnings = [];
  const dirCache = new Map();
  const seenLevelIds = new Set();

  for (let i = 0; i < manifest.length; i += 1) {
    const item = manifest[i];
    const label = item?.id ? `关卡 "${item.id}"` : `manifest[${i}]`;

    if (!item || typeof item !== 'object') {
      errors.push(`${label}: 配置项必须为对象`);
      continue;
    }

    if (!item.id || typeof item.id !== 'string') {
      errors.push(`${label}: 缺少有效的 id`);
    } else if (seenLevelIds.has(item.id)) {
      errors.push(`${label}: manifest 中存在重复的关卡 id "${item.id}"`);
    } else {
      seenLevelIds.add(item.id);
    }

    // 校验缩略图（严格大小写敏感）
    const thumbCheck = await checkCaseSensitiveFile(
      levelsDir,
      item.thumbnail,
      dirCache
    );
    if (!thumbCheck.ok) {
      errors.push(`${label} thumbnail: ${thumbCheck.reason}`);
    }

    // 校验 level.json（严格大小写敏感）
    const configCheck = await checkCaseSensitiveFile(
      levelsDir,
      item.configUrl,
      dirCache
    );
    if (!configCheck.ok || !configCheck.fullPath) {
      errors.push(`${label} configUrl: ${configCheck.reason ?? '配置文件无效'}`);
      continue;
    }

    let levelConfig;
    try {
      const levelRaw = await fs.readFile(configCheck.fullPath, 'utf-8');
      levelConfig = JSON.parse(levelRaw);
    } catch (err) {
      errors.push(
        `${label} level.json 解析失败: ${err instanceof Error ? err.message : String(err)}`
      );
      continue;
    }

    if (!levelConfig || typeof levelConfig !== 'object' || !Array.isArray(levelConfig.stickers)) {
      errors.push(`${label} level.json 结构异常：缺少 stickers 数组`);
      continue;
    }

    // 2. 复用同源 src/utils/levelValidator.ts 校验 DAG 合法性
    const graphResult = validateLevelGraph(levelConfig);
    if (!graphResult.valid) {
      for (const graphErr of graphResult.errors) {
        errors.push(`${label} [${graphErr.code}] ${graphErr.message}`);
      }
    }

    const levelDir = path.dirname(configCheck.fullPath);

    // 3. 校验底图存在性（大小写敏感）与体积红线（> 450 KB 黄色告警）
    const baseCheck = await checkCaseSensitiveFile(
      levelDir,
      levelConfig.baseImage,
      dirCache
    );
    if (!baseCheck.ok) {
      errors.push(`${label} baseImage: ${baseCheck.reason}`);
    } else if (!baseCheck.skipped && baseCheck.size > BASE_IMAGE_WARN_BYTES) {
      warnings.push(
        `${label} 底图 "${levelConfig.baseImage}" 体积 ${formatKB(baseCheck.size)} 超过 450 KB 建议红线`
      );
    }

    // 4. 校验每张贴纸存在性（大小写敏感）与体积红线（> 80 KB 黄色告警）
    for (const sticker of levelConfig.stickers) {
      const stickerCheck = await checkCaseSensitiveFile(
        levelDir,
        sticker.image,
        dirCache
      );
      if (!stickerCheck.ok) {
        errors.push(
          `${label} 贴纸 "${sticker.id}" image: ${stickerCheck.reason}`
        );
      } else if (!stickerCheck.skipped && stickerCheck.size > STICKER_WARN_BYTES) {
        warnings.push(
          `${label} 贴纸 "${sticker.id}" ("${sticker.image}") 体积 ${formatKB(stickerCheck.size)} 超过 80 KB 建议红线`
        );
      }
    }
  }

  for (const warn of warnings) {
    console.warn(`${ANSI_YELLOW}[validate-levels][WARN] ${warn}${ANSI_RESET}`);
  }

  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`${ANSI_RED}[validate-levels][ERROR] ${err}${ANSI_RESET}`);
    }
    console.error(
      `${ANSI_RED}[validate-levels] 校验失败：发现 ${errors.length} 处错误（${warnings.length} 条体积告警）。${ANSI_RESET}`
    );
    process.exit(1);
  }

  console.log(
    `${ANSI_GREEN}[validate-levels] 校验通过：共检查 ${manifest.length} 个关卡（${warnings.length} 条体积告警）。${ANSI_RESET}`
  );
}

main().catch((err) => {
  console.error(
    `${ANSI_RED}[validate-levels] 未预期异常: ${err instanceof Error ? err.stack ?? err.message : String(err)}${ANSI_RESET}`
  );
  process.exit(1);
});
