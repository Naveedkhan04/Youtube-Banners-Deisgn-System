/**
 * Complete one-pass banner generation through headless Codex and GPT Image 2.
 *
 * GPT Image 2 paints every visible pixel in one raster: background, subjects,
 * products, design elements and Japanese typography. Local code only validates,
 * resizes and exports that finished raster. It never typesets or composites it.
 */

import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { artDirectionRules } from './artdirection.js';
import { resolveCodex } from './backend.js';
import { JAPANESE_CASTING_RULE } from './casting.js';
import {
  type Composition,
  resolveComposition,
  copyBudget,
  copyBudgetRule,
  placementBoxes,
  placementRule,
} from '../core/copyfit.js';
import {
  GENERATION_FRAME,
  deliveryBandFor,
  minDeliveryBand,
  planGenerationFrame,
  resolvePlatform,
  type FramePlan,
  type PlatformSpec,
} from '../core/platforms.js';
import type { Palette } from '../core/tokens.js';
import type { Banner } from '../config/schema.js';

const JOB_ROOT = path.resolve(process.cwd(), '.cache', 'full-raster');
const OUTPUT_FILE = 'banner.png';
const JOB_TIMEOUT_MS = 15 * 60_000;
// How long to keep a job alive after its newest raster lands, so the agent can
// still run its own inspect/correct round. A 12-second window killed the agent
// immediately after its first raster and made the mandatory view/correct step
// impossible. Ninety seconds is bounded but long enough for one real visual
// inspection and complete-raster correction.
const IMAGE_READY_GRACE_MS = 90_000;
// Every platform is composed inside one landscape 16:9 frame, because that is
// what the built-in image tool returns whatever we ask for. Non-16:9 platforms
// take a centred band of it and the rest is cropped away at delivery.
const SOURCE_WIDTH = GENERATION_FRAME.width;
const SOURCE_HEIGHT = GENERATION_FRAME.height;
// The no-API built-in image tool currently returns a fixed ~1672x941 raster
// for some landscape jobs even when the prompt requests 4K. Keep a genuine HD
// floor, then let the export path perform resolution-only normalization. This
// never permits a local text, template or compositing fallback.
// image_gen accepts five inputs. One is permanently reserved for the safe guide.
const MAX_USER_REFERENCES = 4;
/** Bump whenever system placement/type rules change so rejected old rasters are
 * never reused under a newer contract. */
const FULL_PROMPT_REVISION = 'single-complete-gpt-image-2-v21-composition-modes';

export interface FullBannerInput {
  banner: Banner;
  palette: Palette;
  /**
   * The composition already resolved for this build (`random` picked once
   * per build, not per attempt). Omitted by callers that only preview.
   */
  composition?: Composition;
}

export interface FullBannerResult {
  /** The composition the raster was generated in. */
  composition: Composition;
  image: Buffer;
  cached: boolean;
  imageModel: 'gpt-image-2';
  agentModel: string;
  sourceWidth: number;
  sourceHeight: number;
  warnings: string[];
}

function copyContract(content: Banner['content']): string[] {
  const lines: string[] = [];
  const add = (field: string, value?: string) => {
    if (value?.trim()) lines.push(`${field} = ${JSON.stringify(value.trim())}`);
  };
  add('eyebrow', content.eyebrow);
  add('headline', content.headline);
  add('subheadline', content.subheadline);
  add('cta', content.cta);
  add('role', content.role);
  add('secondaryChip', content.secondaryChip);
  content.meta?.forEach((value, index) => add(`meta[${index}]`, value));
  content.chips?.forEach((value, index) => add(`chip[${index}]`, value));
  content.stats?.forEach((item, index) => {
    add(`stat[${index}].value`, item.value);
    add(`stat[${index}].unit`, item.unit);
    add(`stat[${index}].caption`, item.caption);
  });
  content.timeline?.forEach((value, index) => add(`timeline[${index}]`, value));
  if (content.mission) {
    add('mission.main', content.mission.main);
    add('mission.highlight', content.mission.highlight);
    add('mission.sub', content.mission.sub);
  }
  return lines;
}

/**
 * Reference-only diagram, one per platform. It is never composited into the
 * finished banner.
 *
 * Three zones, and the model is told to treat them as a mask, not as art:
 *   dark red  — outside the delivery frame; cropped away entirely
 *   deep red  — inside delivery, outside the safe box; artwork only
 *   thin line — the phone's own edge (mobile-safe); an outline, never a target
 *   pale      — the landing TEXT box every glyph must fit inside
 *   lavender  — the landing SUBJECT box for the whole head / product
 *   orange    — platform UI painted on top of the cover, keep visually empty
 *
 * v7: the safe box used to be a filled green rectangle and the text box a
 * dashed outline inside it. Three live samples on 2026-08-29 landed their
 * lockup's left edge at 17.5-19% of width — the green box's edge (19.8%)
 * minus noise — not at the numeric landing box (25%). The model aligns to
 * the most salient rectangle in the picture; the numbers lose. So the only
 * filled, high-contrast shapes are now the two landing boxes.
 */
async function ensureSafeGuide(
  spec: PlatformSpec,
  plan: FramePlan,
  composition: Composition = 'side'
): Promise<string> {
  const file = path.join(JOB_ROOT, `_safe-guide-${spec.id}-${composition}-v8.png`);
  if (existsSync(file)) return file;
  await mkdir(JOB_ROOT, { recursive: true });
  const safe = plan.textSafe;
  const boxes = placementBoxes(spec, composition);
  const target = boxes.stage;
  const inner = {
    x: Math.round((target.left / 100) * SOURCE_WIDTH),
    y: Math.round((target.top / 100) * SOURCE_HEIGHT),
    width: Math.round(((target.right - target.left) / 100) * SOURCE_WIDTH),
    height: Math.round(((target.bottom - target.top) / 100) * SOURCE_HEIGHT),
  };
  const textZone = {
    x: Math.round((boxes.text.left / 100) * SOURCE_WIDTH),
    y: Math.round((boxes.text.top / 100) * SOURCE_HEIGHT),
    width: Math.round(((boxes.text.right - boxes.text.left) / 100) * SOURCE_WIDTH),
    height: Math.round(((boxes.text.bottom - boxes.text.top) / 100) * SOURCE_HEIGHT),
  };
  const heroZone = boxes.subject
    ? {
        x: Math.round((boxes.subject.left / 100) * SOURCE_WIDTH),
        y: Math.round((boxes.subject.top / 100) * SOURCE_HEIGHT),
        width: Math.round(((boxes.subject.right - boxes.subject.left) / 100) * SOURCE_WIDTH),
        height: Math.round(((boxes.subject.bottom - boxes.subject.top) / 100) * SOURCE_HEIGHT),
      }
    : undefined;
  const heroShapes = heroZone
    ? `<rect x="${heroZone.x}" y="${heroZone.y}" width="${heroZone.width}" height="${heroZone.height}" rx="14" fill="none" stroke="#8B32FF" stroke-width="14" stroke-dasharray="26 18"/>` +
      `<ellipse cx="${heroZone.x + heroZone.width / 2}" cy="${heroZone.y + heroZone.height / 2}" rx="${Math.max(20, heroZone.width * 0.31)}" ry="${Math.max(20, heroZone.height * 0.34)}" fill="#E4D4FF" stroke="#8B32FF" stroke-width="16"/>`
    : '';
  const rightZone = boxes.textRight
    ? {
        x: Math.round((boxes.textRight.left / 100) * SOURCE_WIDTH),
        y: Math.round((boxes.textRight.top / 100) * SOURCE_HEIGHT),
        width: Math.round(((boxes.textRight.right - boxes.textRight.left) / 100) * SOURCE_WIDTH),
        height: Math.round(((boxes.textRight.bottom - boxes.textRight.top) / 100) * SOURCE_HEIGHT),
      }
    : undefined;
  const rightColumn = rightZone
    ? [
        `<rect x="${rightZone.x}" y="${rightZone.y}" width="${rightZone.width}" height="${rightZone.height}" rx="20" fill="#F7FFE8" stroke="#102D18" stroke-width="18"/>`,
        `<rect x="${rightZone.x + 44}" y="${Math.round(rightZone.y + rightZone.height * 0.2)}" width="${Math.round(rightZone.width * 0.8)}" height="${Math.round(rightZone.height * 0.17)}" rx="18" fill="#102D18"/>`,
        `<rect x="${rightZone.x + 44}" y="${Math.round(rightZone.y + rightZone.height * 0.48)}" width="${Math.round(rightZone.width * 0.7)}" height="${Math.round(rightZone.height * 0.07)}" rx="15" fill="#2458FF"/>`,
        `<rect x="${rightZone.x + 44}" y="${Math.round(rightZone.y + rightZone.height * 0.66)}" width="${Math.round(rightZone.width * 0.5)}" height="${Math.round(rightZone.height * 0.1)}" rx="15" fill="#2458FF"/>`,
      ].join('')
    : '';
  const keepClear = plan.keepClear
    .map(
      (item) =>
        `<rect x="${item.rect.x}" y="${item.rect.y}" width="${item.rect.width}" ` +
        `height="${item.rect.height}" rx="18" fill="#FF7A00"/>`
    )
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SOURCE_WIDTH}" height="${SOURCE_HEIGHT}" viewBox="0 0 ${SOURCE_WIDTH} ${SOURCE_HEIGHT}">
    <rect width="${SOURCE_WIDTH}" height="${SOURCE_HEIGHT}" fill="#2B0308"/>
    <rect x="${plan.delivery.x}" y="${plan.delivery.y}" width="${plan.delivery.width}" height="${plan.delivery.height}" fill="#7A101D"/>
    <rect x="${safe.x}" y="${safe.y}" width="${safe.width}" height="${safe.height}" rx="28" fill="none" stroke="#A33A47" stroke-width="6"/>
    <rect x="${textZone.x}" y="${textZone.y}" width="${textZone.width}" height="${textZone.height}" rx="20" fill="#F7FFE8" stroke="#102D18" stroke-width="18"/>
    <rect x="${textZone.x + 44}" y="${Math.round(textZone.y + textZone.height * 0.12)}" width="${Math.round(textZone.width * 0.42)}" height="${Math.round(textZone.height * 0.08)}" rx="17" fill="#2458FF"/>
    <rect x="${textZone.x + 44}" y="${Math.round(textZone.y + textZone.height * 0.27)}" width="${Math.round(textZone.width * 0.82)}" height="${Math.round(textZone.height * 0.17)}" rx="18" fill="#102D18"/>
    <rect x="${textZone.x + 44}" y="${Math.round(textZone.y + textZone.height * 0.52)}" width="${Math.round(textZone.width * 0.72)}" height="${Math.round(textZone.height * 0.07)}" rx="15" fill="#2458FF"/>
    <rect x="${textZone.x + 44}" y="${Math.round(textZone.y + textZone.height * 0.68)}" width="${Math.round(textZone.width * 0.34)}" height="${Math.round(textZone.height * 0.12)}" rx="24" fill="#102D18"/>
    ${rightColumn}
    ${heroShapes}
    ${keepClear}
    <text x="${SOURCE_WIDTH / 2}" y="180" text-anchor="middle" fill="#FFF" font-family="Arial" font-size="104" font-weight="700">REFERENCE MASK — DO NOT COPY</text>
    <text x="${SOURCE_WIDTH / 2}" y="${SOURCE_HEIGHT - 120}" text-anchor="middle" fill="#FFF" font-family="Arial" font-size="52" font-weight="700">PALE BOX = EVERY CHARACTER · LAVENDER BOX = WHOLE HEAD OR PRODUCT · EVERYTHING ELSE = BACKGROUND ONLY</text>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(file);
  return file;
}

function assetBrief(banner: Banner): string[] {
  const references = banner.assets.slice(0, MAX_USER_REFERENCES);
  return [
    'Image 1 is a layout constraint diagram only. Never reproduce its colours, labels, border, measurements or flat shapes in the artwork.',
    'Its PALE rectangle is the mandatory boundary for every displayed character — the left edge of the lockup sits inside that rectangle, not at the thin outline around it. Its LAVENDER rectangle is the boundary for the complete hero head/product/object silhouette. The thin outline around both is the phone edge: never align anything to it. The rest of the final image must be a natural premium design.',
    ...(references.length === 0
      ? ['No user reference images are attached.']
      : ['User references follow the layout diagram:']),
    ...references.map((asset, index) => {
      const rule =
        asset.role === 'person'
          ? 'Preserve identity, face, skin tone and recognisable features.'
          : asset.role === 'logo'
            ? 'Preserve the logo form and spelling exactly.'
            : asset.role === 'background'
              ? 'Use it as a visual reference and integrate its design language.'
              : 'Preserve the product/object identity, silhouette and key details.';
      return `Image ${index + 2}: role=${asset.role}. ${rule}`;
    }),
  ];
}

function qualityDirection(quality: Banner['ai']['quality']): string {
  if (quality === 'low') return 'Use polished draft quality.';
  if (quality === 'medium') return 'Use premium production quality.';
  return 'Use the highest final-delivery quality: 4K detail, crisp glyph edges, refined materials, natural texture, controlled light, deep tonal separation and no compression, pixelation, blur, cheap glow, generic stock styling or template look. Push material realism as far as the medium allows: true glass/liquid refraction and caustics, accurate specular highlights, fine surface micro-texture (fabric weave, brushed metal, skin pores, dust/petal detail), physically coherent shadows and reflections, and a photographic depth of field — this should look like a shot from a real luxury ad campaign shoot, not an illustration or render.';
}

/**
 * What the phone crop discards, stated as a share of the delivered cover.
 *
 * Every number comes from `spec.crops.mobile` against `spec.canvas`, so it
 * follows the spec rather than repeating it. The first Facebook run put all
 * four lines of copy — and the CTA — left of the safe box, because the brief
 * described the frame-to-cover crop in detail and left the cover-to-phone crop
 * implicit in a pair of absolute pixel coordinates. Facebook loses 16% of its
 * width off each side on a phone; YouTube loses 20% of width AND 35% of height;
 * neither is obvious from the aspect ratio.
 */
function mobileCropRule(spec: PlatformSpec): string[] {
  const mobile = spec.crops.mobile;
  const sidePct = Math.round(
    ((spec.canvas.width - mobile.width) / 2 / spec.canvas.width) * 100
  );
  const edgePct = Math.round(
    ((spec.canvas.height - mobile.height) / 2 / spec.canvas.height) * 100
  );
  const lost: string[] = [];
  if (sidePct >= 2) {
    lost.push(
      `the outer ${sidePct}% of the WIDTH on the left and the outer ${sidePct}% on the right`
    );
  }
  if (edgePct >= 2) {
    lost.push(`the top ${edgePct}% and the bottom ${edgePct}% of the HEIGHT`);
  }
  if (!lost.length) return [];
  return [
    `SECOND CROP — THE PHONE THROWS AWAY MORE THAN THE FRAME CROP DOES: on mobile, ${spec.label} shows only the centred ${mobile.width}x${mobile.height} of the ${spec.canvas.width}x${spec.canvas.height} cover. It discards ${lost.join(', and ')}.`,
    sidePct >= 2
      ? 'So "compose for the wide band" does NOT mean "use the full width". A headline, eyebrow, support line or CTA that starts near the left or right edge of the cover is simply cut off on every phone.'
      : 'The cover is therefore shorter on a phone than it looks here. A line of copy, a CTA or the top of a head sitting near the upper or lower edge of the cover is simply cut off there.',
    'Keep the ENTIRE lockup inside the green/pale rectangles of Image 1, which already mark exactly what survives this second crop, and leave the outer margins for background and full-bleed atmosphere only.',
  ];
}

/**
 * The safe box restated as reserved MARGIN STRIPS, which is the form an image
 * model can actually act on.
 *
 * Live Facebook runs anchored the whole lockup against the left edge of the
 * cover and lost the first character of every line on mobile, despite the brief
 * naming the safe rectangle in pixels, in percentages, and as a coloured box in
 * the reference mask. Absolute rectangles are simply not something these models
 * place type against reliably.
 *
 * What they do respect is a symmetric keep-out band measured from the edges.
 * Every platform's safe box is exactly centred — verified for all four in
 * `src/core/platforms.ts` — so "an N% strip down each edge is background only"
 * is not an approximation of the safe box, it IS the safe box, expressed from
 * the outside in. It also survives whatever aspect and pixel size the tool
 * returns, because it is stated as a fraction of the raster's own dimensions.
 *
 * Unlike a "centre the lockup" rule, this leaves the one-third/two-thirds and
 * split-around-the-subject layouts intact: copy may still sit off-centre, it
 * just may not enter either strip.
 *
 * Applies to all four platforms. It used to exclude YouTube, on the grounds
 * that YouTube's hand-tuned brief had never shown the failure — but a rule that
 * covers three of four surfaces is a rule the next reader gets wrong, and on
 * YouTube it resolves to exactly its own safe box (20% side, 35% top/bottom).
 */
function marginStripRule(spec: PlatformSpec): string[] {
  const sidePct = Math.round((spec.textSafe.x / spec.canvas.width) * 100);
  const topPct = Math.round((spec.textSafe.y / spec.canvas.height) * 100);
  const lines = [
    'RESERVED MARGIN STRIPS — THE SINGLE EASIEST WAY TO GET THIS RIGHT: measure in from the edges of the delivered cover, not from a remembered rectangle.',
    `A strip ${sidePct}% of the total WIDTH down the LEFT edge, and an identical ${sidePct}% strip down the RIGHT edge, are background only. No glyph, punctuation mark, CTA pill, logo or face may enter either strip — not one stroke, not one shadow.`,
  ];
  if (topPct >= 3) {
    lines.push(
      `The same applies to a strip ${topPct}% of the total HEIGHT along the TOP edge and ${topPct}% along the BOTTOM edge.`
    );
  }
  lines.push(
    'The strips are symmetric by construction. Copy may sit off-centre within what remains, but its complete ink box must stay clear of both strips.',
    "A left-anchored lockup that begins at the cover's left edge is the exact failure this rule exists to prevent, and it is the most common way this brief is failed."
  );
  return lines;
}

/**
 * The lines that only exist because a platform crops the 16:9 frame down to a
 * narrower delivery band, or paints its own UI over part of the cover.
 * YouTube produces neither, so it gets the same prompt it always had.
 */
function platformFrameRules(spec: PlatformSpec, plan: FramePlan): string[] {
  const lines: string[] = [];
  if (plan.cropsFrame) {
    const d = plan.delivery;
    const keptPct = Math.round((d.height / plan.frame.height) * 100);
    lines.push(
      `DELIVERY FRAME — THE IMAGE IS NOT ${spec.canvas.width}x${spec.canvas.height}-SHAPED, SO PART OF WHAT YOU PAINT IS THROWN AWAY:`,
      `You are painting a ${SOURCE_WIDTH}x${SOURCE_HEIGHT} landscape frame, but ${spec.label} delivers ${spec.canvas.width}x${spec.canvas.height}. Only the centred band x=${d.x}, y=${d.y}, width=${d.width}, height=${d.height} — about ${keptPct}% of the frame height — becomes the delivered cover.`,
      'Everything above and below that band is discarded before anyone sees it. Treat it as full-bleed spill: continue the scene there so the crop never reveals an edge, but never put a glyph, a face, a logo or the hero subject in it.',
      `Compose as if the picture were ${spec.canvas.width}x${spec.canvas.height}. The delivered aspect ratio is ${(spec.canvas.width / spec.canvas.height).toFixed(2)}:1 — much wider than the frame you are drawing in — so the composition must read as a wide horizontal band, not as a normal landscape photograph.`,
      ''
    );
  }
  {
    /* Every platform gets the phone-crop rule, YouTube included: its brief
       argues the vertical band at length but never states the 20% of WIDTH the
       phone throws away on each side as a crop, and that is the same
       left-anchored failure the other platforms kept producing. */
    const rule = mobileCropRule(spec);
    if (rule.length) lines.push(...rule, '');
  }
  if (plan.keepClear.length > 0) {
    lines.push(
      `PLATFORM UI IS DRAWN ON TOP OF THIS COVER — THESE AREAS ARE NOT YOURS:`,
      ...plan.keepClear.map(
        (item) => {
          /* Absolute frame pixels alone did not hold: a CTA landed squarely
             under the Facebook profile photo. Percentages of the frame are the
             form these models act on, so give both. */
          const left = Math.round((item.rect.x / SOURCE_WIDTH) * 100);
          const right = Math.round(((item.rect.x + item.rect.width) / SOURCE_WIDTH) * 100);
          const top = Math.round((item.rect.y / SOURCE_HEIGHT) * 100);
          const bottom = Math.round(((item.rect.y + item.rect.height) / SOURCE_HEIGHT) * 100);
          return `The ${item.name} sits at x=${item.rect.x}, y=${item.rect.y}, width=${item.rect.width}, height=${item.rect.height} in the ${SOURCE_WIDTH}x${SOURCE_HEIGHT} frame — that is from ${left}% to ${right}% of frame width and ${top}% to ${bottom}% of frame height, the orange block in Image 1 — ${item.note}.`;
        }
      ),
      'Keep those rectangles as quiet, uncluttered background: no text, no face, no product, no busy detail, no focal point. Something important placed there is not cropped, it is covered by the app, which looks like a mistake rather than a crop.',
      'THAT MEANS THE WHOLE PERSON, NOT JUST THEIR FACE: a hand, a gesturing arm, a shoulder, a sleeve or a strand of hair reaching into one of those rectangles is the same failure as a headline there. It also means no light: no lamp, flare, rim light, bright highlight, glowing line, particle cluster or high-contrast graphic motif may sit in them, because the app paints an opaque avatar over the area and any energy underneath is simply deleted, leaving a bright edge that stops dead.',
      'Compose those rectangles as the quietest, most evenly toned part of the whole cover — deep, calm, uninterrupted background at low contrast — and place the subject and the lockup clear of them from the start rather than trimming them away afterwards.',
      ''
    );
  }
  return lines;
}

/**
 * The concrete mode this input generates in. A preview (no build-level
 * resolution) resolves `random` from the seed or the banner name so `ybds
 * prompt` is stable; a build passes the mode it resolved once.
 */
function resolvedComposition(input: FullBannerInput): Composition {
  return (
    input.composition ??
    resolveComposition(input.banner.ai.composition, input.banner.ai.seed ?? input.banner.name)
  );
}

function generationPrompt(
  input: FullBannerInput,
  outputPath: string,
  spec: PlatformSpec,
  plan: FramePlan
): string {
  const composition = resolvedComposition(input);
  /* Everything downstream — placement, budget, Phase 2 — reads the CONCRETE
     mode, never the setting, so `random` is invisible past this point. */
  const banner: Banner = { ...input.banner, ai: { ...input.banner.ai, composition } };
  const { palette } = input;
  const copy = copyContract(banner.content);
  const safe = plan.textSafe;
  const content = plan.contentBox;
  /* The safe band as a share of frame height. Percentages travel better than
     raw pixels in an image prompt: the model reliably reasons about "the middle
     third" but routinely ignores an absolute y range and falls back to the
     photographic habit of anchoring a hero subject near the bottom edge. */
  const bandTopPct = plan.bandTopPct;
  const bandBottomPct = plan.bandBottomPct;
  const bandHeightPct = bandBottomPct - bandTopPct;
  const landingBoxes = placementBoxes(spec, composition);
  /* `centre` has no subject box; the stage height then bounds any hero that
     the brief still describes (it is told to keep it outside the band). */
  const subjectBox = landingBoxes.subject ?? landingBoxes.stage;
  const subjectMaxHeightPct =
    Math.round((subjectBox.bottom - subjectBox.top) * 10) / 10;
  const minTextPx = plan.minTextPx;
  /* Whether the contract carries rows beyond eyebrow/headline/support/CTA.
     Studio trims these before the copy becomes contractual; a hand-written CLI
     config may still hold them, and by then the strings are verbatim and may
     not be dropped — so the brief changes its advice rather than contradicting
     the copy it is about to quote. */
  const contractHasExtraRows = Boolean(
    banner.content.chips?.length ||
      banner.content.stats?.length ||
      banner.content.timeline?.length ||
      banner.content.meta?.length ||
      banner.content.mission ||
      banner.content.role ||
      banner.content.secondaryChip
  );
  /* The lockup lives inside the safe box with a margin on every side. The
     insets below are chosen so YouTube still resolves to the values this
     branch tuned by hand (22-78% wide, 42-58% tall, CTA above 56%); the other
     platforms inherit the same proportions instead of a second set of magic
     numbers. */
  const lockupLeftPct = plan.bandLeftPct + 2;
  const lockupRightPct = plan.bandRightPct - 2;
  const lockupTopPct = bandTopPct + Math.round(bandHeightPct * 0.24);
  const lockupBottomPct = bandBottomPct - Math.round(bandHeightPct * 0.24);
  const ctaFloorPct = bandTopPct + Math.round(bandHeightPct * 0.7);
  /* Only the crops that actually narrow the canvas share the safe band —
     YouTube's `tv` crop IS the canvas, so naming it here would tell the model
     the whole frame is 635px tall. */
  const bandCrops = Object.entries(spec.crops)
    .filter(
      ([, r]) =>
        !(r.width === spec.canvas.width && r.height === spec.canvas.height)
    )
    .map(([name]) => name);
  /* Head placement needs its own numbers. The product rules below talk about a
     "hero subject" resting on a surface, which the model reads as an object; a
     person gets framed by portrait instinct instead — head in the upper third,
     chest at mid-canvas — and every crop then slices the forehead. These give
     the head an explicit target band centred on the canvas middle. */
  const headMaxHeightPct = Math.floor(bandHeightPct * 0.85);
  const headMaxPx = Math.round((SOURCE_HEIGHT * headMaxHeightPct) / 100);
  const headTopPx = Math.round(SOURCE_HEIGHT / 2 - headMaxPx / 2);
  const headBottomPx = Math.round(SOURCE_HEIGHT / 2 + headMaxPx / 2);

  return [
    'Use the $imagegen skill and its built-in image_gen tool.',
    `Generate ONE COMPLETE FINAL ${spec.label} in a SINGLE GPT Image 2 raster generation.`,
    'MODEL REQUIREMENT: use the current GPT Image 2 generation path, not an older GPT Image model, DALL-E, a draft renderer, a placeholder, or a locally supplied raster.',
    'GPT Image 2 itself must paint every visible pixel together: background, environment, lighting, product/person imagery, illustrations, graphic design elements, logos requested by the user, layout and all Japanese text.',
    'Do not generate separate artwork and typography layers. Do not composite layers. Do not use HTML, CSS, SVG, canvas, local fonts, local templates, an API, API key, SDK or curl.',
    'Do not run Codex with gpt-2.0 or gpt-image-2 as the agent model. You are the orchestration agent; invoke the built-in image tool.',
    '',
    'Use case: ads-marketing',
    `Asset type: premium finished ${spec.label}`,
    `IMAGE TOOL SETTINGS: request exactly ${SOURCE_WIDTH}x${SOURCE_HEIGHT} (4K UHD), quality=high, opaque PNG. Do not use auto, medium or low quality.`,
    'Return the image tool\'s largest native result without locally resizing it. If the built-in tool enforces a smaller landscape raster, preserve that native raster byte-for-byte for runtime validation and normalization.',
    /* Restored deliberately. Without this the tool reads a cover brief and
       returns the cover's own aspect — 1983x793 twice in a row for a YouTube
       job. On the three wide platforms that is harmless (the band still
       clears the floor), but YouTube's canvas is the largest of the four, so
       its 1600x900 floor is the strictest, and a 2.5:1 return is rejected
       outright with no image produced at all. */
    `MANDATORY OUTPUT SHAPE: ask the image tool for a 16:9 landscape raster — the same shape as the ${SOURCE_WIDTH}x${SOURCE_HEIGHT} frame and as Image 1. Do not request a wider or narrower shape.`,
    ...(plan.cropsFrame
      ? [
          `Do NOT request the delivered ${(spec.canvas.width / spec.canvas.height).toFixed(2)}:1 cover shape from the image tool. Paint the wide band INSIDE a 16:9 frame as described below; the runtime performs the crop to ${spec.canvas.width}x${spec.canvas.height} itself.`,
        ]
      : [
          `This platform delivers 16:9 itself, so the raster you return IS the cover. A raster wider than 16:9 spends its pixel budget on width this cover cannot use, drops below the delivery floor, and is rejected with no banner produced — that has already happened twice on this brief.`,
        ]),
    'RESOLUTION HANDLING — this materially affects the delivered quality:',
    'Save the image tool\'s own output byte-for-byte. Do NOT upscale, resize, crop, pad, re-encode or "improve" it with python, PIL, numpy, sharp, ffmpeg or any other local tool.',
    `The runtime owns the only permitted normalization path: your untouched native raster is converted to one lossless ${SOURCE_WIDTH}x${SOURCE_HEIGHT} Lanczos3 PNG intermediate, then cropped/downscaled to the platform delivery canvas. A raster you have already stretched arrives softer and cannot be recovered.`,
    qualityDirection('high'),
    '',
    `COMPOSITION MODE: ${composition.toUpperCase()}${input.banner.ai.composition === 'random' ? ' (chosen for this take)' : ''}.`,
    ...placementRule(spec, composition),
    'PRIMARY ART DIRECTION:',
    banner.ai.prompt?.trim() || 'Create an original, premium Japanese campaign visual with a single confident idea, disciplined composition, sophisticated lighting and generous negative space.',
    'Do not invent a person merely because the placement rules explain how to handle one. Unless the primary art direction explicitly requests people or a role=person reference is attached, use a text-led composition with product/environment/graphic imagery and NO PERSON.',
    '',
    ...JAPANESE_CASTING_RULE,
    '',
    ...assetBrief(banner),
    '',
    'PALETTE ANCHORS:',
    `Base ${palette.base}; surface ${palette.surface}; accent ${palette.accent}; secondary accent ${palette.accentAlt}; primary text ${palette.ink}; secondary text ${palette.inkMuted}.`,
    'Treat these as art-direction anchors, not a request for a flat gradient.',
    '',
    /* Phase 2. Deliberately placed here: after the operator's own brief and the
       palette (so a specific request still leads) and before every safe-zone,
       placement and copy-budget rule below (so Phase 1 geometry is always the
       later, overriding instruction). Do not move it further down. */
    ...artDirectionRules(spec, banner, undefined, composition),
    '',
    ...platformFrameRules(spec, plan),
    `ABSOLUTE ${spec.label.toUpperCase()} TEXT-SAFE RULE:`,
    ...marginStripRule(spec),
    `Full source is ${SOURCE_WIDTH}x${SOURCE_HEIGHT}. The ${spec.label} text-safe area is x=${safe.x}, y=${safe.y}, width=${safe.width}, height=${safe.height}.`,
    `The padded text box is x=${content.x}, y=${content.y}, width=${content.width}, height=${content.height}.`,
    'Every displayed glyph, punctuation mark, number, CTA, label, logo wordmark and its shadow/glow must be completely inside the inner pale rectangle in Image 1.',
    'THE WHOLE HEAD MUST STAY IN THE SAFE ZONE — NOT JUST THE FACIAL FEATURES: the ENTIRE head of any person must be completely inside the inner pale rectangle in Image 1. That means the full skull and hairline, both ears, the forehead, the whole jaw and chin, and the top of the hair — not merely the eyes, nose and mouth. It is NOT acceptable for the eyes/nose/mouth to be inside while the back of the head, an ear, the hair or the jaw is sliced by the rectangle edge. Leave a visible margin of empty space between the outermost edge of the hair/head and every side of that rectangle.',
    'NEVER STRADDLE THE SAFE-BOX BOUNDARY WITH A PERSON: a person is either (a) positioned entirely inside the inner pale rectangle with margin on all four sides, or (b) kept entirely outside it as croppable full-bleed background. A subject placed so that the rectangle edge cuts through their head, face or torso is the single most common failure of this brief and is an automatic fail. Do not park the subject against the left or right edge of the safe box.',
    'Scale the person down until the whole head fits with room to spare. A head rendered so large that it cannot fit inside the band is oversized — reduce it, pull the camera back, or move the subject further into the box. Never solve it by cropping the head.',
    `PERSON AND HEAD VERTICAL PLACEMENT — DECIDE THIS BEFORE YOU COMPOSE THE SHOT: normal portrait framing puts the head in the upper third of the frame. That is WRONG for this format and is the single most common failure of this brief. Every delivered crop keeps only the band from ${bandTopPct}% to ${bandBottomPct}% of canvas height, so a head framed in the upper third is sliced across the forehead in all of them.`,
    `Concrete requirement for a person: the top of the hair must sit BELOW y=${headTopPx}px and the chin must sit ABOVE y=${headBottomPx}px in the ${SOURCE_WIDTH}x${SOURCE_HEIGHT} source. The vertical CENTRE of the head — roughly the eye/nose line — must land between 47% and 53% of canvas height, i.e. at the true vertical middle of the canvas, never above it.`,
    `The whole head must be no taller than about ${headMaxHeightPct}% of canvas height (about ${headMaxPx}px in the source). A head taller than that means the subject is simply too close to camera: pull the camera back and scale the person down until the entire head fits inside the band with clear margin. Never crop the head to make it fit.`,
    'MOVE THE SUBJECT DOWN, NOT JUST IN: if you have composed a person whose head sits in the upper third with the shoulders around mid-canvas, that is the failure case — shift the ENTIRE person downward and make them smaller, so the HEAD occupies the centre band and the chest and shoulders fall below it. Shoulders, torso and clothing below the band are croppable and are supposed to be lost; the head is not. A portrait where the chest is centred and the head floats above the band must be recomposed.',
    'Self-check for people: mentally crop to the middle band alone. If the top of the hair, an ear, the forehead or the chin is missing in that crop, the person is too high or too large — recompose and regenerate the complete raster rather than shipping it.',
    `Keep the whole text lockup between ${lockupLeftPct}% and ${lockupRightPct}% of frame width and between ${lockupTopPct}% and ${lockupBottomPct}% of frame height.`,
    `The longest line must be no wider than ${Math.round(((safe.width / SOURCE_WIDTH) * 100) * 0.8)}% of the full frame. Reduce type size or use a natural Japanese line break when necessary.`,
    `The CTA bottom edge must stay above ${ctaFloorPct}% of frame height. Leave clear empty breathing room below it.`,
    'No text of any kind may appear outside this region. Outside it, paint visual atmosphere and non-text design only.',
    'The centre mobile crop must read as a complete standalone banner, not a fragment of the wide composition.',
    '',
    'BALANCE INSIDE THE SAFE BOX:',
    'Give the lockup even optical margins — the space above the first line and below the last should match, with visible breathing room on every side of its full ink box.',
    'Use one consistent vertical rhythm between blocks instead of arbitrary gaps, align every element to a small number of shared edges, and let the subject and the type share the width in a deliberate ratio rather than colliding or drifting apart.',
    'Use the safe box confidently while preserving its padded boundary: the lockup should feel intentional, never tiny, and never crammed against an edge.',
    'MARGIN DISCIPLINE, NO EDGE-TOUCHING: keep a clear, even buffer of empty breathing room between every element (face, product, text block, CTA) and the top, bottom, left and right edges of the inner pale rectangle. Nothing — not a glyph, not a shoulder, not a product edge — may touch or crowd the boundary of the safe box or the full canvas edge. A design that looks glued to one side is a fail.',
    'NEGATIVE SPACE MUST BE MANAGED, NOT LEFT OVER: use the required one-third/two-thirds composition. The subject supplies real visual weight in one third; the opposite side carries one compact copy stack. Support both with coherent texture, light or a restrained motif so neither side reads as flat dead space.',
    /* Two compositions are contractual (AGENTS.md, negative-space contract):
       side-by-side, or centred subject with the lockup split evenly around it.
       The default is side-by-side because an uncommitted half-centred subject
       makes the safe boundary ambiguous — but when the operator's brief
       explicitly demands a centred person (client-locked layouts do), the
       centred/split form is the correct one, not a violation. */
    ...(composition === 'centre'
      ? [
          'NO SUBJECT IN THE BAND: this composition carries no person, face or hero object inside the reserved band — the band holds the copy alone. Any person or product is scenery entirely outside the band; do not invent one to fill the space.',
        ]
      : composition === 'split' || /cent(?:re|er)|中央|センター|真ん中/i.test(banner.ai.prompt ?? '')
      ? [
          'CENTRED-SUBJECT COMPOSITION (explicitly requested by the art direction): place the person at the true horizontal centre and SPLIT the copy lockup around them — part on one side, part on the other, matched in size and sharing one baseline so they read as a single interrupted line, never as two unrelated blocks. Both halves stay inside the padded content box, and neither may touch the person. Do not also dump a full copy stack on one side; the split IS the layout.',
        ]
      : [
          'Do not centre the subject and do not split the lockup around it. Those two competing layout systems make the safe boundary ambiguous. Choose one mirrored side-by-side composition and execute it decisively.',
        ]),
    'BEST USE OF THE SUBJECT IN THE PADDED SAFE ZONE: the complete hero head and the complete hero product/object silhouette must sit inside the inner pale padded-content box, not merely somewhere inside the wider green band. Use a flattering, legible three-quarter or hero angle, in sharp focus and well lit. No part of a cap, lid, logo, body, base, skull, hairline, ear, jaw or chin may touch or cross the pale-box boundary.',
    'HERO PRODUCT/OBJECT MUST BE SIZED TO FIT, NOT OVERSIZED: when the subject is a product or object (bottle, box, device, package), scale it down until its ENTIRE silhouette — cap/lid/top, body and base together — fits inside the inner pale rectangle in Image 1 with a visible margin of empty space above, below and to its outer side. Never render it so large that the top (cap/lid/logo) or bottom (base) is pushed past the safe box into the TV-only bleed margin — a product whose top or bottom is sliced off in the mobile crop is an automatic fail, exactly like a cropped face. When in doubt, size the product smaller and let the surrounding scene fill the rest of the safe box with breathing room, not a tighter crop on the product.',
    `CRITICAL — EVERY DELIVERY CROP SHARES ONE VERTICAL BAND: the ${bandCrops.join(', ')} crop${bandCrops.length === 1 ? '' : 's'} ${bandCrops.length === 1 ? 'is' : 'are'} not a different height — the guaranteed band is exactly ${safe.height}px tall (y=${safe.y} to y=${safe.y + safe.height} of the ${SOURCE_HEIGHT}px source), only the WIDTH differs. This means the product's full height — cap to base, not just its top — must fit inside that same ${safe.height}px vertical band, with margin to spare above and below, or it will be decapitated or foot-cut in every single crop, not just one. If the product is naturally tall, scale the complete product down further or choose a compact three-quarter angle. Never crop any part of the hero product outside the safe box.`,
    `HERO SUBJECT VERTICAL PLACEMENT — THIS IS WHERE MOST BANNERS FAIL: the safe band runs from ${bandTopPct}% to ${bandBottomPct}% of canvas height. Do NOT use the normal photographic instinct of anchoring the hero product/object near the bottom of the frame — a bowl, bottle, plate or package resting on a surface in the lower third is COMPLETELY INVISIBLE on mobile, tablet and the desktop strip, because all three crops discard everything below ${bandBottomPct}%.`,
    `Concrete requirement: the hero subject's full silhouette must sit between ${bandTopPct}% and ${bandBottomPct}% of canvas height, its vertical CENTRE must land between 45% and 55% of canvas height, and its total height must not exceed about ${subjectMaxHeightPct}% of canvas height so real margin remains above and below it inside the band.`,
    'For a compact product or abstract object, float it at the true middle of the frame with no pedestal, plinth, stand, oversized floor base or long cast shadow attached to it. For a naturalistic subject that genuinely needs a surface, raise that supporting surface to the middle of the frame and keep the complete base visible inside the safe box. Foreground elements that stay in the lower third are allowed ONLY as croppable decoration (grass, petals, blur, cloth) — never the hero subject itself.',
    'Self-check before saving: mentally crop the image to the middle band alone. If the hero product/object is missing, headless or footless in that crop, the composition is wrong — recompose and regenerate the complete raster rather than shipping it.',
    'ENRICH WITH SUPPORTING PRODUCT ANGLES IN THE BACKGROUND: when the primary subject is a product, add one or two additional instances of the SAME product shown from different angles or distances (three-quarter, side profile, or softly out-of-focus close-up) placed in the full-bleed background area outside the safe box — lower contrast, softer focus and/or partially obscured by atmosphere so they read as supporting set-dressing, never competing with the hero product for attention. This must only ever appear outside the safe box or clearly subordinate within it; never duplicate the product inside the safe box in a way that confuses which one is the hero.',
    '',
    'THE FULL CANVAS MUST NOT BE EMPTY:',
    plan.cropsFrame
      ? `Desktop and web show the entire ${spec.canvas.width}x${spec.canvas.height} delivered cover, so the area around the safe box is part of the design, not padding. Dead black space, an empty gradient or a plain vignette reads as an unfinished cover.`
      : 'A TV shows the entire image, so the area around the safe box is part of the design, not padding. Dead black space, an empty gradient or a plain vignette reads as an unfinished banner.',
    'Continue the same world outward at full bleed: extend the environment, structures, terrain or set; carry the lighting, atmosphere, particles, depth haze and reflections; add supporting graphic elements from the same design language (fine linework, data motifs, geometric accents, texture) sized for a large screen.',
    'Keep that outer material lower in contrast and detail than the safe box so it supports the focal idea instead of competing with it, and make sure nothing there is essential — it is all croppable.',
    '',
    'TEXT LEGIBILITY IS NON-NEGOTIABLE — CONTRAST IS PART OF THE COMPOSITION:',
    'Never place type directly over busy, high-frequency, mid-tone photographic detail (foliage, fields, crowds, textiles, reflections) and hope it reads. It will not. Design the area behind the lockup before you set the type.',
    'Engineer a deliberate, natural-looking contrast zone behind the whole text lockup using in-camera means that belong to the photograph: throw that region far out of focus with a shallow depth of field, let it fall into shade or haze, place the type against open sky/water/wall, or lay a soft graded scrim that reads as atmospheric light rather than a pasted rectangle. The backdrop behind text should be smooth and tonally uniform, not detailed.',
    'REQUIRED BACKDROP SOFTENING — apply a light defocus of roughly 10% to 20% strength to the picture area sitting directly behind the text lockup. Calibrate it like a real lens: 10% for an already-simple backdrop (sky, still water, plain wall, deep shade), up to 20% when the backdrop carries busy detail (foliage, fields, fabric, architecture, crowds). This is a gentle veil that dissolves distracting micro-detail and stabilises the tone under the type — NOT a heavy smear. The scene must still be clearly recognisable through it.',
    'That softened zone must fade out gradually, with no visible rectangle, hard edge, seam, halo or rim anywhere around the lockup. It has to look like natural depth-of-field falloff or atmospheric depth belonging to the photograph — a viewer should never be able to point to where the blur starts.',
    'Never blur the hero subject, its key details, or the whole canvas to achieve this. The hero product/person stays tack-sharp; only the backdrop behind the copy is softened.',
    'Every line — including the eyebrow, the small chip/label row and any fine print — must clear a strong luminance separation from whatever sits behind it (aim for the contrast of near-black on a light plate or near-white on a deep shade, never mid-grey on mid-green). If any supplied line would be hard to read at arm\'s length on a phone, strengthen the backdrop or increase the weight; never omit or rewrite contractual copy.',
    `Minimum size: no text anywhere may be smaller than about ${minTextPx}px in the ${SOURCE_WIDTH}x${SOURCE_HEIGHT} source (roughly one ninth of the safe box height). This floor governs the SMALLEST element on the banner — chip/label rows, the eyebrow line, any fine print — not just the headline.`,
    'WHY THAT FLOOR IS LARGER THAN IT LOOKS: your native raster may be considerably smaller than the nominal source dimensions above, and the delivery step resamples from whatever you actually produce. Small Japanese type therefore arrives with far fewer real pixels per glyph than you drew it with, and dense multi-stroke kanji are the first thing to turn to mush. Set every secondary line noticeably larger than feels necessary and give it enough stroke weight to survive a downscale.',
    'Small labels must also carry enough weight — hairline-thin small type dissolves on mobile. The Studio has already budgeted the contractual copy to fit; never shrink, cut or rewrite it during image generation.',
    ...copyBudgetRule(spec, banner.content as unknown as Record<string, unknown>, contractHasExtraRows, composition),
    'Judge legibility on the CENTRE MOBILE CROP, not on the wide canvas — the phone crop is the delivered product, and type that looks comfortable across the full canvas is routinely too small there.',
    'Do not rely on drop shadows or outer glow to rescue weak contrast; fix the underlying tonal relationship instead. A faint shadow may refine an already-legible edge, never create legibility from nothing.',
    '',
    'JAPANESE COPY AND TYPOGRAPHY:',
    'Use premium native Japanese advertising typography with correct Japanese glyph forms, kana/kanji balance, punctuation, spacing and natural line breaks.',
    'Use a sturdy Japanese 角ゴシック system: heavy or black Gothic for the headline, medium or bold Gothic for support text and CTA. Avoid hairline Mincho, ultra-condensed faces, outline-only letters, italics, chrome, bevels, 3D extrusion and decorative brush lettering; those treatments destroy dense kanji after resize.',
    'Typographic craft is mandatory, not decorative: keep a deliberate size contrast between headline, support line and CTA/labels; use restrained tracking, correct optical rhythm and shared alignment edges; establish hierarchy with weight, scale and one accent colour rather than ornaments.',
    'EVERY GLYPH MUST BE CRISP AND FULLY FORMED: no soft, melted, wavy, double-exposed, warped or partially-dissolved strokes on any character — every kanji, kana and punctuation mark must have clean, closed, geometrically correct strokes as if set in a real font, not painted or hand-drawn. If a headline is large, render it with a solid, evenly lit fill and a clean edge; do not let it blur into the background behind it or pick up background texture through the letterforms. Re-inspect every single character at full zoom during self-QA and regenerate the complete raster if any glyph is blurry, malformed or illegible.',
    'No simplified-Chinese substitutions, pseudo-Japanese, mojibake, invented characters, tiny micro-copy or accidental decorative letters.',
    copy.length
      ? 'Render each supplied string exactly, character for character. Do not translate, paraphrase, correct, omit, duplicate or invent text:'
      : 'No fixed copy was supplied. Write one concise, natural, highly relevant Japanese eyebrow, headline, support line and CTA based on the brief — every word must earn its place and speak directly to the offer/brand, never generic filler.',
    ...(copy.length ? copy.map((line) => `- ${line}`) : []),
    'ASCII quotation marks, field names, equals signs and bullets above are contract syntax only and must never appear in the banner.',
    '',
    'PREMIUM ART-DIRECTION FLOOR:',
    'Create a coherent senior-art-directed campaign image, not a collage, flat template, stock thumbnail, generic neon wallpaper or UI mockup.',
    'Use intentional hierarchy, real depth, sophisticated material response, controlled highlights, detailed focal imagery and restrained effects.',
    'No watermark, signature, mockup frame, browser chrome, lorem ipsum, random symbols or unrequested text.',
    '',
    'MANDATORY SELF-QA:',
    'Generate the banner, then inspect the actual full-resolution image with view_image.',
    'Compare every visible character with the exact copy contract and inspect the real center phone crop. Confirm that every text stroke plus the complete hero head/product/object silhouette has visible empty margin inside the pale padded-content box on all four sides.',
    'The built-in tool caps its landscape output well below the delivery canvas, so the phone crop is enlarged from a fraction of your raster. Set the type larger and heavier than looks necessary at full size: thin hairlines, small captions and tight counters are exactly what break up when the centre band is enlarged.',
    `If any text is wrong, blurry, cheap-looking or even one pixel outside the inner pale box; if any hero head/product/object is clipped, touches that box, or falls outside it; or if the outer canvas is empty, regenerate/edit the COMPLETE banner — not a separate layer. Make up to ${Math.max(2, banner.ai.repair)} correction rounds and keep the best complete raster, saved exactly as the tool produced it.`,
    '',
    `Copy only the selected final complete PNG to this exact path: ${outputPath}`,
    'The file must exist before finishing. Do not modify any other project file.',
    'Final response: output only the saved absolute PNG path.',
  ].join('\n');
}

/**
 * The exact brief GPT Image 2 receives, without running a job.
 *
 * A full-mode build costs minutes and a usage quota, and every platform rule in
 * this system is a line of this prompt — being able to read it before spending
 * that is the difference between tuning art direction and guessing at it.
 * Backs `ybds prompt <config>`.
 */
export function previewGenerationPrompt(input: FullBannerInput): string {
  const spec = resolvePlatform(input.banner.platform);
  return generationPrompt(
    input,
    '<output path>',
    spec,
    planGenerationFrame(spec)
  );
}

export function resolveAgentModel(): { model: string; warning?: string } {
  const configured = process.env.YBDS_HEADLESS_AGENT_MODEL?.trim();
  if (!configured) return { model: 'gpt-5.6-sol' };
  if (/^gpt-5(?:[.-]|$)/i.test(configured) && !/^gpt-image/i.test(configured)) {
    return { model: configured };
  }
  return {
    model: 'gpt-5.6-sol',
    warning: `ignored invalid Codex agent model "${configured}"; GPT Image 2 is invoked through the built-in image tool`,
  };
}

export async function runCodex(
  prompt: string,
  imagePaths: string[],
  agentModel: string,
  outputPath: string,
  /* Reasoning effort is per job, not global. Full-raster composition and its
     visual self-check use max effort because safe-zone placement, exact
     Japanese copy and final-art selection are all judgement-heavy. */
  effort: 'low' | 'medium' | 'high' | 'max' = 'high'
): Promise<boolean> {
  const codex = resolveCodex();
  if (!codex) return false;
  const generatedRoot = path.join(
    process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex'),
    'generated_images'
  );
  const scanGenerated = async () => {
    if (!existsSync(generatedRoot)) return [] as { file: string; mtimeMs: number }[];
    const found: { file: string; mtimeMs: number }[] = [];
    for (const session of await readdir(generatedRoot, { withFileTypes: true }).catch(() => [])) {
      if (!session.isDirectory()) continue;
      const dir = path.join(generatedRoot, session.name);
      for (const file of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (!file.isFile() || !/\.(?:png|jpe?g|webp)$/i.test(file.name)) continue;
        const absolute = path.join(dir, file.name);
        const info = await stat(absolute).catch(() => null);
        if (info?.size) found.push({ file: absolute, mtimeMs: info.mtimeMs });
      }
    }
    return found;
  };
  const known = new Set((await scanGenerated()).map((item) => item.file));
  const args = [
    ...codex.prefix,
    'exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--cd', process.cwd(),
    '--ephemeral', '--json',
    /* Do not let Codex inject the repository's AGENTS.md (~30 KB of coding-agent
       contract: Studio QA, multi-platform, commands) into the image agent's
       context. The brief on stdin is the complete instruction set; the project
       doc only dilutes it and invites the agent to read the repo instead of
       painting. Measured 2026-08-29: brief 43 KB + AGENTS.md 29.6 KB per job. */
    '-c', 'project_doc_max_bytes=0',
    ...imagePaths.flatMap((imagePath) => ['--image', imagePath]),
    /* `-` means "read the prompt from stdin". See the stdin write below for
       why the brief is not passed as an argv element. */
    '-m', agentModel, '-c', `model_reasoning_effort="${effort}"`, '--', '-',
  ];

  return await new Promise<boolean>((resolve) => {
    const child = spawn(codex.executable, args, {
      cwd: process.cwd(), shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    /* THE BRIEF GOES OVER STDIN, NOT ARGV.
       Windows caps a whole command line at 32767 characters. This brief is the
       system's largest single string — every platform, placement, legibility,
       copy-budget and art-direction rule concatenated — and it crossed that
       ceiling at 35k, so `spawn` failed with ENAMETOOLONG before Codex started
       and every generation died at the render step. stdin has no such limit,
       so the brief can keep growing as rules are added. Never move it back
       into `args`. */
    child.stdin.on('error', () => {
      /* The child can exit before the write drains (bad model name, not logged
         in). That failure is reported by the exit code and stderr below; an
         unhandled EPIPE here would crash the whole build instead. */
    });
    child.stdin.end(prompt, 'utf8');
    let stderr = '';
    let stdout = '';
    let threadId = '';
    let latest: { file: string; mtimeMs: number } | null = null;
    let latestAt = 0;
    let settled = false;
    let timedOut = false;
    let stoppedAfterImage = false;

    const stopTree = () => {
      if (process.platform === 'win32' && child.pid) {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true, stdio: 'ignore',
        });
        killer.once('error', () => child.kill());
      } else child.kill('SIGKILL');
    };
    const timer = setTimeout(() => { timedOut = true; stopTree(); }, JOB_TIMEOUT_MS);
    let scanning = false;
    const monitor = setInterval(async () => {
      if (scanning) return;
      scanning = true;
      try {
        const fresh = (await scanGenerated())
          .filter((item) => !known.has(item.file))
          .filter((item) => !threadId || item.file.includes(threadId))
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        if (fresh[0] && fresh[0].file !== latest?.file) {
          latest = fresh[0];
          latestAt = Date.now();
        }
        if (latest && !stoppedAfterImage && Date.now() - latestAt >= IMAGE_READY_GRACE_MS) {
          stoppedAfterImage = true;
          stopTree();
        }
      } finally { scanning = false; }
    }, 2_000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += String(chunk);
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() ?? '';
      for (const line of lines) {
        try {
          const event = JSON.parse(line) as Record<string, any>;
          const id = event.thread_id ?? event.threadId ?? event.session_id ?? event.thread?.id;
          if (typeof id === 'string') threadId = id;
        } catch { /* JSONL can contain diagnostics. */ }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + String(chunk)).slice(-5000); });
    child.once('error', () => {
      clearTimeout(timer); clearInterval(monitor);
      if (!settled) { settled = true; resolve(false); }
    });
    child.once('close', async (code) => {
      clearTimeout(timer); clearInterval(monitor);
      if (settled) return;
      settled = true;
      if (!existsSync(outputPath) && latest?.file) {
        await copyFile(latest.file, outputPath).catch(() => undefined);
      }
      if (timedOut && !existsSync(outputPath)) {
        console.warn(`  ai: GPT Image 2 job exceeded ${Math.round(JOB_TIMEOUT_MS / 60_000)} minutes.`);
        resolve(false);
        return;
      }
      if (code !== 0 && stderr.trim() && !existsSync(outputPath)) {
        console.warn(`  ai: GPT Image 2 job exited ${code} — ${stderr.trim().slice(-800)}`);
      }
      resolve(existsSync(outputPath));
    });
  });
}

async function jobKey(input: FullBannerInput, composition: Composition): Promise<string> {
  const hash = createHash('sha256')
    .update(FULL_PROMPT_REVISION)
    .update('\0').update(composition)
    // Platform decides the frame, the safe box and the whole prompt, so two
    // platforms must never share a cached raster.
    .update('\0').update(input.banner.platform)
    .update('\0').update(JSON.stringify(input.banner.content))
    .update('\0').update(input.banner.ai.prompt ?? '')
    .update('\0').update(JSON.stringify(input.palette))
    .update('\0').update(input.banner.ai.quality)
    .update('\0').update(String(input.banner.ai.repair));
  for (const asset of input.banner.assets.slice(0, MAX_USER_REFERENCES)) {
    hash.update('\0').update(asset.role).update('\0').update(asset.path);
    try { hash.update(await readFile(asset.path)); } catch { /* validation below */ }
  }
  return hash.digest('hex').slice(0, 32);
}

export async function generateFullBanner(
  input: FullBannerInput
): Promise<FullBannerResult> {
  const spec = resolvePlatform(input.banner.platform);
  const plan = planGenerationFrame(spec);
  const missing = input.banner.assets.map((asset) => asset.path).filter((file) => !existsSync(file));
  if (missing.length) throw new Error(`Missing reference image(s): ${missing.join(', ')}`);
  if (input.banner.assets.length > MAX_USER_REFERENCES) {
    throw new Error(`Full mode supports up to ${MAX_USER_REFERENCES} reference images because one GPT Image 2 input is reserved for the mandatory ${spec.label} text-safe guide.`);
  }

  await mkdir(JOB_ROOT, { recursive: true });
  const cache = input.banner.ai.cache;
  const composition = resolvedComposition(input);
  const dir = cache
    ? path.join(JOB_ROOT, await jobKey(input, composition))
    : path.join(JOB_ROOT, `job-${randomUUID()}`);
  const outputPath = path.join(dir, OUTPUT_FILE);
  const agent = resolveAgentModel();
  const warnings: string[] = [];
  if (agent.warning) warnings.push(`ai(full): ${agent.warning}.`);
  warnings.push('ai(full): image backend "headless" (Codex CLI + GPT Image 2).');
  const cached = cache && existsSync(outputPath);
  const imageModel = 'gpt-image-2' as const;
  const agentModel = agent.model;

  try {
    if (!cached) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await mkdir(dir, { recursive: true });
      const guide = await ensureSafeGuide(spec, plan, composition);
      const references = input.banner.assets.map((asset) => asset.path);
      const ok = await runCodex(
        generationPrompt(input, outputPath, spec, plan),
        [guide, ...references],
        agent.model,
        outputPath,
        'max'
      );
      if (!ok || !existsSync(outputPath)) {
        throw new Error(
          'GPT Image 2 did not produce a saved complete banner raster. ' +
            'The headless image job failed or returned no image; no local design fallback was used.'
        );
      }
    }

    const image = await readFile(outputPath);
    const meta = await sharp(image).metadata();
    if (!meta.width || !meta.height) {
      throw new Error('Image model returned an unreadable image with no valid pixel dimensions.');
    }
    /* Judge resolution on the DELIVERY BAND, never on the raw file. The tool
       holds its pixel count near ~1.6MP and lets the ASPECT follow the brief,
       so 1672x941, 1833x858 and 2035x773 are all the same number of pixels
       wearing different shapes. A flat 1600x900 pair rejected a 2035x773
       Facebook raster that in fact delivers Facebook at native size, and made
       X (3:1) close to unsatisfiable — 900px tall at 3:1 needs 2700px of
       width, more than the tool ever returns. */
    const band = deliveryBandFor(
      { width: meta.width, height: meta.height },
      spec.canvas
    );
    const floor = minDeliveryBand(spec);
    if (band.width < floor.width || band.height < floor.height) {
      if (cache) await rm(outputPath, { force: true }).catch(() => undefined);
      throw new Error(
        `Image model returned ${meta.width}x${meta.height}, which delivers only a ` +
          `${band.width}x${band.height} band for ${spec.label}; the minimum is ` +
          `${floor.width}x${floor.height} (62.5% of the ${spec.canvas.width}x${spec.canvas.height} ` +
          `canvas). No local text, template or design fallback was used.`
      );
    }
    if (meta.width !== SOURCE_WIDTH || meta.height !== SOURCE_HEIGHT) {
      warnings.push(
        `ai(full): image model returned ${meta.width}x${meta.height}; the complete single raster will be ` +
          `normalized by resolution only through a lossless ${SOURCE_WIDTH}x${SOURCE_HEIGHT} PNG before ${spec.canvas.width}x${spec.canvas.height} ` +
          `${spec.label} delivery. No text or design layer is added.`
      );
    }
    if (plan.cropsFrame) {
      // Say out loud how much of the generated raster the platform aspect
      // discards, so a soft delivery is never a mystery.
      const keptHeight = Math.round(meta.width / (spec.canvas.width / spec.canvas.height));
      warnings.push(
        `ai(full): ${spec.label} delivers ${(spec.canvas.width / spec.canvas.height).toFixed(2)}:1, so the ` +
          `centred ${meta.width}x${Math.min(keptHeight, meta.height)} band of the raster is kept and the rest ` +
          `is cropped away. Cropping and resizing only — no local design pixel is introduced.`
      );
    }
    if (cached) warnings.push('ai(full): reused the cached complete raster.');
    return {
      composition,
      image,
      cached,
      imageModel,
      agentModel,
      sourceWidth: meta.width,
      sourceHeight: meta.height,
      warnings,
    };
  } finally {
    if (!cache) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
