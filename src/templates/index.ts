/**
 * Template registry.
 *
 * A template owns layout and nothing else. Colour comes from the palette,
 * atmosphere from the effect stack, and type sizing from the tokens — so any
 * template can be recombined with any palette and still hold together.
 *
 * Two rules every template must follow:
 *   1. Headline, CTA and logo live inside `.safe-area`.
 *   2. The text block carries `data-fit` so it is scaled down rather than
 *      cropped when the copy is long.
 */

import { esc } from '../core/render.js';
import type { Palette } from '../core/tokens.js';
import type { ProcessedAsset } from '../assets/pipeline.js';
import { pickAsset } from '../assets/pipeline.js';
import { withAlpha } from '../core/effects.js';

export interface TemplateContent {
  eyebrow?: string;
  headline?: string;
  subheadline?: string;
  cta?: string;
  meta?: string[];
}

export interface TemplateContext {
  content: TemplateContent;
  assets: ProcessedAsset[];
  palette: Palette;
}

export interface TemplateOutput {
  html: string;
  css: string;
  extraVars?: Record<string, string>;
}

export interface Template {
  name: string;
  description: string;
  render(ctx: TemplateContext): TemplateOutput;
}

/** Subject markup + the mask var its rim light needs. */
function subject(asset: ProcessedAsset | undefined): {
  html: string;
  vars: Record<string, string>;
} {
  if (!asset) return { html: '', vars: {} };
  return {
    html: `<div class="fx-subject subject">
      <img src="${asset.dataUri}" alt="">
      <div class="fx-rim"></div>
      <div class="fx-contact"></div>
    </div>`,
    vars: { '--subject-mask': `url("${asset.dataUri}")` },
  };
}

/**
 * Brand row: logo and eyebrow side by side.
 *
 * The logo is deliberately inline rather than absolutely positioned in a
 * corner. At 423px tall there is no free corner inside the safe box — an
 * absolute logo lands on top of the headline.
 */
function brandRow(
  logo: ProcessedAsset | undefined,
  eyebrow: string | undefined
): string {
  if (!logo && !eyebrow) return '';
  return `<div class="brand">
    ${logo ? `<img class="logo" src="${logo.dataUri}" alt="">` : ''}
    ${logo && eyebrow ? `<span class="brand-sep"></span>` : ''}
    ${eyebrow ? `<span class="eyebrow">${esc(eyebrow)}</span>` : ''}
  </div>`;
}

function metaHtml(meta: string[] | undefined): string {
  if (!meta || meta.length === 0) return '';
  return `<div class="meta">${meta
    .map((m) => `<span class="meta-item">${esc(m)}</span>`)
    .join('<span class="meta-dot"></span>')}</div>`;
}

/** Shared brand-row styling; every template uses the same lockup. */
function brandCss(palette: Palette): string {
  return `
    .brand{display:flex;align-items:center;gap:var(--s-sm);}
    /* --logo-filter is set by the build step when the logo would otherwise
       vanish into a same-brightness background (white mark on a light palette). */
    .logo{height:44px;width:auto;object-fit:contain;
      filter:var(--logo-filter, none) drop-shadow(0 6px 16px rgba(0,0,0,0.28));}
    .brand-sep{width:1.5px;height:26px;background:${withAlpha(palette.ink, 0.28)};}
    .eyebrow{font-family:var(--font-body);
      font-size:var(--t-eyebrow-size);font-weight:var(--t-eyebrow-weight);
      letter-spacing:var(--t-eyebrow-track);text-transform:uppercase;
      color:var(--c-accent-alt);white-space:nowrap;}
  `;
}

/* ------------------------------------------------------------------ */
/* spotlight — subject right, type left. The default creator layout.   */
/* ------------------------------------------------------------------ */

const spotlight: Template = {
  name: 'spotlight',
  description:
    'Subject on the right, stacked type on the left. Highest-contrast, works for faces and products.',
  render({ content, assets, palette }) {
    const person = pickAsset(assets, ['person', 'product', 'object']);
    const s = subject(person);

    const html = `
      ${s.html}
      <div class="safe-area">
        <div class="col" data-fit>
          ${brandRow(pickAsset(assets, ['logo']), content.eyebrow)}
          ${content.headline ? `<h1 class="headline fx-gradient-text">${esc(content.headline)}</h1>` : ''}
          ${content.subheadline ? `<p class="sub">${esc(content.subheadline)}</p>` : ''}
          <div class="row">
            ${content.cta ? `<div class="cta">${esc(content.cta)}</div>` : ''}
            ${metaHtml(content.meta)}
          </div>
        </div>
      </div>
    `;

    const css = `
      ${brandCss(palette)}
      /* Subject is anchored to the canvas, not the safe box: it is allowed to
         bleed past the mobile crop because it is not load-bearing content. */
      .subject{position:absolute;right:7%;bottom:0;height:94%;width:34%;z-index:10;}
      .safe-area{display:flex;align-items:center;}
      .col{display:flex;flex-direction:column;gap:var(--s-sm);
        padding-left:var(--safe-pad);max-width:58%;}
      .headline{font-family:var(--font-display);
        font-size:var(--t-display-size);line-height:var(--t-display-lh);
        letter-spacing:var(--t-display-track);font-weight:var(--t-display-weight);
        text-wrap:balance;}
      .sub{font-family:var(--font-body);
        font-size:var(--t-subtitle-size);line-height:var(--t-subtitle-lh);
        letter-spacing:var(--t-subtitle-track);font-weight:var(--t-subtitle-weight);
        color:var(--c-ink-muted);max-width:24ch;}
      .row{display:flex;align-items:center;gap:var(--s-md);margin-top:var(--s-xs);}
      .cta{font-family:var(--font-body);font-size:var(--t-caption-size);
        font-weight:700;letter-spacing:0.08em;text-transform:uppercase;
        padding:14px 32px;border-radius:var(--r-pill);
        background:var(--c-accent);color:${palette.base};white-space:nowrap;
        box-shadow:0 14px 36px ${withAlpha(palette.accent, 0.45)};}
      .meta{display:flex;align-items:center;gap:var(--s-sm);
        font-size:var(--t-caption-size);color:var(--c-ink-muted);
        letter-spacing:0.04em;white-space:nowrap;}
      .meta-dot{width:5px;height:5px;border-radius:50%;
        background:var(--c-ink-muted);opacity:0.5;}
    `;

    return { html, css, extraVars: s.vars };
  },
};

/* ------------------------------------------------------------------ */
/* centered — subject centred, type above and below. Crop-proof.       */
/* ------------------------------------------------------------------ */

const centered: Template = {
  name: 'centered',
  description:
    'Subject centred with type above and below. Safest for heavy cropping — everything is already mid-canvas.',
  render({ content, assets, palette }) {
    const person = pickAsset(assets, ['person', 'product', 'object']);
    const s = subject(person);

    const html = `
      <div class="backdrop-word">${esc(content.headline ?? '')}</div>
      ${s.html}
      <div class="scrim"></div>
      <div class="safe-area">
        <div class="stack" data-fit data-fit-origin="center center">
          ${brandRow(pickAsset(assets, ['logo']), content.eyebrow)}
          ${content.headline ? `<h1 class="headline">${esc(content.headline)}</h1>` : ''}
          ${content.subheadline ? `<p class="sub">${esc(content.subheadline)}</p>` : ''}
          ${metaHtml(content.meta)}
        </div>
      </div>
    `;

    const css = `
      ${brandCss(palette)}
      /* Oversized ghost word behind the subject builds depth without adding
         another asset. Kept very low contrast so it never competes. */
      .backdrop-word{position:absolute;left:50%;top:44%;transform:translate(-50%,-50%);
        font-family:var(--font-display);font-size:480px;font-weight:800;
        letter-spacing:-0.05em;white-space:nowrap;
        color:${withAlpha(palette.ink, 0.05)};
        z-index:5;text-transform:uppercase;}
      .subject{position:absolute;left:50%;bottom:0;transform:translateX(-50%);
        height:86%;width:30%;z-index:10;}
      /* Scrim between subject and type.
         This layout centres both the subject and the copy, so they compete for
         the same pixels by construction. Where exactly a subject's face lands
         depends on its aspect ratio — object-fit:contain renders the image
         smaller than its box — so position tuning cannot be relied on. Darken
         the band behind the type instead and legibility holds for any asset. */
      /* Spans the full canvas, not just the safe band: the gradient needs room
         to fall off. Clipped to the band it terminates mid-ramp and leaves a
         hard horizontal edge across the banner. The safe band is already
         vertically centred, so a 50% 50% origin sits exactly on the type. */
      .scrim{position:absolute;inset:0;z-index:15;pointer-events:none;
        background:radial-gradient(ellipse 42% 24% at 50% 50%,
          ${withAlpha(palette.base, 0.86)} 0%,
          ${withAlpha(palette.base, 0.60)} 48%,
          transparent 82%);}
      .safe-area{display:flex;flex-direction:column;justify-content:center;
        align-items:center;z-index:20;}
      .stack{display:flex;flex-direction:column;align-items:center;
        gap:var(--s-sm);}
      .brand{justify-content:center;}
      .headline{font-family:var(--font-display);
        font-size:var(--t-headline-size);line-height:var(--t-headline-lh);
        letter-spacing:var(--t-headline-track);font-weight:var(--t-headline-weight);
        text-align:center;text-wrap:balance;
        text-shadow:0 12px 40px rgba(0,0,0,0.55);}
      .sub{font-size:var(--t-body-size);color:var(--c-ink-muted);text-align:center;}
      .meta{display:flex;align-items:center;gap:var(--s-sm);
        font-size:var(--t-caption-size);color:var(--c-ink-muted);
        letter-spacing:0.12em;text-transform:uppercase;}
      .meta-dot{width:5px;height:5px;border-radius:50%;
        background:var(--c-accent);}
    `;

    return { html, css, extraVars: s.vars };
  },
};

/* ------------------------------------------------------------------ */
/* split — diagonal split with a frosted-glass type panel.             */
/* ------------------------------------------------------------------ */

const split: Template = {
  name: 'split',
  description:
    'Diagonal split with a frosted-glass type panel. Editorial and structured; good for series branding.',
  render({ content, assets, palette }) {
    const person = pickAsset(assets, ['person', 'product', 'object']);
    const s = subject(person);

    const html = `
      <div class="split-fill"></div>
      ${s.html}
      <div class="safe-area">
        <div class="panel fx-glass" data-fit>
          ${brandRow(pickAsset(assets, ['logo']), content.eyebrow)}
          ${content.headline ? `<h1 class="headline">${esc(content.headline)}</h1>` : ''}
          ${content.subheadline ? `<p class="sub">${esc(content.subheadline)}</p>` : ''}
          <div class="row">
            ${content.cta ? `<div class="cta">${esc(content.cta)}</div>` : ''}
            ${metaHtml(content.meta)}
          </div>
        </div>
      </div>
    `;

    const css = `
      ${brandCss(palette)}
      .split-fill{position:absolute;inset:0;z-index:4;
        background:linear-gradient(102deg,
          ${withAlpha(palette.base, 0.94)} 0%,
          ${withAlpha(palette.base, 0.88)} 44%,
          transparent 64%);}
      .subject{position:absolute;right:5%;bottom:0;height:100%;width:38%;z-index:3;}
      .safe-area{display:flex;align-items:center;z-index:20;}
      .panel{padding:var(--s-lg);border-radius:var(--r-lg);
        display:flex;flex-direction:column;gap:var(--s-sm);
        max-width:58%;}
      .headline{font-family:var(--font-display);
        font-size:var(--t-title-size);line-height:var(--t-title-lh);
        letter-spacing:var(--t-title-track);font-weight:var(--t-title-weight);
        text-wrap:balance;}
      .sub{font-size:var(--t-body-size);line-height:var(--t-body-lh);
        color:var(--c-ink-muted);max-width:32ch;}
      .row{display:flex;align-items:center;gap:var(--s-md);margin-top:var(--s-xs);}
      .cta{font-size:var(--t-caption-size);font-weight:700;
        letter-spacing:0.08em;text-transform:uppercase;
        padding:14px 30px;border-radius:var(--r-pill);white-space:nowrap;
        background:var(--c-accent);color:${palette.base};}
      .meta{display:flex;align-items:center;gap:var(--s-sm);
        font-size:var(--t-caption-size);color:var(--c-ink-muted);white-space:nowrap;}
      .meta-dot{width:5px;height:5px;border-radius:50%;background:var(--c-ink-muted);}
    `;

    return { html, css, extraVars: s.vars };
  },
};

/* ------------------------------------------------------------------ */
/* showcase — product hero with reflection and spec chips.             */
/* ------------------------------------------------------------------ */

const showcase: Template = {
  name: 'showcase',
  description:
    'Product hero with a floor reflection and spec chips. Built for objects rather than faces.',
  render({ content, assets, palette }) {
    const product = pickAsset(assets, ['product', 'object', 'person']);
    const s = subject(product);
    const chips = (content.meta ?? [])
      .map((m) => `<span class="chip">${esc(m)}</span>`)
      .join('');

    const html = `
      <div class="floor"></div>
      ${s.html}
      ${product ? `<img class="reflection" src="${product.dataUri}" alt="">` : ''}
      <div class="safe-area">
        <div class="col" data-fit>
          ${brandRow(pickAsset(assets, ['logo']), content.eyebrow)}
          ${content.headline ? `<h1 class="headline fx-gradient-text">${esc(content.headline)}</h1>` : ''}
          ${content.subheadline ? `<p class="sub">${esc(content.subheadline)}</p>` : ''}
          <div class="row">
            ${content.cta ? `<div class="cta">${esc(content.cta)}</div>` : ''}
            ${chips ? `<div class="chips">${chips}</div>` : ''}
          </div>
        </div>
      </div>
    `;

    const css = `
      ${brandCss(palette)}
      .floor{position:absolute;left:0;right:0;bottom:0;height:34%;z-index:2;
        background:linear-gradient(180deg, transparent 0%, ${withAlpha(palette.accent, 0.1)} 60%, transparent 100%);}
      .subject{position:absolute;right:9%;bottom:28%;height:58%;width:30%;z-index:10;}
      /* Mirrored, faded copy sells a physical surface under the product. */
      .reflection{position:absolute;right:9%;bottom:9%;height:19%;width:30%;
        object-fit:contain;object-position:top center;
        transform:scaleY(-1);opacity:0.22;z-index:9;
        filter:blur(6px);
        -webkit-mask-image:linear-gradient(180deg, rgba(0,0,0,0.9) 0%, transparent 78%);
                mask-image:linear-gradient(180deg, rgba(0,0,0,0.9) 0%, transparent 78%);}
      .safe-area{display:flex;align-items:center;z-index:20;}
      .col{display:flex;flex-direction:column;gap:var(--s-sm);
        padding-left:var(--safe-pad);max-width:56%;}
      .headline{font-family:var(--font-display);
        font-size:var(--t-headline-size);line-height:var(--t-headline-lh);
        letter-spacing:var(--t-headline-track);font-weight:var(--t-headline-weight);
        text-wrap:balance;}
      .sub{font-size:var(--t-body-size);color:var(--c-ink-muted);max-width:28ch;}
      .row{display:flex;align-items:center;gap:var(--s-md);margin-top:var(--s-xs);}
      .chips{display:flex;gap:var(--s-xs);flex-wrap:wrap;}
      .chip{font-size:var(--t-caption-size);letter-spacing:0.06em;
        padding:9px 18px;border-radius:var(--r-pill);white-space:nowrap;
        background:${withAlpha(palette.ink, 0.08)};
        border:1.5px solid ${withAlpha(palette.ink, 0.16)};
        color:var(--c-ink);}
      .cta{font-size:var(--t-caption-size);font-weight:700;
        letter-spacing:0.08em;text-transform:uppercase;
        padding:14px 32px;border-radius:var(--r-pill);white-space:nowrap;
        background:var(--c-accent);color:${palette.base};
        box-shadow:0 14px 36px ${withAlpha(palette.accent, 0.4)};}
    `;

    return { html, css, extraVars: s.vars };
  },
};

/* ------------------------------------------------------------------ */
/* editorial — light, serif, minimal. For premium/lifestyle brands.    */
/* ------------------------------------------------------------------ */

const editorial: Template = {
  name: 'editorial',
  description:
    'Light, serif, generous whitespace. Pairs with the `editorial` palette for a magazine-cover feel.',
  render({ content, assets, palette }) {
    const person = pickAsset(assets, ['person', 'product', 'object']);
    const s = subject(person);

    const html = `
      ${s.html}
      <div class="safe-area">
        <div class="lockup" data-fit>
          <div class="rule"></div>
          <div class="col">
            ${brandRow(pickAsset(assets, ['logo']), content.eyebrow)}
            ${content.headline ? `<h1 class="headline">${esc(content.headline)}</h1>` : ''}
            ${content.subheadline ? `<p class="sub">${esc(content.subheadline)}</p>` : ''}
            ${metaHtml(content.meta)}
          </div>
        </div>
      </div>
    `;

    const css = `
      ${brandCss(palette)}
      .eyebrow{color:${withAlpha(palette.accentAlt, 0.95)};}
      .subject{position:absolute;right:11%;bottom:0;height:90%;width:27%;z-index:10;}
      .safe-area{display:flex;align-items:center;}
      .lockup{display:flex;align-items:center;gap:var(--s-md);
        padding-left:var(--safe-pad);max-width:60%;}
      .rule{width:3px;align-self:stretch;background:var(--c-accent);opacity:0.85;
        flex:0 0 auto;}
      .col{display:flex;flex-direction:column;gap:var(--s-sm);}
      .headline{font-family:var(--font-display);
        font-size:var(--t-title-size);line-height:var(--t-title-lh);
        letter-spacing:var(--t-title-track);font-weight:var(--t-title-weight);
        color:var(--c-ink);text-wrap:balance;}
      .sub{font-size:var(--t-body-size);line-height:var(--t-body-lh);
        color:var(--c-ink-muted);max-width:36ch;}
      .meta{display:flex;align-items:center;gap:var(--s-sm);
        font-size:var(--t-caption-size);color:var(--c-ink-muted);
        letter-spacing:0.14em;text-transform:uppercase;}
      .meta-dot{width:4px;height:4px;border-radius:50%;background:${withAlpha(palette.ink, 0.4)};}
    `;

    return { html, css, extraVars: s.vars };
  },
};

export const TEMPLATES: Record<string, Template> = {
  spotlight,
  centered,
  split,
  showcase,
  editorial,
};

export function getTemplate(name: string): Template {
  const t = TEMPLATES[name];
  if (!t) {
    throw new Error(
      `Unknown template "${name}". Available: ${Object.keys(TEMPLATES).join(', ')}`
    );
  }
  return t;
}
