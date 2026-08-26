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
import { resolveCodex } from './backend.js';
import { JAPANESE_CASTING_RULE } from './casting.js';
import {
  GENERATION_FRAME,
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
// still run its own inspect/correct round. Measured against real runs this is
// pure wall-clock: the tool had already written the file, and at 90s a layered
// banner (two jobs) spent three minutes doing nothing. 30s still covers a
// same-turn correction, and the job ends naturally when the agent finishes.
const IMAGE_READY_GRACE_MS = 30_000;
// Every platform is composed inside one landscape 16:9 frame, because that is
// what the built-in image tool returns whatever we ask for. Non-16:9 platforms
// take a centred band of it and the rest is cropped away at delivery.
const SOURCE_WIDTH = GENERATION_FRAME.width;
const SOURCE_HEIGHT = GENERATION_FRAME.height;
// The no-API built-in image tool currently returns a fixed ~1672x941 raster
// for some landscape jobs even when the prompt requests 4K. Keep a genuine HD
// floor, then let the export path perform resolution-only normalization. This
// never permits a local text, template or compositing fallback.
const MIN_RECOVERABLE_WIDTH = 1600;
const MIN_RECOVERABLE_HEIGHT = 900;
// image_gen accepts five inputs. One is permanently reserved for the safe guide.
const MAX_USER_REFERENCES = 4;

export interface FullBannerInput {
  banner: Banner;
  palette: Palette;
}

export interface FullBannerResult {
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
 *   green     — the safe box
 *   pale      — the padded content box every glyph must fit inside
 *   orange    — platform UI painted on top of the cover, keep visually empty
 */
async function ensureSafeGuide(
  spec: PlatformSpec,
  plan: FramePlan
): Promise<string> {
  const file = path.join(JOB_ROOT, `_safe-guide-${spec.id}-v1.png`);
  if (existsSync(file)) return file;
  await mkdir(JOB_ROOT, { recursive: true });
  const safe = plan.textSafe;
  const content = plan.contentBox;
  const inner = {
    x: content.x,
    y: Math.round(safe.y + safe.height * 0.3),
    width: content.width,
    height: Math.round(safe.height * 0.4),
  };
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
    <rect x="${safe.x}" y="${safe.y}" width="${safe.width}" height="${safe.height}" rx="28" fill="#B8FF3D"/>
    <rect x="${inner.x}" y="${inner.y}" width="${inner.width}" height="${inner.height}" rx="20" fill="#F7FFE8" stroke="#102D18" stroke-width="18"/>
    ${keepClear}
    <text x="${SOURCE_WIDTH / 2}" y="180" text-anchor="middle" fill="#FFF" font-family="Arial" font-size="104" font-weight="700">REFERENCE MASK — DO NOT COPY</text>
    <text x="${SOURCE_WIDTH / 2}" y="${inner.y + inner.height / 2 - 20}" text-anchor="middle" fill="#102D18" font-family="Arial" font-size="94" font-weight="800">ALL BANNER TEXT MUST FIT</text>
    <text x="${SOURCE_WIDTH / 2}" y="${inner.y + inner.height / 2 + 88}" text-anchor="middle" fill="#102D18" font-family="Arial" font-size="94" font-weight="800">COMPLETELY INSIDE THIS BOX</text>
    <text x="${SOURCE_WIDTH / 2}" y="${SOURCE_HEIGHT - 120}" text-anchor="middle" fill="#FFF" font-family="Arial" font-size="82" font-weight="700">DARKEST BAND = CROPPED AWAY · RED = ARTWORK ONLY · ORANGE = COVERED BY APP UI</text>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(file);
  return file;
}

function assetBrief(banner: Banner): string[] {
  const references = banner.assets.slice(0, MAX_USER_REFERENCES);
  return [
    'Image 1 is a layout constraint diagram only. Never reproduce its colours, labels, border, measurements or flat shapes in the artwork.',
    'Use only its inner pale rectangle as the mandatory boundary for every displayed character. The rest of the final image must be a natural premium design.',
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
  if (plan.keepClear.length > 0) {
    lines.push(
      `PLATFORM UI IS DRAWN ON TOP OF THIS COVER — THESE AREAS ARE NOT YOURS:`,
      ...plan.keepClear.map(
        (item) =>
          `The ${item.name} sits at x=${item.rect.x}, y=${item.rect.y}, width=${item.rect.width}, height=${item.rect.height} in the ${SOURCE_WIDTH}x${SOURCE_HEIGHT} frame (the orange block in Image 1) — ${item.note}.`
      ),
      'Keep those rectangles as quiet, uncluttered background: no text, no face, no product, no busy detail, no focal point. Something important placed there is not cropped, it is covered by the app, which looks like a mistake rather than a crop.',
      ''
    );
  }
  return lines;
}

function generationPrompt(
  input: FullBannerInput,
  outputPath: string,
  spec: PlatformSpec,
  plan: FramePlan
): string {
  const { banner, palette } = input;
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
  const subjectMaxHeightPct = Math.floor(bandHeightPct * 0.85);
  const minTextPx = plan.minTextPx;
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
    'GPT Image 2 itself must paint every visible pixel together: background, environment, lighting, product/person imagery, illustrations, graphic design elements, logos requested by the user, layout and all Japanese text.',
    'Do not generate separate artwork and typography layers. Do not composite layers. Do not use HTML, CSS, SVG, canvas, local fonts, local templates, an API, API key, SDK or curl.',
    'Do not run Codex with gpt-2.0 or gpt-image-2 as the agent model. You are the orchestration agent; invoke the built-in image tool.',
    '',
    'Use case: ads-marketing',
    `Asset type: premium finished ${spec.label}`,
    'Output: landscape, opaque PNG, at the LARGEST size the built-in image tool can natively produce.',
    'RESOLUTION HANDLING — this materially affects the delivered quality:',
    'Save the image tool\'s own output byte-for-byte. Do NOT upscale, resize, crop, pad, re-encode or "improve" it with python, PIL, numpy, sharp, ffmpeg or any other local tool.',
    'Every local resample you add is a permanent loss of detail: the runtime performs exactly ONE high-quality resize from your native raster to the delivery canvas, and a raster you have already stretched arrives softer and cannot be recovered.',
    qualityDirection(banner.ai.quality),
    '',
    'PRIMARY ART DIRECTION:',
    banner.ai.prompt?.trim() || 'Create an original, premium Japanese campaign visual with a single confident idea, disciplined composition, sophisticated lighting and generous negative space.',
    '',
    ...JAPANESE_CASTING_RULE,
    '',
    ...assetBrief(banner),
    '',
    'PALETTE ANCHORS:',
    `Base ${palette.base}; surface ${palette.surface}; accent ${palette.accent}; secondary accent ${palette.accentAlt}; primary text ${palette.ink}; secondary text ${palette.inkMuted}.`,
    'Treat these as art-direction anchors, not a request for a flat gradient.',
    '',
    ...platformFrameRules(spec, plan),
    `ABSOLUTE ${spec.label.toUpperCase()} TEXT-SAFE RULE:`,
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
    'Give the lockup even optical margins — the space above the first line and below the last should match, and the left inset should match the right inset of whatever balances it.',
    'Use one consistent vertical rhythm between blocks instead of arbitrary gaps, align every element to a small number of shared edges, and let the subject and the type share the width in a deliberate ratio rather than colliding or drifting apart.',
    'Fill the safe box confidently: it should look composed to that width, not like a small lockup floating in it, and not crammed against its edges.',
    'MARGIN DISCIPLINE, NO EDGE-TOUCHING: keep a clear, even buffer of empty breathing room between every element (face, product, text block, CTA) and the top, bottom, left and right edges of the inner pale rectangle. Nothing — not a glyph, not a shoulder, not a product edge — may touch or crowd the boundary of the safe box or the full canvas edge. A design that looks glued to one side is a fail.',
    'NEGATIVE SPACE MUST BE MANAGED, NOT LEFT OVER: never let one side of the safe box sit empty (bare background, plain circles, or atmosphere only) while the other side carries every line of copy stacked together. That reads as unbalanced and unfinished. Actively fill any would-be empty side with supporting texture, light, a motif, or a piece of the copy lockup — no side may read as leftover dead space.',
    'If a person or hero subject sits centred or center-weighted in the frame, split the lockup around them into two DIFFERENT, non-repeating halves: place part of the copy (for example eyebrow + small label row) on the open side away from the face, and the rest (headline, support line, CTA) on the side the subject leans into or looks toward — matched in size and baseline so the two halves read as one deliberate composition, not two unrelated blocks. The two sides must never repeat the same word, phrase or line — each carries distinct, complementary copy that together forms one message. Do not push the subject fully to one edge just to free up a single side for all the text.',
    'When the subject instead occupies a clear left or right third, the opposite two-thirds may carry the full stack — but keep real visual weight (texture, light, a supporting graphic motif) in whatever area has no type, so nothing reads as dead space.',
    'BEST USE OF THE SUBJECT IN THE SAFE ZONE: whatever fraction of the person or product sits inside the safe box must be its most flattering, legible portion — a clean three-quarter or hero angle, in sharp focus, well lit, fully clothed/framed (no awkward mid-limb or mid-logo crop at the safe-box edge). Compose the pose/angle so the most important part of the subject (face, product front, key detail) lands inside the safe box on purpose, not by accident of the outer full-bleed extension.',
    'HERO PRODUCT/OBJECT MUST BE SIZED TO FIT, NOT OVERSIZED: when the subject is a product or object (bottle, box, device, package), scale it down until its ENTIRE silhouette — cap/lid/top, body and base together — fits inside the inner pale rectangle in Image 1 with a visible margin of empty space above, below and to its outer side. Never render it so large that the top (cap/lid/logo) or bottom (base) is pushed past the safe box into the TV-only bleed margin — a product whose top or bottom is sliced off in the mobile crop is an automatic fail, exactly like a cropped face. When in doubt, size the product smaller and let the surrounding scene fill the rest of the safe box with breathing room, not a tighter crop on the product.',
    `CRITICAL — EVERY DELIVERY CROP SHARES ONE VERTICAL BAND: the ${bandCrops.join(', ')} crop${bandCrops.length === 1 ? '' : 's'} ${bandCrops.length === 1 ? 'is' : 'are'} not a different height — the guaranteed band is exactly ${safe.height}px tall (y=${safe.y} to y=${safe.y + safe.height} of the ${SOURCE_HEIGHT}px source), only the WIDTH differs. This means the product's full height — cap to base, not just its top — must fit inside that same ${safe.height}px vertical band, with margin to spare above and below, or it will be decapitated or foot-cut in every single crop, not just one. If the product is naturally tall, either scale the whole product down further, or compose it at an angle/crop it artistically OUTSIDE the safe box (e.g. only its upper half rising into frame from below the safe box, or only decorative elements extending past it) so the portion that must survive every crop — the hero silhouette itself — is short enough to live entirely within that band.`,
    `HERO SUBJECT VERTICAL PLACEMENT — THIS IS WHERE MOST BANNERS FAIL: the safe band runs from ${bandTopPct}% to ${bandBottomPct}% of canvas height. Do NOT use the normal photographic instinct of anchoring the hero product/object near the bottom of the frame — a bowl, bottle, plate or package resting on a surface in the lower third is COMPLETELY INVISIBLE on mobile, tablet and the desktop strip, because all three crops discard everything below ${bandBottomPct}%.`,
    `Concrete requirement: the hero subject's full silhouette must sit between ${bandTopPct}% and ${bandBottomPct}% of canvas height, its vertical CENTRE must land between 45% and 55% of canvas height, and its total height must not exceed about ${subjectMaxHeightPct}% of canvas height so real margin remains above and below it inside the band.`,
    'To achieve that in a naturalistic scene, raise the camera/eye-line and the supporting surface (table, plinth, counter, terrain horizon) up to the middle of the frame so the subject naturally rests at mid-canvas, or shoot the subject slightly from below/level so it occupies the centre band rather than the foreground floor. Foreground elements that stay in the lower third are allowed ONLY as croppable decoration (grass, petals, blur, cloth) — never the hero subject itself.',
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
    'Every line — including the eyebrow, the small chip/label row and any fine print — must clear a strong luminance separation from whatever sits behind it (aim for the contrast of near-black on a light plate or near-white on a deep shade, never mid-grey on mid-green). If any single line would be hard to read at arm\'s length on a phone, either strengthen the backdrop, increase the weight, or cut that line entirely.',
    `Minimum size: no text anywhere may be smaller than about ${minTextPx}px in the ${SOURCE_WIDTH}x${SOURCE_HEIGHT} source (roughly one ninth of the safe box height). This floor governs the SMALLEST element on the banner — chip/label rows, the eyebrow line, any fine print — not just the headline.`,
    'WHY THAT FLOOR IS LARGER THAN IT LOOKS: your native raster may be considerably smaller than the nominal source dimensions above, and the delivery step resamples from whatever you actually produce. Small Japanese type therefore arrives with far fewer real pixels per glyph than you drew it with, and dense multi-stroke kanji are the first thing to turn to mush. Set every secondary line noticeably larger than feels necessary and give it enough stroke weight to survive a downscale.',
    'Small labels must also carry enough weight — hairline-thin small type dissolves on mobile. If the copy will not fit at that minimum size, cut lines or shorten the copy rather than shrinking the type.',
    'Judge legibility on the CENTRE MOBILE CROP, not on the wide canvas — the phone crop is the delivered product, and type that looks comfortable across the full canvas is routinely too small there.',
    'Do not rely on drop shadows or outer glow to rescue weak contrast; fix the underlying tonal relationship instead. A faint shadow may refine an already-legible edge, never create legibility from nothing.',
    '',
    'JAPANESE COPY AND TYPOGRAPHY:',
    'Use premium native Japanese advertising typography with correct Japanese glyph forms, kana/kanji balance, punctuation, spacing and natural line breaks.',
    'Typographic craft is mandatory, not decorative: pick one display face with real personality for the headline and one clean companion weight for support text; keep a deliberate size contrast between headline, support line and CTA/labels (do not let them all read the same weight); track and kern tightly so nothing looks default or auto-generated; give every line correct optical vertical rhythm; use weight/color/scale — not extra ornaments — to establish hierarchy.',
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
    'Compare every visible character with the exact copy contract and inspect the real center phone crop.',
    'The built-in tool caps its landscape output well below the delivery canvas, so the phone crop is enlarged from a fraction of your raster. Set the type larger and heavier than looks necessary at full size: thin hairlines, small captions and tight counters are exactly what break up when the centre band is enlarged.',
    `If any text is wrong, blurry, cheap-looking or even one pixel outside the inner safe box, or the outer canvas is empty, regenerate/edit the COMPLETE banner — not a separate text layer. Make up to ${Math.max(2, banner.ai.repair)} correction rounds and keep the best complete raster, saved exactly as the tool produced it.`,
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
  /* Reasoning effort is per job, not global. Dropping the whole pipeline to
     "medium" for speed cost visible design quality on the typography layer —
     inverted hierarchy and a chrome/emboss treatment — because that job is the
     one making real typographic judgements. Artwork jobs mostly drive the tool
     and do fine at medium. */
  effort: 'low' | 'medium' | 'high' = 'high'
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
    ...imagePaths.flatMap((imagePath) => ['--image', imagePath]),
    '-m', agentModel, '-c', `model_reasoning_effort="${effort}"`, '--', prompt,
  ];

  return await new Promise<boolean>((resolve) => {
    const child = spawn(codex.executable, args, {
      cwd: process.cwd(), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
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

async function jobKey(input: FullBannerInput): Promise<string> {
  const hash = createHash('sha256')
    .update('single-complete-gpt-image-2-v1-super-hd-safe')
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
  const dir = cache
    ? path.join(JOB_ROOT, await jobKey(input))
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
      const guide = await ensureSafeGuide(spec, plan);
      const references = input.banner.assets.map((asset) => asset.path);
      const ok = await runCodex(
        generationPrompt(input, outputPath, spec, plan),
        [guide, ...references],
        agent.model,
        outputPath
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
    /* The HD floor is YouTube-shaped, and full mode now serves three covers that are
       shorter than HD. A Facebook cover is delivered at 1640x624; a raster of 1942x809 is
       larger than that in BOTH dimensions and needs no upscaling at all, yet the fixed
       900px floor threw it away and failed the request outright — which is exactly what
       happened on the first Facebook run ever made through the studio. X is shorter still.

       So the floor is the smaller of the HD floor and what the platform actually
       delivers. YouTube (2560x1440) and WhatsApp (1920x1080) keep 1600x900 unchanged;
       Facebook drops to 1600x624 and X to 1500x500, which is the point below which their
       own delivery would begin upscaling. The soft check below still reports anything
       under the canvas, and the export path still normalizes by resolution only — no local
       text, template or design layer is introduced by this. */
    const minWidth = Math.min(MIN_RECOVERABLE_WIDTH, spec.canvas.width);
    const minHeight = Math.min(MIN_RECOVERABLE_HEIGHT, spec.canvas.height);
    if (meta.width < minWidth || meta.height < minHeight) {
      if (cache) await rm(outputPath, { force: true }).catch(() => undefined);
      throw new Error(
        `Image model returned only ${meta.width}x${meta.height}; the minimum recoverable complete raster for ` +
          `${spec.label} is ${minWidth}x${minHeight}. No local text, template or design fallback was used.`
      );
    }
    if (meta.width < spec.canvas.width || meta.height < spec.canvas.height) {
      warnings.push(
        `ai(full): image model returned ${meta.width}x${meta.height}; the complete single raster will be ` +
          `normalized by resolution only before ${spec.canvas.width}x${spec.canvas.height} ` +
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
