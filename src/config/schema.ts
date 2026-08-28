/**
 * Config schema.
 *
 * Validation is strict and the error messages are written for a designer, not
 * a compiler — a typo'd palette name should say which names are legal, because
 * that is the failure people actually hit.
 */

import { z } from 'zod';
import { POSTER_ARCHETYPE_KEYS } from '../ai/artdirection.js';
import { PALETTES } from '../core/tokens.js';
import { PLATFORM_IDS, normalizePlatform } from '../core/platforms.js';

const paletteNames = Object.keys(PALETTES) as [string, ...string[]];
const platformNames = PLATFORM_IDS as [string, ...string[]];

/**
 * Which cover we are making. Everything downstream — canvas, safe zone, QA
 * crops, byte cap, prompt geometry — is derived from this one field, so a
 * config never repeats a platform's numbers.
 *
 * Aliases are accepted because `twitter`, `fb` and `whatsapp-business` are
 * what people actually write; they normalise before the enum sees them.
 */
export const PlatformSchema = z
  .preprocess((value) => {
    if (typeof value !== 'string') return value;
    return normalizePlatform(value) ?? value.trim().toLowerCase();
  }, z.enum(platformNames, {
    errorMap: () => ({
      message: `platform must be one of: ${PLATFORM_IDS.join(', ')} (aliases: twitter, fb, yt, whatsapp-business)`,
    }),
  }))
  .default('youtube');

export const AssetRoleSchema = z.enum([
  'person',
  'product',
  'object',
  'logo',
  'background',
]);

export const AssetSchema = z.object({
  path: z.string().min(1, 'asset.path cannot be empty'),
  role: AssetRoleSchema,
  cutout: z.boolean().optional(),
  /** Percentage point that must remain centred when a background is cropped. */
  focalPoint: z
    .object({
      x: z.number().min(0).max(100).default(50),
      y: z.number().min(0).max(100).default(50),
    })
    .optional(),
});

export const EffectSchema = z.object({
  name: z.enum([
    'aurora',
    'grain',
    'vignette',
    'bloom',
    'shafts',
    'chroma',
    'scanlines',
    'grade',
  ]),
  intensity: z.number().min(0).max(1).optional(),
});

/** Accept either `- aurora` or `- {name: aurora, intensity: 0.8}`. */
export const EffectInputSchema = z.union([
  z.string().transform((name) => ({ name })),
  EffectSchema,
]).pipe(EffectSchema);

/** A stat block: huge numeral, small unit, caption. YAML may hand us a bare number. */
export const StatSchema = z.object({
  value: z.union([z.string(), z.number()]).transform((v) => String(v)),
  unit: z.string().optional(),
  caption: z.string().optional(),
});

/** The bottom statement. `highlight` is a substring of `main` to mark. */
export const MissionSchema = z.object({
  main: z.string().min(1, 'mission.main cannot be empty'),
  highlight: z.string().optional(),
  sub: z.string().optional(),
});

export const PaletteOverrideSchema = z.object({
  base: z.string(),
  surface: z.string(),
  accent: z.string(),
  accentAlt: z.string(),
  ink: z.string(),
  inkMuted: z.string(),
});

export const ContentSchema = z.object({
  eyebrow: z.string().optional(),
  headline: z.string().optional(),
  subheadline: z.string().optional(),
  cta: z.string().optional(),
  /** Small supporting lines, e.g. a schedule or handle. */
  meta: z.array(z.string()).optional(),
  /** Role line rendered directly under the wordmark. */
  role: z.string().optional(),
  /** Credential pills, stacked in order. 3 is the tuned count. */
  chips: z.array(z.string()).optional(),
  /** Stat grid; `profile` lays the first 4 out as 2x2. */
  stats: z.array(StatSchema).max(4).optional(),
  /** One extra pill under the stat grid. */
  secondaryChip: z.string().optional(),
  /** Career beats, joined with the ▶ separator in a full-width row. */
  timeline: z.array(z.string()).optional(),
  mission: MissionSchema.optional(),
});

export const ExportSchema = z.object({
  format: z.enum(['jpg', 'png']).default('jpg'),
  quality: z.number().min(1).max(100).default(98),
  /**
   * Upload ceiling. Left undefined on purpose: each platform has its own cap
   * (YouTube 6 MB, Facebook 4 MB, X 2 MB, WhatsApp 5 MB) and a default here
   * would silently override it. Set it only to go *below* the platform cap.
   */
  maxBytes: z.number().int().positive().optional(),
});

export const FontsSchema = z.object({
  display: z.string().default('Clash Display'),
  body: z.string().default('Satoshi'),
});

export const AiSchema = z.object({
  /**
   * `headless` — logged-in Codex CLI + GPT Image 2 (no API key).
   * `none`     — fully local render / CSS mesh.
   */
  backend: z.enum(['none', 'headless']).default('headless'),
  /**
   * `full`    — one complete raster (artwork + Japanese type together).
   * `layered` — artwork + typography as two rasters, assembled locally.
   * `plate`   — AI paints the background; a local template sets the type.
   */
  mode: z.enum(['full', 'layered', 'plate']).default('full'),
  /**
   * Creative direction, kept verbatim. When omitted, the prompt engine
   * composes the full brief from the template, palette and the banner's copy.
   */
  prompt: z.string().optional(),
  /** Production tier communicated to the headless image-generation agent. */
  quality: z.enum(['low', 'medium', 'high', 'auto']).default('high'),
  /** Reuse an identical generated design instead of starting another job. */
  cache: z.boolean().default(true),
  /**
   * Force one composition archetype instead of letting the brief pick.
   * Keys live in src/ai/layouts.ts; omit it for varied designs.
   */
  layout: z.string().optional(),
  /**
   * Phase 2 poster archetype for full mode — the visual grammar the cover is
   * built in (`src/ai/artdirection.ts`). `auto` picks from the brief and the
   * shape of the content box, which is what a normal job wants; naming one
   * forces it, including onto a platform whose box is too short for it.
   *
   * `none` disables the archetype and craft opinions entirely (only the
   * anti-generic floor remains) — for jobs where the operator's brief plus an
   * attached reference IS a complete locked design language, e.g. a client
   * canon that must be extended, not reinterpreted.
   *
   * This is NOT `layout` above: that one drives the two-generation layered
   * path and its compositor. They can coexist because a banner only ever runs
   * one mode.
   */
  /**
   * `random` draws one archetype the platform can hold, fresh on every build
   * (Math.random — deliberately not seeded from the inputs, so two builds of
   * the same brief differ). The chosen archetype is printed in the brief
   * (`POSTER ARCHETYPE — …`), so `ybds prompt` and the job log record it.
   * Pair it with `cache: false`; a cache hit would return a raster made
   * under a different draw.
   */
  poster: z.enum(['auto', 'none', 'random', ...POSTER_ARCHETYPE_KEYS]).default('auto'),
  /** GPT Image 2 inspection/edit rounds for copy or safe-area defects. */
  repair: z.number().int().min(0).max(3).default(2),
  /**
   * How copy and subject share the band in full mode. `side` (default) is
   * one text column left of the subject; `split` centres the subject and
   * puts a text column on each side — for canons that lock "person
   * centred". It is drawn into the guide image and stated in the placement
   * block, because the model follows the picture, not a prose request.
   */
  composition: z.enum(['side', 'side-right', 'centre', 'split', 'random']).default('side'),
  /**
   * Seed for `composition: random` (and any future per-build choice). Every
   * build logs the seed it used, so pinning this reproduces a take.
   */
  seed: z.string().optional(),
});

export const QaSchema = z.object({
  /** Draw the safe-zone guides onto a separate QA image. */
  overlay: z.boolean().default(false),
  /** Also emit per-surface crops so you can see what mobile actually shows. */
  crops: z.boolean().default(false),
});

export const BannerSchema = z.object({
  name: z.string().default('banner'),
  /** youtube | facebook | x | whatsapp — decides canvas, safe zone and QA. */
  platform: PlatformSchema,
  template: z.string().default('spotlight'),
  palette: z
    .union([z.enum(paletteNames), PaletteOverrideSchema])
    .default('midnight'),
  fonts: FontsSchema.default({}),
  content: ContentSchema.default({}),
  assets: z.array(AssetSchema).default([]),
  effects: z.array(EffectInputSchema).default([
    { name: 'aurora' },
    { name: 'bloom' },
    { name: 'grain' },
    { name: 'vignette' },
    { name: 'grade' },
  ]),
  ai: AiSchema.default({}),
  export: ExportSchema.default({}),
  qa: QaSchema.default({}),
});

/**
 * Batch entries stay RAW until after the defaults merge.
 *
 * They used to be `BannerSchema.partial()`, which looks right and is not: the
 * nested objects (`ai`, `fonts`, …) still carry their field defaults, so a
 * banner written as `ai: {prompt: …}` came out of the pre-merge parse as
 * `ai: {prompt, backend: 'headless', mode: 'full', poster: 'auto', …}` — every
 * gap already filled. The merge then saw a fully-populated object and the
 * batch's `defaults.ai` never contributed a single field. Validation now
 * happens exactly once, on the merged banner, in `resolveBanners`.
 */
export const BatchSchema = z.object({
  outDir: z.string().default('out'),
  /** Values merged into every banner unless the banner overrides them. */
  defaults: z.record(z.unknown()).default({}),
  banners: z.array(z.record(z.unknown())).min(1),
});

/**
 * A config file is either one banner or a list of them. The list form is the
 * batch workflow: same assets, many variants.
 *
 * Batch MUST be tried first. Every field on BannerSchema has a default, so
 * BannerSchema matches literally any object — put it first and a batch config
 * silently parses as one empty default banner instead.
 */
export const ConfigSchema = z.union([BatchSchema, BannerSchema]);

export type Banner = z.infer<typeof BannerSchema>;
export type Asset = z.infer<typeof AssetSchema>;
export type Effect = z.infer<typeof EffectSchema>;
export type ExportOpts = z.infer<typeof ExportSchema>;
export type Config = z.infer<typeof ConfigSchema>;

/** Turn a zod error into something a human can act on. */
export function formatIssues(err: z.ZodError): string {
  return err.issues
    .map((i) => {
      const at = i.path.length > 0 ? i.path.join('.') : '(root)';
      return `  ${at}: ${i.message}`;
    })
    .join('\n');
}

/** Normalise either config form into a flat list of fully-defaulted banners. */
export function resolveBanners(config: Config): {
  outDir: string;
  banners: Banner[];
} {
  if ('banners' in config) {
    const isPlainObject = (v: unknown): v is Record<string, unknown> =>
      typeof v === 'object' && v !== null && !Array.isArray(v);
    const banners = config.banners.map((b, idx) => {
      const merged: Record<string, unknown> = { ...config.defaults, ...b };
      /* Settings-like blocks merge PER FIELD, so a banner that sets only
         `ai.prompt` keeps the batch's `ai.mode`, `ai.poster` etc. Creative
         payload (`content`, `assets`, `effects`, `palette`, `template`)
         still replaces wholesale — merging a default headline into a banner
         that wrote its own copy would be far worse than the bug this fixes. */
      for (const key of ['ai', 'fonts', 'export', 'qa'] as const) {
        const base = config.defaults[key];
        const own = b[key];
        if (isPlainObject(base) && isPlainObject(own)) {
          merged[key] = { ...base, ...own };
        }
      }
      // Name collisions would silently overwrite output files.
      if (!merged.name) merged.name = `banner-${idx + 1}`;
      return BannerSchema.parse(merged);
    });
    return { outDir: config.outDir, banners };
  }
  return { outDir: 'out', banners: [config] };
}
