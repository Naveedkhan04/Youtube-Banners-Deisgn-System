/**
 * Build pipeline: config -> assets -> palette -> plate -> render -> export.
 */

import path from 'node:path';
import { writeFile } from 'node:fs/promises';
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
import { fittedSizes, placementBoxes, resolveComposition } from './core/copyfit.js';
import { randomUUID } from 'node:crypto';
import {
  checkCropBoundaryInk,
  measureCropTypeSizes,
  exportBanner,
  writeQaOverlay,
  writeCrops,
  type ExportResult,
} from './export/output.js';
import {
  deliverFullRasterCanvas,
  normalizeFullRasterTo4k,
} from './export/normalize.js';

export interface BuildResult {
  name: string;
  platform: PlatformSpec;
  export: ExportResult;
  qaOverlay?: string;
  crops?: string[];
  /** Lossless 3840x2160 resolution master for full mode. */
  master4k?: string;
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
  warnings: string[],
  master4k?: Buffer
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

  let master4kPath: string | undefined;
  if (master4k) {
    master4kPath = path.join(outDir, `${banner.name}.master-4k.png`);
    await writeFile(master4kPath, master4k);
  }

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
    master4k: master4kPath,
    safeZone,
    warnings,
  };
}

/**
 * Normalize the complete model raster through the contractual lossless 4K
 * stage, then crop/downscale it to the platform canvas. Resolution and encoding
 * only: no text, template, sharpening or other visible design operation.
 */
async function deliverCanvas(
  generated: Awaited<ReturnType<typeof generateFullBanner>>,
  spec: PlatformSpec,
  warnings: string[]
): Promise<Buffer> {
  if (generated.sourceWidth !== 3840 || generated.sourceHeight !== 2160) {
    warnings.push(
      `ai(full): the image tool returned ${generated.sourceWidth}x${generated.sourceHeight}; ` +
        'it is being resolution-normalized through a lossless 3840x2160 PNG before delivery. ' +
        'This is normalized 4K, not native 4K, and it cannot create source detail the model did not return.'
    );
  }
  return deliverFullRasterCanvas(generated.image, spec);
}

/** `ai.mode: full` — GPT Image 2 supplies one complete finished raster. */
async function buildFullBanner(
  banner: Banner,
  spec: PlatformSpec,
  outDir: string,
  palette: Palette,
  warnings: string[]
): Promise<BuildResult> {
  /* Say up front when the locked copy cannot fit the landing box at the floor.
     The brief carries the same number, but a warning in the build log is what a
     CLI operator actually reads — and the answer is to join or cut rows before
     spending a generation, never to let the type shrink. */
  /* `random` is decided ONCE per build and logged with its seed, so the
     attempts share one wireframe and the take is reproducible. */
  const seed = banner.ai.seed ?? randomUUID();
  const composition = resolveComposition(banner.ai.composition, seed);
  if (banner.ai.composition === 'random') {
    warnings.push(`composition: random → ${composition} (seed ${seed}; pin ai.seed to reproduce)`);
  }
  const fit = fittedSizes(spec, banner.content as unknown as Record<string, unknown>, composition);
  if (fit.overBudget) {
    warnings.push(
      `copy: at the legibility floor this contract stacks about ${fit.overBudgetPct}% taller than the landing text box — expect the model to shrink type or spill the band; set two small rows on one baseline or cut a row.`
    );
  }
  /* Generate, MEASURE, regenerate.
     The image model is stochastic about placement: the same brief produced a
     compliant Facebook cover on one run and a clipped one on the next. No
     amount of prompt wording removes that variance — six Facebook runs and five
     YouTube runs say so. What does remove it is refusing to accept a clipped
     raster: measure the delivered canvas against the phone crop, and if
     designed ink lies on the cut line, spend another generation with the
     measurement itself fed back as the correction.
     This adds no design pixel and no local text; it only decides which
     generated raster is worth keeping. */
  /* How many rasters we are willing to spend to get one that is not clipped.
     Deliberately NOT `ai.repair`: that field is the image agent's own in-job
     correction budget and the schema caps it at 3, so borrowing it silently
     capped this loop at 4 and made "spend whatever it takes" unavailable.
     Placement is stochastic — the same Facebook brief produced a clean cover on
     one run and a clipped one on the next — so the honest knob is "how many
     tries", and it belongs to the operator, not to the config. */
  const configuredAttempts = Number(process.env.YBDS_SAFE_ZONE_ATTEMPTS);
  const attempts =
    Number.isFinite(configuredAttempts) && configuredAttempts >= 1
      ? Math.floor(configuredAttempts)
      : Math.max(2, banner.ai.repair) + 1;
  let generated!: Awaited<ReturnType<typeof generateFullBanner>>;
  let image!: Buffer;
  let safeZone!: Awaited<ReturnType<typeof checkCropBoundaryInk>>;
  let best: { image: Buffer; safeZone: typeof safeZone; generated: typeof generated; worst: number } | undefined;
  let correction = '';

  const resolutionFailure = (error: unknown): string | null => {
    const message = error instanceof Error ? error.message : String(error);
    return /Image model returned \d+x\d+, which delivers only a \d+x\d+ band/i.test(
      message
    )
      ? message
      : null;
  };

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const attemptBanner: Banner = correction
      ? {
          ...banner,
          ai: {
            ...banner.ai,
            /* A cached raster cannot answer a correction, and the job key
               hashes the brief, so the appended note forces a real new job. */
            cache: false,
            prompt: `${banner.ai.prompt ?? ''}\n\n${correction}`.trim(),
          },
        }
      : banner;
    try {
      generated = await generateFullBanner({ banner: attemptBanner, palette, composition });
    } catch (error) {
      const detail = resolutionFailure(error);
      if (!detail || attempt >= attempts) throw error;

      /* A square/portrait return is stochastic tool output, not a copy error.
         It is below the explicit recovery floor and therefore may not be
         stretched into a fake pass. Spend the next complete-raster attempt on
         a fresh native landscape generation and make the rejected dimensions
         part of the correction. */
      correction = [
        'PREVIOUS OUTPUT WAS REJECTED BEFORE DESIGN QA:',
        detail,
        `Generate a completely fresh native 16:9 LANDSCAPE raster. The output must be wider than it is tall and match the shape of the ${spec.canvas.width}x${spec.canvas.height} cover.`,
        'Do not return a square or portrait image. Do not crop, pad or upscale the rejected raster; invoke GPT Image 2 again for a new complete banner.',
        'Keep the same exact copy and the same art direction while obeying the text and subject boxes above.',
      ].join('\n');
      warnings.push(
        `ai(full): attempt ${attempt} of ${attempts} returned an unusable raster shape; regenerating a fresh native 16:9 complete banner.`
      );
      continue;
    }
    image = await deliverCanvas(generated, spec, attempt === 1 ? warnings : []);
    safeZone = await checkCropBoundaryInk(image, spec);
    const worst = Math.max(0, ...safeZone.readings.map((r) => r.fraction));
    if (!best || worst < best.worst) best = { image, safeZone, generated, worst };
    if (safeZone.ok) {
      if (attempt > 1) {
        warnings.push(
          `ai(full): attempt ${attempt} of ${attempts} produced the first raster with nothing on the phone-crop boundary.`
        );
      }
      break;
    }
    if (attempt < attempts) {
      const boxes = placementBoxes(spec, composition);
      const failed = safeZone.readings
        .filter((r) => r.fraction >= 0.035)
        .map((r) => `${r.edge} ${(r.fraction * 100).toFixed(1)}%`)
        .join(', ');
      correction = [
        `【前回の生成の実測結果 — 必ず直すこと】`,
        `前回の画像では、スマートフォンの切り取り線の上に文字、CTA、人物、商品、または高コントラストの主役モチーフが乗っていました（${failed}）。実機ではその要素が欠けます。`,
        `文字組み全体のインクは、画像幅の${boxes.text.left}%から${boxes.text.right}%、画像高さの${boxes.text.top}%から${boxes.text.bottom}%の内側へ移動してください。`,
        boxes.subject
          ? `人物の頭全体、商品の全シルエット、主役モチーフの台座を含む全体は、画像幅の${boxes.subject.left}%から${boxes.subject.right}%、画像高さの${boxes.subject.top}%から${boxes.subject.bottom}%の内側へ縮小して移動してください。外側に置く場合は切り取り線から完全に離し、境界をまたがせないでください。`
          : '人物の頭全体、商品の全シルエット、主役モチーフは、予約された帯の完全に外側（切り取られる背景）に置き、帯の縁をまたがせないでください。この構図では帯の内側は文字組みだけです。',
        `契約済みの文字列は一字も変更・削除せず、指定済みの文字サイズを保ったまま、行間と配置を詰めて文字組み全体を枠の内側に収めてください。`,
      ].join('\n');
      warnings.push(
        `ai(full): attempt ${attempt} of ${attempts} was clipped (${failed}); regenerating with the measurement fed back.`
      );
    }
  }

  if (!safeZone.ok && best && best.worst < Math.max(0, ...safeZone.readings.map((r) => r.fraction))) {
    /* Every attempt failed; keep the least-bad one rather than the last one. */
    ({ image, safeZone, generated } = best);
  }
  warnings.push(...generated.warnings.filter((w) => !warnings.includes(w)));
  warnings.push(
    `ai(full): every visible pixel was generated together in one complete raster through ${generated.imageModel}; ` +
      `orchestrator ${generated.agentModel}.`
  );

  // Resolution normalization/export only — no local text or design element is
  // introduced. The complete source is normalized to the lossless 3840x2160
  // intermediate required by the product contract. The platform delivery crop
  // and downscale then happen together from that canonical frame.

  /* Type size is judged on the crop a phone actually shows. The boundary gate
     says nothing about it — a cover can clear every edge by drawing its
     small ranks at half the floor — so the delivered lines are measured and
     reported here. A note, not a gate: see measureCropTypeSizes. */
  const typeSizes = await measureCropTypeSizes(image, spec);
  warnings.push(`type: ${typeSizes.note}`);

  const master4k = await normalizeFullRasterTo4k(generated.image);
  return finalize(banner, spec, outDir, image, safeZone, warnings, master4k);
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
