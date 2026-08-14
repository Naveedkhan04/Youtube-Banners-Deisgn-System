/**
 * Rasterizer.
 *
 * Chromium is the renderer because nothing else gives this quality of type
 * layout for free: real kerning, ligatures, optical sizing, backdrop-filter,
 * blend modes and filters. It renders at 2x and downsamples once for cleaner
 * glyph coverage and compositing edges at the 2560x1440 delivery size.
 *
 * The browser is launched once and reused, because launch cost dominates a
 * batch of banners.
 */

import { chromium, type Browser, type Page } from 'playwright';
import sharp from 'sharp';
import { CANVAS, CONTENT_BOX, TEXT_SAFE, geometryCssVars } from './canvas.js';
import { tokenCssVars, type Palette } from './tokens.js';
import { JP_FALLBACK_STACK, loadFontCss, fontStack } from './fonts.js';
import {
  composeEffects,
  glassPanelCss,
  gradientTextCss,
  subjectTreatmentCss,
  type EffectConfig,
} from './effects.js';

let browserPromise: Promise<Browser> | null = null;
const RENDER_SCALE = 2;

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = chromium.launch({
      args: [
        // Deterministic rasterisation across machines.
        '--force-color-profile=srgb',
        '--disable-lcd-text',
        '--font-render-hinting=none',
        '--disable-dev-shm-usage',
      ],
    });
  }
  return browserPromise;
}

export async function closeBrowser(): Promise<void> {
  if (browserPromise) {
    const b = await browserPromise;
    await b.close();
    browserPromise = null;
  }
}

function cssVarBlock(vars: Record<string, string>): string {
  return Object.entries(vars)
    .map(([k, v]) => `${k}:${v};`)
    .join('');
}

export interface DocumentInput {
  bodyHtml: string;
  templateCss: string;
  palette: Palette;
  effects: EffectConfig[];
  fonts: { display: string; body: string };
  /** Extra CSS variables the template needs (e.g. subject mask URL). */
  extraVars?: Record<string, string>;
}

/** Cached across banners in a batch; base64 fonts are expensive to rebuild. */
let fontCssCache: string | null = null;
let fontMissingCache: string[] = [];

export async function fontStatus(): Promise<{ missing: string[] }> {
  if (fontCssCache === null) {
    const loaded = await loadFontCss();
    fontCssCache = loaded.css;
    fontMissingCache = loaded.missing;
  }
  return { missing: fontMissingCache };
}

export async function buildDocument(input: DocumentInput): Promise<string> {
  if (fontCssCache === null) {
    const loaded = await loadFontCss();
    fontCssCache = loaded.css;
    fontMissingCache = loaded.missing;
  }

  const fx = composeEffects(input.effects, input.palette);

  const vars = {
    ...geometryCssVars(),
    ...tokenCssVars(input.palette),
    '--font-display': fontStack(input.fonts.display),
    '--font-body': fontStack(input.fonts.body),
    '--font-jp': `${JP_FALLBACK_STACK}, ${fontStack(input.fonts.body)}`,
    ...(input.extraVars ?? {}),
  };

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
${fontCssCache}

*,*::before,*::after{box-sizing:border-box;margin:0;padding:0;}

html,body{
  width:${CANVAS.width}px;height:${CANVAS.height}px;
  overflow:hidden;background:${input.palette.base};
  /* Chromium's default subpixel AA fringes coloured text on gradients. */
  -webkit-font-smoothing:antialiased;
  text-rendering:geometricPrecision;
  font-kerning:normal;
  font-variant-ligatures:common-ligatures contextual;
}

#stage{
  ${cssVarBlock(vars)}
  position:relative;
  width:${CANVAS.width}px;height:${CANVAS.height}px;
  overflow:hidden;
  font-family:var(--font-body);
  color:var(--c-ink);
  isolation:isolate;
}

/* Effect layers sit below content but above the base fill. */
#fx-under{position:absolute;inset:0;z-index:0;}
#fx-over{position:absolute;inset:0;z-index:30;pointer-events:none;}
#content{position:absolute;inset:0;z-index:20;}

/* The safe box is a real element so templates can anchor to it directly. */
.safe-area{
  position:absolute;
  left:var(--safe-x);top:var(--safe-y);
  width:var(--safe-w);height:var(--safe-h);
}

${glassPanelCss(input.palette)}
${gradientTextCss(input.palette)}
${subjectTreatmentCss(input.palette)}
${fx.css}
${input.templateCss}
</style>
</head>
<body>
<div id="stage">
  <div id="fx-under">${fx.html}</div>
  <div id="content">${input.bodyHtml}</div>
  <div id="fx-over"></div>
</div>
</body>
</html>`;
}

/**
 * Move the atmosphere layers (grain / vignette / grade / chroma) above content.
 *
 * Composing them under the subject would let the subject sit outside the
 * grade, which is exactly the "pasted on" look the effect stack exists to
 * prevent. Done in the page so it stays a pure CSS concern.
 */
const LIFT_OVERLAYS = `
(() => {
  const over = document.getElementById('fx-over');
  const lift = ['.fx-grain','.fx-vignette','.fx-grade','.fx-chroma','.fx-scanlines'];
  for (const sel of lift) {
    const el = document.querySelector(sel);
    if (el && over) over.appendChild(el);
  }
})();
`;

/**
 * Shrink any [data-fit] block until it fits its safe-area parent.
 *
 * The text-safe box is 1544x423 — barely 343px of usable height once padding
 * is removed. A two-line headline at the default display size already fills
 * that, so a long headline WILL overflow and get cropped on mobile. Rather
 * than force every caller to hand-tune font sizes per banner, measure the real
 * laid-out block and scale it down to fit.
 *
 * Scaling via transform keeps type crisp: Chromium rasterises after the
 * transform, so glyphs are rendered at their final size, not resampled.
 */
const FIT_CONTENT = `
(() => {
  const MIN_SCALE = 0.45;
  for (const el of document.querySelectorAll('[data-fit]')) {
    const parent = el.closest('.safe-area');
    if (!parent) continue;

    const pad = parseFloat(getComputedStyle(parent).getPropertyValue('--safe-pad')) || 0;
    const availH = parent.clientHeight - pad * 2;
    const availW = parent.clientWidth - pad * 2;

    // Reset any prior transform before measuring natural size.
    el.style.transform = '';
    const rect = el.getBoundingClientRect();
    if (rect.height <= availH && rect.width <= availW) continue;

    const scale = Math.max(
      MIN_SCALE,
      Math.min(availH / rect.height, availW / rect.width)
    );
    el.style.transformOrigin = el.dataset.fitOrigin || 'left center';
    el.style.transform = 'scale(' + scale.toFixed(4) + ')';
    el.dataset.fitApplied = scale.toFixed(4);
  }

  /* [data-fit-self]: a nowrap line inside a fixed-width column. The column's
     rect never grows when its text overflows, so the safe-area fit above
     cannot see the problem — scale the line against its own parent instead. */
  for (const el of document.querySelectorAll('[data-fit-self]')) {
    const parent = el.parentElement;
    if (!parent) continue;
    el.style.transform = '';
    const budget = parent.clientWidth;
    const natural = el.scrollWidth;
    if (natural <= budget) continue;
    const scale = Math.max(MIN_SCALE, budget / natural);
    el.style.transformOrigin = 'left center';
    el.style.transform = 'scale(' + scale.toFixed(4) + ')';
    el.dataset.fitApplied = scale.toFixed(4);
  }
})();
`;

export interface RasterizeOptions {
  /** Emit a transparent background instead of the palette base. */
  transparent?: boolean;
}

export interface LayoutIssue {
  role: 'content' | 'subject';
  message: string;
}

export interface LayoutReport {
  ok: boolean;
  note: string;
  issues: LayoutIssue[];
}

export interface RasterizeResult {
  png: Buffer;
  layout: LayoutReport;
}

const INSPECT_SAFE_LAYOUT = `
(() => {
  const safe = ${JSON.stringify(TEXT_SAFE)};
  const content = ${JSON.stringify(CONTENT_BOX)};
  const issues = [];
  const tolerance = 1.5;
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  };
  const contains = (outer, inner) =>
    inner.x >= outer.x - tolerance &&
    inner.y >= outer.y - tolerance &&
    inner.x + inner.width <= outer.x + outer.width + tolerance &&
    inner.y + inner.height <= outer.y + outer.height + tolerance;
  const visibleFraction = (outer, inner) => {
    const x1 = Math.max(outer.x, inner.x);
    const y1 = Math.max(outer.y, inner.y);
    const x2 = Math.min(outer.x + outer.width, inner.x + inner.width);
    const y2 = Math.min(outer.y + outer.height, inner.y + inner.height);
    const area = inner.width * inner.height;
    return area <= 0 ? 0 : Math.max(0, x2 - x1) * Math.max(0, y2 - y1) / area;
  };

  for (const el of document.querySelectorAll('[data-safe="content"]')) {
    const rect = rectOf(el);
    if (!contains(content, rect)) {
      issues.push({
        role: 'content',
        message: 'critical copy/logo exceeds the padded ' + content.width + 'x' + content.height + ' content box',
      });
    }
    const applied = Number(el.getAttribute('data-fit-applied') || '1');
    if (applied < 0.58) {
      issues.push({
        role: 'content',
        message: 'copy only fits at ' + Math.round(applied * 100) + '% scale; shorten the headline or supporting copy',
      });
    }
  }

  for (const el of document.querySelectorAll('[data-safe="subject"]')) {
    const rect = rectOf(el);
    const visible = visibleFraction(safe, rect);
    const minimum = Number(el.getAttribute('data-safe-min-visible') || '0.98');
    if (visible + 0.001 < minimum) {
      issues.push({
        role: 'subject',
        message: 'only ' + Math.round(visible * 100) + '% of the primary subject survives the mobile crop (minimum ' + Math.round(minimum * 100) + '%)',
      });
    }
    if (el.getAttribute('data-safe-overlap') !== 'allow') {
      const subjectRect = rect;
      for (const contentEl of document.querySelectorAll('[data-safe="content"]')) {
        const contentRect = rectOf(contentEl);
        const x1 = Math.max(subjectRect.x, contentRect.x);
        const y1 = Math.max(subjectRect.y, contentRect.y);
        const x2 = Math.min(subjectRect.x + subjectRect.width, contentRect.x + contentRect.width);
        const y2 = Math.min(subjectRect.y + subjectRect.height, contentRect.y + contentRect.height);
        const overlap = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
        const smaller = Math.min(
          subjectRect.width * subjectRect.height,
          contentRect.width * contentRect.height
        );
        if (smaller > 0 && overlap / smaller > 0.08) {
          issues.push({
            role: 'subject',
            message: 'primary subject overlaps critical copy; choose a shorter headline or a different template',
          });
          break;
        }
      }
    }
  }
  return issues;
})();
`;

/** Render and prove safe placement from the actual, font-resolved DOM. */
export async function rasterizeWithReport(
  html: string,
  options: RasterizeOptions = {}
): Promise<RasterizeResult> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: CANVAS.width, height: CANVAS.height },
    // Render glyphs and compositing at 2x, then downsample once. This gives
    // text, diagonal edges and thin rules much cleaner coverage than a direct
    // 1x screenshot while retaining YouTube's exact output dimensions.
    deviceScaleFactor: RENDER_SCALE,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });

  let page: Page | null = null;
  try {
    page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(LIFT_OVERLAYS);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(FIT_CONTENT);

    const issues = (await page.evaluate(INSPECT_SAFE_LAYOUT)) as LayoutIssue[];
    await page.waitForTimeout(150);
    const supersampled = await page.screenshot({
      type: 'png',
      omitBackground: options.transparent ?? false,
      scale: 'device',
      clip: { x: 0, y: 0, width: CANVAS.width, height: CANVAS.height },
    });
    const png = await sharp(supersampled)
      .resize(CANVAS.width, CANVAS.height, {
        fit: 'fill',
        kernel: sharp.kernel.lanczos3,
      })
      .png({ compressionLevel: 9, palette: false })
      .toBuffer();
    const ok = issues.length === 0;
    return {
      png,
      layout: {
        ok,
        note: ok
          ? `critical content is inside the ${TEXT_SAFE.width}x${TEXT_SAFE.height} mobile-safe area`
          : issues.map((issue) => issue.message).join('; '),
        issues,
      },
    };
  } finally {
    await page?.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

export async function rasterize(
  html: string,
  options: RasterizeOptions = {}
): Promise<Buffer> {
  return (await rasterizeWithReport(html, options)).png;
}

/** Escape user-supplied text before it enters the template HTML. */
export function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
