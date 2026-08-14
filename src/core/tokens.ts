/**
 * Design tokens.
 *
 * The banner is rendered at 2560x1440 but only ~1546px of width is reliably
 * visible, so the type scale is tuned against the text-safe box, not the canvas.
 * A headline at `display` size fills roughly two-thirds of the safe width at
 * 12-18 characters — the range that actually reads as a channel banner.
 */

export interface TypeStep {
  /** px at full 2560x1440 scale */
  size: number;
  lineHeight: number;
  /** em */
  tracking: number;
  weight: number;
}

/**
 * Modular scale, ratio ~1.25 anchored at 64px body.
 * Tracking tightens as size grows — large type needs negative tracking to keep
 * optical rhythm, small type needs positive to stay legible after compression.
 */
export const TYPE: Record<string, TypeStep> = {
  mega: { size: 168, lineHeight: 0.88, tracking: -0.045, weight: 800 },
  display: { size: 120, lineHeight: 0.94, tracking: -0.035, weight: 800 },
  headline: { size: 96, lineHeight: 0.98, tracking: -0.025, weight: 700 },
  title: { size: 72, lineHeight: 1.04, tracking: -0.015, weight: 700 },
  subtitle: { size: 44, lineHeight: 1.2, tracking: -0.005, weight: 500 },
  body: { size: 32, lineHeight: 1.35, tracking: 0, weight: 400 },
  eyebrow: { size: 26, lineHeight: 1.2, tracking: 0.22, weight: 600 },
  caption: { size: 22, lineHeight: 1.3, tracking: 0.06, weight: 500 },
};

/** 8px base spacing scale. */
export const SPACE = {
  xs: 8,
  sm: 16,
  md: 24,
  lg: 40,
  xl: 64,
  '2xl': 96,
  '3xl': 144,
} as const;

export const RADIUS = {
  sm: 8,
  md: 16,
  lg: 28,
  xl: 44,
  pill: 999,
} as const;

/**
 * Elevation. Banner shadows must be softer and larger than UI shadows —
 * at 2560px wide a "normal" 8px blur is invisible.
 */
export const ELEVATION = {
  subtle: '0 8px 24px rgba(0,0,0,0.18)',
  raised: '0 24px 60px rgba(0,0,0,0.32)',
  floating: '0 48px 120px rgba(0,0,0,0.45)',
  subject: '0 60px 140px rgba(0,0,0,0.55)',
} as const;

export interface Palette {
  /** Deepest background tone. */
  base: string;
  /** Secondary background tone; drives gradient depth. */
  surface: string;
  /** Primary brand / attention color. */
  accent: string;
  /** Secondary accent for gradients and duotone. */
  accentAlt: string;
  /** Primary text on dark. */
  ink: string;
  /** De-emphasised text. */
  inkMuted: string;
}

/**
 * Built-in palettes. Each is contrast-checked so `ink` on `base` clears
 * WCAG AA at large-text sizes, which is the floor for a readable banner.
 */
export const PALETTES: Record<string, Palette> = {
  midnight: {
    base: '#07070C',
    surface: '#12121F',
    accent: '#6D5BFF',
    accentAlt: '#00D4FF',
    ink: '#FFFFFF',
    inkMuted: 'rgba(255,255,255,0.62)',
  },
  ember: {
    base: '#0B0605',
    surface: '#1C0F0A',
    accent: '#FF5A1F',
    accentAlt: '#FFC46B',
    ink: '#FFF7F2',
    inkMuted: 'rgba(255,247,242,0.60)',
  },
  aurora: {
    base: '#03100E',
    surface: '#0A231F',
    accent: '#2BE8A5',
    accentAlt: '#7CF7FF',
    ink: '#F2FFFB',
    inkMuted: 'rgba(242,255,251,0.60)',
  },
  royal: {
    base: '#0A0716',
    surface: '#181033',
    accent: '#C084FC',
    accentAlt: '#F0ABFC',
    ink: '#FBF7FF',
    inkMuted: 'rgba(251,247,255,0.62)',
  },
  mono: {
    base: '#0A0A0A',
    surface: '#1A1A1A',
    accent: '#FFFFFF',
    accentAlt: '#A3A3A3',
    ink: '#FFFFFF',
    inkMuted: 'rgba(255,255,255,0.55)',
  },
  editorial: {
    base: '#F5F2EC',
    surface: '#E7E1D6',
    accent: '#1A1A1A',
    accentAlt: '#8A7B63',
    ink: '#111111',
    inkMuted: 'rgba(17,17,17,0.60)',
  },
  circuit: {
    base: '#F4F5FC',
    surface: '#E6E8FA',
    accent: '#5B4BFF',
    accentAlt: '#8B3BFF',
    ink: '#10132B',
    inkMuted: 'rgba(16,19,43,0.62)',
  },
} as const;

export type PaletteName = keyof typeof PALETTES;

/** Emit tokens as CSS custom properties for the render template. */
export function tokenCssVars(palette: Palette): Record<string, string> {
  const vars: Record<string, string> = {
    '--c-base': palette.base,
    '--c-surface': palette.surface,
    '--c-accent': palette.accent,
    '--c-accent-alt': palette.accentAlt,
    '--c-ink': palette.ink,
    '--c-ink-muted': palette.inkMuted,
    '--e-subtle': ELEVATION.subtle,
    '--e-raised': ELEVATION.raised,
    '--e-floating': ELEVATION.floating,
    '--e-subject': ELEVATION.subject,
  };
  for (const [name, step] of Object.entries(TYPE)) {
    vars[`--t-${name}-size`] = `${step.size}px`;
    vars[`--t-${name}-lh`] = `${step.lineHeight}`;
    vars[`--t-${name}-track`] = `${step.tracking}em`;
    vars[`--t-${name}-weight`] = `${step.weight}`;
  }
  for (const [name, value] of Object.entries(SPACE)) {
    vars[`--s-${name}`] = `${value}px`;
  }
  for (const [name, value] of Object.entries(RADIUS)) {
    vars[`--r-${name}`] = `${value}px`;
  }
  return vars;
}
