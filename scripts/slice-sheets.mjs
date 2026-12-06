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
const JPEG_DEFAULT_TOLERANCE = 40;
const EDGE_WARN_MARGIN = 2;
const SUPPORTED_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

/**
 * 各关卡拼图的精确行列映射（行优先：从左到右、从上到下）
 * file 支持写无扩展名基名（如 sheet_1_white）或含扩展名，脚本自动匹配 .png/.jpg/.jpeg/.webp
 */
const LEVEL_SHEET_MAPS = {
  'cozy-cafe-01': [
    {
      file: 'sheet_1_white',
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
      file: 'sheet_2_white',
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
      file: 'sheet_3_white',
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
      file: 'sheet_4_gray',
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
  'midnight-bookshop-02': [
    {
      file: 'sheet_1_white',
      cols: 3,
      rows: 2,
      ids: [
        'persian_rug',
        'tall_bookcase_left',
        'wall_clock',
        'tall_bookcase_right',
        'reading_armchair',
        'checkout_desk',
      ],
    },
    {
      file: 'sheet_2_white',
      cols: 3,
      rows: 2,
      ids: [
        'coffee_table',
        'rolling_ladder',
        'vintage_globe',
        'record_player_stand',
        'book_cart',
        'wooden_stool',
      ],
    },
    {
      file: 'sheet_3_white',
      cols: 2,
      rows: 2,
      ids: [
        'books_set_left',
        'books_set_right',
        'turntable_vinyl',
        'potted_fern',
      ],
    },
    {
      file: 'sheet_4_gray',
      cols: 3,
      rows: 3,
      ids: [
        'bankers_lamp',
        'floor_lamp',
        'bookshop_owner',
        'owl_figurine',
        'tea_and_book',
        'sleeping_dog',
        'stack_of_letters',
        'telescope',
        'star_string_lights',
      ],
    },
  ],
  'sunlit-greenhouse-03': [
    {
      file: 'sheet_1_white',
      cols: 3,
      rows: 2,
      cleanWhiteHoles: ['potting_bench', 'tiered_plant_stand', 'mosaic_table'],
      ids: [
        'stone_path_mat',
        'potting_bench',
        'tiered_plant_stand',
        'brick_planter_bed',
        'wicker_loveseat',
        'mosaic_table',
      ],
    },
    {
      file: 'sheet_2_white',
      cols: 3,
      rows: 2,
      cleanGhostBg: true,
      cleanWhiteHoles: ['garden_wheelbarrow'],
      ids: [
        'tool_pegboard',
        'wooden_barrel',
        'fiddle_leaf_tree',
        'citrus_tree',
        'terracotta_pots_row',
        'garden_wheelbarrow',
      ],
    },
    {
      file: 'sheet_3_white',
      cols: 2,
      rows: 2,
      cleanGhostBg: true,
      cleanWhiteHoles: ['watering_can'],
      ids: [
        'rose_bush',
        'watering_can',
        'rattan_chair',
        'wood_crate_seeds',
      ],
    },
    {
      file: 'sheet_4_gray',
      cols: 3,
      rows: 3,
      ids: [
        'glass_terrarium',
        'glass_cloches',
        'florist_character',
        'ceramic_birdbath',
        'lemonade_tray',
        'napping_bunny',
        'butterfly_jars',
        'sunhat_basket',
        'hanging_baskets',
      ],
    },
  ],
};

function parseArgs(argv) {
  let levelId = null;
  let rawRoot = path.join(REPO_ROOT, 'raw-assets');
  let toleranceOverride = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--raw-dir' && argv[i + 1]) {
      rawRoot = path.resolve(argv[i + 1]);
      i += 1;
    } else if (arg === '--tolerance' && argv[i + 1]) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        toleranceOverride = parsed;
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

  return { levelId, rawRoot, toleranceOverride };
}

function stripSupportedExt(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (SUPPORTED_IMAGE_EXTS.includes(ext)) {
    return fileName.slice(0, -ext.length);
  }
  return fileName;
}

/**
 * 在指定目录中自动匹配 .png / .jpg / .jpeg / .webp 拼图文件
 */
async function resolveImageFile(dir, baseNameOrFile) {
  const directPath = path.join(dir, baseNameOrFile);
  try {
    await fs.access(directPath);
    return directPath;
  } catch {
    // 继续按多格式扩展名匹配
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
 * 清理拼图中央可能残留的淡色参考底图残影（如 Flow 生图带出的浅色房间水印）：
 * 从四边向内泛洪穿过近白/低对比淡色残影像素（遇深色描边或饱和色停止），
 * 再按 8-邻域连通分量仅保留面积最大的 expectedCount 个主贴纸及紧邻附属团块，擦除孤立残影细线。
 */
function suppressGhostBackground(data, width, height, expectedCount) {
  const total = width * height;
  const out = Buffer.from(data);
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const canFlood = (p) => {
    const i = p * 4;
    const r = out[i];
    const g = out[i + 1];
    const b = out[i + 2];
    if (r > 235 && g > 235 && b > 235) return true;
    // 淡色房间残影均为高亮度浅暖/浅灰绿调，避开所有深褐墨线与金属/叶片轮廓
    return r >= 170 && g >= 145 && b >= 108;
  };

  const enq = (x, y) => {
    const p = y * width + x;
    if (isBg[p]) return;
    if (canFlood(p)) {
      isBg[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    enq(x, 0);
    enq(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    enq(0, y);
    enq(width - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) enq(x - 1, y);
    if (x + 1 < width) enq(x + 1, y);
    if (y > 0) enq(x, y - 1);
    if (y + 1 < height) enq(x, y + 1);
  }

  for (let p = 0; p < total; p++) {
    if (isBg[p]) {
      const i = p * 4;
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    }
  }

  // 剥离黏连在贴纸外缘的 1~2px 细长浅色残影线（仅剥离高明度且邻域稀薄的细丝，绝不伤深褐墨线轮廓）
  for (let pass = 0; pass < 16; pass++) {
    const toStrip = [];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const p = y * width + x;
        if (isBg[p]) continue;
        const i = p * 4;
        const lum = 0.299 * out[i] + 0.587 * out[i + 1] + 0.114 * out[i + 2];
        if (lum < 115) continue;
        let bg8 = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            if (isBg[(y + dy) * width + (x + dx)]) bg8 += 1;
          }
        }
        if (bg8 >= 5) toStrip.push(p);
      }
    }
    if (toStrip.length === 0) break;
    for (const p of toStrip) {
      isBg[p] = 1;
      const i = p * 4;
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    }
  }

  // 清理孤立的残影细线（仅保留面积最大的 expectedCount 个主贴纸）
  const compMap = new Int32Array(total).fill(-1);
  const comps = [];
  for (let start = 0; start < total; start++) {
    if (isBg[start] || compMap[start] !== -1) continue;
    const cid = comps.length;
    let qh = 0;
    let qt = 0;
    compMap[start] = cid;
    queue[qt++] = start;
    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;

    while (qh < qt) {
      const p = queue[qh++];
      const x = p % width;
      const y = (p - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const np = ny * width + nx;
          if (!isBg[np] && compMap[np] === -1) {
            compMap[np] = cid;
            queue[qt++] = np;
          }
        }
      }
    }
    comps.push({ cid, area: qt, x0, y0, x1, y1 });
  }

  if (comps.length > expectedCount) {
    comps.sort((a, b) => b.area - a.area);
    const mains = comps.slice(0, expectedCount);
    const keepCids = new Set(mains.map((c) => c.cid));
    for (let p = 0; p < total; p++) {
      const cid = compMap[p];
      if (cid !== -1 && !keepCids.has(cid)) {
        const i = p * 4;
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
        out[i + 3] = 255;
      }
    }
  }

  return out;
}

/**
 * 计算整张拼图的自适应单元矩形列表（行优先顺序），同时统计切割线是否撞击前景像素
 */
function computeCellRects(data, width, height, cols, rows, tolerance) {
  const [bgR, bgG, bgB] = sampleCornerBackground(data, width, height);
  let colCollisions = 0;
  let cutCollisions = 0;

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
    const cutX = findCleanCut(colFgCounts, nominal, minX, maxX);
    colCollisions += colFgCounts[cutX];
    cutCollisions += colFgCounts[cutX];
    colEdges.push(cutX);
  }
  colEdges.push(width);

  // 2. 在每列条带内独立寻找行分割线（兼容不同列垂直略微错落的拼图）
  const rowSearchR = Math.round((height / rows) * 0.35);
  const rowEdgesByCol = [];
  const rowCollisionsByCol = [];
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
    let colRowHits = 0;
    for (let r = 1; r < rows; r++) {
      const nominal = Math.round((r * height) / rows);
      const minY = Math.max(rowEdges[r - 1] + 20, nominal - rowSearchR);
      const maxY = Math.min(height - 20, nominal + rowSearchR);
      const cutY = findCleanCut(rowFgCounts, nominal, minY, maxY);
      colRowHits += rowFgCounts[cutY];
      cutCollisions += rowFgCounts[cutY];
      rowEdges.push(cutY);
    }
    rowEdges.push(height);
    rowEdgesByCol.push(rowEdges);
    rowCollisionsByCol.push(colRowHits);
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

  return { rects, cutCollisions, colCollisions, colEdges, rowCollisionsByCol };
}

function bboxGapDist(a, b) {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.hypot(dx, dy);
}

/**
 * 当直切网格线与错落排布的前景贴纸相交时，改用整图连通分量聚类隔离每张贴纸，
 * 并用背景色遮罩排除邻近贴纸像素，避免任何贴纸被误切或串入邻居。
 */
function extractCellsByComponents(data, width, height, cols, rows, tolerance) {
  const expectedCount = cols * rows;
  const total = width * height;
  const [bgR, bgG, bgB] = sampleCornerBackground(data, width, height);

  // 1. 整图四边 BFS 区分背景与前景
  const isBg = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const tryBg = (x, y) => {
    const p = y * width + x;
    if (isBg[p]) return;
    const idx = p * 4;
    if (colorDist(data[idx], data[idx + 1], data[idx + 2], bgR, bgG, bgB) <= tolerance) {
      isBg[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < width; x++) {
    tryBg(x, 0);
    tryBg(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryBg(0, y);
    tryBg(width - 1, y);
  }
  while (head < tail) {
    const p = queue[head++];
    const x = p % width;
    const y = (p - x) / width;
    if (x > 0) tryBg(x - 1, y);
    if (x + 1 < width) tryBg(x + 1, y);
    if (y > 0) tryBg(x, y - 1);
    if (y + 1 < height) tryBg(x, y + 1);
  }

  // 2. 提取所有前景 8-邻域连通分量
  const compIdMap = new Int32Array(total).fill(-1);
  const comps = [];
  for (let start = 0; start < total; start++) {
    if (isBg[start] || compIdMap[start] !== -1) continue;
    const cid = comps.length;
    let qh = 0;
    let qt = 0;
    compIdMap[start] = cid;
    queue[qt++] = start;

    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;
    while (qh < qt) {
      const p = queue[qh++];
      const x = p % width;
      const y = (p - x) / width;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const np = ny * width + nx;
          if (!isBg[np] && compIdMap[np] === -1) {
            compIdMap[np] = cid;
            queue[qt++] = np;
          }
        }
      }
    }

    comps.push({
      cid,
      area: qt,
      x0,
      y0,
      x1,
      y1,
      cx: (x0 + x1) / 2,
      cy: (y0 + y1) / 2,
    });
  }

  const validComps = comps.filter((c) => c.area > 40);
  if (validComps.length < expectedCount) {
    return null;
  }

  // 3. 取面积最大的 N 个作为主簇，其余附属小团块就近归并
  validComps.sort((a, b) => b.area - a.area);
  const clusters = validComps.slice(0, expectedCount).map((c) => ({
    cids: new Set([c.cid]),
    x0: c.x0,
    y0: c.y0,
    x1: c.x1,
    y1: c.y1,
    cx: c.cx,
    cy: c.cy,
  }));

  for (const extra of validComps.slice(expectedCount)) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const d = bboxGapDist(extra, clusters[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const target = clusters[bestIdx];
    target.cids.add(extra.cid);
    target.x0 = Math.min(target.x0, extra.x0);
    target.y0 = Math.min(target.y0, extra.y0);
    target.x1 = Math.max(target.x1, extra.x1);
    target.y1 = Math.max(target.y1, extra.y1);
    target.cx = (target.x0 + target.x1) / 2;
    target.cy = (target.y0 + target.y1) / 2;
  }

  // 4. 按行优先（先按 cy 分成 rows 组，再组内按 cx 排序）对齐到网格映射
  clusters.sort((a, b) => a.cy - b.cy);
  const ordered = [];
  for (let r = 0; r < rows; r++) {
    const rowSlice = clusters.slice(r * cols, (r + 1) * cols);
    rowSlice.sort((a, b) => a.cx - b.cx);
    ordered.push(...rowSlice);
  }

  // 5. 为每个簇提取带背景安全边距且隔离邻近前景的独立 RGBA 缓冲
  const PAD = 8;
  return ordered.map((cluster, idx) => {
    const left = Math.max(0, cluster.x0 - PAD);
    const top = Math.max(0, cluster.y0 - PAD);
    const right = Math.min(width - 1, cluster.x1 + PAD);
    const bottom = Math.min(height - 1, cluster.y1 + PAD);
    const cellW = right - left + 1;
    const cellH = bottom - top + 1;
    const cellRaw = Buffer.alloc(cellW * cellH * 4);

    for (let y = 0; y < cellH; y++) {
      const sy = top + y;
      for (let x = 0; x < cellW; x++) {
        const sx = left + x;
        const sp = sy * width + sx;
        const cid = compIdMap[sp];
        const dstIdx = (y * cellW + x) * 4;
        if (cid === -1 || cluster.cids.has(cid)) {
          const srcIdx = sp * 4;
          cellRaw[dstIdx] = data[srcIdx];
          cellRaw[dstIdx + 1] = data[srcIdx + 1];
          cellRaw[dstIdx + 2] = data[srcIdx + 2];
          cellRaw[dstIdx + 3] = 255;
        } else {
          // 属于其他贴纸的像素直接填为背景色，彻底杜绝串图
          cellRaw[dstIdx] = bgR;
          cellRaw[dstIdx + 1] = bgG;
          cellRaw[dstIdx + 2] = bgB;
          cellRaw[dstIdx + 3] = 255;
        }
      }
    }

    return {
      rect: {
        row: Math.floor(idx / cols),
        col: idx % cols,
        left,
        top,
        width: cellW,
        height: cellH,
      },
      cellRaw,
    };
  });
}

/**
 * 通过 8-邻域连通分量清理孤立前景噪点，避免 JPEG 压缩噪点在 8px 白描边外形成浮游杂点。
 * - 当 mode === 'mask' 时，清理 isBgMask 中面积过小或低对比度的孤立前景小团块
 * - 当 mode === 'alpha' 时，清理羽化后残留的孤立极小半透明噪点团块
 */
function cleanIsolatedSpeckles(
  out,
  isBgMask,
  width,
  height,
  bgColor,
  tolerance,
  { isJpeg, mode }
) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  const [bgR, bgG, bgB] = bgColor;

  const hardAreaLimit = isJpeg ? 20 : 8;
  const faintAreaLimit = isJpeg ? 48 : 16;
  const faintDistLimit = tolerance + 28;

  let removedCount = 0;

  for (let start = 0; start < total; start++) {
    if (visited[start]) continue;
    const isFg =
      mode === 'mask' ? isBgMask[start] === 0 : out[start * 4 + 3] > 15;
    if (!isFg) continue;

    let head = 0;
    let tail = 0;
    visited[start] = 1;
    queue[tail++] = start;

    let maxDist = 0;

    while (head < tail) {
      const p = queue[head++];
      const idx = p * 4;
      const d = colorDist(out[idx], out[idx + 1], out[idx + 2], bgR, bgG, bgB);
      if (d > maxDist) maxDist = d;

      const x = p % width;
      const y = (p - x) / width;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const np = ny * width + nx;
          if (visited[np]) continue;
          const nFg =
            mode === 'mask' ? isBgMask[np] === 0 : out[np * 4 + 3] > 15;
          if (nFg) {
            visited[np] = 1;
            queue[tail++] = np;
          }
        }
      }
    }

    const area = tail;
    const isSpeckle =
      area <= hardAreaLimit ||
      (area <= faintAreaLimit && maxDist < faintDistLimit);

    if (isSpeckle) {
      for (let i = 0; i < tail; i++) {
        const p = queue[i];
        if (mode === 'mask') {
          isBgMask[p] = 1;
        } else {
          out[p * 4 + 3] = 0;
        }
      }
      removedCount += area;
    }
  }

  return removedCount;
}

/**
 * 对单个单元格执行：
 * 1. 边角采样背景 RGB
 * 2. 四边向内 4-邻域 BFS 泛洪去底（RGB 欧氏距离 <= tolerance）
 * 3. 若为非浅色（如蓝灰）背景，顺带清理完全被封闭但明显属于背景色的细小孔洞（避免留蓝灰块）
 * 4. 清理孤立压缩噪点团块（JPEG 强化）
 * 5. 1px 边界柔和抗锯齿 + 去底色溢色 + 二次清理残余极小杂点
 */
function removeCellBackground(
  rgba,
  width,
  height,
  tolerance,
  { isJpeg = false, cleanWhiteHoles = false } = {}
) {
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

  // 若背景为有色非白底（如 sheet_4_gray 的蓝灰底），或显式指定清理白底镂空孔洞，清理被封闭的背景色孔洞
  const bgBrightness = (bgR + bgG + bgB) / 3;
  const bgSaturation = Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB);
  const isColoredNonWhiteBg = bgBrightness < 200 && bgSaturation >= 15;
  if (isColoredNonWhiteBg || cleanWhiteHoles) {
    const holeTol = isColoredNonWhiteBg
      ? Math.max(20, tolerance * 0.85)
      : Math.max(22, tolerance * 0.65);
    for (let p = 0; p < total; p++) {
      if (isBgMask[p]) continue;
      const idx = p * 4;
      const d = colorDist(out[idx], out[idx + 1], out[idx + 2], bgR, bgG, bgB);
      if (d <= holeTol) {
        isBgMask[p] = 1;
      }
    }
  }

  // 清理孤立的前景压缩噪点（防止 JPEG 振铃在白描边外产生杂点）
  cleanIsolatedSpeckles(out, isBgMask, width, height, [bgR, bgG, bgB], tolerance, {
    isJpeg,
    mode: 'mask',
  });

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

  // 二次清理羽化后可能残留的孤立极小半透明杂点（避免在描边扩张阶段放大为白点）
  cleanIsolatedSpeckles(out, isBgMask, width, height, [bgR, bgG, bgB], tolerance, {
    isJpeg,
    mode: 'alpha',
  });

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
  const { levelId, rawRoot, toleranceOverride } = parseArgs(process.argv.slice(2));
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
    const sheetPath = await resolveImageFile(sheetsDir, spec.file);
    if (!sheetPath) {
      throw new Error(
        `找不到拼图文件: ${path.join(sheetsDir, `${stripSupportedExt(spec.file)}.{png,jpg,jpeg,webp}`)}`
      );
    }

    if (spec.ids.length !== spec.cols * spec.rows) {
      throw new Error(
        `${spec.file} 映射数量 (${spec.ids.length}) 与 ${spec.cols}x${spec.rows} 不一致`
      );
    }

    const sheetExt = path.extname(sheetPath).toLowerCase();
    const isJpeg = sheetExt === '.jpg' || sheetExt === '.jpeg';
    const tolerance =
      toleranceOverride ?? (isJpeg ? JPEG_DEFAULT_TOLERANCE : DEFAULT_TOLERANCE);

    const rawLoaded = await sharp(sheetPath)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const info = rawLoaded.info;
    const data = spec.cleanGhostBg
      ? suppressGhostBackground(
          rawLoaded.data,
          info.width,
          info.height,
          spec.cols * spec.rows
        )
      : rawLoaded.data;

    const { rects, cutCollisions, colCollisions, colEdges, rowCollisionsByCol } =
      computeCellRects(
        data,
        info.width,
        info.height,
        spec.cols,
        spec.rows,
        tolerance
      );

    let componentCells = null;
    let isolatedModeLabel = '';
    if (cutCollisions > 0) {
      if (colCollisions === 0) {
        // 列分割线完全干净时，仅对发生行碰撞的列执行列内连通分量隔离，避免其他列中的双件组合贴纸被误拆
        const perCell = new Array(spec.ids.length).fill(null);
        let colIsoSuccess = true;
        for (let c = 0; c < spec.cols; c++) {
          if (rowCollisionsByCol[c] === 0) continue;
          const x0 = colEdges[c];
          const colW = colEdges[c + 1] - x0;
          const colRaw = await sharp(data, {
            raw: { width: info.width, height: info.height, channels: 4 },
          })
            .extract({ left: x0, top: 0, width: colW, height: info.height })
            .raw()
            .toBuffer();
          const colCells = extractCellsByComponents(
            colRaw,
            colW,
            info.height,
            1,
            spec.rows,
            tolerance
          );
          if (!colCells) {
            colIsoSuccess = false;
            break;
          }
          for (let r = 0; r < spec.rows; r++) {
            const cell = colCells[r];
            perCell[r * spec.cols + c] = {
              rect: {
                row: r,
                col: c,
                left: x0 + cell.rect.left,
                top: cell.rect.top,
                width: cell.rect.width,
                height: cell.rect.height,
              },
              cellRaw: cell.cellRaw,
            };
          }
        }
        if (colIsoSuccess) {
          componentCells = perCell;
          isolatedModeLabel = ', col-component-isolated';
        }
      }
      if (!componentCells) {
        componentCells = extractCellsByComponents(
          data,
          info.width,
          info.height,
          spec.cols,
          spec.rows,
          tolerance
        );
        if (componentCells) {
          isolatedModeLabel = ', component-isolated';
        }
      }
    }

    const whiteHoleSet = new Set(spec.cleanWhiteHoles ?? []);

    console.log(
      `\n[sheet] ${path.basename(sheetPath)} (${info.width}x${info.height}, ${spec.cols}列×${spec.rows}行, tol=${tolerance}${isJpeg ? ', jpeg-clean' : ''}${spec.cleanGhostBg ? ', ghost-cleaned' : ''}${isolatedModeLabel})`
    );

    for (let i = 0; i < spec.ids.length; i++) {
      const id = spec.ids[i];
      const isolated = componentCells ? componentCells[i] : null;
      const rect = isolated ? isolated.rect : rects[i];

      const cellRaw = isolated
        ? isolated.cellRaw
        : await sharp(data, {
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
        tolerance,
        { isJpeg, cleanWhiteHoles: whiteHoleSet.has(id) }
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
