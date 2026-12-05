#!/usr/bin/env node
/**
 * 贴纸拼图切分与四边泛洪去底脚本（仅依赖已安装的 sharp）
 *
 * 用法：
 *   npm run assets:slice -- <level-id>
 *
 * 可选参数：
 *   --raw-dir <dir>     默认 <repo>/raw-assets
 *   --tolerance <num>   背景 RGB 欧氏距离容差，默认 35
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const DEFAULT_TOLERANCE = 35;
const EDGE_WARN_MARGIN = 2;

/**
 * 各关卡拼图的精确行列映射（行优先：从左到右、从上到下）
 */
const LEVEL_SHEET_MAPS = {
  'cozy-cafe-01': [
    {
      file: 'sheet_1_white.png',
      cols: 3,
      rows: 2,
      ids: [
        'rug_lounge',
        'wall_shelf',
        'menu_board',
        'bookshelf_corner',
        'sofa_booth',
        'counter_main',
      ],
    },
    {
      file: 'sheet_2_white.png',
      cols: 3,
      rows: 2,
      ids: [
        'table_round',
        'outdoor_table',
        'cash_register',
        'bar_stools',
        'cafe_chair_back',
        'cafe_chair_front',
      ],
    },
    {
      file: 'sheet_3_white.png',
      cols: 2,
      rows: 2,
      ids: [
        'outdoor_chairs',
        'a_frame_sign',
        'books_and_vinyl',
        'vintage_bike',
      ],
    },
    {
      file: 'sheet_4_gray.png',
      cols: 3,
      rows: 3,
      ids: [
        'espresso_machine',
        'pastry_case',
        'monstera_pot',
        'coffee_jars',
        'barista',
        'sleeping_cat',
        'table_vase',
        'latte_set',
        'pendant_lights',
      ],
    },
  ],
};

function parseArgs(argv) {
  let levelId = null;
  let rawRoot = path.join(REPO_ROOT, 'raw-assets');
  let tolerance = DEFAULT_TOLERANCE;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--raw-dir' && argv[i + 1]) {
      rawRoot = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--tolerance' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        tolerance = parsed;
      }
      i += 1;
    } else if (!arg.startsWith('--') && !levelId) {
      levelId = arg;
    }
  }

  if (!levelId) {
    console.error('用法: node scripts/slice-sheets.mjs <level-id>');
    process.exit(1);
  }

  return { levelId, rawRoot, tolerance };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    : sorted[mid];
}

function colorDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * 从图像四角采样背景 RGB（取四角 3×3 像素块的中位数，抗 JPEG 压缩噪点）
 */
function sampleCornerBackground(data, width, height) {
  const rs = [];
  const gs = [];
  const bs = [];
  const patch = Math.min(3, width, height);
  const corners = [
    [0, 0],
    [width - patch, 0],
    [0, height - patch],
    [width - patch, height - patch],
  ];

  for (const [cx, cy] of corners) {
    for (let dy = 0; dy < patch; dy++) {
      for (let dx = 0; dx < patch; dx++) {
        const idx = ((cy + dy) * width + (cx + dx)) * 4;
        rs.push(data[idx]);
        gs.push(data[idx + 1]);
        bs.push(data[idx + 2]);
      }
    }
  }

  return [median(rs), median(gs), median(bs)];
}

/**
 * 在标称网格分割线附近自适应寻找最干净的背景空白沟槽，避免贴纸略微偏移时切伤前景。
 */
function findCleanCut(counts, nominal, minPos, maxPos) {
  const lo = Math.max(1, Math.min(nominal, minPos));
  const hi = Math.min(counts.length - 2, Math.max(nominal, maxPos));

  // 优先找连续零前景像素的纯背景沟槽
  const zeroRuns = [];
  let runStart = -1;
  for (let i = lo; i <= hi; i++) {
    if (counts[i] === 0) {
      if (runStart === -1) runStart = i;
    } else if (runStart !== -1) {
      zeroRuns.push([runStart, i - 1]);
      runStart = -1;
    }
  }
  if (runStart !== -1) {
    zeroRuns.push([runStart, hi]);
  }

  if (zeroRuns.length > 0) {
    // 选择离标称位置最近（若同样接近则更宽）的零前景沟槽中点
    let bestMid = nominal;
    let bestScore = Infinity;
    for (const [start, end] of zeroRuns) {
      const mid = Math.round((start + end) / 2);
      const width = end - start + 1;
      // 略微偏好更宽的纯背景沟槽，同时靠近标称网格线
      const score = Math.abs(mid - nominal) - Math.min(width, 30) * 0.5;
      if (score < bestScore) {
        bestScore = score;
        bestMid = mid;
      }
    }
    return bestMid;
  }

  // 若无纯零沟槽，则选择前景像素最少且最靠近标称位置的切线
  let bestPos = nominal;
  let bestCount = Infinity;
  let bestDist = Infinity;
  for (let i = lo; i <= hi; i++) {
    const c = counts[i];
    const d = Math.abs(i - nominal);
    if (c < bestCount || (c === bestCount && d < bestDist)) {
      bestCount = c;
      bestPos = i;
      bestDist = d;
    }
  }
  return bestPos;
}

/**
 * 计算整张拼图的自适应单元矩形列表（行优先顺序）
 */
function computeCellRects(data, width, height, cols, rows, tolerance) {
  const [bgR, bgG, bgB] = sampleCornerBackground(data, width, height);

  // 1. 先按整图列投影寻找列分割线
  const colFgCounts = new Int32Array(width);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      if (colorDist(data[idx], data[idx + 1], data[idx + 2], bgR, bgG, bgB) > tolerance) {
        colFgCounts[x] += 1;
      }
    }
  }

  const colSearchR = Math.round((width / cols) * 0.35);
  const colEdges = [0];
  for (let c = 1; c < cols; c++) {
    const nominal = Math.round((c * width) / cols);
    const minX = Math.max(colEdges[c - 1] + 20, nominal - colSearchR);
    const maxX = Math.min(width - 20, nominal + colSearchR);
    colEdges.push(findCleanCut(colFgCounts, nominal, minX, maxX));
  }
  colEdges.push(width);

  // 2. 在每列条带内独立寻找行分割线（兼容不同列垂直略微错落的拼图）
  const rowSearchR = Math.round((height / rows) * 0.35);
  const rowEdgesByCol = [];
  for (let c = 0; c < cols; c++) {
    const x0 = colEdges[c];
    const x1 = colEdges[c + 1];
    const rowFgCounts = new Int32Array(height);
    for (let y = 0; y < height; y++) {
      let fg = 0;
      for (let x = x0; x < x1; x++) {
        const idx = (y * width + x) * 4;
        if (colorDist(data[idx], data[idx + 1], data[idx + 2], bgR, bgG, bgB) > tolerance) {
          fg += 1;
        }
      }
      rowFgCounts[y] = fg;
    }

    const rowEdges = [0];
    for (let r = 1; r < rows; r++) {
      const nominal = Math.round((r * height) / rows);
      const minY = Math.max(rowEdges[r - 1] + 20, nominal - rowSearchR);
      const maxY = Math.min(height - 20, nominal + rowSearchR);
      rowEdges.push(findCleanCut(rowFgCounts, nominal, minY, maxY));
    }
    rowEdges.push(height);
    rowEdgesByCol.push(rowEdges);
  }

  // 3. 按行优先顺序输出每个单元格矩形
  const rects = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const left = colEdges[c];
      const right = colEdges[c + 1];
      const top = rowEdgesByCol[c][r];
      const bottom = rowEdgesByCol[c][r + 1];
      rects.push({
        row: r,
        col: c,
        left,
        top,
        width: right - left,
        height: bottom - top,
      });
    }
  }

  return rects;
}

/**
 * 对单个单元格执行：
 * 1. 边角采样背景 RGB
 * 2. 四边向内 4-邻域 BFS 泛洪去底（RGB 欧氏距离 <= tolerance）
 * 3. 若为非浅色（如蓝灰）背景，顺带清理完全被封闭但明显属于背景色的细小孔洞（避免留蓝灰块）
 * 4. 1px 边界柔和抗锯齿 + 去底色溢色
 */
function removeCellBackground(rgba, width, height, tolerance) {
  const out = Buffer.from(rgba);
  const total = width * height;
  const [bgR, bgG, bgB] = sampleCornerBackground(out, width, height);

  // visited: 0 = 未访问, 1 = 背景(待变透明)
  const isBgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryEnqueue = (x, y) => {
    const p = y * width + x;
    if (isBgMask[p]) return;
    const idx = p * 4;
    const d = colorDist(out[idx], out[idx + 1], out[idx + 2], bgR, bgG, bgB);
    if (d <= tolerance) {
      isBgMask[p] = 1;
      queue[tail++] = p;
    }
  };

  // 从四条边入队
  for (let x = 0; x < width; x++) {
    tryEnqueue(x, 0);
    tryEnqueue(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryEnqueue(0, y);
    tryEnqueue(width - 1, y);
  }

  // 四邻域 BFS 泛洪
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;

    if (x > 0) tryEnqueue(x - 1, y);
    if (x + 1 < width) tryEnqueue(x + 1, y);
    if (y > 0) tryEnqueue(x, y - 1);
    if (y + 1 < height) tryEnqueue(x, y + 1);
  }

  // 若背景为有色非白底（如 sheet_4_gray 的蓝灰底），清理被叶片/花茎围住的封闭背景色小孔洞
  const bgBrightness = (bgR + bgG + bgB) / 3;
  const bgSaturation = Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB);
  const isColoredNonWhiteBg = bgBrightness < 200 && bgSaturation >= 15;
  if (isColoredNonWhiteBg) {
    const holeTol = Math.max(20, tolerance * 0.85);
    for (let p = 0; p < total; p++) {
      if (isBgMask[p]) continue;
      const idx = p * 4;
      const d = colorDist(out[idx], out[idx + 1], out[idx + 2], bgR, bgG, bgB);
      if (d <= holeTol) {
        isBgMask[p] = 1;
      }
    }
  }

  // 将所有背景像素 Alpha 置 0
  for (let p = 0; p < total; p++) {
    if (isBgMask[p]) {
      out[p * 4 + 3] = 0;
    }
  }

  // 1px 边界柔和抗锯齿：对紧邻透明背景的前景边缘像素做平滑羽化与去溢色
  const featherSpan = isColoredNonWhiteBg ? 48 : 40;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (isBgMask[p]) continue;

      let bgNeighbors = 0;
      let totalNeighbors = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          totalNeighbors += 1;
          if (isBgMask[ny * width + nx]) {
            bgNeighbors += 1;
          }
        }
      }

      if (bgNeighbors === 0) continue;

      const idx = p * 4;
      const r = out[idx];
      const g = out[idx + 1];
      const b = out[idx + 2];
      const d = colorDist(r, g, b, bgR, bgG, bgB);

      if (d < tolerance + featherSpan) {
        const colorFactor = Math.max(0, Math.min(1, (d - tolerance) / featherSpan));
        // 根据背景邻域比例轻微柔化 1px 边缘
        const coverageFactor = 1 - (bgNeighbors / totalNeighbors) * 0.35;
        const alphaRatio = Math.max(0, Math.min(1, colorFactor * coverageFactor));
        const newAlpha = Math.round(alphaRatio * 255);
        out[idx + 3] = newAlpha;

        // 对半透明边缘像素做去背景色溢色（颜色反混），防止蓝灰边渗入白描边
        if (alphaRatio > 0.08 && alphaRatio < 0.99) {
          out[idx] = Math.max(0, Math.min(255, Math.round((r - bgR * (1 - alphaRatio)) / alphaRatio)));
          out[idx + 1] = Math.max(0, Math.min(255, Math.round((g - bgG * (1 - alphaRatio)) / alphaRatio)));
          out[idx + 2] = Math.max(0, Math.min(255, Math.round((b - bgB * (1 - alphaRatio)) / alphaRatio)));
        }
      } else if (bgNeighbors >= 5) {
        // 极细孤立尖角做温和抗锯齿
        out[idx + 3] = Math.round(255 * 0.78);
      }
    }
  }

  // 检测前景包围盒与贴边告警
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (out[(y * width + x) * 4 + 3] > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const touchedEdges = [];
  if (maxX >= minX && maxY >= minY) {
    if (minX <= EDGE_WARN_MARGIN) touchedEdges.push('left');
    if (maxX >= width - 1 - EDGE_WARN_MARGIN) touchedEdges.push('right');
    if (minY <= EDGE_WARN_MARGIN) touchedEdges.push('top');
    if (maxY >= height - 1 - EDGE_WARN_MARGIN) touchedEdges.push('bottom');
  }

  return {
    buffer: out,
    bgColor: [bgR, bgG, bgB],
    bbox:
      maxX >= minX && maxY >= minY
        ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
        : null,
    touchedEdges,
  };
}

async function main() {
  const { levelId, rawRoot, tolerance } = parseArgs(process.argv.slice(2));
  const sheetSpecs = LEVEL_SHEET_MAPS[levelId];

  if (!sheetSpecs) {
    console.error(`未配置关卡 "${levelId}" 的拼图行列映射。`);
    process.exit(1);
  }

  const levelRawDir = path.join(rawRoot, levelId);
  const sheetsDir = path.join(levelRawDir, 'sheets');
  const outStickersDir = path.join(levelRawDir, 'stickers');
  await fs.mkdir(outStickersDir, { recursive: true });

  let totalSliced = 0;
  let warnCount = 0;

  for (const spec of sheetSpecs) {
    const sheetPath = path.join(sheetsDir, spec.file);
    if (spec.ids.length !== spec.cols * spec.rows) {
      throw new Error(
        `${spec.file} 映射数量 (${spec.ids.length}) 与 ${spec.cols}x${spec.rows} 不一致`
      );
    }

    const { data, info } = await sharp(sheetPath)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const rects = computeCellRects(
      data,
      info.width,
      info.height,
      spec.cols,
      spec.rows,
      tolerance
    );

    console.log(
      `\n[sheet] ${spec.file} (${info.width}x${info.height}, ${spec.cols}列×${spec.rows}行)`
    );

    for (let i = 0; i < spec.ids.length; i++) {
      const id = spec.ids[i];
      const rect = rects[i];

      const cellRaw = await sharp(data, {
        raw: { width: info.width, height: info.height, channels: 4 },
      })
        .extract({
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
        })
        .raw()
        .toBuffer();

      const result = removeCellBackground(
        cellRaw,
        rect.width,
        rect.height,
        tolerance
      );

      if (!result.bbox) {
        warnCount += 1;
        console.warn(`[warn] ${id}: 去底后未检测到有效前景像素！`);
      } else if (result.touchedEdges.length > 0) {
        warnCount += 1;
        console.warn(
          `[warn] ${id}: 前景紧贴切割边 (${result.touchedEdges.join(', ')})，cell=${rect.left},${rect.top} ${rect.width}x${rect.height}`
        );
      }

      const outPath = path.join(outStickersDir, `${id}.png`);
      await sharp(result.buffer, {
        raw: { width: rect.width, height: rect.height, channels: 4 },
      })
        .png({ compressionLevel: 9 })
        .toFile(outPath);

      totalSliced += 1;
      const bboxInfo = result.bbox
        ? `fg=${result.bbox.width}x${result.bbox.height}`
        : 'fg=EMPTY';
      console.log(
        `  ✓ ${id.padEnd(18)} cell=${rect.width}x${rect.height} @(${rect.left},${rect.top}) bg=rgb(${result.bgColor.join(',')}) ${bboxInfo}`
      );
    }
  }

  console.log(
    `\n完成切图去底 "${levelId}": 共导出 ${totalSliced} 张透明 PNG 到 ${path.relative(REPO_ROOT, outStickersDir)}（贴边/异常告警 ${warnCount} 条）。`
  );
}

main().catch((err) => {
  console.error('assets:slice 执行失败:', err);
  process.exit(1);
});
