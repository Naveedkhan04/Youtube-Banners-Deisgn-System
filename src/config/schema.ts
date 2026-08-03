/**
 * Config schema.
 *
 * Validation is strict and the error messages are written for a designer, not
 * a compiler — a typo'd palette name should say which names are legal, because
 * that is the failure people actually hit.
 */

import { z } from 'zod';
import { PALETTES } from '../core/tokens.js';

const paletteNames = Object.keys(PALETTES) as [string, ...string[]];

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
});

export const ExportSchema = z.object({
  format: z.enum(['jpg', 'png']).default('jpg'),
  quality: z.number().min(1).max(100).default(92),
  /** YouTube's hard cap. Lower it if you want a smaller upload. */
  maxBytes: z.number().int().positive().default(6 * 1024 * 1024),
});

export const FontsSchema = z.object({
  display: z.string().default('Clash Display'),
  body: z.string().default('Satoshi'),
});

export const AiSchema = z.object({
  /** Which backend generates the background plate, if any. */
  backend: z.enum(['none', 'gemini', 'openai']).default('none'),
  prompt: z.string().optional(),
  /** Reuse a cached generation instead of re-billing an API call. */
  cache: z.boolean().default(true),
});

export const QaSchema = z.object({
  /** Draw the safe-zone guides onto a separate QA image. */
  overlay: z.boolean().default(false),
  /** Also emit per-surface crops so you can see what mobile actually shows. */
  crops: z.boolean().default(false),
});

export const BannerSchema = z.object({
  name: z.string().default('banner'),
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

export const BatchSchema = z.object({
  outDir: z.string().default('out'),
  /** Values merged into every banner unless the banner overrides them. */
  defaults: BannerSchema.partial().default({}),
  banners: z.array(BannerSchema.partial()).min(1),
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
    const banners = config.banners.map((b, idx) => {
      const merged = { ...config.defaults, ...b };
      // Name collisions would silently overwrite output files.
      if (!merged.name) merged.name = `banner-${idx + 1}`;
      return BannerSchema.parse(merged);
    });
    return { outDir: config.outDir, banners };
  }
  return { outDir: 'out', banners: [config] };
}
