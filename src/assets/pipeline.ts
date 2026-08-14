/**
 * Asset pipeline: ingest -> cutout -> analyse.
 *
 * The output of this module is everything a template needs to composite an
 * uploaded person/product/object convincingly: a transparent PNG, its intrinsic
 * aspect, and the colours actually present in it (so the banner's palette can
 * be derived from the asset rather than fighting it).
 */

import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export type AssetRole = 'person' | 'product' | 'object' | 'logo' | 'background';

export interface AssetInput {
  path: string;
  role: AssetRole;
  /** Remove the background. Defaults to true for person/product/object. */
  cutout?: boolean;
  /** Percentage point retained when a full-bleed background uses cover crop. */
  focalPoint?: { x: number; y: number };
}

export interface ProcessedAsset {
  role: AssetRole;
  /** Inlined `data:` URI, ready to drop into an <img src>. */
  dataUri: string;
  width: number;
  height: number;
  aspect: number;
  /** Whether a cutout actually happened (vs. requested but unavailable). */
  cutoutApplied: boolean;
  /** Dominant colours, most frequent first. */
  colors: string[];
  /** Mean luminance 0..1, used to decide light vs. dark treatment. */
  luminance: number;
  focalPoint?: { x: number; y: number };
}

const DEFAULT_CUTOUT_ROLES: AssetRole[] = ['person', 'product', 'object'];

function toDataUri(buf: Buffer, mime: string): string {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

/**
 * Background removal.
 *
 * The optional local ONNX model runs first, followed by a `rembg` CLI if the
 * user has one. Returns null when neither is available; callers keep the
 * original image rather than failing the render.
 */
async function removeBackground(input: Buffer): Promise<Buffer | null> {
  // 1. @imgly/background-removal-node — optional dependency, runs locally.
  try {
    const mod: any = await import('@imgly/background-removal-node');
    const removeFn = mod.removeBackground ?? mod.default?.removeBackground;
    if (typeof removeFn === 'function') {
      // Normalise to PNG and tag the Blob's MIME type. The decoder reads
      // `blob.type` to pick a codec, and an untyped Blob fails outright with
      // "Unsupported format" no matter what the bytes actually are.
      const png = await sharp(input).png().toBuffer();
      const blob = new Blob([new Uint8Array(png)], { type: 'image/png' });
      const result = await removeFn(blob, {
        output: { format: 'image/png', quality: 1 },
      });
      const arr = await result.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.byteLength > 0) return buf;
    }
  } catch {
    // Not installed or model download blocked — fall through.
  }

  // 2. rembg CLI, if the user happens to have the Python tool on PATH.
  try {
    const { execFile } = await import('node:child_process');
    const { promisify } = await import('node:util');
    const execFileAsync = promisify(execFile);
    const { mkdtemp, writeFile, readFile: rf, rm } = await import(
      'node:fs/promises'
    );
    const os = await import('node:os');

    const dir = await mkdtemp(path.join(os.tmpdir(), 'ybds-cut-'));
    const inPath = path.join(dir, 'in.png');
    const outPath = path.join(dir, 'out.png');
    await writeFile(inPath, input);
    await execFileAsync('rembg', ['i', inPath, outPath], { timeout: 120_000 });
    const out = await rf(outPath);
    await rm(dir, { recursive: true, force: true });
    return out;
  } catch {
    return null;
  }
}

/**
 * Extract dominant colours by quantising a downscaled copy.
 *
 * Deliberately simple: at 48x48 with a 5-bit bucket the result is stable and
 * fast, and banner palettes only ever need the top handful of hues.
 */
async function extractColors(
  img: sharp.Sharp,
  max = 6
): Promise<{ colors: string[]; luminance: number }> {
  const { data, info } = await img
    .clone()
    .resize(48, 48, { fit: 'inside' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const counts = new Map<string, number>();
  let lumSum = 0;
  let lumCount = 0;
  const channels = info.channels;

  for (let i = 0; i + channels - 1 < data.length; i += channels) {
    const r = data[i] ?? 0;
    const g = data[i + 1] ?? 0;
    const b = data[i + 2] ?? 0;
    const a = channels >= 4 ? (data[i + 3] ?? 255) : 255;
    if (a < 128) continue; // ignore transparent pixels from the cutout

    // Rec. 709 luma — matches how the eye weights the channels.
    lumSum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    lumCount++;

    const key = `${r >> 3},${g >> 3},${b >> 3}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const colors = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([key]) => {
      const parts = key.split(',').map((n) => (parseInt(n, 10) << 3) | 4);
      const [r, g, b] = [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
      return (
        '#' +
        [r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')
      );
    });

  return {
    colors,
    luminance: lumCount === 0 ? 0.5 : lumSum / lumCount,
  };
}

export async function processAsset(input: AssetInput): Promise<ProcessedAsset> {
  const abs = path.resolve(input.path);
  if (!existsSync(abs)) {
    throw new Error(`Asset not found: ${input.path}`);
  }

  const original = await readFile(abs);
  const wantCutout = input.cutout ?? DEFAULT_CUTOUT_ROLES.includes(input.role);

  let working: Buffer = original;
  let cutoutApplied = false;

  if (wantCutout) {
    const cut = await removeBackground(original);
    if (cut) {
      working = cut;
      cutoutApplied = true;
    }
  }

  // Normalise EXIF rotation before measuring, or portrait phone photos come
  // out sideways with swapped width/height.
  let img = sharp(working).rotate();

  // Trim transparent padding so the template controls the subject's framing
  // rather than inheriting whatever margin the cutout model left behind.
  if (cutoutApplied) {
    try {
      img = img.trim({ threshold: 1 });
    } catch {
      img = sharp(working).rotate();
    }
  }

  const png = await img.png({ compressionLevel: 9 }).toBuffer();
  const meta = await sharp(png).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;

  const { colors, luminance } = await extractColors(sharp(png));

  return {
    role: input.role,
    dataUri: toDataUri(png, 'image/png'),
    width,
    height,
    aspect: height === 0 ? 1 : width / height,
    cutoutApplied,
    colors,
    luminance,
    focalPoint: input.focalPoint,
  };
}

export async function processAssets(
  inputs: AssetInput[]
): Promise<ProcessedAsset[]> {
  return Promise.all(inputs.map(processAsset));
}

/** First asset matching any of `roles`, in the order the roles are listed. */
export function pickAsset(
  assets: ProcessedAsset[],
  roles: AssetRole[]
): ProcessedAsset | undefined {
  for (const role of roles) {
    const found = assets.find((a) => a.role === role);
    if (found) return found;
  }
  return undefined;
}
