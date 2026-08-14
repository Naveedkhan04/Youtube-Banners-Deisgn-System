/**
 * Prompt engine for AI background plates.
 *
 * The old behaviour sent the user's one-liner plus a generic suffix. This
 * module instead composes the full art direction from everything the config
 * already knows — template geometry, palette, the client's actual copy, and
 * the colours measured off the uploaded subject — so the model is briefed
 * like a matte painter, not asked to improvise.
 *
 * Two invariants, no matter what the client writes:
 *   1. Every detail they supplied is kept. A `prompt:` in the config is
 *      passed through verbatim as the creative direction; the engine only
 *      surrounds it with constraints. All copy fields are quoted to the
 *      model for mood, long or short.
 *   2. The model never renders text. Type is CSS; the plate is scenery.
 */

import type { Palette } from '../core/tokens.js';
import { CANVAS, TEXT_SAFE } from '../core/canvas.js';

export interface PromptContext {
  template: string;
  /** Stock palette name when one was used; custom palettes pass undefined. */
  paletteName?: string;
  palette: Palette;
  content: {
    eyebrow?: string;
    headline?: string;
    subheadline?: string;
    cta?: string;
    meta?: string[];
  };
  /** Dominant colours measured off the uploaded subject, if any. */
  subjectColors?: string[];
  /** True when a person/product cutout will be composited over the plate. */
  hasSubject: boolean;
  /** The client's own creative direction. Kept verbatim when present. */
  userPrompt?: string;
}

/** How each layout occupies the canvas, phrased as a brief to the painter. */
const COMPOSITION: Record<string, string> = {
  spotlight:
    'A portrait cutout will be composited over the right third of the frame, ' +
    'so build a soft glow or light source there for it to sit in, and keep ' +
    'the left two-thirds calm and low-detail where the headline is overlaid.',
  split:
    'A translucent text card is overlaid on the left half and a portrait ' +
    'cutout over the right third. Keep the left half quiet and even in tone; ' +
    'place any depth or light interest behind the right-third subject position.',
  centered:
    'A subject is composited dead centre with type above and below it. Keep ' +
    'the centre calm and symmetric; push texture and light interest toward ' +
    'the outer edges of the frame.',
  showcase:
    'A product shot will float right of centre. Give it a soft pedestal of ' +
    'light there; keep the left half calm for the headline.',
  editorial:
    'Light, airy and minimal — paper-like tonality, faint texture, generous ' +
    'negative space. The type does the talking; the plate stays out of its way.',
};

/** Mood language for the stock palettes, keyed by name. */
const PALETTE_MOOD: Record<string, string> = {
  midnight: 'deep indigo night tones with violet-to-cyan atmospheric light',
  ember: 'burnt orange and molten amber over near-black, warm studio haze',
  aurora: 'dark teal depths lit by soft emerald-green auroral light',
  royal: 'rich violet dusk with soft lavender bloom',
  mono: 'strict charcoal monochrome, silver-grey light, no colour cast',
  editorial: 'warm gallery daylight on off-white paper tones',
};

/** Durable art direction distilled from strong channel-banner composition. */
const BANNER_GRAMMAR =
  'Design the centre rail as one finished composition with a single dominant focal path: ' +
  'brand cue, headline zone, then subject pocket. Use bold simple masses, disciplined ' +
  'negative space and one lighting idea. The large areas above and below are atmospheric ' +
  'extensions for TV, never a second composition. Avoid tiny dashboard-like details, ' +
  'repeated badges, busy collages, stock-template frames and decorative micro-copy.';

function quoteCopy(content: PromptContext['content']): string {
  const parts: string[] = [];
  if (content.eyebrow) parts.push(`eyebrow "${content.eyebrow}"`);
  if (content.headline) parts.push(`headline "${content.headline}"`);
  if (content.subheadline) parts.push(`subheadline "${content.subheadline}"`);
  if (content.cta) parts.push(`call-to-action "${content.cta}"`);
  if (content.meta && content.meta.length > 0)
    parts.push(`meta "${content.meta.join(' · ')}"`);
  if (parts.length === 0) return '';
  return (
    `The banner's copy — rendered separately as CSS type, never by you — reads: ` +
    `${parts.join(', ')}. Match the mood and register this copy implies.`
  );
}

/**
 * Compose the final prompt sent to the image model.
 *
 * Order matters: creative direction first (the model weights the opening),
 * then scene/mood, then composition geometry, then the hard bans.
 */
export function composeBackgroundPrompt(ctx: PromptContext): string {
  const lines: string[] = [];

  // 1. Creative core. The client's own words always lead, untouched.
  if (ctx.userPrompt && ctx.userPrompt.trim().length > 0) {
    lines.push(
      `Creative direction from the client — follow it exactly: ${ctx.userPrompt.trim()}`
    );
  } else {
    lines.push(
      'A premium cinematic abstract environment for a YouTube channel banner.'
    );
  }

  // 2. Colour and mood.
  const mood = ctx.paletteName ? PALETTE_MOOD[ctx.paletteName] : undefined;
  const hexes = [
    ctx.palette.base,
    ctx.palette.accent,
    ctx.palette.accentAlt,
    ...(ctx.subjectColors ?? []).slice(0, 3),
  ];
  lines.push(
    (mood ? `Mood: ${mood}. ` : '') +
      `Grade the scene around these exact colours: ${[...new Set(hexes)].join(', ')}.`
  );

  // 3. The client's copy, in full — long or short, nothing dropped.
  const copy = quoteCopy(ctx.content);
  if (copy) lines.push(copy);

  // 4. Geometry: canvas, template zones, and the crop constraint that
  //    actually governs YouTube banners.
  lines.push(
    `Panoramic ${CANVAS.width}x${CANVAS.height} composition, full-bleed, ` +
      `composed edge to edge with real depth.`
  );
  lines.push(
    `Critical: the centred horizontal band of ${TEXT_SAFE.width}x${TEXT_SAFE.height} pixels ` +
      `is the only region every device shows. Make that band read as a complete banner ` +
      `on its own, while keeping the headline zone calm and low-contrast.`
  );
  lines.push(BANNER_GRAMMAR);
  const zone = COMPOSITION[ctx.template];
  if (zone) lines.push(zone);

  // 5. Finish and bans. "No people" flips off when the plate IS the subject
  //    and the client asked for one in their own prompt.
  lines.push(
    'Soft volumetric light, gentle depth of field, subtle atmospheric haze, ' +
      'fine film grain. Edges only slightly darker than centre — no heavy ' +
      'baked-in vignette.'
  );
  lines.push(
    'Absolutely no text, letters, numbers, typography, logos, watermarks, ' +
      'UI elements, borders or frames.' +
      (ctx.hasSubject
        ? ' No people, faces, hands or figures — the subject is composited separately.'
        : ' No people unless the creative direction above explicitly asks for them.')
  );

  // gpt-image accepts long prompts, but keep a sane ceiling so a pasted
  // essay in `prompt:` cannot push the constraint block off the end.
  const full = lines.join(' ');
  if (full.length <= 4000) return full;
  const overflow = full.length - 4000;
  return (
    lines[0]!.slice(0, Math.max(400, lines[0]!.length - overflow)) +
    ' … ' +
    lines.slice(1).join(' ')
  );
}
