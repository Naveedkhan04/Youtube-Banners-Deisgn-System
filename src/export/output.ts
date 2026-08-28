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
const CONTENT_COLOR = '#B8FF3D';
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

  const safetyBoxes = [
    box(spec.textSafe, SAFE_COLOR, `TEXT SAFE ${spec.textSafe.width}x${spec.textSafe.height}`, '0'),
    box(
      spec.contentBox,
      CONTENT_COLOR,
      `PADDED CONTENT ${spec.contentBox.width}x${spec.contentBox.height}`,
      '10 8'
    ),
  ].join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    ${cropBoxes}
    ${safetyBoxes}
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
    .jpeg({ quality: 98, chromaSubsampling: '4:4:4', mozjpeg: true })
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
      .jpeg({ quality: 98, chromaSubsampling: '4:4:4', mozjpeg: true })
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

/* --------------------------------------------------------------------- */
/* Full-mode crop-boundary gate                                           */
/* --------------------------------------------------------------------- */

/**
 * A glyph is near-white; a CTA pill is vivid. Either counts as designed ink.
 * What separates both from photography is the STEP: a designed edge changes by
 * a large luma amount within a few pixels, where a lit wall or a shoulder does
 * not.
 */
const INK_BRIGHT = 200;
const INK_VIVID_SPREAD = 60;
const INK_STEP = 90;
const INK_NEAR = 8;
/**
 * How far OUTWARD from the cut line to look, as a share of the image.
 *
 * Must cover a whole character, not a fraction of one. At 1.5% the gate passed
 * a YouTube cover whose first kanji was entirely outside the crop: a full-width
 * glyph at these sizes is about 5% of the canvas width, so the probe never
 * reached it. A sweep over 1.5% / 3% / 5% against fourteen labelled deliveries
 * separates cleanly only at 5%:
 *
 *   pass  0.0  1.2  1.5  1.8  1.9  3.0  3.3
 *   fail  4.5  6.1 17.2 24.7 27.2 30.3 41.4
 *
 * The probe span covers a whole Japanese character outside the crop line.
 * Acceptance thresholds below remain the calibrated project contract; this
 * wider scan only makes sure a cut line cannot hide in an inter-glyph gap.
 */
const SCAN_SPAN = 0.05;
/**
 * Fraction of a crop boundary that may look like ink before the banner is
 * rejected.
 *
 * Calibrated on eight real deliveries of the same brief, verdicts assigned by
 * eye first and the numbers read afterwards:
 *
 *   0.0000  whatsapp v2   PASS, nothing clipped
 *   0.0251  whatsapp v1   PASS — the signal is the speaker's hand crossing the
 *                         boundary, which is permitted full-bleed subject
 *   0.0465  facebook v2   FAIL, two characters off every line
 *   0.1027  x v1          FAIL
 *   0.1158  youtube v2    FAIL
 *   0.1300  youtube v1    FAIL
 *   0.1560  x v2          FAIL, the CTA pill sliced along the bottom
 *   0.2115  facebook v1   FAIL, one character off every line
 *
 * 0.035 sits in the gap. The margin between the worst pass and the best fail is
 * genuinely narrow, so 0.02-0.035 is reported as borderline rather than
 * swallowed: a build in that band is worth a human glance at the mobile crop.
 */
const INK_FAIL_FRACTION = 0.035;
const INK_WARN_FRACTION = 0.02;

interface BoundaryReading {
  edge: string;
  fraction: number;
}

/**
 * Does designed ink cross the edge of the phone crop?
 *
 * This is the one check that catches the failure this system keeps producing —
 * a lockup that looks correct on the full canvas and loses its first character
 * on every line once the platform crops to the phone view. It measures the four
 * boundary lines of `spec.crops.mobile` in the DELIVERED canvas, so it tests
 * exactly what a phone will cut.
 *
 * It cannot read; it does not try to. It answers one question — is there
 * designed, high-contrast material lying ON the cut line — and that question
 * has a measurable answer even in a flat raster where artwork and typography
 * share one layer.
 *
 * Deliberately NOT a segmentation of glyphs: `checkSafeZone` tried to infer
 * text from regional standard deviation and was useless on cinematic full-mode
 * art, where a dark hall with stage lights clears any variance threshold you
 * pick. Boundary ink is a far narrower question and survives that background.
 */
export async function checkCropBoundaryInk(
  png: Buffer,
  spec: PlatformSpec
): Promise<{ ok: boolean; note: string; readings: BoundaryReading[] }> {
  const image = sharp(png);
  const meta = await image.metadata();
  const width = meta.width ?? spec.canvas.width;
  const height = meta.height ?? spec.canvas.height;
  const { data, info } = await image
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const channels = info.channels;
  const luma = (x: number, y: number): number => {
    const i = (y * width + x) * channels;
    return 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
  };
  const spread = (x: number, y: number): number => {
    const i = (y * width + x) * channels;
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    return Math.max(r, g, b) - Math.min(r, g, b);
  };
  const isInk = (x: number, y: number, horizontal: boolean): boolean => {
    const l = luma(x, y);
    if (l < INK_BRIGHT && spread(x, y) < INK_VIVID_SPREAD) return false;
    for (let d = 1; d <= INK_NEAR; d++) {
      const a = horizontal ? luma(x - d, y) : luma(x, y - d);
      const b = horizontal ? luma(x + d, y) : luma(x, y + d);
      if (Math.abs(l - a) > INK_STEP || Math.abs(l - b) > INK_STEP) return true;
    }
    return false;
  };

  const mobile = spec.crops.mobile;
  const sx = width / spec.canvas.width;
  const sy = height / spec.canvas.height;
  const readings: BoundaryReading[] = [];

  /**
   * Sample a BAND around the boundary, not a single line.
   *
   * One column is not enough, and a real delivery proved it: a YouTube cover
   * lost the first character of every line, but the cut line happened to fall
   * in the gap BETWEEN two kanji, so the single column read clean and the gate
   * passed a banner that was visibly destroyed. Japanese type has wide gaps
   * between characters; a 1px probe through one of them says nothing.
   *
   * Scanning OUTWARD from the cut line and keeping the worst column closes
   * that: a displaced lockup cannot put a gap across the whole band. Only
   * outward, because ink just INSIDE the boundary is exactly where a correct
   * lockup's last character legitimately sits — including it failed two covers
   * that were visibly fine.
   */
  const scanColumn = (canvasX: number, edge: string): void => {
    const span = Math.round(SCAN_SPAN * width);
    const y0 = Math.max(INK_NEAR, Math.round(mobile.y * sy));
    const y1 = Math.min(height - INK_NEAR, Math.round((mobile.y + mobile.height) * sy));
    if (y1 <= y0) return;
    let worst = 0;
    /* Outward is negative for the left edge, positive for the right. */
    const outward = canvasX < spec.canvas.width / 2 ? -1 : 1;
    for (let step = 0; step <= span; step++) {
      const x = Math.round(canvasX * sx) + outward * step;
      if (x <= INK_NEAR || x >= width - INK_NEAR) continue;
      let ink = 0;
      for (let y = y0; y < y1; y++) if (isInk(x, y, true)) ink++;
      worst = Math.max(worst, ink / (y1 - y0));
    }
    readings.push({ edge, fraction: worst });
  };
  const scanRow = (canvasY: number, edge: string): void => {
    const span = Math.round(SCAN_SPAN * height);
    const x0 = Math.max(INK_NEAR, Math.round(mobile.x * sx));
    const x1 = Math.min(width - INK_NEAR, Math.round((mobile.x + mobile.width) * sx));
    if (x1 <= x0) return;
    let worst = 0;
    const outward = canvasY < spec.canvas.height / 2 ? -1 : 1;
    for (let step = 0; step <= span; step++) {
      const y = Math.round(canvasY * sy) + outward * step;
      if (y <= INK_NEAR || y >= height - INK_NEAR) continue;
      let ink = 0;
      for (let x = x0; x < x1; x++) if (isInk(x, y, false)) ink++;
      worst = Math.max(worst, ink / (x1 - x0));
    }
    readings.push({ edge, fraction: worst });
  };

  scanColumn(mobile.x, 'left');
  scanColumn(mobile.x + mobile.width, 'right');
  scanRow(mobile.y, 'top');
  scanRow(mobile.y + mobile.height, 'bottom');

  const describe = (list: BoundaryReading[]): string =>
    list.map((r) => `${r.edge} ${(r.fraction * 100).toFixed(1)}%`).join(', ');

  const failed = readings.filter((r) => r.fraction >= INK_FAIL_FRACTION);
  if (failed.length > 0) {
    return {
      ok: false,
      readings,
      note:
        `designed content is sliced by the phone crop (${describe(failed)} of the ` +
        `boundary is ink) — a phone shows only the centred ` +
        `${mobile.width}x${mobile.height} of this ${spec.canvas.width}x${spec.canvas.height} ` +
        `cover, so those characters or CTA edges are cut off. Regenerate with the ` +
        `whole lockup pulled inside the reserved margin strips.`,
    };
  }
  const borderline = readings.filter((r) => r.fraction >= INK_WARN_FRACTION);
  return {
    ok: true,
    readings,
    note:
      borderline.length > 0
        ? `no clipped content detected, but ${describe(borderline)} of the phone-crop ` +
          `boundary is close to the threshold — check qa/*.mobile.jpg by eye`
        : 'nothing designed lies on the phone-crop boundary',
  };
}

/* --------------------------------------------------------------------- */
/* Type-size measurement                                                  */
/* --------------------------------------------------------------------- */

export interface TypeSizeReading {
  /** Height in delivered pixels of every text-like row band found in the mobile crop, top to bottom. */
  lineHeights: number[];
  /** Smallest band that is plausibly a text line (rules and underlines are filtered out). */
  smallestTextPx: number | null;
  floorPx: number;
  ok: boolean;
  note: string;
}

/* A text line is a row band where many pixels sit on a hard luma step. Type
   is nothing but hard steps; skin, cloth and defocused backgrounds carry
   almost none, so edge density separates the lockup from the photograph
   without knowing where either is. */
const TYPE_EDGE_STEP = 80;
const TYPE_ROW_DENSITY = 0.006;
const TYPE_MIN_LINE = 10;
const TYPE_GAP_MERGE = 2;

/**
 * Measure the text line heights actually delivered in the mobile crop.
 *
 * This exists because two covers passed the boundary gate cleanly with
 * 16-22px lines against a 47px floor, and nobody noticed by eye: the wide
 * canvas and the QA crop are both viewed far larger than a phone shows them.
 * It is a NOTE, not a gate — a row scan cannot tell a kana line from a
 * mixed-weight one with certainty — but a number under the floor is a reason
 * to look, and the floor itself is the one the copy budget states.
 */
export async function measureCropTypeSizes(
  png: Buffer,
  spec: PlatformSpec
): Promise<TypeSizeReading> {
  const floorPx = Math.round(spec.textSafe.height / 9);
  const mobile = spec.crops.mobile;
  const image = sharp(png);
  const meta = await image.metadata();
  const sx = (meta.width ?? spec.canvas.width) / spec.canvas.width;
  const sy = (meta.height ?? spec.canvas.height) / spec.canvas.height;
  const region = {
    left: Math.round(mobile.x * sx),
    top: Math.round(mobile.y * sy),
    width: Math.round(mobile.width * sx),
    height: Math.round(mobile.height * sy),
  };
  const { data, info } = await image
    .extract(region)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const w = info.width;
  const h = info.height;
  const c = info.channels;
  const luma = (x: number, y: number): number => {
    const i = (y * w + x) * c;
    return 0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
  };
  const dense: boolean[] = [];
  for (let y = 0; y < h; y++) {
    let edges = 0;
    let prev = luma(0, y);
    for (let x = 1; x < w; x++) {
      const l = luma(x, y);
      if (Math.abs(l - prev) > TYPE_EDGE_STEP) edges++;
      prev = l;
    }
    dense.push(edges >= w * TYPE_ROW_DENSITY);
  }
  const bands: Array<[number, number]> = [];
  let start: number | null = null;
  let last = -1;
  for (let y = 0; y < h; y++) {
    if (dense[y]) {
      if (start === null) start = y;
      last = y;
    } else if (start !== null && y - last > TYPE_GAP_MERGE) {
      bands.push([start, last]);
      start = null;
    }
  }
  if (start !== null) bands.push([start, last]);
  const lineHeights = bands.map(([a, b]) => Math.round((b - a + 1) / sy));
  const textLines = lineHeights.filter((px) => px >= TYPE_MIN_LINE);
  const smallestTextPx = textLines.length > 0 ? Math.min(...textLines) : null;
  const ok = smallestTextPx === null || smallestTextPx >= floorPx * 0.85;
  const list = lineHeights.length > 0 ? lineHeights.join('/') : 'none found';
  const note =
    smallestTextPx === null
      ? `no text-like rows measured in the mobile crop (line scan found: ${list}) — confirm the lockup is actually inside the crop`
      : ok
        ? `measured text lines ${list}px in the mobile crop; smallest ${smallestTextPx}px against the ${floorPx}px floor`
        : `measured text lines ${list}px in the mobile crop — smallest ${smallestTextPx}px is under the ${floorPx}px floor (one ninth of the safe box); the small ranks will be hard to read on a phone. Judge on qa/*.mobile.jpg at phone scale, not on the wide canvas.`;
  return { lineHeights, smallestTextPx, floorPx, ok, note };
}
