/**
 * Cover geometry for every delivery platform.
 *
 * The YouTube path in `canvas.ts` stays the single source of truth for
 * YouTube; this module re-uses it and adds Facebook, X and WhatsApp Business
 * beside it so all four surfaces share one contract:
 *
 *   canvas    -> what we upload
 *   textSafe  -> what every device is guaranteed to show
 *   contentBox-> textSafe minus breathing room; where type actually lives
 *   crops     -> the views QA must prove, always including `mobile`
 *   keepClear -> platform chrome (avatars, name plates) painted OVER the cover
 *
 * Two things make the non-YouTube platforms different from YouTube:
 *
 * 1. Their delivery canvas is not 16:9. The image tool returns a landscape
 *    16:9 raster, so the platform frame is a centred band of that raster and
 *    everything outside it is discarded by the delivery resize. That is a
 *    resolution/crop operation only — it never adds a design pixel, which is
 *    what the full-mode architecture forbids.
 * 2. They composite their own UI on top of the cover. YouTube does not.
 *    `keepClear` records those rectangles so the prompt, the QA overlay and
 *    the docs all read from the same numbers.
 *
 * Every number below is derived from a published display size, not invented.
 * Where a platform publishes no safe area (X and WhatsApp both refuse to),
 * the derivation is written out in `display[]` and in the platform folder's
 * SPEC.md so the assumption is auditable instead of magic.
 */

import {
  CANVAS as YOUTUBE_CANVAS,
  CONTENT_BOX as YOUTUBE_CONTENT_BOX,
  MAX_FILE_BYTES as YOUTUBE_MAX_BYTES,
  SAFE_ZONES as YOUTUBE_SAFE_ZONES,
  TEXT_SAFE as YOUTUBE_TEXT_SAFE,
  TEXT_SAFE_PADDING as YOUTUBE_PADDING,
  type Rect,
} from './canvas.js';

export type { Rect };

export type PlatformId = 'youtube' | 'facebook' | 'x' | 'whatsapp';

export interface Size {
  width: number;
  height: number;
}

/** A rectangle the platform's own UI paints over the cover. */
export interface KeepClear {
  name: string;
  rect: Rect;
  note: string;
}

export interface PlatformSpec {
  id: PlatformId;
  /** Human label used in logs, prompts and QA text. */
  label: string;
  /** Folder name under the repository root. */
  slug: string;
  /** Exactly what we upload. */
  canvas: Size;
  /** Guaranteed-visible rectangle, in canvas coordinates. */
  textSafe: Rect;
  padding: number;
  /** textSafe minus padding — the box every glyph must fit inside. */
  contentBox: Rect;
  /** QA crops, in canvas coordinates. `mobile` is mandatory on every platform. */
  crops: { mobile: Rect } & Record<string, Rect>;
  keepClear: KeepClear[];
  maxBytes: number;
  format: 'jpg' | 'png';
  quality: number;
  /** Where the numbers come from; surfaced by `ybds platforms`. */
  display: string[];
  sources: string[];
}

/** Centre a size inside a canvas. */
function centered(canvas: Size, size: Size): Rect {
  return {
    x: Math.round((canvas.width - size.width) / 2),
    y: Math.round((canvas.height - size.height) / 2),
    width: size.width,
    height: size.height,
  };
}

/** Even sizes centre without a half-pixel, which keeps crops symmetric. */
function evenFloor(value: number): number {
  const n = Math.floor(value);
  return n % 2 === 0 ? n : n - 1;
}

function inset(rect: Rect, by: number): Rect {
  return {
    x: rect.x + by,
    y: rect.y + by,
    width: rect.width - by * 2,
    height: rect.height - by * 2,
  };
}

/* --------------------------------------------------------------------- */
/* Facebook page cover                                                    */
/* --------------------------------------------------------------------- */

/**
 * Facebook displays one uploaded cover in two different boxes: 820x312 on
 * desktop and 640x360 on mobile. We upload at 2x the desktop box so desktop
 * loses nothing horizontally and retina screens get real pixels.
 *
 * The mobile box is TALLER in proportion (16:9) than the image, so the app
 * scales to fill the height and crops the sides. Visible width is therefore
 * `canvasHeight * (640/360)`, not the folklore "90px off each edge" — that
 * older figure predates the 640x360 mobile box and is the less conservative
 * of the two readings, so the geometric one wins.
 */
const FACEBOOK_DESKTOP_DISPLAY: Size = { width: 820, height: 312 };
const FACEBOOK_MOBILE_DISPLAY: Size = { width: 640, height: 360 };
const FACEBOOK_CANVAS: Size = {
  width: FACEBOOK_DESKTOP_DISPLAY.width * 2,
  height: FACEBOOK_DESKTOP_DISPLAY.height * 2,
};
const FACEBOOK_MOBILE_VISIBLE = centered(FACEBOOK_CANVAS, {
  width: evenFloor(
    FACEBOOK_CANVAS.height *
      (FACEBOOK_MOBILE_DISPLAY.width / FACEBOOK_MOBILE_DISPLAY.height)
  ),
  height: FACEBOOK_CANVAS.height,
});
/**
 * Trim 32px top and bottom inside the mobile column. Desktop shows 312 of the
 * 315-tall legacy upload, the card has rounded corners, and the mobile app
 * fades the lowest band under the page name. None of that is worth a clipped
 * headline.
 */
const FACEBOOK_TEXT_SAFE = centered(FACEBOOK_CANVAS, {
  width: FACEBOOK_MOBILE_VISIBLE.width,
  height: FACEBOOK_CANVAS.height - 64,
});
/**
 * The profile photo overlaps the cover's lower-left on desktop: a 176px avatar
 * inset ~32px from the left, rising ~96px above the cover's bottom edge, all
 * in 820-space. Doubled into canvas space.
 */
const FACEBOOK_AVATAR: Rect = {
  x: 32 * 2,
  y: FACEBOOK_CANVAS.height - 96 * 2,
  width: 176 * 2,
  height: 96 * 2,
};

/* --------------------------------------------------------------------- */
/* X (Twitter) header                                                     */
/* --------------------------------------------------------------------- */

/**
 * X publishes 1500x500 (3:1) and no safe area at all. Two things are
 * consistently reported and are both visible in the product:
 *
 *   - roughly 60px off the top and bottom in 1500x500 space on some layouts,
 *   - the circular avatar straddling the header's lower-left edge.
 *
 * The vertical trim is therefore measured; the horizontal inset is a
 * deliberate 100px (6.7%) margin for edge rounding and viewport variance,
 * declared here rather than buried in a prompt string.
 */
const X_CANVAS: Size = { width: 1500, height: 500 };
const X_VERTICAL_TRIM = 60;
const X_HORIZONTAL_MARGIN = 100;
const X_MOBILE_VISIBLE = centered(X_CANVAS, {
  width: X_CANVAS.width,
  height: X_CANVAS.height - X_VERTICAL_TRIM * 2,
});
const X_TEXT_SAFE = centered(X_CANVAS, {
  width: X_CANVAS.width - X_HORIZONTAL_MARGIN * 2,
  height: X_CANVAS.height - X_VERTICAL_TRIM * 2,
});
/**
 * Web renders the header at 600x200 with a 133px avatar inset 16px from the
 * left, about two thirds of it below the header edge. Scaled to 1500x500 that
 * is a ~333px circle starting ~40px in, eating the last ~165px of header
 * height.
 */
const X_AVATAR: Rect = {
  x: 40,
  y: X_CANVAS.height - 170,
  width: 340,
  height: 170,
};

/* --------------------------------------------------------------------- */
/* WhatsApp Business cover                                                */
/* --------------------------------------------------------------------- */

/**
 * WhatsApp Business publishes 1211x681 (16:9) with a 5 MB ceiling and no safe
 * area. We deliver the same aspect at 1920x1080 so the platform downscales
 * instead of upscaling, and reserve a conservative 80% x 70% centre because
 * the cover is cropped differently on phone, tablet and web, and some CRM
 * surfaces render it at 1.875:1 rather than 16:9 (1920/1.875 = 1024 tall,
 * comfortably inside a 756-tall safe box).
 */
const WHATSAPP_CANVAS: Size = { width: 1920, height: 1080 };
const WHATSAPP_MOBILE_VISIBLE = centered(WHATSAPP_CANVAS, {
  width: evenFloor(WHATSAPP_CANVAS.width * 0.85),
  height: evenFloor(WHATSAPP_CANVAS.height * 0.85),
});
const WHATSAPP_TEXT_SAFE = centered(WHATSAPP_CANVAS, {
  width: evenFloor(WHATSAPP_CANVAS.width * 0.8),
  height: evenFloor(WHATSAPP_CANVAS.height * 0.7),
});
/** The 640x640 circular business logo overlaps the cover's lower centre. */
const WHATSAPP_LOGO: Rect = {
  x: Math.round((WHATSAPP_CANVAS.width - 640) / 2),
  y: WHATSAPP_CANVAS.height - 280,
  width: 640,
  height: 280,
};

/* --------------------------------------------------------------------- */
/* Registry                                                               */
/* --------------------------------------------------------------------- */

export const PLATFORMS: Record<PlatformId, PlatformSpec> = {
  youtube: {
    id: 'youtube',
    label: 'YouTube channel banner',
    slug: '.',
    canvas: { width: YOUTUBE_CANVAS.width, height: YOUTUBE_CANVAS.height },
    textSafe: YOUTUBE_TEXT_SAFE,
    padding: YOUTUBE_PADDING,
    contentBox: YOUTUBE_CONTENT_BOX,
    crops: {
      tv: YOUTUBE_SAFE_ZONES.tv,
      desktopMax: YOUTUBE_SAFE_ZONES.desktopMax,
      tablet: YOUTUBE_SAFE_ZONES.tablet,
      mobile: YOUTUBE_SAFE_ZONES.mobile,
    },
    keepClear: [],
    maxBytes: YOUTUBE_MAX_BYTES,
    format: 'jpg',
    quality: 98,
    display: [
      'TV shows the whole 2560x1440 canvas; every other surface centre-crops it.',
      'Mobile shows only the centred 1544x423 text-safe band — design there first.',
      'YouTube paints no UI over the banner, so there is no keep-clear region.',
    ],
    sources: ['https://support.google.com/youtube/answer/10456525'],
  },

  facebook: {
    id: 'facebook',
    label: 'Facebook page cover photo',
    slug: 'facebook-cover',
    canvas: FACEBOOK_CANVAS,
    textSafe: FACEBOOK_TEXT_SAFE,
    padding: 40,
    contentBox: inset(FACEBOOK_TEXT_SAFE, 40),
    crops: {
      desktop: { x: 0, y: 0, ...FACEBOOK_CANVAS },
      mobile: FACEBOOK_MOBILE_VISIBLE,
    },
    keepClear: [
      {
        name: 'profile photo',
        rect: FACEBOOK_AVATAR,
        note:
          'the page profile picture is composited on top of the cover here on ' +
          'desktop — no glyph, face or logo may land in it',
      },
    ],
    maxBytes: 4 * 1024 * 1024,
    format: 'jpg',
    quality: 98,
    display: [
      'Desktop shows 820x312; we upload 1640x624 so desktop loses nothing and retina gains pixels.',
      `Mobile shows 640x360, which fills by height and crops the sides — only the centred ${FACEBOOK_MOBILE_VISIBLE.width}px of width survives.`,
      'The page profile picture is composited over the lower-left of the cover on desktop.',
      'Facebook re-encodes covers; upload a clean JPEG rather than an already-degraded one.',
    ],
    sources: [
      'https://www.facebook.com/help/125379114252045',
      'https://contentstudio.io/blog/facebook-cover-photo-size',
    ],
  },

  x: {
    id: 'x',
    label: 'X (Twitter) header',
    slug: 'x-cover',
    canvas: X_CANVAS,
    textSafe: X_TEXT_SAFE,
    padding: 40,
    contentBox: inset(X_TEXT_SAFE, 40),
    crops: {
      desktop: { x: 0, y: 0, ...X_CANVAS },
      mobile: X_MOBILE_VISIBLE,
    },
    keepClear: [
      {
        name: 'avatar',
        rect: X_AVATAR,
        note:
          'the circular profile photo straddles the lower-left edge of the ' +
          'header on both web and mobile — leave it visually empty, not merely ' +
          'text-free',
      },
    ],
    maxBytes: 2 * 1024 * 1024,
    format: 'jpg',
    quality: 98,
    display: [
      'X publishes 1500x500 (3:1) and no safe area.',
      `Roughly ${X_VERTICAL_TRIM}px is trimmed from the top and bottom on some layouts.`,
      'The circular avatar covers the lower-left corner of the header.',
      'X compresses aggressively above ~2 MB, so the export cap is 2 MB rather than the 5 MB hard limit.',
    ],
    sources: [
      'https://help.x.com/en/managing-your-account/how-to-customize-your-profile',
      'https://nealschaffer.com/twitter-banner-size/',
    ],
  },

  whatsapp: {
    id: 'whatsapp',
    label: 'WhatsApp Business cover',
    slug: 'whatsapp-business-cover',
    canvas: WHATSAPP_CANVAS,
    textSafe: WHATSAPP_TEXT_SAFE,
    padding: 40,
    contentBox: inset(WHATSAPP_TEXT_SAFE, 40),
    crops: {
      desktop: { x: 0, y: 0, ...WHATSAPP_CANVAS },
      mobile: WHATSAPP_MOBILE_VISIBLE,
    },
    keepClear: [
      {
        name: 'business logo',
        rect: WHATSAPP_LOGO,
        note:
          'the circular business logo overlaps the lower centre of the cover in ' +
          'profile view — keep the bottom centre free of copy and of the hero face',
      },
    ],
    maxBytes: 5 * 1024 * 1024,
    format: 'jpg',
    quality: 98,
    display: [
      'WhatsApp Business recommends 1211x681 (16:9), max 5 MB; we deliver the same aspect at 1920x1080 so the platform downscales.',
      'No safe area is published, so the centre 80% x 70% is reserved by policy, not by measurement.',
      'The circular business logo is composited over the lower centre of the cover.',
      'WhatsApp compresses hard — fine hairline type does not survive, so keep weights heavy.',
    ],
    sources: [
      'https://faq.whatsapp.com/',
      'https://www.aiarty.com/knowledge-base/whatsapp-business-cover-photo-size.htm',
    ],
  },
};

export const PLATFORM_IDS = Object.keys(PLATFORMS) as PlatformId[];

/** Spelling variants people actually type. */
const ALIASES: Record<string, PlatformId> = {
  youtube: 'youtube',
  yt: 'youtube',
  'youtube-banner': 'youtube',
  'channel-art': 'youtube',
  facebook: 'facebook',
  fb: 'facebook',
  'facebook-cover': 'facebook',
  'facebook-cover-photo': 'facebook',
  x: 'x',
  twitter: 'x',
  'x-cover': 'x',
  'x-header': 'x',
  'twitter-header': 'x',
  'twitter-cover': 'x',
  whatsapp: 'whatsapp',
  wa: 'whatsapp',
  'whatsapp-business': 'whatsapp',
  'whatsapp-cover': 'whatsapp',
  'whatsapp-business-cover': 'whatsapp',
};

/** Resolve a user-supplied platform name, or null when it is not one of ours. */
export function normalizePlatform(value: string): PlatformId | null {
  return ALIASES[value.trim().toLowerCase()] ?? null;
}

export function getPlatform(id: PlatformId): PlatformSpec {
  return PLATFORMS[id];
}

/**
 * Config-facing lookup. Takes whatever the YAML said (already normalised by
 * the schema, but callers outside it exist) and returns a spec or an error a
 * designer can act on.
 */
export function resolvePlatform(value: string | undefined): PlatformSpec {
  const id = normalizePlatform(value ?? 'youtube');
  if (!id) {
    throw new Error(
      `Unknown platform "${value}". Available: ${PLATFORM_IDS.join(', ')}`
    );
  }
  return PLATFORMS[id];
}

/* --------------------------------------------------------------------- */
/* Generation frame                                                       */
/* --------------------------------------------------------------------- */

/**
 * The frame GPT Image 2 actually composes in.
 *
 * The built-in image tool returns a landscape 16:9 raster whatever we ask for,
 * so the prompt describes a 16:9 frame and marks the platform's delivery band
 * inside it. Delivery then crops that band and resizes — one resample, no new
 * pixels. Kept at 3840x2160 so the numbers in the prompt stay large and the
 * arithmetic matches the existing YouTube path exactly.
 */
export const GENERATION_FRAME: Size = { width: 3840, height: 2160 };

export interface FramePlan {
  frame: Size;
  /** The part of the 16:9 frame that survives delivery. */
  delivery: Rect;
  /** Platform rectangles mapped into frame coordinates. */
  textSafe: Rect;
  contentBox: Rect;
  keepClear: KeepClear[];
  /** Frame pixels per canvas pixel. */
  scale: number;
  /** True when delivery is smaller than the frame — i.e. bleed gets cropped. */
  cropsFrame: boolean;
  /** Vertical band of the FRAME the safe box occupies, as whole percents. */
  bandTopPct: number;
  bandBottomPct: number;
  /** Horizontal band of the FRAME the safe box occupies, as whole percents. */
  bandLeftPct: number;
  bandRightPct: number;
  /** Smallest glyph height allowed anywhere, in frame pixels. */
  minTextPx: number;
}

function mapRect(rect: Rect, delivery: Rect, scale: number): Rect {
  return {
    x: Math.round(delivery.x + rect.x * scale),
    y: Math.round(delivery.y + rect.y * scale),
    width: Math.round(rect.width * scale),
    height: Math.round(rect.height * scale),
  };
}

/** Where the platform's canvas sits inside the 16:9 generation frame. */
export function planGenerationFrame(
  spec: PlatformSpec,
  frame: Size = GENERATION_FRAME
): FramePlan {
  const canvasAspect = spec.canvas.width / spec.canvas.height;
  const frameAspect = frame.width / frame.height;
  // Mirror `sharp`'s cover fit: whichever axis binds first defines the band.
  let delivery: Rect;
  if (canvasAspect >= frameAspect) {
    const height = evenFloor(frame.width / canvasAspect);
    delivery = {
      x: 0,
      y: Math.round((frame.height - height) / 2),
      width: frame.width,
      height,
    };
  } else {
    const width = evenFloor(frame.height * canvasAspect);
    delivery = {
      x: Math.round((frame.width - width) / 2),
      y: 0,
      width,
      height: frame.height,
    };
  }

  const scale = delivery.width / spec.canvas.width;
  const textSafe = mapRect(spec.textSafe, delivery, scale);
  const contentBox = mapRect(spec.contentBox, delivery, scale);

  return {
    frame,
    delivery,
    textSafe,
    contentBox,
    keepClear: spec.keepClear.map((item) => ({
      ...item,
      rect: mapRect(item.rect, delivery, scale),
    })),
    scale,
    cropsFrame:
      delivery.width !== frame.width || delivery.height !== frame.height,
    bandTopPct: Math.round((textSafe.y / frame.height) * 100),
    bandBottomPct: Math.round(
      ((textSafe.y + textSafe.height) / frame.height) * 100
    ),
    bandLeftPct: Math.round((textSafe.x / frame.width) * 100),
    bandRightPct: Math.round(
      ((textSafe.x + textSafe.width) / frame.width) * 100
    ),
    // One ninth of the safe-box height, the same floor the YouTube prompt uses.
    minTextPx: Math.round(textSafe.height / 9),
  };
}

/** One-line geometry summary for logs and `ybds platforms`. */
export function describePlatform(spec: PlatformSpec): string {
  return (
    `${spec.canvas.width}x${spec.canvas.height} canvas, ` +
    `${spec.textSafe.width}x${spec.textSafe.height} safe at ` +
    `(${spec.textSafe.x}, ${spec.textSafe.y})`
  );
}

/**
 * The part of an arbitrary source raster that survives the delivery resize.
 *
 * `exportBanner` scales the source to the platform canvas with sharp's `cover`
 * fit, so whichever axis is proportionally longer is trimmed away. This mirrors
 * that arithmetic, and it is the ONLY honest way to judge whether a generated
 * raster carries enough resolution: the built-in image tool spends a roughly
 * fixed pixel budget on whatever aspect it decides to return, so the raw
 * width/height of the file says very little about what reaches the cover.
 *
 * Facebook is the case that proves it. A 2035x773 raster looks short next to a
 * 16:9 1672x941 one, but it yields a 2031x773 Facebook band against the other's
 * 1672x636 — more delivered pixels, not fewer. A flat 1600x900 test rejected it
 * outright, and made X (3:1) close to unsatisfiable: 900px tall at 3:1 needs
 * 2700px of width, more than the tool ever returns.
 */
export function deliveryBandFor(source: Size, canvas: Size): Size {
  const aspect = canvas.width / canvas.height;
  return source.width / source.height >= aspect
    ? { width: Math.floor(source.height * aspect), height: source.height }
    : { width: source.width, height: Math.floor(source.width / aspect) };
}

/**
 * Smallest delivery band worth accepting, per platform.
 *
 * YouTube's hand-picked 1600x900 recovery floor is 62.5% of its 2560x1440
 * canvas. Every platform inherits that one ratio rather than gaining a second
 * set of magic numbers, so the tolerance for upscaling is identical everywhere
 * and YouTube's historic floor is unchanged to the pixel.
 */
export const MIN_DELIVERY_FRACTION = 0.625;

export function minDeliveryBand(spec: PlatformSpec): Size {
  return {
    width: Math.round(spec.canvas.width * MIN_DELIVERY_FRACTION),
    height: Math.round(spec.canvas.height * MIN_DELIVERY_FRACTION),
  };
}
