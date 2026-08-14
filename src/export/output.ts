/**
 * Export + QA.
 *
 * Two jobs: get the file under YouTube's 6 MB cap without visibly degrading it,
 * and prove the design survives every crop YouTube will apply to it.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import {
  CANVAS,
  MAX_FILE_BYTES,
  SAFE_ZONES,
  TEXT_SAFE,
  type Surface,
} from '../core/canvas.js';

export interface ExportResult {
  file: string;
  bytes: number;
  quality: number;
  /** True if quality had to be reduced to fit the byte cap. */
  compressed: boolean;
}

/**
 * Encode, stepping quality down only as far as the size cap demands.
 *
 * Starts at the requested quality and walks down in steps of 6. Banners are
 * mostly smooth gradients, so they usually land well under the cap on the first
 * try; the loop only earns its keep on photo-heavy compositions.
 */
export async function exportBanner(
  png: Buffer,
  outPath: string,
  opts: { format: 'jpg' | 'png'; quality: number; maxBytes?: number }
): Promise<ExportResult> {
  const maxBytes = opts.maxBytes ?? MAX_FILE_BYTES;
  await mkdir(path.dirname(outPath), { recursive: true });

  if (opts.format === 'png') {
    // PNG is lossless; the only lever is compression effort.
    const buf = await sharp(png)
      .png({ compressionLevel: 9, palette: false })
      .toBuffer();
    await writeFile(outPath, buf);
    if (buf.byteLength > maxBytes) {
      console.warn(
        `  warn: ${path.basename(outPath)} is ${(buf.byteLength / 1e6).toFixed(2)} MB, ` +
          `over YouTube's ${(maxBytes / 1e6).toFixed(0)} MB cap. Use format: jpg.`
      );
    }
    return {
      file: outPath,
      bytes: buf.byteLength,
      quality: 100,
      compressed: false,
    };
  }

  let quality = opts.quality;
  let buf = await sharp(png)
    .jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toBuffer();
  let compressed = false;

  // 4:4:4 keeps saturated accent edges crisp; only drop to 4:2:0 if desperate.
  while (buf.byteLength > maxBytes && quality > 60) {
    quality -= 6;
    compressed = true;
    buf = await sharp(png)
      .jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true })
      .toBuffer();
  }
  if (buf.byteLength > maxBytes) {
    quality = 82;
    buf = await sharp(png)
      .jpeg({ quality, chromaSubsampling: '4:2:0', mozjpeg: true })
      .toBuffer();
    compressed = true;
  }

  await writeFile(outPath, buf);
  return { file: outPath, bytes: buf.byteLength, quality, compressed };
}

/** SVG guide overlay showing every crop boundary. */
function guidesSvg(): Buffer {
  const box = (
    r: { x: number; y: number; width: number; height: number },
    color: string,
    label: string,
    dash: string
  ): string =>
    `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" ` +
    `fill="none" stroke="${color}" stroke-width="4" stroke-dasharray="${dash}"/>` +
    `<rect x="${r.x}" y="${r.y - 46}" width="${label.length * 19 + 28}" height="46" fill="${color}"/>` +
    `<text x="${r.x + 14}" y="${r.y - 13}" font-family="monospace" font-size="28" ` +
    `fill="#000" font-weight="bold">${label}</text>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS.width}" height="${CANVAS.height}">
    ${box(SAFE_ZONES.desktopMax, '#00E5FF', 'DESKTOP 2560x423', '18 12')}
    ${box(SAFE_ZONES.tablet, '#FFD400', 'TABLET 1855x423', '14 10')}
    ${box(
      SAFE_ZONES.mobile,
      '#FF3B6B',
      `TEXT SAFE ${TEXT_SAFE.width}x${TEXT_SAFE.height}`,
      '0'
    )}
    <line x1="${CANVAS.width / 2}" y1="0" x2="${CANVAS.width / 2}" y2="${CANVAS.height}"
      stroke="#FFFFFF" stroke-width="2" stroke-dasharray="10 14" opacity="0.45"/>
    <line x1="0" y1="${CANVAS.height / 2}" x2="${CANVAS.width}" y2="${CANVAS.height / 2}"
      stroke="#FFFFFF" stroke-width="2" stroke-dasharray="10 14" opacity="0.45"/>
  </svg>`;
  return Buffer.from(svg);
}

/** Write a copy of the banner with crop guides burned in. */
export async function writeQaOverlay(
  png: Buffer,
  outPath: string
): Promise<string> {
  await mkdir(path.dirname(outPath), { recursive: true });
  const buf = await sharp(png)
    .composite([{ input: guidesSvg(), top: 0, left: 0 }])
    .jpeg({ quality: 88 })
    .toBuffer();
  await writeFile(outPath, buf);
  return outPath;
}

/**
 * Write the actual per-surface crops.
 *
 * This is the check that matters: `mobile.jpg` is literally what a phone user
 * sees. If the headline is cut there, the design is wrong regardless of how the
 * full canvas looks.
 */
export async function writeCrops(
  png: Buffer,
  outDir: string,
  baseName: string
): Promise<string[]> {
  await mkdir(outDir, { recursive: true });
  const written: string[] = [];
  const surfaces: Surface[] = ['tv', 'desktopMax', 'tablet', 'mobile'];

  for (const surface of surfaces) {
    const r = SAFE_ZONES[surface];
    const file = path.join(outDir, `${baseName}.${surface}.jpg`);
    const buf = await sharp(png)
      .extract({ left: r.x, top: r.y, width: r.width, height: r.height })
      .jpeg({ quality: 90 })
      .toBuffer();
    await writeFile(file, buf);
    written.push(file);
  }
  return written;
}

/**
 * Flag content that spills outside the text-safe box.
 *
 * Detects ink by comparing the full canvas against a heavily blurred copy —
 * high local contrast outside the safe box almost always means type or a logo
 * that mobile users will never see.
 */
export async function checkSafeZone(png: Buffer): Promise<{
  ok: boolean;
  note: string;
}> {
  const strip = 120;
  const regions = [
    { name: 'left', left: 0, top: TEXT_SAFE.y, width: TEXT_SAFE.x, height: TEXT_SAFE.height },
    {
      name: 'right',
      left: TEXT_SAFE.x + TEXT_SAFE.width,
      top: TEXT_SAFE.y,
      width: CANVAS.width - (TEXT_SAFE.x + TEXT_SAFE.width),
      height: TEXT_SAFE.height,
    },
    { name: 'top', left: 0, top: Math.max(0, TEXT_SAFE.y - strip), width: CANVAS.width, height: strip },
    // Content that overflows *below* the safe box is clipped on a phone just as
    // hard as content above it; leaving this region out hid exactly that.
    {
      name: 'bottom',
      left: 0,
      top: TEXT_SAFE.y + TEXT_SAFE.height,
      width: CANVAS.width,
      height: Math.min(strip, CANVAS.height - (TEXT_SAFE.y + TEXT_SAFE.height)),
    },
  ];

  const hot: string[] = [];
  for (const r of regions) {
    if (r.width <= 0 || r.height <= 0) continue;
    // `sharp().stats()` describes the input image rather than queued extract
    // operations. Materialise the crop first or every region receives the
    // full-banner statistics and out-of-crop text goes undetected.
    const crop = await sharp(png)
      .extract({ left: r.left, top: r.top, width: r.width, height: r.height })
      .greyscale()
      .png()
      .toBuffer();
    const stats = await sharp(crop).stats();
    const channel = stats.channels[0];
    // A high standard deviation over a background region means hard edges,
    // i.e. glyphs or a logo rather than a gradient.
    // Full-raster GPT banners tend to have dark cinematic fields; glyphs and
    // hard subject edges become detectable around 36 even when the whole
    // region's variance is diluted by negative space.
    if (channel && channel.stdev > 36) hot.push(r.name);
  }

  return hot.length === 0
    ? { ok: true, note: 'all high-contrast content is inside the text-safe box' }
    : {
        ok: false,
        note: `high-contrast content detected outside the text-safe box (${hot.join(', ')}) — mobile viewers will not see it`,
      };
}
