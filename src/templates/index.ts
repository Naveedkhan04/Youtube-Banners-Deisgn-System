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
  role?: string;
  chips?: string[];
  stats?: { value: string; unit?: string; caption?: string }[];
  secondaryChip?: string;
  timeline?: string[];
  mission?: { main: string; highlight?: string; sub?: string };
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
function subject(
  asset: ProcessedAsset | undefined,
  allowContentOverlap = false,
  minVisible = 0.98
): {
  html: string;
  vars: Record<string, string>;
} {
  if (!asset) return { html: '', vars: {} };
  return {
    html: `<div class="fx-subject subject" data-safe="subject" data-safe-min-visible="${minVisible}"${allowContentOverlap ? ' data-safe-overlap="allow"' : ''}>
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

function profileHexPoints(size: number, rotation: number): string {
  const c = size / 2;
  const r = size / 2 - 2;
  return Array.from({ length: 6 }, (_, i) => {
    const angle = ((rotation - 90) + i * 60) * Math.PI / 180;
    return `${(c + r * Math.cos(angle)).toFixed(1)},${(c + r * Math.sin(angle)).toFixed(1)}`;
  }).join(' ');
}

function profileMissionHtml(mission: NonNullable<TemplateContent['mission']>): string {
  const highlight = mission.highlight;
  const i = highlight ? mission.main.indexOf(highlight) : -1;
  if (!highlight || i < 0) return esc(mission.main);

  const pre = mission.main.slice(0, i);
  const post = mission.main.slice(i + highlight.length);
  const j = post.lastIndexOf('」');
  const postHtml = j >= 0
    ? `${esc(post.slice(0, j + 1))}${post[j + 1] === 'を' ? esc(post[j + 1] ?? '') : ''}<span class="em">${esc(post.slice(j + 1 + (post[j + 1] === 'を' ? 1 : 0)))}</span>`
    : esc(post);
  return `${esc(pre)}<mark class="hl">${esc(highlight)}</mark>${postHtml}`;
}

function profileSkyline(palette: Palette): string {
  const back: Array<[number, number, number]> = [
    [0, 72, 110], [118, 46, 76], [204, 88, 142], [356, 58, 92], [456, 80, 126],
    [592, 42, 70], [674, 68, 108], [796, 94, 132], [946, 54, 84], [1044, 78, 118],
    [1176, 40, 64], [1252, 66, 100], [1364, 90, 146], [1520, 48, 82], [1616, 74, 124],
    [1752, 56, 90], [1854, 86, 134], [1998, 44, 72], [2080, 70, 116], [2204, 92, 140],
    [2354, 50, 88], [2450, 78, 126],
  ];
  const front: Array<[number, number, number]> = [
    [24, 64, 96], [138, 102, 138], [294, 54, 84], [398, 118, 148], [564, 76, 112],
    [696, 48, 76], [792, 110, 146], [958, 68, 104], [1088, 124, 150], [1260, 82, 122],
    [1400, 58, 90], [1510, 114, 142], [1670, 72, 108], [1800, 126, 150], [1968, 86, 130],
    [2110, 58, 94], [2250, 108, 146],
  ];
  const windows: Array<[number, number]> = [
    [52, 92], [80, 108], [166, 70], [226, 102], [326, 84], [430, 74], [462, 96],
    [604, 62], [724, 82], [824, 56], [858, 82], [990, 76], [1114, 94], [1146, 112],
    [1282, 88], [1322, 104], [1432, 72], [1540, 90], [1580, 112], [1706, 84],
    [1840, 92], [1880, 112], [2008, 68], [2140, 82], [2176, 104], [2300, 76],
    [2338, 98], [2400, 116], [2482, 84], [2520, 106], [320, 116], [520, 108],
    [900, 114], [1010, 104], [1470, 110], [1730, 116], [2040, 112], [2208, 120],
    [2460, 118], [680, 120],
  ];
  return `<div class="skyline" aria-hidden="true"><svg viewBox="0 0 2560 140" preserveAspectRatio="none">
    ${back.map(([x, h, w]) => `<rect x="${x}" y="${140 - h}" width="${w}" height="${h}" fill="${withAlpha(palette.accent, 0.08)}"/>`).join('')}
    ${front.map(([x, h, w]) => `<rect x="${x}" y="${140 - h}" width="${w}" height="${h}" fill="${withAlpha(palette.accent, 0.14)}"/>`).join('')}
    <path d="M455 22V0 M455 0l-8 12 M455 0l8 12 M1810 26V0 M1810 0l-8 12 M1810 0l8 12 M2305 18V0 M2305 0l-8 12 M2305 0l8 12" stroke="${withAlpha(palette.accent, 0.16)}" stroke-width="2" fill="none"/>
    ${windows.map(([x, y]) => `<rect x="${x}" y="${y}" width="3" height="5" fill="${withAlpha(palette.base, 0.55)}"/>`).join('')}
  </svg></div>`;
}

function profileDecor(palette: Palette): string {
  const constellationA: Array<[number, number]> = [[0, 36], [96, 70], [168, 18], [250, 112], [334, 76], [426, 168], [516, 118], [624, 224], [758, 296]];
  const constellationB: Array<[number, number]> = constellationA.map(([x, y]) => [780 - x, y]);
  const line = (points: number[][]) => points.map(([x, y]) => `${x},${y}`).join(' ');
  const nodes = (points: number[][], rings: number[]) => points.map(([x, y], i) =>
    `<circle cx="${x}" cy="${y}" r="5" fill="${palette.accent}" opacity="0.30"/>${rings.includes(i) ? `<circle cx="${x}" cy="${y}" r="10" fill="none" stroke="${palette.accent}" stroke-width="1.5" opacity="0.18"/>` : ''}`
  ).join('');
  const hexes: Array<[number, number, number, number]> = [
    [150, 120, 96, 0], [700, 300, 60, 15], [1980, 150, 120, 30],
    [240, 1010, 84, 15], [2260, 1180, 150, 30], [120, 620, 70, 0],
  ];
  return `<svg class="constellation constellation-a" viewBox="0 0 780 370" aria-hidden="true">
    <polyline points="${line(constellationA)}" fill="none" stroke="${palette.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.22"/>${nodes(constellationA, [2, 6])}
  </svg>
  <svg class="constellation constellation-b" viewBox="0 0 780 370" aria-hidden="true">
    <polyline points="${line(constellationB)}" fill="none" stroke="${palette.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity="0.22"/>${nodes(constellationB, [2, 6])}
  </svg>
  ${hexes.map(([x, y, size, rotation], i) => `<svg class="hex hex-${i + 1}" viewBox="0 0 ${size} ${size}" aria-hidden="true"><polygon points="${profileHexPoints(size, rotation)}" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.20"/></svg>`).join('')}
  <svg class="grid grid-a" viewBox="0 0 360 260" aria-hidden="true"><defs><pattern id="profile-grid-a" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="3" fill="${palette.ink}" opacity="0.12"/></pattern></defs><rect width="360" height="260" fill="url(#profile-grid-a)"/></svg>
  <svg class="grid grid-b" viewBox="0 0 450 300" aria-hidden="true"><defs><pattern id="profile-grid-b" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="3" fill="${palette.ink}" opacity="0.12"/></pattern></defs><rect width="450" height="300" fill="url(#profile-grid-b)"/></svg>
  <svg class="brain" viewBox="0 0 370 430" aria-hidden="true">
    <path d="M180 66C134 30 58 48 54 116c-2 32 14 46 4 72-16 40 4 94 54 96 12 48 38 70 68 56 30 14 56-8 68-56 50-2 70-56 54-96-10-26 6-40 4-72-4-68-80-86-126-50z" fill="none" stroke="${palette.accent}" stroke-width="2.5" opacity="0.28"/>
    <path d="M180 66C226 30 302 48 306 116c2 32-14 46-4 72 16 40-4 94-54 96-12 48-38 70-68 56" fill="none" stroke="${palette.accent}" stroke-width="2.5" opacity="0.28"/>
    <path d="M180 70v238 M128 92c28 14 34 36 18 54s-10 36 18 50 M232 92c-28 14-34 36-18 54s10 36-18 50 M104 170c22 8 28 22 20 42 M256 170c-22 8-28 22-20 42" fill="none" stroke="${palette.accent}" stroke-width="2" opacity="0.28"/>
    <path d="M54 128H18v-24 M54 194H8v26 M106 286H48v30 M306 128h46v-24 M306 194h56v26 M254 286h58v30" fill="none" stroke="${palette.accent}" stroke-width="2" opacity="0.28"/>
    <circle cx="18" cy="104" r="4" fill="${palette.accent}" opacity="0.30"/><circle cx="8" cy="220" r="4" fill="${palette.accent}" opacity="0.30"/><circle cx="48" cy="316" r="4" fill="${palette.accent}" opacity="0.30"/><circle cx="352" cy="104" r="4" fill="${palette.accent}" opacity="0.30"/><circle cx="362" cy="220" r="4" fill="${palette.accent}" opacity="0.30"/><circle cx="312" cy="316" r="4" fill="${palette.accent}" opacity="0.30"/>
    <rect x="14" y="360" width="74" height="34" rx="8" fill="none" stroke="${palette.accent}" stroke-width="2"/><text x="51" y="384" text-anchor="middle" font-family="var(--font-body)" font-size="24" font-weight="700" fill="${palette.accent}">AI</text>
  </svg>
  <svg class="globe" viewBox="0 0 340 340" aria-hidden="true">
    <circle cx="170" cy="170" r="170" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/>
    <ellipse cx="170" cy="170" rx="170" ry="28" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/><ellipse cx="170" cy="170" rx="170" ry="78" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/><ellipse cx="170" cy="170" rx="170" ry="118" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/><ellipse cx="170" cy="170" rx="170" ry="78" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/><ellipse cx="170" cy="170" rx="170" ry="28" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/>
    <ellipse cx="170" cy="170" rx="44" ry="170" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/><ellipse cx="170" cy="170" rx="104" ry="170" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/><ellipse cx="170" cy="170" rx="104" ry="170" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/><ellipse cx="170" cy="170" rx="44" ry="170" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.26"/>
    <path d="M62 102c48-32 82-28 126 4 M198 106c28 6 52 20 78 48" fill="none" stroke="${palette.accentAlt}" stroke-width="2" opacity="0.18"/>
    <circle cx="102" cy="128" r="6" fill="${palette.accent}" opacity="0.34"/><circle cx="224" cy="94" r="6" fill="${palette.accent}" opacity="0.34"/><circle cx="252" cy="226" r="6" fill="${palette.accent}" opacity="0.34"/>
  </svg>`;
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
    /* Hero-sized subject bleeds off the strip bottom by design, so require
       only the face-carrying upper half to survive the mobile crop. */
    const s = subject(person, false, 0.5);

    const html = `
      ${s.html}
      <div class="safe-area">
        <div class="col" data-fit data-safe="content">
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
      /* Hero subject: hairline just below the strip top, torso bleeding off
         the strip bottom. Needs a feathered cutout — see --subject-hero-h. */
      .subject{position:absolute;right:var(--safe-x);top:var(--subject-hero-top);
        height:var(--subject-hero-h);width:var(--subject-hero-w);z-index:10;}
      .safe-area{display:flex;align-items:center;}
      .col{display:flex;flex-direction:column;gap:var(--s-sm);
        margin-left:var(--safe-pad);max-width:60%;}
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
    const s = subject(person, true);

    const html = `
      <div class="backdrop-word">${esc(content.headline ?? '')}</div>
      ${s.html}
      <div class="scrim"></div>
      <div class="safe-area">
        <div class="stack" data-fit data-fit-origin="center center" data-safe="content">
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
      .subject{position:absolute;left:var(--safe-center-x);top:var(--safe-center-y);
        transform:translate(-50%,-50%);height:var(--subject-safe-h);
        width:var(--subject-safe-w);z-index:10;}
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
      /* Drop the type lockup below the vertical centre so its cap-line lands
         at the subject's collar, not across the face. 130px of top padding
         shifts the flex-centred stack down by 65px; a bust subject filling
         the safe strip has its chin ~20px above the shifted cap-line. */
      .safe-area{display:flex;flex-direction:column;justify-content:center;
        align-items:center;z-index:20;padding-top:130px;}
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
        <div class="panel fx-glass" data-fit data-safe="content">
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
      .subject{position:absolute;right:var(--safe-x);top:var(--safe-center-y);
        transform:translateY(-50%);height:var(--subject-safe-h);
        width:var(--subject-safe-w);z-index:10;}
      .safe-area{display:flex;align-items:center;z-index:20;}
      .panel{padding:var(--s-lg);border-radius:var(--r-lg);
        display:flex;flex-direction:column;gap:var(--s-sm);
        margin-left:var(--safe-pad);max-width:60%;}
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
        <div class="col" data-fit data-safe="content">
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
      .subject{position:absolute;right:var(--safe-x);top:var(--safe-center-y);
        transform:translateY(-54%);height:var(--subject-safe-short-h);
        width:var(--subject-safe-w);z-index:10;}
      /* Mirrored, faded copy sells a physical surface under the product. */
      .reflection{position:absolute;right:9%;bottom:9%;height:19%;width:30%;
        object-fit:contain;object-position:top center;
        transform:scaleY(-1);opacity:0.22;z-index:9;
        filter:blur(6px);
        -webkit-mask-image:linear-gradient(180deg, rgba(0,0,0,0.9) 0%, transparent 78%);
                mask-image:linear-gradient(180deg, rgba(0,0,0,0.9) 0%, transparent 78%);}
      .safe-area{display:flex;align-items:center;z-index:20;}
      .col{display:flex;flex-direction:column;gap:var(--s-sm);
        margin-left:var(--safe-pad);max-width:58%;}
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
        <div class="lockup" data-fit data-safe="content">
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
      .subject{position:absolute;right:var(--safe-x);top:var(--safe-center-y);
        transform:translateY(-50%);height:var(--subject-safe-h);
        width:var(--subject-safe-w);z-index:10;}
      .safe-area{display:flex;align-items:center;}
      .lockup{display:flex;align-items:center;gap:var(--s-md);
        margin-left:var(--safe-pad);max-width:60%;}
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

/* ------------------------------------------------------------------ */
/* profile — rich founder profile on the circuit light palette.        */
/* ------------------------------------------------------------------ */

const profile: Template = {
  name: 'profile',
  description:
    'Rich founder profile — credential chips, stat grid, career timeline and a mission statement. Built for the `circuit` light palette.',
  render({ content, assets, palette }) {
    const person = pickAsset(assets, ['person', 'product', 'object']);
    /* Box width matches the subject's rendered ink (contain-fit leaves ~64px
       of empty box margin per side at hero height) so the collision check
       stays live instead of being suppressed with an overlap allowance. */
    const s = subject(person, false, 0.5);
    const stats = (content.stats ?? []).slice(0, 4);
    const timeline = (content.timeline ?? [])
      .map((item) => `<span class="tl-item"><span class="tl-dot"></span>${esc(item)}</span>`)
      .join('<span class="tl-sep">▶</span>');
    const mission = content.mission;

    const html = `
      <div class="profile">
        <div class="decor-blobs" aria-hidden="true">
          <div class="blob blob-tl"></div><div class="blob blob-tr"></div>
          <div class="blob blob-bl"></div><div class="blob blob-br"></div>
        </div>
        ${profileSkyline(palette)}
        <div class="decor" aria-hidden="true">${profileDecor(palette)}</div>
        ${s.html}
        <div class="tv-scrim"></div>
        <div class="safe-area">
          <div class="col-l" data-fit data-fit-origin="left center" data-safe="content">
            ${content.headline ? `<h1 class="wordmark fx-gradient-text" data-fit-self>${esc(content.headline)}</h1>` : ''}
            ${content.role ? `<div class="role" data-fit-self>${esc(content.role)}</div>` : ''}
            ${content.chips?.length ? `<div class="chips">${content.chips.map((chip) => `<span class="chip">${esc(chip)}</span>`).join('')}</div>` : ''}
          </div>
          <div class="col-r" data-fit data-fit-origin="right center" data-safe="content">
            ${stats.length ? `<div class="stats">${stats.map((stat) => `<div class="stat">
              <div class="stat-row"><span class="stat-value">${esc(stat.value)}</span>${stat.unit ? `<span class="stat-unit">${esc(stat.unit)}</span>` : ''}</div>
              ${stat.caption ? `<div class="stat-cap">${esc(stat.caption)}</div>` : ''}
              <div class="stat-rule"></div>
            </div>`).join('')}</div>` : ''}
            ${content.secondaryChip ? `<div class="chip-2">${esc(content.secondaryChip)}</div>` : ''}
          </div>
        </div>
        ${timeline ? `<div class="tv-timeline">${timeline}</div>` : ''}
        ${mission ? `<div class="tv-mission"><div class="ms-main">${profileMissionHtml(mission)}</div>${mission.sub ? `<div class="ms-sub">${esc(mission.sub)}</div>` : ''}</div>` : ''}
      </div>
    `;

    const css = `
      .profile{position:absolute;inset:0;--t-highlight:#FFC933;--c-accent-ink:#4433CC;
        --sh-chip:0 10px 24px rgba(60,64,140,0.20);
        --sh-card:0 18px 40px rgba(60,64,140,0.14);}
      .profile .decor-blobs{position:absolute;inset:0;z-index:1;overflow:hidden;pointer-events:none;}
      .profile .blob{position:absolute;width:620px;height:520px;border-radius:50%;filter:blur(120px);}
      .profile .blob-tl{left:-140px;top:-120px;background:radial-gradient(circle,${withAlpha(palette.accent,0.03)} 0%,transparent 70%);}
      .profile .blob-tr{right:-140px;top:-120px;background:radial-gradient(circle,${withAlpha(palette.accentAlt,0.03)} 0%,transparent 70%);}
      .profile .blob-bl{left:-140px;bottom:-120px;background:radial-gradient(circle,${withAlpha(palette.accentAlt,0.03)} 0%,transparent 70%);}
      .profile .blob-br{right:-140px;bottom:-120px;background:radial-gradient(circle,${withAlpha(palette.accent,0.03)} 0%,transparent 70%);}
      .profile .skyline{position:absolute;left:0;right:0;bottom:0;height:140px;z-index:2;pointer-events:none;}
      .profile .skyline svg{display:block;width:100%;height:140px;}
      .profile .decor{position:absolute;inset:0;z-index:3;pointer-events:none;}
      .profile .decor svg{position:absolute;overflow:visible;}
      .profile .constellation{width:780px;height:370px;top:30px;}
      .profile .constellation-a{left:120px;}
      .profile .constellation-b{left:1660px;}
      .profile .hex{width:var(--hex-size);height:var(--hex-size);}
      .profile .hex-1{left:150px;top:120px;--hex-size:96px;}
      .profile .hex-2{left:700px;top:300px;--hex-size:60px;}
      .profile .hex-3{left:1980px;top:150px;--hex-size:120px;}
      .profile .hex-4{left:240px;top:1010px;--hex-size:84px;}
      .profile .hex-5{left:2260px;top:1120px;--hex-size:150px;}
      .profile .hex-6{left:120px;top:620px;--hex-size:70px;}
      .profile .grid-a{left:60px;top:80px;width:360px;height:260px;}
      .profile .grid-b{left:2050px;top:1000px;width:450px;height:300px;}
      .profile .brain{left:60px;top:470px;width:370px;height:430px;}
      .profile .globe{left:2160px;top:520px;width:340px;height:340px;}
      .profile .subject{position:absolute;left:var(--safe-center-x);transform:translateX(-50%);
        top:var(--subject-hero-top);width:530px;height:var(--subject-hero-h);z-index:10;
        -webkit-mask-image:linear-gradient(180deg,#000 0%,#000 52%,rgba(0,0,0,0.35) 66%,transparent 74%);
        mask-image:linear-gradient(180deg,#000 0%,#000 52%,rgba(0,0,0,0.35) 66%,transparent 74%);}
      .profile .tv-scrim{position:absolute;left:0;right:0;top:940px;height:170px;z-index:15;
        background:linear-gradient(180deg,transparent 0%,${withAlpha(palette.base,0.40)} 26%,${withAlpha(palette.base,0.55)} 50%,${withAlpha(palette.base,0.40)} 74%,transparent 100%);}
      .profile .safe-area{display:flex;align-items:center;justify-content:space-between;padding:var(--safe-pad);z-index:20;}
      .profile .col-l{width:392px;max-height:343px;display:flex;flex-direction:column;}
      .profile .wordmark{font-family:var(--font-display);font-size:var(--t-title-size);font-weight:800;
        line-height:1.04;letter-spacing:var(--t-title-track);white-space:nowrap;}
      .profile .role{font-family:var(--font-body);font-size:var(--t-eyebrow-size);font-weight:600;
        letter-spacing:0.06em;color:var(--c-accent-ink);margin-top:6px;white-space:nowrap;}
      .profile .chips{display:flex;flex-direction:column;align-items:flex-start;gap:10px;margin-top:18px;}
      .profile .chip{font-family:var(--font-jp);font-size:26px;font-weight:700;line-height:1.2;
        padding:10px 22px;border-radius:var(--r-pill);background:linear-gradient(96deg,var(--c-accent),var(--c-accent-alt));
        color:#fff;box-shadow:var(--sh-chip);align-self:flex-start;white-space:nowrap;}
      .profile .col-r{width:auto;max-width:470px;display:flex;flex-direction:column;align-items:flex-end;gap:20px;}
      .profile .stats{display:grid;grid-template-columns:repeat(2,max-content);gap:24px 40px;justify-content:end;}
      .profile .stat{display:grid;grid-template-rows:78px auto 6px;row-gap:4px;justify-items:start;}
      .profile .stat-row{display:flex;flex-wrap:nowrap;align-items:baseline;gap:8px;}
      .profile .stat-value{font-family:var(--font-display);font-size:72px;font-weight:800;letter-spacing:-0.02em;
        color:var(--c-ink);font-variant-numeric:tabular-nums;line-height:1;flex:0 0 auto;}
      .profile .stat-unit{font-family:var(--font-jp);font-size:20px;font-weight:700;color:var(--c-accent-ink);flex:0 0 auto;white-space:nowrap;}
      .profile .stat-cap{font-family:var(--font-jp);font-size:18px;font-weight:500;line-height:1.3;
        color:rgba(16,19,43,0.82);white-space:nowrap;}
      .profile .stat-rule{width:56px;height:6px;background:var(--t-highlight);border-radius:3px;}
      .profile .chip-2{font-family:var(--font-jp);font-size:22px;font-weight:700;padding:9px 20px;
        border-radius:var(--r-pill);color:var(--c-accent);background:#FFFFFF;border:2px solid ${withAlpha(palette.accent,0.35)};
        box-shadow:var(--sh-card);white-space:nowrap;}
      .profile .tv-timeline{position:absolute;left:300px;width:1960px;top:948px;height:70px;z-index:21;
        display:flex;align-items:center;justify-content:center;gap:14px;white-space:nowrap;}
      .profile .tv-timeline::before{content:'';position:absolute;left:0;right:0;top:50%;height:1.5px;background:${withAlpha(palette.accent,0.25)};}
      .profile .tl-item{font-family:var(--font-jp);font-size:var(--t-body-size);font-weight:700;color:var(--c-ink);
        background:transparent;padding:0 12px;display:flex;align-items:center;gap:8px;z-index:1;}
      .profile .tl-dot{width:9px;height:9px;border-radius:50%;background:var(--c-accent);flex:0 0 auto;}
      .profile .tl-sep{color:var(--c-accent-alt);font-family:var(--font-jp);font-size:22px;font-weight:700;z-index:1;}
      .profile .tv-mission{position:absolute;left:300px;width:1960px;top:1070px;z-index:21;display:flex;
        flex-direction:column;align-items:center;gap:22px;text-align:center;}
      .profile .ms-main{font-family:var(--font-jp);font-size:var(--t-title-size);font-weight:700;line-height:1.15;
        color:var(--c-ink);white-space:nowrap;}
      .profile .ms-main mark.hl{background:linear-gradient(180deg,transparent 58%,var(--t-highlight) 58%,var(--t-highlight) 92%,transparent 92%);
        color:var(--c-ink);padding:0 2px;}
      /* Darkened gradient endpoints: the raw accents fall to 4.0:1 on the
         light ground — the key verb must out-shout the line, not whisper. */
      .profile .ms-main span.em{background:linear-gradient(96deg,var(--c-accent-ink),#6E23BF);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent;color:transparent;font-size:1.06em;}
      .profile .ms-sub{font-family:var(--font-jp);font-size:28px;font-weight:700;color:#FFFFFF;
        background:var(--c-accent);padding:12px 32px;border-radius:10px;}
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
  profile,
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
