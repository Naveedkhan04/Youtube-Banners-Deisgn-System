/**
 * Build pipeline: config -> assets -> palette -> plate -> render -> export.
 */

import path from 'node:path';
import sharp from 'sharp';
import type { Banner } from './config/schema.js';
import { PALETTES, type Palette } from './core/tokens.js';
import { buildDocument, rasterizeWithReport } from './core/render.js';
import { getTemplate } from './templates/index.js';
import { processAssets, pickAsset, type ProcessedAsset } from './assets/pipeline.js';
import { getBackend } from './ai/backend.js';
import { generateFullBanner } from './ai/fullbanner.js';
import { generateLayeredBanner } from './ai/layeredbanner.js';
import { composeBackgroundPrompt } from './ai/prompt.js';
import { CANVAS, CONTENT_BOX } from './core/canvas.js';
import { resolvePlatform, type PlatformSpec } from './core/platforms.js';
import {
  exportBanner,
  writeQaOverlay,
  writeCrops,
  type ExportResult,
} from './export/output.js';

export interface BuildResult {
  name: string;
  platform: PlatformSpec;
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
  const source = sharp(buf).rotate();
  const meta = await source.metadata();
  const isUpscale =
    (meta.width ?? 0) < CANVAS.width || (meta.height ?? 0) < CANVAS.height;
  let fittedPipeline = source.resize(CANVAS.width, CANVAS.height, {
    fit: 'cover',
    position: 'centre',
    kernel: sharp.kernel.lanczos3,
  });
  if (isUpscale) {
    // A restrained post-resize sharpen restores edge acuity without creating
    // halos when the built-in image tool returns less than the target canvas.
    fittedPipeline = fittedPipeline.sharpen({ sigma: 0.65, m1: 0.45, m2: 1.4 });
  }
  const fitted = await fittedPipeline
    // Keep the intermediate lossless; JPEG is applied exactly once at export.
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  return `data:image/png;base64,${fitted.toString('base64')}`;
}

/** Encode, size-check and emit the QA artefacts. Shared by both render paths. */
async function finalize(
  banner: Banner,
  spec: PlatformSpec,
  outDir: string,
  png: Buffer,
  safeZone: { ok: boolean; note: string },
  warnings: string[]
): Promise<BuildResult> {
  const ext = banner.export.format;
  const outPath = path.join(outDir, `${banner.name}.${ext}`);
  const exported = await exportBanner(png, outPath, {
    format: banner.export.format,
    quality: banner.export.quality,
    // The platform cap applies unless the config deliberately went lower.
    maxBytes: banner.export.maxBytes ?? spec.maxBytes,
    platform: spec,
  });

  let qaOverlay: string | undefined;
  let crops: string[] | undefined;
  if (banner.qa.overlay) {
    qaOverlay = await writeQaOverlay(
      png,
      path.join(outDir, 'qa', `${banner.name}.guides.jpg`),
      spec
    );
  }
  if (banner.qa.crops) {
    crops = await writeCrops(png, path.join(outDir, 'qa'), banner.name, spec);
  }

  return {
    name: banner.name,
    platform: spec,
    export: exported,
    qaOverlay,
    crops,
    safeZone,
    warnings,
  };
}

/** `ai.mode: full` — GPT Image 2 supplies one complete finished raster. */
async function buildFullBanner(
  banner: Banner,
  spec: PlatformSpec,
  outDir: string,
  palette: Palette,
  warnings: string[]
): Promise<BuildResult> {
  const generated = await generateFullBanner({ banner, palette });
  warnings.push(...generated.warnings);
  warnings.push(
    `ai(full): every visible pixel was generated together in one complete raster through ${generated.imageModel}; ` +
      `orchestrator ${generated.agentModel}.`
  );

  // Resolution normalization/export only — no local text or design element is
  // introduced.
  //
  // Exactly ONE resample. The previous path went native -> 3840x2160 -> 2560,
  // and the agent had usually already stretched the tool's raster to ~1672x941
  // before that. Three resamples of a 1536px-wide source is why the centre
  // crop looked soft: each pass throws away edge acuity that the next cannot
  // put back. Upscaling straight to the delivery size and sharpening once,
  // scaled to how far we actually had to stretch, keeps every bit of the
  // detail the image tool gave us.
  //
  // `fit: cover` also performs the delivery crop for the platforms whose
  // canvas is not 16:9 (Facebook 2.63:1, X 3:1): the centred band of the
  // generated raster is kept and the bleed above and below it is discarded in
  // the same single resample. Crop + resize only — no design pixel is added.
  const upscale = spec.canvas.width / Math.max(1, generated.sourceWidth);
  let pipeline = sharp(generated.image).rotate().resize(spec.canvas.width, spec.canvas.height, {
    fit: 'cover',
    position: 'centre',
    kernel: sharp.kernel.lanczos3,
  });
  if (upscale > 1.05) {
    // Unsharp radius has to grow with the stretch: at 1.7x the edges the model
    // drew one pixel wide are now nearly two, and a 0.5px radius misses them.
    const sigma = Math.min(1.3, 0.45 * upscale);
    pipeline = pipeline.sharpen({ sigma, m1: 0.4, m2: 1.15 });
    warnings.push(
      `ai(full): the image tool returned ${generated.sourceWidth}x${generated.sourceHeight}, ` +
        `so the canvas is a ${upscale.toFixed(2)}x enlargement — the mobile crop carries about ` +
        `${Math.round(generated.sourceWidth * (spec.crops.mobile.width / spec.canvas.width))}px of real detail. ` +
        `${spec.id === 'youtube' ? 'Use mode: layered for 1:1 typography.' : 'Keep type heavy so it survives the enlargement.'}`
    );
  }
  const image = await pipeline.png({ compressionLevel: 9, palette: false }).toBuffer();
  // A flat finished raster has no semantic layer map, so pixel contrast alone
  // cannot tell permitted background/subject artwork from forbidden text.
  // Studio performs the real check by visually judging the exact mobile crop.
  const safeZone = {
    ok: true,
    note:
      'complete-raster mode: pixel bounds cannot distinguish artwork from text; ' +
      'the exact mobile crop must pass Studio visual QA',
  };
  return finalize(banner, spec, outDir, image, safeZone, warnings);
}

/**
 * `ai.mode: layered` — GPT artwork + GPT typography, placed by arithmetic.
 *
 * Nothing is typeset locally here either; the only local step is fitting the
 * model's own typographic lockup into the content-safe rectangle, which makes
 * the mobile crop both sharp and exact.
 */
async function buildLayeredBanner(
  banner: Banner,
  spec: PlatformSpec,
  outDir: string,
  palette: Palette,
  warnings: string[]
): Promise<BuildResult> {
  const generated = await generateLayeredBanner({ banner, palette });
  if (!generated) {
    throw new Error(
      'GPT did not return both banner layers. Layered mode does not fall back to ' +
        'local templates because that would violate the all-GPT requirement.'
    );
  }
  warnings.push(...generated.warnings);
  warnings.push(
    `ai(layered): artwork and typography generated through ${generated.imageModel}; ` +
      `orchestrator ${generated.agentModel}.`
  );

  // Placement is arithmetic, so the safe-zone answer is measured, not inferred
  // from contrast heuristics that cannot separate type from artwork.
  const box = generated.lockupBox;
  const inside =
    box.x >= CONTENT_BOX.x &&
    box.y >= CONTENT_BOX.y &&
    box.x + box.width <= CONTENT_BOX.x + CONTENT_BOX.width &&
    box.y + box.height <= CONTENT_BOX.y + CONTENT_BOX.height;
  const enlargement = box.width / Math.max(1, generated.lockupSource.width);
  warnings.push(
    `ai(layered): typography delivered at ${enlargement.toFixed(2)}x its native size ` +
      `(${generated.lockupSource.width}px of ink across a ${box.width}px box).`
  );

  return finalize(
    banner,
    spec,
    outDir,
    generated.image,
    inside
      ? {
          ok: true,
          note:
            `typography measured at ${box.width}x${box.height} at (${box.x}, ${box.y}) — ` +
            `inside the ${CONTENT_BOX.width}x${CONTENT_BOX.height} content-safe box`,
        }
      : {
          ok: false,
          note: `typography at (${box.x}, ${box.y}) ${box.width}x${box.height} escaped the content-safe box`,
        },
    warnings
  );
}

export async function buildBanner(
  banner: Banner,
  outDir: string
): Promise<BuildResult> {
  const warnings: string[] = [];
  const palette = resolvePalette(banner);
  const spec = resolvePlatform(banner.platform);

  // Full mode short-circuits the whole local design system. GPT Image 2 paints
  // every pixel, including the Japanese typography and uploaded references.
  if (banner.ai.backend !== 'none' && banner.ai.mode === 'full') {
    return buildFullBanner(banner, spec, outDir, palette, warnings);
  }

  // Everything below this line renders through the local 2560x1440 Chromium
  // document: the templates, the CSS geometry and the layered lockup placement
  // are all built on YouTube's canvas. Rendering another platform through them
  // would silently deliver a YouTube-shaped image cropped to the wrong box, so
  // it fails loudly instead.
  if (spec.id !== 'youtube') {
    throw new Error(
      `${spec.label} requires ai.mode: full. Modes layered/plate and ai.backend: none ` +
        `render through the local ${CANVAS.width}x${CANVAS.height} YouTube template canvas, ` +
        `which cannot produce a ${spec.canvas.width}x${spec.canvas.height} cover.`
    );
  }

  // Layered mode: still every pixel from GPT Image 2, but artwork and
  // typography are generated separately so the type is delivered at ~1:1
  // instead of being enlarged with the rest of the raster.
  if (banner.ai.backend !== 'none' && banner.ai.mode === 'layered') {
    return buildLayeredBanner(banner, spec, outDir, palette, warnings);
  }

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

  // Plate mode: GPT paints scenery only. A failure remains non-fatal — the
  // local CSS mesh is a complete deterministic background on its own.
  let plateUri: string | null = null;
  if (banner.ai.backend !== 'none' && banner.ai.mode === 'plate') {
    const subjectAsset = pickAsset(assets, ['person', 'product', 'object']);
    const backend = getBackend(banner.ai.backend, banner.ai.cache);
    // The full brief: template geometry, palette, the client's copy and the
    // subject's measured colours. An explicit `prompt:` rides along verbatim.
    const prompt = composeBackgroundPrompt({
      template: banner.template,
      paletteName:
        typeof banner.palette === 'string' ? banner.palette : undefined,
      palette,
      content: banner.content,
      subjectColors: subjectAsset?.colors,
      hasSubject: Boolean(subjectAsset),
      userPrompt: banner.ai.prompt,
    });
    const plate = await backend.generate({
      prompt,
      quality: banner.ai.quality,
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
  const backgroundPosition = bgAsset?.focalPoint
    ? `${bgAsset.focalPoint.x}% ${bgAsset.focalPoint.y}%`
    : 'center';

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
        background-size:cover;background-position:${backgroundPosition};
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

  const rendered = await rasterizeWithReport(html);

  return finalize(banner, spec, outDir, rendered.png, rendered.layout, warnings);
}
