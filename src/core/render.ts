/**
 * Rasterizer.
 *
 * Chromium is the renderer because nothing else gives this quality of type
 * layout for free: real kerning, ligatures, optical sizing, backdrop-filter,
 * blend modes and filters — all at 2560x1440 with no scaling artefacts.
 *
 * The browser is launched once and reused, because launch cost dominates a
 * batch of banners.
 */

import { chromium, type Browser, type Page } from 'playwright';
import { CANVAS, geometryCssVars } from './canvas.js';
import { tokenCssVars, type Palette } from './tokens.js';
import { loadFontCss, fontStack } from './fonts.js';
import {
  composeEffects,
  glassPanelCss,
  gradientTextCss,
  subjectTreatmentCss,
  type EffectConfig,
} from './effects.js';

let browserPromise: Promise<Browser> | null = null;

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
 * The text-safe box is 1546x423 — barely 343px of usable height once padding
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
})();
`;

export interface RasterizeOptions {
  /** Emit a transparent background instead of the palette base. */
  transparent?: boolean;
}

export async function rasterize(
  html: string,
  options: RasterizeOptions = {}
): Promise<Buffer> {
  const browser = await getBrowser();
  const context = await browser.newContext({
    viewport: { width: CANVAS.width, height: CANVAS.height },
    deviceScaleFactor: 1,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });

  let page: Page | null = null;
  try {
    page = await context.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(LIFT_OVERLAYS);

    // Fonts are inlined, so this resolves immediately — but it is the only
    // reliable signal that layout used the real faces and not a fallback.
    await page.evaluate(() => document.fonts.ready);

    // Must run after fonts.ready: measuring against a fallback face gives the
    // wrong natural height and the fit would be computed off the wrong metrics.
    await page.evaluate(FIT_CONTENT);

    // Let blur/backdrop-filter compositing settle before capture.
    await page.waitForTimeout(150);

    return await page.screenshot({
      type: 'png',
      omitBackground: options.transparent ?? false,
      clip: { x: 0, y: 0, width: CANVAS.width, height: CANVAS.height },
    });
  } finally {
    await page?.close().catch(() => {});
    await context.close().catch(() => {});
  }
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
