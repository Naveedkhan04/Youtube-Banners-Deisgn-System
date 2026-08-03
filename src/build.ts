/**
 * Build pipeline: config -> assets -> palette -> plate -> render -> export.
 */

import path from 'node:path';
import sharp from 'sharp';
import type { Banner } from './config/schema.js';
import { PALETTES, type Palette } from './core/tokens.js';
import { buildDocument, rasterize } from './core/render.js';
import { getTemplate } from './templates/index.js';
import { processAssets, pickAsset, type ProcessedAsset } from './assets/pipeline.js';
import { getBackend } from './ai/backend.js';
import { CANVAS } from './core/canvas.js';
import {
  exportBanner,
  writeQaOverlay,
  writeCrops,
  checkSafeZone,
  type ExportResult,
} from './export/output.js';

export interface BuildResult {
  name: string;
  export: ExportResult;
  qaOverlay?: string;
  crops?: string[];
  safeZone: { ok: boolean; note: string };
  warnings: string[];
}

/** Rec. 709 luma of a hex colour, 0..1. Matches the asset pipeline's measure. */
function relativeLuminance(hex: string): number {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function resolvePalette(banner: Banner): Palette {
  if (typeof banner.palette === 'string') {
    const p = PALETTES[banner.palette];
    if (!p) {
      throw new Error(
        `Unknown palette "${banner.palette}". Available: ${Object.keys(PALETTES).join(', ')}`
      );
    }
    return p;
  }
  return banner.palette;
}

/**
 * Fit an AI plate to the exact canvas.
 *
 * `cover` rather than `fill` — a stretched background reads as cheap instantly,
 * and cropping a generated plate costs nothing because the prompt already asks
 * for a calm centre.
 */
async function fitPlate(buf: Buffer): Promise<string> {
  const fitted = await sharp(buf)
    .resize(CANVAS.width, CANVAS.height, { fit: 'cover', position: 'centre' })
    .jpeg({ quality: 94 })
    .toBuffer();
  return `data:image/jpeg;base64,${fitted.toString('base64')}`;
}

export async function buildBanner(
  banner: Banner,
  outDir: string
): Promise<BuildResult> {
  const warnings: string[] = [];
  const palette = resolvePalette(banner);
  const template = getTemplate(banner.template);

  const assets: ProcessedAsset[] = await processAssets(banner.assets);

  for (const a of assets) {
    const requested = banner.assets.find((x) => x.role === a.role);
    const wantedCutout =
      requested?.cutout ?? ['person', 'product', 'object'].includes(a.role);
    if (wantedCutout && !a.cutoutApplied) {
      warnings.push(
        `${a.role}: background removal unavailable — using the image as-is. ` +
          `Install the optional cutout model, or supply a pre-cut transparent PNG.`
      );
    }
  }

  // AI plate, if requested. Never fatal: a failed generation degrades to the
  // CSS mesh background, which is a complete design on its own.
  let plateUri: string | null = null;
  if (banner.ai.backend !== 'none') {
    const subjectAsset = pickAsset(assets, ['person', 'product', 'object']);
    const backend = getBackend(banner.ai.backend, banner.ai.cache);
    const prompt =
      banner.ai.prompt ??
      `Abstract premium background matching a ${banner.template} layout`;
    const plate = await backend.generate({
      prompt,
      paletteHint: subjectAsset?.colors ?? [palette.accent, palette.accentAlt],
    });
    if (plate) {
      plateUri = await fitPlate(plate);
    } else {
      warnings.push(
        `ai(${banner.ai.backend}): no image returned — rendered with the CSS mesh background instead.`
      );
    }
  }

  // An explicit background asset always beats a generated plate.
  const bgAsset = pickAsset(assets, ['background']);
  const backgroundUri = bgAsset?.dataUri ?? plateUri;

  const out = template.render({
    content: banner.content,
    assets,
    palette,
  });

  // A white logo on the light `editorial` palette is invisible, and so is a
  // dark logo on a dark one. Compare the mark's mean luminance against the
  // background it will actually sit on and invert it when they collide.
  const logo = pickAsset(assets, ['logo']);
  const logoVars: Record<string, string> = {};
  if (logo) {
    const bgLum = relativeLuminance(palette.base);
    const sameBrightness =
      (logo.luminance > 0.6 && bgLum > 0.55) ||
      (logo.luminance < 0.4 && bgLum < 0.45);
    if (sameBrightness) {
      logoVars['--logo-filter'] = 'invert(1)';
      warnings.push(
        'logo: inverted automatically — its brightness matched the background. ' +
          'Supply a palette-appropriate mark to control this yourself.'
      );
    }
  }

  const plateHtml = backgroundUri
    ? `<div class="plate"></div>`
    : '';
  const plateCss = backgroundUri
    ? `.plate{position:absolute;inset:0;z-index:1;
        background-image:url("${backgroundUri}");
        background-size:cover;background-position:center;
        /* Sit the plate under the mesh so both share one grade. */
        opacity:0.92;}
       .fx-mesh{mix-blend-mode:soft-light;opacity:0.85;}`
    : '';

  const html = await buildDocument({
    bodyHtml: plateHtml + out.html,
    templateCss: plateCss + '\n' + out.css,
    palette,
    effects: banner.effects,
    fonts: banner.fonts,
    extraVars: { ...out.extraVars, ...logoVars },
  });

  const png = await rasterize(html);

  const ext = banner.export.format;
  const outPath = path.join(outDir, `${banner.name}.${ext}`);
  const exported = await exportBanner(png, outPath, {
    format: banner.export.format,
    quality: banner.export.quality,
    maxBytes: banner.export.maxBytes,
  });

  const safeZone = await checkSafeZone(png);

  let qaOverlay: string | undefined;
  let crops: string[] | undefined;
  if (banner.qa.overlay) {
    qaOverlay = await writeQaOverlay(
      png,
      path.join(outDir, 'qa', `${banner.name}.guides.jpg`)
    );
  }
  if (banner.qa.crops) {
    crops = await writeCrops(png, path.join(outDir, 'qa'), banner.name);
  }

  return { name: banner.name, export: exported, qaOverlay, crops, safeZone, warnings };
}
