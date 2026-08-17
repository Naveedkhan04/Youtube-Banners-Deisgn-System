/**
 * Composition archetypes for layered banners.
 *
 * Without this the system produced one design forever: type on the left,
 * subject on the right, centred lockup. Real channel-art work has a vocabulary
 * — a centred wordmark flanked by subjects, a portrait in a shape, a diagonal
 * split, the subject cut in front of the type, a left rail of "NEW VIDEOS EVERY
 * WEEK" against a right rail of "SUBSCRIBE". Each archetype below drives BOTH
 * generations and the compositor, so the artwork, the typography and the
 * placement agree on the same plan instead of each improvising.
 *
 * `zone` is where the typographic lockup is placed inside the content-safe
 * rectangle; the compositor still applies its own subject-collision guarantee
 * on top, so a layout can never push type onto a face.
 */

export type TypeZone = 'left' | 'right' | 'centre' | 'wide';

export interface BannerLayout {
  key: string;
  /** Where the lockup sits inside the content-safe box. */
  zone: TypeZone;
  /** Composition brief for the artwork layer. */
  artwork: string;
  /** Art direction for the typography layer. */
  typography: string;
}

export const LAYOUTS: BannerLayout[] = [
  {
    key: 'portrait-right',
    zone: 'left',
    artwork:
      'Classic presenter layout: the person or hero product occupies the RIGHT third, cut in cleanly against the scene with rim light, while the left two-thirds stay open and quiet for the copy. Build depth behind the subject, not in front of the copy.',
    typography:
      'Left-aligned stack: small eyebrow, dominant headline, one support line, then a compact row of labels. Flush left edges, tight and confident.',
  },
  {
    key: 'portrait-left',
    zone: 'right',
    artwork:
      'Mirror layout: the person or hero product occupies the LEFT third, facing into the frame, with the right two-thirds open and quiet for the copy. Give the subject a strong key light from the outer edge.',
    typography:
      'Right-aligned stack: small eyebrow, dominant headline, one support line, then a compact label row. Flush right edges so it reads against the subject on the left.',
  },
  {
    key: 'centre-wordmark',
    zone: 'centre',
    artwork:
      'Symmetrical hero: the centre is deliberately open and calm for a large centred wordmark, with the visual interest built as matching masses on the far left and far right — architecture, foliage, equipment, particles or light shafts mirroring each other. If a person appears, place them small and low, or split two subjects to either side.',
    typography:
      'Centred lockup: a large centred wordmark headline with a hairline rule or small ornament above and below, eyebrow centred above it, and the supporting line centred beneath. Perfectly symmetrical margins.',
  },
  {
    key: 'centre-portrait-flanked',
    zone: 'wide',
    artwork:
      'Portrait-in-a-shape: the person is centred inside a distinct geometric frame — a circle, diamond, rounded rectangle or torn-paper window — with the scene continuing around it. Keep the areas immediately left and right of that shape clean, because the channel name is set across them.',
    typography:
      'Split ONE headline around a hole in the middle: the single channel-name line is cut at a natural break, its FIRST half set left of centre and its SECOND half right of centre, at the same size and baseline — together they read as one continuous line interrupted by the portrait, never as two blocks. Every other element appears exactly once: one eyebrow, one support line, one label row, all centred underneath. Never repeat a word, line or label on both sides.',
  },
  {
    key: 'rails',
    zone: 'centre',
    artwork:
      'Editorial rails: a strong vertical division near each edge — a colour block, torn edge, diagonal wipe or panel — with a calmer centre stage. The subject, if any, stands just off centre and overlaps one rail. Give the two outer fields clearly different tone or colour.',
    typography:
      'Three-part composition: a small stacked utility block on the far left, the dominant channel name in the centre, and a call-to-action block on the far right. The centre must dominate; the two side blocks are small, quiet and equal in weight.',
  },
  {
    key: 'diagonal-split',
    zone: 'left',
    artwork:
      'Diagonal split: two contrasting fields meet on a strong diagonal or torn edge running through the frame, one darker and graphic, one lighter and photographic. The subject sits on the right side of the split, partly overlapping the seam.',
    typography:
      'Left-aligned, hard-edged and angular: heavy headline with an italic or slanted accent, a thin rule following the diagonal, and a small boxed call to action beneath.',
  },
  {
    key: 'subject-overlap',
    zone: 'wide',
    artwork:
      'Subject in front of the type: the person or product stands slightly right of centre and is meant to OVERLAP the wordmark, so keep the frame clean and even directly behind them and to their left. Strong separation light around the silhouette so type behind them still reads.',
    typography:
      'One very large wordmark spanning most of the width, with the supporting line and a small call to action tucked under its left half. Expect part of the right side to sit behind a subject, so keep the right end of the wordmark simple.',
  },
  {
    key: 'full-bleed-scene',
    zone: 'centre',
    artwork:
      'No subject: a single striking full-bleed environment — landscape, interior, macro texture, abstract set — with one dominant light idea and real atmospheric depth. The centre band is the calmest part of the frame, but never empty; carry texture and gradient through it.',
    typography:
      'Centred and restrained: eyebrow, a large headline, a single support line, generous letter-spacing, and thin rules above and below. The typography carries the whole design, so set it beautifully.',
  },
];

/**
 * Layouts that hold a person to one side, leaving a single uninterrupted field
 * for the copy.
 *
 * A portrait used to be able to land on any archetype, because selection was a
 * bare hash over the whole vocabulary. `centre-portrait-flanked` then asked for
 * the wordmark to be "split around a hole in the middle... at the same size and
 * baseline", which the typography model resolved by repeating the entire block
 * verbatim on both sides of the face — two eyebrows, two support lines, two
 * label rows. Duplicated copy is worse than an unbalanced one, so a person
 * banner now only draws from layouts that give the type one contiguous side.
 *
 * `portrait-left` leads the list deliberately: subject left, copy right is the
 * requested house composition, so it wins the common case while the remaining
 * entries keep different briefs from collapsing into one identical design.
 */
const PERSON_LAYOUT_KEYS = [
  'portrait-left',
  'portrait-left',
  'portrait-right',
  'subject-overlap',
] as const;

/**
 * Pick a layout deterministically from a hash so a given brief always renders
 * the same way (the cache depends on it) while different briefs spread across
 * the whole vocabulary.
 *
 * `hasPerson` narrows the pool rather than changing the hash, so a brief keeps
 * its identity and the cache key stays meaningful.
 */
export function pickLayout(
  seed: string,
  override?: string,
  hasPerson = false
): BannerLayout {
  if (override) {
    const chosen = LAYOUTS.find((layout) => layout.key === override);
    if (chosen) return chosen;
  }
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  if (hasPerson) {
    const key = PERSON_LAYOUT_KEYS[hash % PERSON_LAYOUT_KEYS.length];
    const chosen = LAYOUTS.find((layout) => layout.key === key);
    if (chosen) return chosen;
  }
  return LAYOUTS[hash % LAYOUTS.length] as BannerLayout;
}
