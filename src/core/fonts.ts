/**
 * Font pipeline.
 *
 * Fonts are inlined into the render HTML as base64 `@font-face` sources rather
 * than linked. Chromium then has zero network work to do, which removes the
 * single biggest source of nondeterministic renders (a font arriving after
 * first paint and silently falling back to Arial).
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

export interface FontFamilySpec {
  /** CSS family name used in templates. */
  family: string;
  /** Where to fetch it from, for `ybds fonts`. */
  source: 'fontshare' | 'google';
  /** Weights to fetch. */
  weights: number[];
  /** Fontshare/Google slug. */
  slug: string;
  /** What this face is for, so template authors pick deliberately. */
  role: string;
}

/**
 * Curated set. All of these are licensed for commercial use — Fontshare faces
 * are free for commercial work, Google faces are OFL. Nothing here needs a
 * per-seat license, which matters because banners get published publicly.
 */
export const FONT_REGISTRY: FontFamilySpec[] = [
  {
    family: 'Clash Display',
    source: 'fontshare',
    slug: 'clash-display',
    weights: [500, 600, 700],
    role: 'High-impact display headlines. Tight, confident, slightly editorial.',
  },
  {
    family: 'Satoshi',
    source: 'fontshare',
    slug: 'satoshi',
    weights: [400, 500, 700, 900],
    role: 'Workhorse geometric sans. Subtitles, body, UI-ish detail.',
  },
  {
    family: 'General Sans',
    source: 'fontshare',
    slug: 'general-sans',
    weights: [400, 500, 600],
    role: 'Neutral supporting sans. Eyebrows and captions.',
  },
  {
    family: 'Boska',
    source: 'fontshare',
    slug: 'boska',
    weights: [400, 700],
    role: 'High-contrast serif for luxury / editorial banners.',
  },
  {
    family: 'Bricolage Grotesque',
    source: 'google',
    slug: 'Bricolage+Grotesque:wght@400;700;800',
    weights: [400, 700, 800],
    role: 'Characterful variable grotesque. Creator-brand energy.',
  },
  {
    family: 'Instrument Serif',
    source: 'google',
    slug: 'Instrument+Serif:ital@0;1',
    weights: [400],
    role: 'Elegant serif accent, especially in italic, for pull-quotes.',
  },
];

const FONT_DIR = path.resolve(process.cwd(), 'assets', 'fonts');

/** Map a filename weight hint to a numeric CSS weight. */
function inferWeight(filename: string): number {
  const f = filename.toLowerCase();
  if (/(black|heavy|900)/.test(f)) return 900;
  if (/(extrabold|800)/.test(f)) return 800;
  if (/(bold|700)/.test(f)) return 700;
  if (/(semibold|600)/.test(f)) return 600;
  if (/(medium|500)/.test(f)) return 500;
  if (/(light|300)/.test(f)) return 300;
  if (/(thin|200|100)/.test(f)) return 200;
  return 400;
}

function inferStyle(filename: string): 'normal' | 'italic' {
  return /italic|oblique/i.test(filename) ? 'italic' : 'normal';
}

function mimeFor(ext: string): string {
  switch (ext) {
    case '.woff2':
      return 'font/woff2';
    case '.woff':
      return 'font/woff';
    case '.ttf':
      return 'font/ttf';
    case '.otf':
      return 'font/otf';
    default:
      return 'application/octet-stream';
  }
}

function formatFor(ext: string): string {
  switch (ext) {
    case '.woff2':
      return 'woff2';
    case '.woff':
      return 'woff';
    case '.ttf':
      return 'truetype';
    case '.otf':
      return 'opentype';
    default:
      return 'woff2';
  }
}

export interface LoadedFonts {
  css: string;
  families: string[];
  missing: string[];
}

/**
 * Build inlined `@font-face` CSS from whatever is on disk under assets/fonts.
 * Layout: assets/fonts/<Family Name>/<any>.woff2
 *
 * Missing families are reported rather than thrown — a banner should still
 * render (with a fallback stack) so the user sees layout, not a crash.
 */
export async function loadFontCss(): Promise<LoadedFonts> {
  const css: string[] = [];
  const families: string[] = [];
  const missing: string[] = [];

  if (!existsSync(FONT_DIR)) {
    return {
      css: '',
      families: [],
      missing: FONT_REGISTRY.map((f) => f.family),
    };
  }

  const entries = await readdir(FONT_DIR, { withFileTypes: true });
  const dirs = entries.filter((e) => e.isDirectory()).map((e) => e.name);

  for (const spec of FONT_REGISTRY) {
    const dirName = dirs.find(
      (d) => d.toLowerCase() === spec.family.toLowerCase()
    );
    if (!dirName) {
      missing.push(spec.family);
      continue;
    }
    const dir = path.join(FONT_DIR, dirName);
    const files = (await readdir(dir)).filter((f) =>
      /\.(woff2?|ttf|otf)$/i.test(f)
    );
    if (files.length === 0) {
      missing.push(spec.family);
      continue;
    }

    for (const file of files) {
      const full = path.join(dir, file);
      const info = await stat(full);
      if (!info.isFile() || info.size === 0) continue;
      const ext = path.extname(file).toLowerCase();
      const b64 = (await readFile(full)).toString('base64');
      css.push(
        `@font-face{font-family:'${spec.family}';` +
          `src:url(data:${mimeFor(ext)};base64,${b64}) format('${formatFor(ext)}');` +
          `font-weight:${inferWeight(file)};font-style:${inferStyle(file)};font-display:block;}`
      );
    }
    families.push(spec.family);
  }

  return { css: css.join('\n'), families, missing };
}

/**
 * Fallback stack used when a chosen family is not installed. Ordered so the
 * substitute at least keeps the same *category* of shape.
 */
export const FALLBACK_STACK =
  "'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif";

export const SERIF_FALLBACK_STACK =
  "'Georgia', 'Times New Roman', Times, serif";

/** JP faces are never bundled — fall through to the OS. Heavy-capable faces first. */
export const JP_FALLBACK_STACK =
  "'Yu Gothic UI','Yu Gothic','Meiryo','Noto Sans JP','Hiragino Sans','MS PGothic'";
export const JP_SERIF_FALLBACK_STACK =
  "'Yu Mincho','Hiragino Mincho ProN','Noto Serif JP','MS PMincho'";

/** Quote a family and append the right fallback category. */
export function fontStack(family: string): string {
  const spec = FONT_REGISTRY.find(
    (f) => f.family.toLowerCase() === family.toLowerCase()
  );
  const isSerif = spec ? /serif|boska/i.test(spec.slug + spec.family) : false;
  const jp = isSerif ? JP_SERIF_FALLBACK_STACK : JP_FALLBACK_STACK;
  const latin = isSerif ? SERIF_FALLBACK_STACK : FALLBACK_STACK;
  return `'${family}', ${jp}, ${latin}`;
}
