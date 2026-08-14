/**
 * YouTube channel-art geometry.
 *
 * YouTube uploads one 2560x1440 image and then crops it differently per device.
 * Everything is cropped from the CENTER, so the only region guaranteed to be
 * visible everywhere is the centred text/logo safe box in the middle.
 *
 * Source of truth for these numbers is YouTube's own channel-art guidance;
 * they have been stable for years. Treat them as constants, not tunables.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The full upload canvas. Always render at exactly this size. */
export const CANVAS = { width: 2560, height: 1440 } as const;

/**
 * YouTube publishes the safe area at its minimum 2048x1152 upload size:
 * 1235x338. Scale that guidance to the recommended 2560x1440 canvas and round
 * to the nearest whole pixel for deterministic browser geometry.
 *
 * https://support.google.com/youtube/answer/10456525
 */
export const OFFICIAL_MINIMUM = {
  upload: { width: 2048, height: 1152 },
  textSafe: { width: 1235, height: 338 },
} as const;

const RECOMMENDED_SCALE = CANVAS.width / OFFICIAL_MINIMUM.upload.width;
const OFFICIAL_TEXT_SAFE = {
  width: Math.round(OFFICIAL_MINIMUM.textSafe.width * RECOMMENDED_SCALE),
  height: Math.round(OFFICIAL_MINIMUM.textSafe.height * RECOMMENDED_SCALE),
} as const;

/** YouTube rejects channel art above 6 MB. */
export const MAX_FILE_BYTES = 6 * 1024 * 1024;

/**
 * Crop sizes per surface, before centering.
 * `tv` is the whole canvas — a TV shows the entire image, which is why the
 * corners can never be dismissed as throwaway space.
 */
export const CROPS = {
  tv: { width: 2560, height: 1440 },
  desktopMax: { width: 2560, height: 423 },
  tablet: { width: 1855, height: 423 },
  /** Mobile == the text/logo-safe area. The smallest crop; design here first. */
  mobile: OFFICIAL_TEXT_SAFE,
} as const;

export type Surface = keyof typeof CROPS;

/** Center a crop of `size` inside the full canvas. */
function centered(size: { width: number; height: number }): Rect {
  return {
    x: Math.round((CANVAS.width - size.width) / 2),
    y: Math.round((CANVAS.height - size.height) / 2),
    width: size.width,
    height: size.height,
  };
}

/** Absolute pixel rect of each surface within the 2560x1440 canvas. */
export const SAFE_ZONES: Record<Surface, Rect> = {
  tv: centered(CROPS.tv),
  desktopMax: centered(CROPS.desktopMax),
  tablet: centered(CROPS.tablet),
  mobile: centered(CROPS.mobile),
};

/**
 * The hard constraint: all primary text, logos and faces must live inside this.
 * Anything outside is decorative and MUST be safe to lose.
 */
export const TEXT_SAFE: Rect = SAFE_ZONES.mobile;

/** Geometric center of the canvas. */
export const CENTER = {
  x: CANVAS.width / 2,
  y: CANVAS.height / 2,
} as const;

/**
 * Inner padding applied inside the text-safe box so type never kisses the crop
 * edge.
 *
 * Kept at 40px rather than something more generous because the safe box is only
 * 423px tall — every pixel of vertical padding comes straight out of the
 * headline's budget.
 */
export const TEXT_SAFE_PADDING = 40;

/** Text-safe box minus its breathing room — the real content box for type. */
export const CONTENT_BOX: Rect = {
  x: TEXT_SAFE.x + TEXT_SAFE_PADDING,
  y: TEXT_SAFE.y + TEXT_SAFE_PADDING,
  width: TEXT_SAFE.width - TEXT_SAFE_PADDING * 2,
  height: TEXT_SAFE.height - TEXT_SAFE_PADDING * 2,
};

/** True if `inner` is fully contained by `outer`. */
export function contains(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** Percentage of `inner`'s area that survives a crop to `outer`. 0..1 */
export function visibleFraction(outer: Rect, inner: Rect): number {
  const x1 = Math.max(outer.x, inner.x);
  const y1 = Math.max(outer.y, inner.y);
  const x2 = Math.min(outer.x + outer.width, inner.x + inner.width);
  const y2 = Math.min(outer.y + outer.height, inner.y + inner.height);
  const w = Math.max(0, x2 - x1);
  const h = Math.max(0, y2 - y1);
  const area = inner.width * inner.height;
  return area === 0 ? 0 : (w * h) / area;
}

/** CSS custom properties so templates never hardcode geometry. */
export function geometryCssVars(): Record<string, string> {
  return {
    '--canvas-w': `${CANVAS.width}px`,
    '--canvas-h': `${CANVAS.height}px`,
    '--safe-x': `${TEXT_SAFE.x}px`,
    '--safe-y': `${TEXT_SAFE.y}px`,
    '--safe-w': `${TEXT_SAFE.width}px`,
    '--safe-h': `${TEXT_SAFE.height}px`,
    '--safe-pad': `${TEXT_SAFE_PADDING}px`,
    '--content-x': `${CONTENT_BOX.x}px`,
    '--content-y': `${CONTENT_BOX.y}px`,
    '--content-w': `${CONTENT_BOX.width}px`,
    '--content-h': `${CONTENT_BOX.height}px`,
    '--safe-center-x': `${TEXT_SAFE.x + TEXT_SAFE.width / 2}px`,
    '--safe-center-y': `${TEXT_SAFE.y + TEXT_SAFE.height / 2}px`,
    '--subject-safe-w': `${Math.round(TEXT_SAFE.width * 0.34)}px`,
    '--subject-safe-h': `${TEXT_SAFE.height}px`,
    /* Hero subject: taller than the safe strip, hairline pinned just below the
       strip top, body deliberately bleeding off the strip bottom. Only valid
       for subjects whose lower edge dissolves (feathered cutouts) — a hard
       photo boundary would surface on the TV crop. */
    '--subject-hero-w': `${Math.round(TEXT_SAFE.width * 0.42)}px`,
    '--subject-hero-h': `${Math.round(TEXT_SAFE.height * 1.75)}px`,
    '--subject-hero-top': `${TEXT_SAFE.y + 25}px`,
    '--subject-safe-short-h': `${Math.round(TEXT_SAFE.height * 0.92)}px`,
    '--tablet-x': `${SAFE_ZONES.tablet.x}px`,
    '--tablet-w': `${SAFE_ZONES.tablet.width}px`,
    '--desktop-y': `${SAFE_ZONES.desktopMax.y}px`,
    '--desktop-h': `${SAFE_ZONES.desktopMax.height}px`,
  };
}
