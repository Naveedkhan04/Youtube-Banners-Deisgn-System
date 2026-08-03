/**
 * The effect stack.
 *
 * Every effect is a self-contained layer: it returns the CSS it needs plus the
 * markup to insert. They are designed to be *stacked* in a fixed order
 * (background -> depth -> subject -> atmosphere -> grade), because that order is
 * what separates a composited banner from a pasted-together one.
 *
 * Intensity is always 0..1 and always maps to something physically plausible.
 * Effects at intensity 1 should still look art-directed, not blown out.
 */

import type { Palette } from './tokens.js';

export interface EffectLayer {
  css: string;
  html: string;
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Mix a hex color with alpha into an rgba() string. */
export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${clamp01(alpha)})`;
}

/**
 * Aurora mesh gradient — several oversized, heavily blurred radial blobs.
 *
 * This is the single highest-leverage background effect: real depth comes from
 * overlapping soft light sources, not from a linear gradient.
 */
export function auroraMesh(palette: Palette, intensity = 0.8): EffectLayer {
  const i = clamp01(intensity);
  const blobs = [
    { x: 18, y: 26, size: 62, color: palette.accent, a: 0.55 * i },
    { x: 78, y: 30, size: 54, color: palette.accentAlt, a: 0.42 * i },
    { x: 46, y: 78, size: 70, color: palette.accent, a: 0.3 * i },
    { x: 88, y: 82, size: 46, color: palette.accentAlt, a: 0.26 * i },
    { x: 8, y: 74, size: 40, color: palette.surface, a: 0.5 * i },
  ];

  const html = blobs
    .map((_, n) => `<div class="fx-mesh-blob fx-mesh-blob--${n}"></div>`)
    .join('');

  const css = [
    `.fx-mesh{position:absolute;inset:0;overflow:hidden;
      background:radial-gradient(120% 100% at 50% 0%, ${palette.surface} 0%, ${palette.base} 62%);}`,
    `.fx-mesh-blob{position:absolute;border-radius:50%;
      filter:blur(180px);will-change:transform;}`,
    ...blobs.map(
      (b, n) =>
        `.fx-mesh-blob--${n}{left:${b.x}%;top:${b.y}%;
          width:${b.size}%;aspect-ratio:1;
          transform:translate(-50%,-50%);
          background:${withAlpha(b.color, b.a)};}`
    ),
  ].join('\n');

  return { css, html: `<div class="fx-mesh">${html}</div>` };
}

/**
 * Film grain via SVG fractal noise.
 *
 * Grain is what stops large flat gradients from banding on YouTube's JPEG
 * recompression. Even at low opacity it measurably improves perceived quality.
 */
export function filmGrain(intensity = 0.5): EffectLayer {
  const i = clamp01(intensity);
  const opacity = 0.06 + 0.14 * i;
  const svg = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320">` +
      `<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="4" stitchTiles="stitch"/>` +
      `<feColorMatrix type="saturate" values="0"/></filter>` +
      `<rect width="320" height="320" filter="url(#n)" opacity="1"/></svg>`
  );
  return {
    css: `.fx-grain{position:absolute;inset:0;pointer-events:none;
      background-image:url("data:image/svg+xml,${svg}");
      background-size:320px 320px;
      opacity:${opacity.toFixed(3)};
      mix-blend-mode:overlay;}`,
    html: `<div class="fx-grain"></div>`,
  };
}

/** Corner falloff. Pulls the eye to the text-safe center by darkening edges. */
export function vignette(intensity = 0.6): EffectLayer {
  const i = clamp01(intensity);
  return {
    css: `.fx-vignette{position:absolute;inset:0;pointer-events:none;
      background:radial-gradient(ellipse 78% 76% at 50% 50%,
        transparent 42%,
        rgba(0,0,0,${(0.28 * i).toFixed(3)}) 74%,
        rgba(0,0,0,${(0.62 * i).toFixed(3)}) 100%);}`,
    html: `<div class="fx-vignette"></div>`,
  };
}

/**
 * Bloom — a wide soft glow behind the focal point.
 * Sells the idea that the subject is lit rather than cut out.
 */
export function bloom(
  palette: Palette,
  intensity = 0.7,
  position: { x: number; y: number } = { x: 50, y: 46 }
): EffectLayer {
  const i = clamp01(intensity);
  return {
    css: `.fx-bloom{position:absolute;left:${position.x}%;top:${position.y}%;
      width:70%;aspect-ratio:1;transform:translate(-50%,-50%);
      pointer-events:none;border-radius:50%;
      background:radial-gradient(circle,
        ${withAlpha(palette.accentAlt, 0.34 * i)} 0%,
        ${withAlpha(palette.accent, 0.18 * i)} 38%,
        transparent 68%);
      filter:blur(90px);mix-blend-mode:screen;}`,
    html: `<div class="fx-bloom"></div>`,
  };
}

/**
 * Angled volumetric light shafts. Subtle by design — god rays read as cheap
 * the moment they are visible as discrete stripes.
 */
export function lightShafts(palette: Palette, intensity = 0.4): EffectLayer {
  const i = clamp01(intensity);
  const c = withAlpha(palette.accentAlt, 0.1 * i);
  return {
    css: `.fx-shafts{position:absolute;inset:-25%;pointer-events:none;
      transform:rotate(-18deg);
      background:repeating-linear-gradient(90deg,
        transparent 0px, transparent 120px,
        ${c} 120px, ${c} 210px);
      filter:blur(60px);
      mix-blend-mode:screen;
      opacity:${(0.8 * i).toFixed(3)};}`,
    html: `<div class="fx-shafts"></div>`,
  };
}

/**
 * Chromatic aberration on the edges only.
 * Two offset, channel-tinted copies of the frame edge, kept away from the
 * text-safe center so type never fringes.
 */
export function chromaticAberration(intensity = 0.35): EffectLayer {
  const i = clamp01(intensity);
  const shift = (2 + 6 * i).toFixed(2);
  return {
    css: `.fx-chroma{position:absolute;inset:0;pointer-events:none;
      mix-blend-mode:screen;opacity:${(0.5 * i).toFixed(3)};
      background:
        radial-gradient(ellipse 70% 70% at 50% 50%, transparent 55%, rgba(255,0,64,0.30) 100%),
        radial-gradient(ellipse 70% 70% at 50% 50%, transparent 55%, rgba(0,180,255,0.30) 100%);
      background-position:${shift}px 0, -${shift}px 0;
      filter:blur(2px);}`,
    html: `<div class="fx-chroma"></div>`,
  };
}

/** Fine scanlines. Reads as "broadcast" / tech without being a gimmick. */
export function scanlines(intensity = 0.3): EffectLayer {
  const i = clamp01(intensity);
  return {
    css: `.fx-scanlines{position:absolute;inset:0;pointer-events:none;
      background:repeating-linear-gradient(180deg,
        rgba(255,255,255,${(0.035 * i).toFixed(4)}) 0px,
        rgba(255,255,255,${(0.035 * i).toFixed(4)}) 1px,
        transparent 1px, transparent 4px);
      mix-blend-mode:overlay;}`,
    html: `<div class="fx-scanlines"></div>`,
  };
}

/**
 * Global colour grade. A screen-blended warm/cool split plus a slight contrast
 * lift, applied last so every layer shares one colour identity — the thing that
 * makes a composite feel shot rather than assembled.
 */
export function colorGrade(palette: Palette, intensity = 0.5): EffectLayer {
  const i = clamp01(intensity);
  return {
    css: `.fx-grade{position:absolute;inset:0;pointer-events:none;
      background:linear-gradient(120deg,
        ${withAlpha(palette.accent, 0.14 * i)} 0%,
        transparent 45%,
        ${withAlpha(palette.accentAlt, 0.12 * i)} 100%);
      mix-blend-mode:soft-light;}`,
    html: `<div class="fx-grade"></div>`,
  };
}

/** Reusable CSS for a frosted-glass panel. Templates opt in via class. */
export function glassPanelCss(palette: Palette): string {
  return `.fx-glass{
    background:${withAlpha(palette.ink, 0.06)};
    backdrop-filter:blur(28px) saturate(1.35);
    border:1.5px solid ${withAlpha(palette.ink, 0.14)};
    box-shadow:inset 0 1px 0 ${withAlpha(palette.ink, 0.18)}, var(--e-raised);
  }`;
}

/**
 * Subject treatment: contact shadow + rim light + slight contrast boost.
 *
 * A cutout with none of this looks like a sticker. The rim light in particular
 * is what visually bonds the subject to the background's key light.
 */
export function subjectTreatmentCss(
  palette: Palette,
  rimIntensity = 0.7
): string {
  const i = clamp01(rimIntensity);
  return `
  .fx-subject{position:relative;display:block;}
  .fx-subject img{display:block;width:100%;height:100%;object-fit:contain;object-position:bottom center;
    filter:
      drop-shadow(0 40px 60px rgba(0,0,0,${(0.45 * i).toFixed(2)}))
      drop-shadow(0 4px 12px rgba(0,0,0,0.35))
      contrast(1.06) saturate(1.05);}
  /* Rim light: a tinted duplicate of the cutout, blurred and screen-blended,
     nudged toward the key light so it haloes the silhouette edge. */
  .fx-subject .fx-rim{position:absolute;inset:0;pointer-events:none;
    background:linear-gradient(255deg,
      ${withAlpha(palette.accentAlt, 0.85 * i)} 0%,
      transparent 42%);
    mix-blend-mode:screen;
    opacity:${(0.9 * i).toFixed(2)};
    -webkit-mask-image:var(--subject-mask);
            mask-image:var(--subject-mask);
    -webkit-mask-size:contain;mask-size:contain;
    -webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;
    -webkit-mask-position:bottom center;mask-position:bottom center;
    filter:blur(3px);}
  /* Soft elliptical contact shadow so the subject sits on the composition. */
  .fx-subject .fx-contact{position:absolute;left:50%;bottom:-2%;
    width:78%;height:9%;transform:translateX(-50%);
    background:radial-gradient(ellipse at center, rgba(0,0,0,0.6) 0%, transparent 70%);
    filter:blur(28px);pointer-events:none;}
  `;
}

/** Gradient-filled text. Uses background-clip so the fill follows glyph shapes. */
export function gradientTextCss(palette: Palette): string {
  return `.fx-gradient-text{
    background:linear-gradient(96deg, ${palette.ink} 0%, ${palette.ink} 42%, ${palette.accentAlt} 100%);
    -webkit-background-clip:text;background-clip:text;
    -webkit-text-fill-color:transparent;color:transparent;
  }`;
}

export type EffectName =
  | 'aurora'
  | 'grain'
  | 'vignette'
  | 'bloom'
  | 'shafts'
  | 'chroma'
  | 'scanlines'
  | 'grade';

export interface EffectConfig {
  name: EffectName;
  intensity?: number;
}

/**
 * Compose effects in the canonical order regardless of the order the user
 * listed them — stacking atmosphere under the background would be silently
 * wrong, so we sort rather than trust input.
 */
const ORDER: EffectName[] = [
  'aurora',
  'shafts',
  'bloom',
  'scanlines',
  'grain',
  'chroma',
  'vignette',
  'grade',
];

export function composeEffects(
  effects: EffectConfig[],
  palette: Palette
): EffectLayer {
  const sorted = [...effects].sort(
    (a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name)
  );

  const css: string[] = [];
  const html: string[] = [];

  for (const fx of sorted) {
    const i = fx.intensity;
    let layer: EffectLayer;
    switch (fx.name) {
      case 'aurora':
        layer = auroraMesh(palette, i ?? 0.8);
        break;
      case 'grain':
        layer = filmGrain(i ?? 0.5);
        break;
      case 'vignette':
        layer = vignette(i ?? 0.6);
        break;
      case 'bloom':
        layer = bloom(palette, i ?? 0.7);
        break;
      case 'shafts':
        layer = lightShafts(palette, i ?? 0.4);
        break;
      case 'chroma':
        layer = chromaticAberration(i ?? 0.35);
        break;
      case 'scanlines':
        layer = scanlines(i ?? 0.3);
        break;
      case 'grade':
        layer = colorGrade(palette, i ?? 0.5);
        break;
    }
    css.push(layer.css);
    html.push(layer.html);
  }

  return { css: css.join('\n'), html: html.join('\n') };
}
