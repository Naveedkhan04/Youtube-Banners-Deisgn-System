/**
 * Phase 2 — poster art direction.
 *
 * Phase 1 (`platforms.ts`, `copyfit.ts` and the safe-zone block of
 * `fullbanner.ts`) answers "where may ink land and how small may it get". It
 * is geometry, and it is already correct. What it never answered is "what does
 * a good one actually look like", so full mode has been shipping one sentence
 * of art direction and hoping. The result is the failure the reference set
 * names out loud: 全然おしゃれにはなっている、でもよく見るヤツ — technically fine,
 * completely ordinary.
 *
 * This module is the missing half. It encodes the visual grammar of the
 * Japanese poster reference the operator supplied (MIYAMA creative campaign
 * sheets: giant gothic headline with one accent word, mint/magenta pairing on
 * near-white, check-chip rows, seal badges, marker-script asides, a footer
 * rule carrying the tagline) as a small vocabulary of archetypes plus the
 * shared craft rules every archetype obeys.
 *
 * A second source was folded in on 2026-08-28: the creative-director rules of
 * the same author's `generate-ad-visual` Codex skill (hierarchy and restraint,
 * photorealistic human direction, the conversion-poster structure, reference
 * matching, and an explicit list of failure modes). They are rewritten here
 * in this module's voice rather than copied, and two of the skill's habits are
 * deliberately NOT ported because they contradict this system: cropped or
 * bleeding edge type (a clipped glyph is a QA failure, not a gesture) and
 * "fix the Japanese in Figma afterwards" (full mode adds no local pixel).
 *
 * Four deliberate constraints:
 *
 * 1. NOTHING HERE RESTATES GEOMETRY. No pixel value, no safe-box coordinate,
 *    no minimum type size. Those come from the spec and the budget, and this
 *    layer is emitted BEFORE them in the prompt so the geometry block always
 *    reads as the later, overriding instruction. Art direction proposes;
 *    Phase 1 disposes.
 *
 * 2. THE REFERENCE IS PORTRAIT; OUR DELIVERABLES ARE NOT. Every sheet in the
 *    reference set is a ~4:5 poster. A YouTube content box is 1464x343 — about
 *    4.3:1 — and X is 4.1:1. A cover-line stack, a column of vertical Japanese
 *    and a five-across device row are all impossible there. So each archetype
 *    declares which band family it suits, and the furniture translates instead
 *    of being copied: a vertical sidebar becomes a hairline rule plus one
 *    horizontal micro-label, a stacked cover-line list becomes a single
 *    left-to-right chip run. Facebook and WhatsApp (~2.1:1) keep more of the
 *    original poster behaviour.
 *
 * 3. ONE ACCENT DOES THE WORK. The single most repeatable thing in the
 *    reference is restraint: one hot accent on a near-neutral field, spent in
 *    two or three places, never sprayed. That is `ACCENT_DISCIPLINE`, and it
 *    applies to every archetype.
 *
 * 4. THE POSTER IS THE CONTENT BOX. The skill composes to the edges of a 4:5
 *    sheet; here the only surface a phone ever shows is the padded content
 *    rectangle, so the whole ad — hero, headline, card, proof, CTA, brand mark
 *    — is composed inside it as a finished poster, and the canvas outside is
 *    the scene continuing as croppable bleed. `POSTER_IN_SAFE_ZONE` says so,
 *    is emitted LAST in this block so it hands straight over to the geometry
 *    rules, and references the rectangle by name only — the numbers stay in
 *    Phase 1.
 */

import type { Banner } from '../config/schema.js';
import type { PlatformSpec } from '../core/platforms.js';

/* --------------------------------------------------------------------- */
/* Band family                                                            */
/* --------------------------------------------------------------------- */

/**
 * `band`  — the content box is a long horizontal strip (YouTube ~4.3:1,
 *           X ~4.1:1). Vertical stacking is nearly free of room; the design
 *           has to work left-to-right.
 * `panel` — the content box is a wide rectangle but still has real height
 *           (Facebook ~2.1:1, WhatsApp ~2.2:1). Two or three stacked bands of
 *           material are affordable, so more of the poster reference survives.
 *
 * The threshold is 3:1. Between the two families the aspect ratios cluster at
 * ~2.1 and ~4.1 with nothing in between, so any cut in that gap behaves
 * identically; 3 is chosen because it is the shape at which a second full row
 * of type stops fitting above the minimum size.
 */
export type BandFamily = 'band' | 'panel';

const BAND_ASPECT_THRESHOLD = 3;

export function bandFamily(spec: PlatformSpec): BandFamily {
  const aspect = spec.contentBox.width / spec.contentBox.height;
  return aspect >= BAND_ASPECT_THRESHOLD ? 'band' : 'panel';
}

/* --------------------------------------------------------------------- */
/* Archetypes                                                             */
/* --------------------------------------------------------------------- */

export type PosterArchetypeKey =
  | 'giant-type'
  | 'magazine'
  | 'street'
  | 'module-grid'
  | 'app-showcase'
  | 'conversion';

export interface PosterArchetype {
  key: PosterArchetypeKey;
  /** How the reference set names it, kept for the Studio picker and docs. */
  labelJa: string;
  label: string;
  /** Which band families this archetype can actually be built in. */
  suits: BandFamily[];
  /** Why the picker would choose it — also the one-line CLI description. */
  when: string;
  /** What the camera and the scene are doing. */
  composition: string[];
  /** What the type is doing. */
  typography: string[];
  /**
   * The small graphic parts that make the reference read as designed rather
   * than generated. Written per family where the two differ.
   */
  furniture: Partial<Record<BandFamily, string[]>> & { both?: string[] };
}

export const POSTER_ARCHETYPES: PosterArchetype[] = [
  {
    key: 'giant-type',
    labelJa: '巨大タイポ',
    label: 'Giant typography',
    suits: ['band', 'panel'],
    when: 'default — one short, strong line carries the whole design',
    composition: [
      /* No size voice here — a live take oscillated between 16px and 98px
         lines when this line said "half the content box" while the placement
         rules gave a number. Dominance is stated as a RATIO to the other
         ranks; the size itself belongs to Phase 1. */
      'The headline IS the image: the largest thing on the cover by an unmistakable jump, set at exactly the headline size the placement rules give — never larger — with every other element deliberately small beside it, so it is the first thing read from across a room.',
      'The photograph is the ground the type stands on, not a subject competing with it: hold the subject to one side, let the type overlap the quiet part of the picture, and keep the area directly under the largest characters tonally smooth.',
      'Build the picture so the type has somewhere to sit before you set it — open wall, shade, sky, a plain studio sweep or a soft colour field behind the largest line.',
    ],
    typography: [
      'One dominant heavy gothic line at the stated headline size; everything else at the stated small size. The size jump between the headline and the next largest element must be obvious, not gradual — earned by weight and by keeping the small ranks small, never by pushing the headline past its stated size.',
      'Mark exactly ONE word or clause of the headline: give it the accent colour, or an accent underline stroke drawn like a marker pass under that word only, or an outlined (hollow) treatment against the solid weight of the rest. One device, not several.',
      'Mixed weight inside a single line is encouraged where the Japanese phrasing supports it — the particle or auxiliary clause set lighter or smaller than the noun it hangs off, so the line reads with the emphasis a human would speak it with.',
    ],
    furniture: {
      both: [
        'A short kicker line above the headline, set small, wide-tracked and quiet.',
      ],
      band: [
        'One hairline vertical rule at the outer end of the band with a single short label beside it — the flat, horizontal translation of the vertical sidebar in the reference. Never rotate Japanese text on this shape.',
      ],
      panel: [
        'A narrow vertical column of Japanese at one outer edge, set small, with a hairline rule beside it — the reference sidebar, kept because this shape is tall enough to carry it.',
        'A small seal or starburst badge with two or three characters inside it, tucked into one corner of the composition, tilted a few degrees.',
      ],
    },
  },
  {
    key: 'magazine',
    labelJa: '雑誌表紙風',
    label: 'Magazine cover',
    suits: ['panel'],
    when: 'several supporting lines exist and the box is tall enough to stack them',
    composition: [
      'Treat the cover as an editorial page: a masthead in one top corner, a portrait or hero object holding the middle, and cover lines arranged around it on a strict grid.',
      'The subject may be crossed by the largest type — let one or two characters pass in front of or behind the shoulder so the layers interlock instead of sitting apart.',
      'Keep the palette tight and the paper near-white or a single soft tint; the interest comes from arrangement, not from colour count.',
    ],
    typography: [
      'A masthead lockup set small and confident, with a one-line descriptor under it in a much lighter weight.',
      'The headline stack is the cover story: two lines maximum, hard flush edge, each line a different size so the block has internal rhythm.',
      'Cover lines are set in a strict small size with generous leading, aligned to the same edge as the headline, never scattered.',
    ],
    furniture: {
      panel: [
        'Thin rules boxing one label, a numbered or bulleted list of two or three short items, and a seal badge carrying a call to action — the editorial furniture of a real cover.',
        'A vertical Japanese line at one edge, set small, acting as a spine caption.',
      ],
    },
  },
  {
    key: 'street',
    labelJa: '都市型',
    label: 'Street / location',
    suits: ['band', 'panel'],
    when: 'the brief names a shop, street, venue, city or physical place',
    composition: [
      'A real located photograph: a person in a shopfront, arcade, station or street, shot with a long-ish lens so the background compresses into recognisable signage and depth.',
      'Cut one bold accent-coloured geometric wedge or corner block into the frame, running off the edge — this is the graphic gesture that stops a location photo reading as a stock snapshot.',
      'Daylight, believable colour, no HDR crunch; the accent shape supplies the saturation the photograph does not need to.',
    ],
    typography: [
      'Headline set against the calmest part of the scene — sky, a wall, an awning — never over the busiest signage.',
      'One word carries the accent colour or sits inside a small solid accent block, matching the wedge so the two read as one system.',
      'The supporting line is set small directly under the headline with a clear step down in size, aligned to the same edge.',
    ],
    furniture: {
      both: [
        'One ticket-, tag- or stamp-shaped element carrying the call to action, with a notched or perforated edge so it reads as a physical object in the scene.',
      ],
      panel: [
        'A small secondary sign or plate in the scene echoing the brand mark, low contrast, clearly subordinate.',
      ],
    },
  },
  {
    key: 'module-grid',
    labelJa: '反復分割',
    label: 'Repeated modules',
    suits: ['band', 'panel'],
    when: 'the copy carries a set — chips, stats, features or steps',
    composition: [
      'Repetition is the idea: three to five identical modules in a row — cards, panels, device screens, framed photographs — evenly spaced, identically sized, all sharing one baseline.',
      'Vary the CONTENT of the modules, never their frame. The rhythm only reads if the containers are truly identical.',
      'Give one module a single differentiating mark — an accent fill, a lifted position, a tint — so the row has a focal point instead of being flat.',
    ],
    typography: [
      'The headline sits above or beside the row, not inside it, and stays clearly the largest element on the cover.',
      'Each module carries one short label in the same small size and weight, aligned the same way in every module.',
      'Labels must survive the downscale: short, heavy, high contrast, no hairlines.',
    ],
    furniture: {
      both: [
        'A small check mark, index number or dot preceding each label, identical in every module.',
      ],
      panel: [
        'Speech-bubble or handwritten-marker asides pointing at one or two modules, tilted slightly, in the accent colour — the annotation voice of the reference set.',
      ],
    },
  },
  {
    key: 'app-showcase',
    labelJa: 'アプリ広告',
    label: 'App / service showcase',
    suits: ['band', 'panel'],
    when: 'the brief is an app, web service or digital product',
    composition: [
      'A device held or floating at one side, screen facing the viewer, showing a plausible UI for THIS product — real-looking rows, buttons and cards, no lorem, no generic dashboard.',
      'The field behind it is a soft single-hue gradient or clean surface, quiet enough that the screen is the brightest thing in the frame.',
      'The product mark sits as a small icon-plus-name lockup in one corner, sized like a real app badge, not blown up.',
    ],
    typography: [
      'Headline states what the product does for the person, not what it is. Keep it to one strong line where the copy allows.',
      'One clause of the headline takes the accent colour so the promise has a stress point.',
      'The call to action is a solid pill or rounded block in the accent colour with the label centred inside it — the only filled button on the cover.',
    ],
    furniture: {
      both: [
        'A footer row of two or three small feature marks, each a simple line icon above or beside a short label, evenly spaced and identical in size.',
      ],
      panel: [
        'One or two secondary screens behind the main device, smaller and partly overlapped, showing different states of the same UI.',
      ],
    },
  },
  {
    /* The skill's signature pattern — its "conversion poster" for
       memberships, courses, newsletters, opt-ins, launches and trials. In the
       reference set it is the デザインだけじゃ、足りない。 sheet: model one side,
       giant headline the other, a tilted membership card, a short proof row
       and one quiet CTA. */
    key: 'conversion',
    labelJa: 'LP誘導型',
    label: 'Conversion poster',
    suits: ['band', 'panel'],
    when: 'the brief sends people to a page — membership, course, newsletter, trial, launch',
    composition: [
      'A premium mobile landing visual, not a sale banner: one photorealistic person or one product on one side, the headline on the other, and the offer made tangible by ONE object — a membership card, a device screen or the product itself — never a spread of floating cards.',
      'The reading order is fixed: brand, main copy, subject, value, proof, action. Build it so the eye travels that path once, left to right, and lands on the call to action last.',
      'Whitespace is the trust signal. A membership, course, newsletter or editorial offer is sold by an edited surface with generous margins, not by filling the frame; it must still feel like a brand surface, never a direct-response coupon.',
    ],
    typography: [
      'The headline is the hero of the type: large, one idea, one stressed word. The support line states the promise in plain words directly beneath it, a clear step smaller.',
      'The call to action is one restrained element — a thin framed label or a single quiet pill in the accent — placed last in the reading order. Never a loud red block, never two buttons.',
      'Proof carries ONLY strings the copy contract supplies (chips, stats, meta). If the contract has none, there is no proof row — never invent a count, a rating, a price or a label to make the offer look substantiated.',
    ],
    furniture: {
      both: [
        'Brand recall comes from the wordmark already in the copy contract or an attached logo, used once, small — never an invented avatar, signature or seal.',
      ],
      band: [
        /* A pill row plus a keyword row at legal size is wider than the band
           (measured ~2000px), so it can never share a side column with a
           person. Proof on a band is therefore conditional on the budget,
           not on the archetype's wish. */
        'On this shape the offer object IS the hero: the copy side holds the headline stack, the other side holds either the person or the card/device — never both, and never a third island between them. Proof appears here ONLY if the copy contract carries it AND the copy budget leaves a row for it; then it is one short run of two or three chips under the support line, at the stated small size, in the copy column. If it does not fit at that size, there is no proof row — never squeeze it beside the person or below the box.',
        'On this shape the call to action is a plain short line in the accent colour, or a single accent underline beneath it — NOT a framed box or pill. A frame costs padding above and below the label, and that is exactly the height this strip does not have.',
      ],
      panel: [
        'One small tilted membership card or device screen beside the call to action — an abstracted cover or UI for THIS offer in shapes, tints and rows, with no readable words beyond the contract wordmark — matched in perspective and shadow to the scene.',
        'A proof row of two to four compact modules under the value line — count, magazine, board, benefit — each a simple line icon plus one contract string, identical in size, sharing one baseline.',
      ],
    },
  },
];

/**
 * The keys, for the config enum.
 *
 * `schema.ts` imports this so the legal values of `ai.poster` are defined once.
 * That direction is safe: this module only imports `Banner` as a type, which
 * the compiler erases, so there is no runtime cycle.
 */
export const POSTER_ARCHETYPE_KEYS = POSTER_ARCHETYPES.map((a) => a.key) as [
  PosterArchetypeKey,
  ...PosterArchetypeKey[],
];

const BY_KEY = new Map(POSTER_ARCHETYPES.map((a) => [a.key, a]));

export function getArchetype(key: PosterArchetypeKey): PosterArchetype {
  const found = BY_KEY.get(key);
  if (!found) {
    throw new Error(
      `Unknown poster archetype "${key}". Available: ${POSTER_ARCHETYPES.map((a) => a.key).join(', ')}`
    );
  }
  return found;
}

/* --------------------------------------------------------------------- */
/* Selection                                                              */
/* --------------------------------------------------------------------- */

/** Words that reliably indicate each archetype, in the brief or the copy. */
const SIGNALS: Array<{ key: PosterArchetypeKey; test: RegExp }> = [
  {
    key: 'app-showcase',
    test: /\b(app|application|ios|android|saas|dashboard|web ?service|ui)\b|アプリ|サービス|ダウンロード|画面/i,
  },
  {
    key: 'street',
    test: /\b(shop|store|street|city|cafe|clinic|salon|restaurant|hotel|gym|venue|storefront|arcade|station)\b|店舗|商店|街|カフェ|クリニック|サロン|レストラン|ホテル|ジム|来店|会場/i,
  },
  {
    /* After `street` on purpose: a clinic or salon "sending people to a first
       visit" is a located photograph first and an offer second. 登録 alone is
       deliberately absent — チャンネル登録 is on nearly every YouTube brief and
       does not make a channel banner a landing ad. */
    key: 'conversion',
    test: /\b(membership|course|newsletter|subscription|opt-?in|sign-?up|trial|launch|landing|lead magnet)\b|メンバーシップ|会員|講座|ニュースレター|メール便|無料体験|お試し|入会|ランディング|ローンチ|誘導/i,
  },
];

/**
 * Choose the archetype for a brief.
 *
 * An explicit `ai.poster` always wins. Otherwise: a signal word in the art
 * direction or copy, then the shape of the content (a set of short items wants
 * repetition, a stack of supporting lines on a tall enough box wants an
 * editorial cover), and finally the default — giant type, which is the
 * archetype the reference set returns to most and the one that survives the
 * narrow band best.
 */
export function pickArchetype(
  spec: PlatformSpec,
  banner: Banner
): PosterArchetype {
  const family = bandFamily(spec);
  const fits = (key: PosterArchetypeKey): boolean =>
    getArchetype(key).suits.includes(family);

  const explicit = banner.ai.poster;
  if (explicit === 'random') {
    /* Poster-like variety on demand: a fresh draw among the archetypes this
       band family can actually hold, weighted nowhere — every eligible shape
       is equally likely. The draw is NOT derived from the inputs on purpose:
       the point is that the same brief comes out differently next time. The
       result is visible in the brief's `POSTER ARCHETYPE — …` line. */
    const eligible = POSTER_ARCHETYPES.filter((a) => a.suits.includes(family));
    return eligible[Math.floor(Math.random() * eligible.length)] ?? getArchetype('giant-type');
  }
  if (explicit && explicit !== 'auto') {
    /* An operator asking for a shape this band cannot hold gets it anyway —
       they may know something the heuristic does not — but the prompt says so
       out loud rather than silently substituting a different design. */
    return getArchetype(explicit as PosterArchetypeKey);
  }

  const content = banner.content;
  const haystack = [
    banner.ai.prompt ?? '',
    content.headline ?? '',
    content.subheadline ?? '',
    content.eyebrow ?? '',
    ...(content.chips ?? []),
  ].join(' ');

  for (const signal of SIGNALS) {
    if (signal.test.test(haystack) && fits(signal.key)) {
      return getArchetype(signal.key);
    }
  }

  const setSize =
    (content.chips?.length ?? 0) +
    (content.stats?.length ?? 0) +
    (content.timeline?.length ?? 0);
  if (setSize >= 3 && fits('module-grid')) return getArchetype('module-grid');

  const supportingLines =
    (content.subheadline ? 1 : 0) +
    (content.meta?.length ?? 0) +
    (content.mission ? 1 : 0);
  if (supportingLines >= 2 && fits('magazine')) return getArchetype('magazine');

  return getArchetype('giant-type');
}

/* --------------------------------------------------------------------- */
/* Shared craft rules                                                     */
/* --------------------------------------------------------------------- */

/**
 * Accent discipline.
 *
 * The reference sheets run one hot colour against a near-white field and one
 * cool secondary, and they spend the hot colour in two or three places only.
 * That is the whole trick, and it is the first thing a generative model gets
 * wrong — asked for "a pink and mint palette" it returns a pink and mint
 * gradient soup. Stating the SHARE and the COUNT is what makes it hold.
 */
export const ACCENT_DISCIPLINE: string[] = [
  'ACCENT COLOUR DISCIPLINE — one colour does the work:',
  'The field is near-neutral: white, a very pale tint of the base, or one deep flat tone. The accent is the only saturated colour on the cover.',
  'Spend the accent in AT MOST three places — typically one marked word or underline, one filled element (button, badge, wedge or block), and one hairline or icon set. Everything else is ink, neutral or photograph.',
  'The accent should cover roughly 5-10% of the visible area. If a viewer would describe the cover by its colour rather than by its message, there is too much of it.',
  'The secondary accent is a cool counterweight used once, quietly — a rule, a small icon fill, a chip outline. It never competes with the primary accent and never appears at the same size.',
  'No rainbow gradients, no multi-hue glows, no colour used purely as decoration. A gradient is allowed only as a single-hue tonal shift across the field.',
];

/**
 * The small parts that separate designed work from generated work.
 *
 * Every one of these is present in the reference set and absent from the
 * banners this system has been shipping.
 */
export const EDITORIAL_CRAFT: string[] = [
  'EDITORIAL CRAFT — the details that make it read as designed:',
  'Build on an evident grid. Two or three shared alignment edges, used by every element, are worth more than any effect.',
  'Give the composition one clear reading order — largest thing first, then one step down, then the small supporting rank — and make the size steps unmistakable rather than gradual.',
  'Hairline rules, small boxed labels, check marks before short items and a single tilted seal or badge are the house furniture; use two or three of them, never all of them at once.',
  'Where the reference uses a handwritten marker aside — a short phrase set in a casual script, tilted a few degrees, sometimes in a speech bubble with a small arrow — it is doing a specific job: adding a human voice next to the formal type. Use it at most once, and only in the accent colour or plain ink.',
  'A footer or edge rule carrying the tagline and byline closes the design. Keep it thin, quiet and full width of the lockup.',
  'Overlap and interlock: let one element cross another (type over a shoulder, a badge over a rule, a device over a colour block) so the layers read as one built object rather than a stack of separate items.',
];

/**
 * The NG list.
 *
 * The reference article names its own goal as removing 広告っぽさ — the cheap
 * "obviously an ad" quality — and one of its sheets is literally headlined
 * AIっぽくない、をつくる。 Both failures are recognisable and both are worth
 * naming concretely, because a model told to "look premium" will reliably
 * produce the exact glossy stock-thumbnail look being warned against.
 */
export const ANTI_GENERIC_RULE: string[] = [
  'REMOVE THE "OBVIOUSLY AN AD" AND "OBVIOUSLY AI" TELLS — this is a hard requirement, not a preference:',
  'Banned: lens flares, starburst sparkles, radial "explosion" backgrounds, glossy 3D bevels, drop-shadow stacks, neon rim glow on everything, plastic bokeh confetti, chrome or metallic gradient type.',
  'Banned: generic stock-thumbnail composition — a smiling person centred with arms crossed, a floating collage of unrelated icons, a gradient mesh with no subject, a fake browser or phone chrome frame around the whole design.',
  'Banned: decorative English filler. Latin words appear only where the brand actually uses them (a wordmark, a real label). No invented taglines, no lorem, no random letterforms used as texture.',
  'Banned: the AI tells — melted or doubled strokes, plastic over-smoothed skin, impossible hands, symmetrical face lighting from nowhere, and background objects whose geometry does not resolve.',
  'What replaces them: real photographic light with a believable direction and falloff, honest material response, restraint in effects, and interest built from arrangement and scale rather than from glow.',
  'The photograph must read as a commissioned editorial shoot, not a render: a real, specific location (window-lit office, studio sweep, street, stage) with ambient light that has a source, natural skin with visible texture, ordinary clothing worn naturally, and a candid or explanatory pose rather than a posed smile. Polished-but-unremarkable — the "ordinary AI image" — is itself on the NG list.',
];

/**
 * How the copy should be SHAPED, as distinct from how much of it fits.
 *
 * `copyfit` owns the budget — characters, lines, rows. This owns the writing:
 * where a Japanese line breaks, which clause gets the stress, what a CTA
 * sounds like. The two never overlap, and this block explicitly defers to the
 * budget so a nicely shaped line can never talk the model past the fit rules.
 */
export const COPY_SHAPING: string[] = [
  'JAPANESE COPY SHAPING — how the words are cut, within the budget already stated:',
  'The headline must be readable in one glance: one idea, spoken language, no compound corporate noun stacks. If it cannot be understood while walking past, it is too long.',
  'Break Japanese lines at a natural clause or particle boundary — after a comma, after は/が/を/で, before the final verb. Never break inside a word, a compound noun or a number-plus-counter.',
  'Punctuation is part of the design: a 、 or 。 held at the end of a big line gives it a spoken cadence, and the reference uses this constantly. Keep the marks the copy contract supplies and do not add new ones.',
  'Give the headline one stress point — the word the accent colour, underline or weight change lands on. Choose the word that carries the promise, not the brand name.',
  'The supporting line explains the headline in plain words; the CTA is a short verb phrase describing the next action. Neither repeats the wording of the headline.',
  'If no copy was supplied, write in this register: concrete, conversational, specific to the offer. Never generic marketing filler.',
];

/* --------------------------------------------------------------------- */
/* Ad-visual craft (ported from the generate-ad-visual skill)             */
/* --------------------------------------------------------------------- */

/**
 * Hierarchy and restraint.
 *
 * The skill's central claim: a high-budget ad reads as EDITED, not filled.
 * `EDITORIAL_CRAFT` above says how the parts align; this says how many parts
 * there may be and which one wins. The two are kept apart so neither restates
 * the other.
 */
export const HIERARCHY_RESTRAINT: string[] = [
  'HIERARCHY AND RESTRAINT — the ad is a directed reading, not a collection of energetic assets:',
  'Choose ONE true hero — the headline, the person, the product or the offer — and make every other element serve it. Two heroes is no hero.',
  'The viewing order is brand, main copy, subject, value, proof, call to action. Each rank is a clear step quieter than the one before; nothing competes at the same volume.',
  'One typographic master: the headline dominates, and the outlined word, the underline, the colour band and the CTA all become secondary to it. Two Japanese phrases of similar weight fighting for attention is a rejected layout.',
  'Whitespace is a brand signal. Count the furniture — at most one card or device, one badge or seal, one filled button, one marker aside — and remove the rest. Impact comes from editing the hierarchy down, never from adding elements.',
  'Add exactly one controlled visual hook — an overlap, a repetition, an unusual margin, a type/subject collision, a deliberate scale mismatch — and let everything else be calm.',
  'A conversion piece may carry a card, a proof row and a CTA, but it stays a brand surface. Trust-led offers — memberships, courses, newsletters, editorial — are never dressed as an impulse-sale banner.',
];

/**
 * Photorealistic human direction.
 *
 * Emitted only when the brief actually calls for a person (see
 * `mentionsPerson`). The full-mode brief already forbids inventing one, and a
 * text-led cover has no use for pose notes; the conditional first line is the
 * belt to that gate's braces.
 */
export const HUMAN_DIRECTION: string[] = [
  'IF A PERSON APPEARS — only because the primary art direction or a role=person reference calls for one; never add a person because of this block:',
  'The person must create aspiration, trust or curiosity. The viewer should think "I want to learn from, join or trust this world", never "this is an AI ad model". No generic "bright creator" or "business person" template.',
  'Pose: no stock gestures — no cheek resting on a hand, no pointing at the headline, no fake typing, no arms-crossed smile, no context-free stare into the lens. Body direction, gaze and hands connect to the offer or the scene.',
  'Expression: quiet intelligence, warmth, concentration or a slight distance. No performative cuteness, no over-eager sales grin.',
  'Texture: natural skin with pores and small imperfections, real hair, real fabric weave, glasses that actually refract. No plastic-smooth face, no identical uniform eyes, no over-sharpened hair, no synthetic clothing.',
  'Styling: the brand colour is atmosphere, not costume — one overpowering hoodie or jacket turns the person into a colour prop. Fashion-aware and contemporary, never generic office wear.',
  'Physical logic: person, surface, device, card and props sit at believable distances under one light with one perspective, so the scene reads as photographed, not assembled.',
];

/**
 * Failure modes, named so they can be rejected before a pixel is spent.
 *
 * `ANTI_GENERIC_RULE` bans effects and tells; this bans whole DIRECTIONS.
 * They overlap at "stock thumbnail" on purpose — that one deserves saying
 * twice.
 */
export const AD_FAILURE_MODES: string[] = [
  'REJECT BEFORE YOU RENDER — a direction that reads like any of these is thrown away, not refined:',
  'A cheerful asset collage where the photo, the type, the UI, the CTA and the props all shout at once.',
  'An "AI-generated sample advertisement": a generically attractive model, random floating mockups, pasted cards, a loud button, and coffee cups, notebooks or dashboards that support nothing.',
  'A trust-led offer treated like an impulse purchase — discount-banner energy on a membership, a course or a newsletter.',
  'A person whose pose, gaze, clothing, lighting or workspace conveys no intelligence, taste, trust or lived-in reality.',
  'A layout with no reading order — headline, person, proof and CTA all competing as the main subject.',
  'Plain white bold text dropped on top of a photograph and left to fend for itself.',
];

/**
 * Reference matching.
 *
 * Emitted only when a `role: background` asset is attached, and worded
 * conditionally because that role carries two different things: a designed
 * sheet to learn from, or a plain photograph to use as the backdrop. A
 * `poster: none` job never sees this — its own locked-language line already
 * says more.
 */
export const REFERENCE_MATCHING: string[] = [
  'REFERENCE MATCHING — an image is attached as role=background. If it is a DESIGNED sheet (a poster, ad, cover, page or previous take), recreate its design grammar, not its topic or its colours. If it is a plain photograph, it is a backdrop and the rest of this block does not apply.',
  'MUST MATCH: the layout skeleton (where the face, headline, card or product, proof, brand mark and CTA sit relative to each other); the visual-weight order (largest, second, smallest); the commercial function (awareness poster, conversion ad, product showcase, store visit, announcement); the medium (a photograph stays a photograph, an illustration stays an illustration); the finish (whitespace density, shadow treatment, paper cards or device mockups, small trust modules); and three to five of its visible motifs — underline, badge, edge label, divider, icon set.',
  'MUST NOT DRIFT: no illustration when the reference is photographic; no generic AI model in place of a specific person; no random collage; no generic workspace scene; no scattered UI cards; no over-loud CTA block on a trust-led offer; no missing CTA; no weakened headline hierarchy.',
  'The reference is re-fitted, not traced: whatever it bleeds to its own edges is pulled inside the content rectangle here, and its words are replaced by the copy contract below — never reproduce the reference\'s own copy.',
];

/**
 * The poster is the content box.
 *
 * This is the operator's standing instruction for the whole skill port: the
 * poster is built ONLY inside the safe area. It restates no number — the
 * rectangle is named, and the placement rules in Phase 1 own its edges — and
 * it is emitted LAST in the Phase 2 block, so the last thing the model reads
 * before the geometry is the instruction that hands over to it.
 */
export const POSTER_IN_SAFE_ZONE: string[] = [
  'THE POSTER IS THE CONTENT BOX — this overrides every composition idea above:',
  'Everything that makes this an ad — the hero person or product, the headline and every other line, the card or device, the proof modules, the CTA, the brand mark, badges, rules, underlines and marker asides — is composed INSIDE the padded content rectangle defined in the placement rules (the pale box in Image 1). Build it as one complete, self-contained poster that would still read as finished if the canvas were cut down to that rectangle, because on a phone it is.',
  'Outside the rectangle there is no poster: only the scene continuing — its colour field, light, texture, atmosphere and out-of-focus environment. No glyph, no face, no hand, no product, no card, no button, no badge, no focal point lives there. It is bleed and it is cropped.',
  'Cropped or bleeding type — a headline running off the edge as a graphic gesture, a giant character cut by the frame — is forbidden here. Every glyph is complete and inside the rectangle. A wedge, colour block or graphic shape may run outward past the rectangle only as plain colour carrying nothing.',
  'Fit the poster to the rectangle, never the rectangle to the poster: if the hero and the lockup do not both sit inside with margin, scale them down TOGETHER until they do. Never push the hero out into the bleed to buy room for the type, and never let a card, proof row or CTA slip below the rectangle because the stack ran long.',
  /* Live sample 1 (2026-08-28): the model painted a frosted band 1.5x the
     safe band's height and composed the poster inside THAT, so the stack ran
     421px in a 343px box — eyebrow and hair above the padded top, the CTA
     frame cut by the phone crop. The rectangle must not be drawn, and the
     vertical budget must be named as such. */
  'THE RECTANGLE IS INVISIBLE. Do not paint a panel, band, strip, frosted plate, scrim or card to mark the poster area — a visible band becomes the boundary you compose to, and it is always the wrong size. The poster\'s extent is shown only by where its elements stop; any softening behind the type fades with no edge, as the legibility rules below require.',
  /* One landing target, not two: the placement rules state a TEXT BOX inside
     the rectangle and ask for it to be filled exactly. This line defers to
     that box rather than naming its own margin, so the model is never told
     "fill the box" and "stay well short of the rectangle" at once. */
  'VERTICAL BUDGET: the whole stack — the top of the eyebrow to the bottom of the CTA including any frame around it — fits the TEXT BOX stated in the placement rules: fill that box, never overrun it. The padded rectangle around it is the margin; the person\'s hair top clears the rectangle\'s top edge. When the stack runs long, tighten the leading and set the CTA as a plain short line first; never reduce type below the sizes the placement rules give. The stack never grows past the rectangle in either direction.',
];

/**
 * Split composition.
 *
 * Phase 1 gained `ai.composition: side | split` (2026-08-29): `split` DRAWS a
 * centred subject box with a text column on each side, because the model
 * follows the guide image, not prose. Every archetype above was written for
 * `side` — "hold the subject to one side", "the copy side holds the headline
 * stack, the other side holds the person" — and would argue with a drawn
 * split. This block is emitted right after the archetype lines whenever the
 * operator chose `split`, and it re-reads those phrases as column-based. It
 * names no number: the two text boxes come from the placement rules.
 */
export const SPLIT_COMPOSITION_RULE: string[] = [
  'SPLIT COMPOSITION (the operator\'s choice — it overrides every "one side / the other side / beside the subject" phrase above): the subject stands at the horizontal centre of the usable area inside its own subject box, and the copy is divided into a LEFT column and a RIGHT column, each inside its own text box as stated in the placement rules.',
  'Read the archetype\'s side-based furniture as column-based: the headline stack takes one column and the supporting rank (support line, chips, call to action) takes the other, matched in size and sharing one baseline so the two read as ONE interrupted line around the subject — never the same words in both columns, never the block mirrored.',
  'Nothing crosses the subject: no glyph, underline, rule, badge, card or device passes in front of or behind the person or product. The offer object of a conversion cover is either the centred subject itself or absent.',
  'Balance is measured, not felt: the two columns carry comparable ink weight. A full stack on one side and a single word on the other is the failure this composition exists to prevent.',
];

/** Does the brief or its assets actually call for a person? */
export function mentionsPerson(banner: Banner): boolean {
  if (banner.assets.some((asset) => asset.role === 'person')) return true;
  const haystack = [
    banner.ai.prompt ?? '',
    banner.content.headline ?? '',
    banner.content.subheadline ?? '',
    banner.content.eyebrow ?? '',
    banner.content.role ?? '',
  ].join(' ');
  return /\b(person|people|woman|man|model|portrait|founder|speaker|host|creator|face|smile|smiling)\b|人物|女性|男性|モデル|講師|代表|社長|スピーカー|クリエイター|顔|笑顔|ポートレート/i.test(
    haystack
  );
}

/** Is a design reference attached under the only role that carries one? */
export function hasDesignReference(banner: Banner): boolean {
  return banner.assets.some((asset) => asset.role === 'background');
}

/* --------------------------------------------------------------------- */
/* Prompt assembly                                                        */
/* --------------------------------------------------------------------- */

function furnitureFor(
  archetype: PosterArchetype,
  family: BandFamily
): string[] {
  return [
    ...(archetype.furniture.both ?? []),
    ...(archetype.furniture[family] ?? []),
  ];
}

/**
 * The Phase 2 block, ready to splice into the full-mode brief.
 *
 * Emitted AFTER the operator's own art direction (so a specific brief still
 * leads) and BEFORE every geometry, safe-zone and copy-budget rule (so those
 * remain the final word). Callers must preserve that order.
 */
/**
 * The composition Phase 1 actually drew. `side` is the historical default;
 * `side-right` mirrors it; `centre` is one full-width text column with the
 * hero outside the band; `split` centres the subject with a column each
 * side. `random` never reaches here — the caller resolves it once per build
 * and passes the result, so Phase 2 words the layout the guide really shows.
 */
export type PosterComposition = 'side' | 'side-right' | 'centre' | 'split';

function resolvedComposition(
  banner: Banner,
  explicit?: string
): PosterComposition {
  const raw = explicit ?? (banner.ai as { composition?: string }).composition;
  if (raw === 'side-right' || raw === 'centre' || raw === 'split') return raw;
  return 'side';
}

/** Emitted when the drawn layout is not the default text-left/subject-right. */
function compositionRules(composition: PosterComposition): string[] {
  if (composition === 'split') return SPLIT_COMPOSITION_RULE;
  if (composition === 'side-right') {
    return [
      'SIDE-RIGHT COMPOSITION (the operator\'s choice): the subject stands on the LEFT in its own subject box and the copy column is on the RIGHT, as the placement rules and Image 1 draw it. Read every "one side / the other side" phrase above with that orientation — the reading still starts at the copy, so the subject must look or lean toward the words, never out of frame.',
    ];
  }
  if (composition === 'centre') {
    return [
      'CENTRE COMPOSITION (the operator\'s choice — it overrides every "beside the subject" phrase above): the copy is ONE full-width column across the usable area, set at the sizes the placement rules give — this is the shape that lets the headline be large. There is NO hero inside the band: any person, device or product the archetype wanted beside the text lives outside the rectangle as croppable scenery, softer and lower in contrast than the words, or is dropped.',
      'Align the whole stack on one edge — centred, or flush left — and keep it to the ranks the copy budget names; a wide column is not an invitation to add rows. Furniture that needs a subject to lean on (a tilted card, a device screen, a wedge behind a person) is omitted; the accent word, its underline and one small rule or badge remain.',
    ];
  }
  return [];
}

export function artDirectionRules(
  spec: PlatformSpec,
  banner: Banner,
  archetype?: PosterArchetype,
  /** The composition Phase 1 resolved for this build (so `random` is already a concrete value). */
  composition?: string
): string[] {
  /* `poster: none` — the operator supplied a complete, locked design language
     of their own (typically a client canon attached as a reference image).
     Imposing an archetype there is wrong twice over: the archetype's
     composition fights the canon's, and the accent-discipline share caps can
     read as an instruction to mute a canon that legitimately runs two accent
     families. Only the anti-generic floor survives, because a client canon
     never licenses melted glyphs, plastic skin or sparkle soup. */
  const layout = resolvedComposition(banner, composition);
  if (banner.ai.poster === 'none') {
    return [
      'ART DIRECTION SOURCE: the operator brief above and its attached reference images are a COMPLETE, LOCKED design language. Follow them for composition, palette, typography treatment and decorative furniture. Do not substitute a different layout system, do not reduce or reinterpret the palette, and do not add furniture the brief does not describe.',
      /* A locked canon still has to be laid out the way the guide draws it. */
      ...(layout === 'side' ? [] : ['', ...compositionRules(layout)]),
      '',
      ...ANTI_GENERIC_RULE,
      '',
      /* Even a locked canon is delivered through the phone crop. */
      ...POSTER_IN_SAFE_ZONE,
    ];
  }
  const chosen = archetype ?? pickArchetype(spec, banner);
  return archetypeRules(spec, banner, chosen, layout);
}

function archetypeRules(
  spec: PlatformSpec,
  banner: Banner,
  archetype: PosterArchetype,
  layout: PosterComposition
): string[] {
  const family = bandFamily(spec);
  const supported = archetype.suits.includes(family);
  const aspect = (spec.contentBox.width / spec.contentBox.height).toFixed(1);

  /* Phase 1 draws the layout; Phase 2 only adapts its words to it. */
  const shapeDiscipline = (() => {
    if (family === 'band') {
      if (layout === 'split')
        return `SHAPE DISCIPLINE — the usable area is a long strip of about ${aspect}:1 with the subject at its centre. Each text column is a short horizontal reading line beside the subject: elements sit BESIDE each other within the column, never stacked past two ranks. Rotated or vertical Japanese text does not fit and must not be used.`;
      if (layout === 'centre')
        return `SHAPE DISCIPLINE — the usable area is a long strip of about ${aspect}:1 and the copy owns its full width. One wide horizontal reading line: the headline across the column, one small rank beneath it, nothing beside them. Rotated or vertical Japanese text does not fit and must not be used.`;
      return `SHAPE DISCIPLINE — the usable area is a long strip of about ${aspect}:1. Design it as a horizontal reading line: elements sit BESIDE each other, not stacked. Rotated or vertical Japanese text does not fit and must not be used. At most two ranks of type — the headline and one small rank beneath it.`;
    }
    if (layout === 'split')
      return `SHAPE DISCIPLINE — the usable area is about ${aspect}:1, wide but with real height, with the subject at its centre. Each text column may hold two or three short horizontal bands on its own shared edge; the columns mirror in rhythm, never in words.`;
    if (layout === 'centre')
      return `SHAPE DISCIPLINE — the usable area is about ${aspect}:1, wide but with real height, and the copy owns its full width. Two or three horizontal bands of type on one shared edge — headline, support, one row of small furniture — and no subject beside them.`;
    return `SHAPE DISCIPLINE — the usable area is about ${aspect}:1, wide but with real height. Two or three horizontal bands of material are affordable: a headline band, a supporting band, and one row of small furniture. Keep them on a shared left or centre edge.`;
  })();

  return [
    `POSTER ARCHETYPE — ${archetype.label} (${archetype.labelJa}):`,
    ...archetype.composition,
    ...archetype.typography,
    ...furnitureFor(archetype, family),
    ...compositionRules(layout),
    ...(supported
      ? []
      : [
          `NOTE: this archetype was requested explicitly but is designed for a taller box. The usable area here is about ${aspect}:1, so build its idea horizontally — spread what would stack vertically into a single left-to-right reading order, and drop any element that needs height it does not have rather than shrinking the type to make room.`,
        ]),
    shapeDiscipline,
    '',
    ...ACCENT_DISCIPLINE,
    '',
    ...EDITORIAL_CRAFT,
    '',
    ...HIERARCHY_RESTRAINT,
    ...(mentionsPerson(banner) ? ['', ...HUMAN_DIRECTION] : []),
    ...(hasDesignReference(banner) ? ['', ...REFERENCE_MATCHING] : []),
    '',
    ...COPY_SHAPING,
    '',
    ...ANTI_GENERIC_RULE,
    '',
    ...AD_FAILURE_MODES,
    '',
    /* Last on purpose — see the module header, constraint 4. */
    ...POSTER_IN_SAFE_ZONE,
  ];
}

/** One line per archetype, for `ybds posters` and the Studio picker. */
export function describeArchetypes(spec?: PlatformSpec): string[] {
  const family = spec ? bandFamily(spec) : null;
  return POSTER_ARCHETYPES.map((a) => {
    const fit =
      family && !a.suits.includes(family) ? '  (needs a taller box)' : '';
    return `${a.key.padEnd(14)} ${a.labelJa.padEnd(6)} ${a.when}${fit}`;
  });
}
