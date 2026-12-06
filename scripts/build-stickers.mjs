#!/usr/bin/env node
/**
 * 贴纸资产批处理与幂等烘焙流水线（仅本地运行，依赖 sharp）
 *
 * 用法：
 *   npm run assets:build -- <level-id>
 *   npm run assets:build -- <level-id> --bake-scale
 *
 * 可选路径覆盖（用于自动化测试或自定义目录）：
 *   --raw-dir <dir>   默认 <repo>/raw-assets
 *   --out-dir <dir>   默认 <repo>/public/levels
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const OUTLINE_PADDING = 10;
const OUTLINE_BLUR_SIGMA = 5.2;
const OUTLINE_ALPHA_THRESHOLD = 18;
const GRID_COLUMNS = 5;
const DEFAULT_WEBP_QUALITY = 90;
const SUPPORTED_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

function parseArgs(argv) {
  let levelId = null;
  let bakeScale = false;
  let rawRoot = path.join(REPO_ROOT, 'raw-assets');
  let outRoot = path.join(REPO_ROOT, 'public', 'levels');
  let webpQuality = DEFAULT_WEBP_QUALITY;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--bake-scale') {
      bakeScale = true;
    } else if (arg === '--raw-dir' && argv[i + 1]) {
      rawRoot = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--out-dir' && argv[i + 1]) {
      outRoot = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--quality' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) {
        webpQuality = Math.round(parsed);
      }
      i += 1;
    } else if (!arg.startsWith('--') && !levelId) {
      levelId = arg;
    }
  }

  if (!levelId) {
    console.error(
      '用法: node scripts/build-stickers.mjs <level-id> [--bake-scale] [--quality <1-100>]'
    );
    process.exit(1);
  }

  return { levelId, bakeScale, rawRoot, outRoot, webpQuality };
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function stripSupportedExt(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (SUPPORTED_IMAGE_EXTS.includes(ext)) {
    return fileName.slice(0, -ext.length);
  }
  return fileName;
}

/**
 * 在指定目录中按优先级自动匹配 .png / .jpg / .jpeg / .webp 图像文件
 */
async function resolveImageFile(dir, baseNameOrFile) {
  const directPath = path.join(dir, baseNameOrFile);
  if (await fileExists(directPath)) {
    return directPath;
  }

  let entries;
  try {
    entries = await fs.readdir(dir);
  } catch {
    return null;
  }

  const stemLower = stripSupportedExt(baseNameOrFile).toLowerCase();
  const byLower = new Map(entries.map((entry) => [entry.toLowerCase(), entry]));

  for (const ext of SUPPORTED_IMAGE_EXTS) {
    const matched = byLower.get(`${stemLower}${ext}`);
    if (matched) {
      return path.join(dir, matched);
    }
  }

  return null;
}

async function readJsonIfExists(filePath) {
  if (!(await fileExists(filePath))) return null;
  const content = await fs.readFile(filePath, 'utf8');
  return JSON.parse(content);
}

/**
 * 为首次入库的新贴纸计算 5 列安全区网格错开坐标，避免叠在画布中心无法点选。
 */
function computeGridPosition(index, totalNew, canvasWidth, canvasHeight) {
  const marginX = Math.min(200, Math.round(canvasWidth * 0.14));
  const marginY = Math.min(180, Math.round(canvasHeight * 0.16));
  const minX = marginX;
  const maxX = Math.max(minX, canvasWidth - marginX);
  const minY = marginY;
  const maxY = Math.max(minY, canvasHeight - marginY);

  const cols = Math.min(GRID_COLUMNS, Math.max(1, totalNew));
  const rows = Math.max(1, Math.ceil(totalNew / GRID_COLUMNS));
  const col = index % GRID_COLUMNS;
  const row = Math.floor(index / GRID_COLUMNS);

  const x =
    cols === 1
      ? Math.round((minX + maxX) / 2)
      : Math.round(minX + ((maxX - minX) * col) / (cols - 1));
  const y =
    rows === 1
      ? Math.round((minY + maxY) / 2)
      : Math.round(minY + ((maxY - minY) * row) / (rows - 1));

  return { x, y };
}

/**
 * 贴纸处理铁律：先 trim() 裁边 → 按 bakedScale 缩放到最终世界尺寸 →
 * 四周留白 10px → 提取 Alpha 通道经 blur(5.2) + threshold(18) 生成 8px 纯白实心描边底板 →
 * 原图叠于上方导出透明 WebP（quality: 90, alphaQuality: 100）。
 */
async function bakeStickerPngToWebp(
  inputImagePath,
  outputWebpPath,
  bakedScale,
  webpQuality = DEFAULT_WEBP_QUALITY
) {
  const safeScale =
    typeof bakedScale === 'number' && Number.isFinite(bakedScale) && bakedScale > 0
      ? bakedScale
      : 1;

  // 1. 裁去透明冗余边
  const trimmedResult = await sharp(inputImagePath)
    .ensureAlpha()
    .trim()
    .png()
    .toBuffer({ resolveWithObject: true });

  const targetW = Math.max(1, Math.round(trimmedResult.info.width * safeScale));
  const targetH = Math.max(1, Math.round(trimmedResult.info.height * safeScale));

  // 2. 先按 bakedScale 缩放到最终世界尺寸，四周 extend 留白 10px
  const extendedResult = await sharp(trimmedResult.data)
    .resize(targetW, targetH, {
      fit: 'fill',
      kernel: sharp.kernel.lanczos3,
    })
    .extend({
      top: OUTLINE_PADDING,
      bottom: OUTLINE_PADDING,
      left: OUTLINE_PADDING,
      right: OUTLINE_PADDING,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer({ resolveWithObject: true });

  const finalW = extendedResult.info.width;
  const finalH = extendedResult.info.height;

  // 3. 提取 Alpha 通道扩张为 8px 纯白描边底板
  const dilatedAlpha = await sharp(extendedResult.data)
    .extractChannel('alpha')
    .blur(OUTLINE_BLUR_SIGMA)
    .threshold(OUTLINE_ALPHA_THRESHOLD)
    .toBuffer();

  const whiteOutlineBase = await sharp({
    create: {
      width: finalW,
      height: finalH,
      channels: 3,
      background: { r: 255, g: 255, b: 255 },
    },
  })
    .joinChannel(dilatedAlpha)
    .png()
    .toBuffer();

  // 4. 原图叠于纯白描边底板上方并导出透明 WebP
  await sharp(whiteOutlineBase)
    .composite([{ input: extendedResult.data, top: 0, left: 0 }])
    .webp({ quality: webpQuality, alphaQuality: 100 })
    .toFile(outputWebpPath);

  return { width: finalW, height: finalH };
}

async function main() {
  const { levelId, bakeScale, rawRoot, outRoot, webpQuality } = parseArgs(
    process.argv.slice(2)
  );

  const rawLevelDir = path.join(rawRoot, levelId);
  const rawBgPath = await resolveImageFile(rawLevelDir, 'bg');
  const rawSeedPath = path.join(rawLevelDir, 'seed.json');
  const rawStickersDir = path.join(rawLevelDir, 'stickers');

  const outLevelDir = path.join(outRoot, levelId);
  const outStickersDir = path.join(outLevelDir, 'stickers');
  const outLevelJsonPath = path.join(outLevelDir, 'level.json');
  const outBgPath = path.join(outLevelDir, 'bg.webp');
  const outThumbPath = path.join(outLevelDir, 'thumb.webp');

  if (!rawBgPath) {
    console.error(
      `找不到底图原图: ${path.join(rawLevelDir, 'bg.{png,jpg,jpeg,webp}')}`
    );
    process.exit(1);
  }

  await fs.mkdir(outStickersDir, { recursive: true });

  // 1. 读取底图原始尺寸，严格 1:1 作为 canvasWidth / canvasHeight，绝不强行拉伸放大
  const bgMeta = await sharp(rawBgPath).metadata();
  const canvasWidth = bgMeta.width ?? 1600;
  const canvasHeight = bgMeta.height ?? 1200;

  await sharp(rawBgPath).webp({ quality: webpQuality }).toFile(outBgPath);
  await sharp(rawBgPath)
    .resize(400, 300, { fit: 'cover' })
    .webp({ quality: Math.min(85, webpQuality) })
    .toFile(outThumbPath);

  const seed = (await readJsonIfExists(rawSeedPath)) ?? {};
  const seedStickers = seed.stickers ?? {};
  const existingLevel = await readJsonIfExists(outLevelJsonPath);

  const levelData = existingLevel
    ? {
        ...existingLevel,
        id: existingLevel.id || seed.id || levelId,
        name: existingLevel.name || seed.name || levelId,
        canvasWidth,
        canvasHeight,
        baseImage: 'bg.webp',
        stickers: Array.isArray(existingLevel.stickers)
          ? [...existingLevel.stickers]
          : [],
      }
    : {
        id: seed.id || levelId,
        name: seed.name || levelId,
        canvasWidth,
        canvasHeight,
        baseImage: 'bg.webp',
        ...(seed.silhouetteColor ? { silhouetteColor: seed.silhouetteColor } : {}),
        ...(seed.silhouetteStroke
          ? { silhouetteStroke: seed.silhouetteStroke }
          : {}),
        stickers: [],
      };

  const existingById = new Map(levelData.stickers.map((s) => [s.id, s]));

  // 扫描原始 stickers/*.{png,jpg,jpeg,webp}（同名多格式按 SUPPORTED_IMAGE_EXTS 优先）
  const rawStickerById = new Map();
  if (await fileExists(rawStickersDir)) {
    const entries = await fs.readdir(rawStickersDir);
    for (const fileName of entries) {
      const ext = path.extname(fileName).toLowerCase();
      const prio = SUPPORTED_IMAGE_EXTS.indexOf(ext);
      if (prio === -1) continue;
      const id = stripSupportedExt(fileName);
      const prev = rawStickerById.get(id);
      if (!prev || prio < prev.prio) {
        rawStickerById.set(id, { id, fileName, prio });
      }
    }
  }

  const newEntries = [...rawStickerById.values()]
    .sort((a, b) => a.id.localeCompare(b.id))
    .filter((item) => !existingById.has(item.id));

  let bakedCount = 0;
  let skippedCount = 0;

  // 2. 处理已有贴纸：仅在 --bake-scale 时按幂等公式重烘焙，平时严格增量保护
  if (bakeScale) {
    for (const sticker of levelData.stickers) {
      const rawImagePath = await resolveImageFile(rawStickersDir, sticker.id);
      if (!rawImagePath) {
        console.warn(
          `[warn] 缺少原图，跳过重烘焙: ${path.join(rawStickersDir, `${sticker.id}.{png,jpg,jpeg,webp}`)}`
        );
        continue;
      }

      const prevBaked =
        typeof sticker.bakedScale === 'number' && sticker.bakedScale > 0
          ? sticker.bakedScale
          : 1;
      const runtimeScale =
        typeof sticker.scale === 'number' && sticker.scale > 0
          ? sticker.scale
          : 1;
      const nextBakedScale = Number((prevBaked * runtimeScale).toFixed(4));

      sticker.bakedScale = nextBakedScale;
      sticker.scale = 1;
      sticker.image = `stickers/${sticker.id}.webp`;

      const outWebp = path.join(outStickersDir, `${sticker.id}.webp`);
      const size = await bakeStickerPngToWebp(
        rawImagePath,
        outWebp,
        nextBakedScale,
        webpQuality
      );
      bakedCount += 1;
      console.log(
        `[bake-scale] ${sticker.id}: bakedScale=${nextBakedScale} -> ${size.width}x${size.height}`
      );
    }
  } else {
    skippedCount = levelData.stickers.length;
  }

  // 3. 增量处理首次出现的新贴纸：优先合并 seed.json 元数据并按 5 列网格错开排布
  for (let i = 0; i < newEntries.length; i++) {
    const { id, fileName } = newEntries[i];
    const seedMeta = seedStickers[id] ?? {};
    const initialBakedScale =
      typeof seedMeta.bakedScale === 'number' && seedMeta.bakedScale > 0
        ? Number(seedMeta.bakedScale.toFixed(4))
        : 1;

    const rawImagePath = path.join(rawStickersDir, fileName);
    const outWebp = path.join(outStickersDir, `${id}.webp`);
    const size = await bakeStickerPngToWebp(
      rawImagePath,
      outWebp,
      initialBakedScale,
      webpQuality
    );
    const pos = computeGridPosition(
      i,
      newEntries.length,
      canvasWidth,
      canvasHeight
    );

    const newSticker = {
      id,
      name: seedMeta.name || id,
      image: `stickers/${id}.webp`,
      targetX: pos.x,
      targetY: pos.y,
      zIndex: typeof seedMeta.zIndex === 'number' ? seedMeta.zIndex : 10 + i * 5,
      stage: typeof seedMeta.stage === 'number' ? seedMeta.stage : 1,
      dependsOn: Array.isArray(seedMeta.dependsOn) ? seedMeta.dependsOn : [],
      snapRadius:
        typeof seedMeta.snapRadius === 'number' ? seedMeta.snapRadius : 55,
      scale: 1,
      bakedScale: initialBakedScale,
      ...(seedMeta.flipX ? { flipX: true } : {}),
    };

    levelData.stickers.push(newSticker);
    bakedCount += 1;
    console.log(
      `[new] ${id}: bakedScale=${initialBakedScale}, grid=(${pos.x}, ${pos.y}) -> ${size.width}x${size.height}`
    );
  }

  await fs.writeFile(
    outLevelJsonPath,
    `${JSON.stringify(levelData, null, 2)}\n`,
    'utf8'
  );

  console.log(
    `完成关卡 "${levelId}" (${canvasWidth}x${canvasHeight}): 烘焙 ${bakedCount} 张，保留跳过 ${skippedCount} 张，总计 ${levelData.stickers.length} 张贴纸。`
  );
}

main().catch((err) => {
  console.error('assets:build 执行失败:', err);
  process.exit(1);
});
