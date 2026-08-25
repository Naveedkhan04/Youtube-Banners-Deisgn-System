/**
 * Export + QA.
 *
 * Two jobs: get the file under the platform's byte cap without visibly
 * degrading it, and prove the design survives every crop the platform will
 * apply to it.
 *
 * Everything here is platform-driven. Pass a `PlatformSpec` and the crops,
 * guides, byte cap and safe-zone probe all follow it; omit it and you get
 * YouTube, which is what every existing caller expects.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { PLATFORMS, type PlatformSpec, type Rect } from '../core/platforms.js';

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
  opts: {
    format: 'jpg' | 'png';
    quality: number;
    maxBytes?: number;
    platform?: PlatformSpec;
  }
): Promise<ExportResult> {
  const spec = opts.platform ?? PLATFORMS.youtube;
  const maxBytes = opts.maxBytes ?? spec.maxBytes;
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
          `over the ${spec.label} ${(maxBytes / 1e6).toFixed(0)} MB cap. Use format: jpg.`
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

/** Distinct guide colours, assigned in crop order. */
const CROP_COLORS = ['#00E5FF', '#FFD400', '#8BFF6A', '#FF9F1C'];
const SAFE_COLOR = '#FF3B6B';
const KEEP_CLEAR_COLOR = '#FF7A00';

/**
 * SVG guide overlay showing every crop boundary the platform applies, the
 * text-safe box, and any UI the platform paints on top of the cover.
 */
function guidesSvg(spec: PlatformSpec): Buffer {
  const { width, height } = spec.canvas;

  // Guide labels are only useful if they can be read. On the narrow platforms
  // several boxes share an edge, so labels are placed against their own box
  // and then pushed down row by row until they stop overlapping one already
  // placed. Without this the X header prints "MOBI" under the safe-box label.
  const placed: { x: number; y: number; width: number }[] = [];
  const LABEL_H = 46;
  const ROW = 52;

  const box = (
    r: Rect,
    color: string,
    label: string,
    dash: string
  ): string => {
    const labelWidth = label.length * 21 + 32;
    const labelX = Math.max(0, Math.min(r.x, width - labelWidth));
    // Above the box when there is room, otherwise just inside its top edge.
    let labelY = r.y >= LABEL_H ? r.y - LABEL_H : r.y + 4;
    while (
      placed.some(
        (p) =>
          labelY < p.y + LABEL_H &&
          labelY + LABEL_H > p.y &&
          labelX < p.x + p.width &&
          labelX + labelWidth > p.x
      )
    ) {
      labelY += ROW;
    }
    placed.push({ x: labelX, y: labelY, width: labelWidth });
    return (
      `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.height}" ` +
      `fill="none" stroke="${color}" stroke-width="4" stroke-dasharray="${dash}"/>` +
      `<rect x="${labelX}" y="${labelY}" width="${labelWidth}" height="${LABEL_H}" fill="${color}"/>` +
      `<text x="${labelX + 14}" y="${labelY + 33}" ` +
      `font-family="monospace" font-size="28" fill="#000" font-weight="bold">${label}</text>`
    );
  };

  const cropBoxes = Object.entries(spec.crops)
    .filter(
      // The full-canvas crop is the canvas; a box around it is just noise.
      ([, r]) => !(r.width === width && r.height === height)
    )
    .map(([name, r], index) =>
      box(
        r,
        CROP_COLORS[index % CROP_COLORS.length]!,
        `${name.toUpperCase()} ${r.width}x${r.height}`,
        '18 12'
      )
    )
    .join('');

  const keepClear = spec.keepClear
    .map(
      (item) =>
        `<rect x="${item.rect.x}" y="${item.rect.y}" width="${item.rect.width}" ` +
        `height="${item.rect.height}" fill="${KEEP_CLEAR_COLOR}" fill-opacity="0.28" ` +
        `stroke="${KEEP_CLEAR_COLOR}" stroke-width="4" stroke-dasharray="10 8"/>` +
        `<text x="${item.rect.x + 14}" y="${item.rect.y + 40}" font-family="monospace" ` +
        `font-size="26" fill="#FFF" font-weight="bold">UI: ${item.name.toUpperCase()}</text>`
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    ${cropBoxes}
    ${box(spec.textSafe, SAFE_COLOR, `TEXT SAFE ${spec.textSafe.width}x${spec.textSafe.height}`, '0')}
    ${keepClear}
    <line x1="${width / 2}" y1="0" x2="${width / 2}" y2="${height}"
      stroke="#FFFFFF" stroke-width="2" stroke-dasharray="10 14" opacity="0.45"/>
    <line x1="0" y1="${height / 2}" x2="${width}" y2="${height / 2}"
      stroke="#FFFFFF" stroke-width="2" stroke-dasharray="10 14" opacity="0.45"/>
  </svg>`;
  return Buffer.from(svg);
}

/** Write a copy of the banner with crop guides burned in. */
export async function writeQaOverlay(
  png: Buffer,
  outPath: string,
  spec: PlatformSpec = PLATFORMS.youtube
): Promise<string> {
  await mkdir(path.dirname(outPath), { recursive: true });
  const buf = await sharp(png)
    .composite([{ input: guidesSvg(spec), top: 0, left: 0 }])
    .jpeg({ quality: 95, chromaSubsampling: '4:4:4', mozjpeg: true })
    .toBuffer();
  await writeFile(outPath, buf);
  return outPath;
}

/**
 * Write the actual per-surface crops.
 *
 * This is the check that matters: `mobile.jpg` is literally what a phone user
 * sees. If the headline is cut there, the design is wrong regardless of how the
 * full canvas looks. Every platform defines a `mobile` crop for exactly this
 * reason — Studio QA reads that file by name.
 */
export async function writeCrops(
  png: Buffer,
  outDir: string,
  baseName: string,
  spec: PlatformSpec = PLATFORMS.youtube
): Promise<string[]> {
  await mkdir(outDir, { recursive: true });
  const written: string[] = [];

  for (const [surface, r] of Object.entries(spec.crops)) {
    const file = path.join(outDir, `${baseName}.${surface}.jpg`);
    const buf = await sharp(png)
      .extract({ left: r.x, top: r.y, width: r.width, height: r.height })
      .jpeg({ quality: 96, chromaSubsampling: '4:4:4', mozjpeg: true })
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
export async function checkSafeZone(
  png: Buffer,
  spec: PlatformSpec = PLATFORMS.youtube
): Promise<{
  ok: boolean;
  note: string;
}> {
  const safe = spec.textSafe;
  const canvas = spec.canvas;
  const strip = 120;
  const regions = [
    { name: 'left', left: 0, top: safe.y, width: safe.x, height: safe.height },
    {
      name: 'right',
      left: safe.x + safe.width,
      top: safe.y,
      width: canvas.width - (safe.x + safe.width),
      height: safe.height,
    },
    {
      name: 'top',
      left: 0,
      top: Math.max(0, safe.y - strip),
      width: canvas.width,
      height: Math.min(strip, safe.y),
    },
    // Content that overflows *below* the safe box is clipped on a phone just as
    // hard as content above it; leaving this region out hid exactly that.
    {
      name: 'bottom',
      left: 0,
      top: safe.y + safe.height,
      width: canvas.width,
      height: Math.min(strip, canvas.height - (safe.y + safe.height)),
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
