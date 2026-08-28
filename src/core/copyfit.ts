/**
 * How much copy actually fits on a cover, derived from its own geometry.
 *
 * Every rule in `AGENTS.md` about legibility ends at the same wall: the minimum
 * type size governs the SMALLEST element, and the padded content box is only so
 * tall. Those two numbers together decide how many lines a cover can carry —
 * and nothing in the system was computing that, so the copy planner was free to
 * write a YouTube-density lockup (eyebrow + two-line headline + support line +
 * a three-chip row + CTA) into a Facebook box 68% as wide and 43% as tall.
 *
 * The image model then does the only thing it can: it shrinks the type until
 * everything fits, and pushes the block outward until it crosses the margin
 * strips. That is exactly what four live Facebook runs produced, and it is why
 * the QA judge kept reporting the same two faults together — "text cut off at
 * the left edge" AND "significantly enlarge the minimum text". They are one
 * fault: too much copy for the box.
 *
 * So the budget is computed here, from the spec, and used in three places:
 *   1. the Studio copy planner is told the limits before it writes anything,
 *   2. `fitContentToBudget` enforces them in code afterwards, because a prompt
 *      is a suggestion (see `enforceAiContract` for the same lesson), and
 *   3. the GPT Image 2 brief states them so the raster is set at that size.
 *
 * Never restate any of these numbers elsewhere — import the budget.
 */

import { planGenerationFrame, type PlatformSpec } from './platforms.js';

/**
 * Smallest glyph, as a fraction of the safe-box height.
 *
 * This is the project-wide legibility contract: the floor governs the smallest
 * eyebrow, support line or CTA — not just the headline. If the normal four-row
 * lockup cannot fit at this size, the planner must shorten the copy before it
 * becomes contractual; generation may not silently halve the type.
 */
const MIN_TEXT_DIVISOR = 9;
/** Display headline against the smallest line. Below ~2x there is no hierarchy. */
const HEADLINE_SCALE = 2.2;
/**
 * The headline size the PLANNER's character ceiling is computed at. A headline
 * that fits at 2.2x is the giant-type ideal (six characters in a YouTube side
 * column); one that only fits at 1.6x is still a clear hierarchy and still
 * legal. Budgeting the ceiling at 2.2x forced six-character headlines on every
 * Studio job; at 1.6x the ceiling is nine, and `giantHeadlineChars` tells the
 * planner where the giant size begins.
 */
const HEADLINE_BUDGET_SCALE = 1.6;
/** Leading for a small line, as a multiple of its own size. Corporate hero
    banners set small Japanese rows at ~1.3; 1.4 was the difference between a
    four-row lockup fitting the landing box and not. */
const SMALL_LEADING = 1.3;
/** Display type is set tighter. */
const HEADLINE_LEADING = 1.15;
/** Full-width Japanese advance plus the tracking premium type actually uses. */
const SMALL_ADVANCE = 1.15;
/** Optical margin inside the content box; a line that fills it looks crammed. */
const USABLE_WIDTH = 0.86;
/**
 * How much of the LANDING text box's height the lockup should occupy.
 *
 * The slack that absorbs placement error now lives in the stage insets (the
 * landing box is already smaller than the content box), so this no longer
 * needs to hold a third of the box back as well — stacking both left 200px
 * for a lockup whose floor-sized rows need 283px, and the model answered an
 * impossible brief by shrinking the type.
 */
const HEIGHT_FILL = 0.96;
/**
 * The headline may come down to this multiple of the floor before the fit is
 * declared impossible. 1.6x looked like a hierarchy guarantee but acted as a
 * hidden floor that masked infeasible briefs (a 75px headline was promised in
 * a box that had 19px left for it). Below this the copy is over budget and the
 * rule says so instead of pretending.
 */
const HEADLINE_MIN_SCALE = 1.25;
/** Shortest Japanese chip worth setting — below this a pill reads as noise. */
const MIN_CHIP_CHARS = 5;
/** Chip rows lose width to pill padding and the gaps between pills. */
const CHIP_ROW_EFFICIENCY = 0.7;

export interface CopyBudget {
  /** Smallest glyph height allowed anywhere, in delivery-canvas pixels. */
  minTextPx: number;
  /**
   * The headline size the standard four-row lockup is GUARANTEED at (1.6x the
   * floor). The display ideal is `giantHeadlinePx`; it is only reachable when
   * the copy is short enough (`giantHeadlineChars`) or a row is dropped.
   */
  headlinePx: number;
  giantHeadlinePx: number;
  /** How many small-line slots the padded content box holds in total. */
  lineSlots: number;
  maxHeadlineLines: number;
  /** Longest headline line the planner may write (at 1.6x the floor). */
  maxHeadlineCharsPerLine: number;
  /** A headline no longer than this can be set at the full display scale. */
  giantHeadlineChars: number;
  /** Characters on one small line — eyebrow, support line, CTA. */
  maxSupportChars: number;
  /** Small lines left over when the headline takes one line. */
  supportLinesWithOneHeadlineLine: number;
  /** Small lines left over when the headline takes its maximum. */
  supportLinesWithMaxHeadline: number;
  /**
   * Extra small rows beyond eyebrow + support line + CTA. Zero on every current
   * platform, which is the finding: a full-mode cover has no room for a chip
   * row, a stat grid or a timeline on top of a normal lockup.
   */
  extraRows: number;
  maxChips: number;
  /** Every character on the banner, as a single sanity number. */
  maxTotalChars: number;
}

/**
 * The landing text box in delivery-canvas pixels — the ONE rectangle the copy
 * budget, the fitted sizes and the placement block all measure against. The
 * budget used to size against 86% of the content box while the placement
 * block handed the model a box a third smaller; the brief contradicted itself
 * and the model broke the band or the floor to satisfy it.
 */
export function textBoxCanvasPx(
  spec: PlatformSpec,
  composition: Composition = 'side'
): { width: number; height: number } {
  const plan = planGenerationFrame(spec);
  const box = placementBoxes(spec, composition).text;
  return {
    width: (((box.right - box.left) / 100) * plan.frame.width) / plan.scale,
    height: (((box.bottom - box.top) / 100) * plan.frame.height) / plan.scale,
  };
}

/**
 * The rectangle the copy BUDGET is computed in.
 *
 * Height is always the landing text box — the vertical insets apply on every
 * platform and were the bug. Width depends on the family: on a band (>= 3:1,
 * YouTube and X) the copy lives in the side column beside the subject, so the
 * column width is the truth. On a panel (Facebook, WhatsApp) the lines stack
 * above and below the subject and the column would budget Facebook to
 * three-character headlines, so the padded content box stays the width.
 */
export function budgetBoxCanvasPx(
  spec: PlatformSpec,
  composition: Composition = 'side'
): { width: number; height: number } {
  const text = textBoxCanvasPx(spec, composition);
  const band = spec.contentBox.width / spec.contentBox.height >= 3;
  /* A split column is narrow on every platform, so it is the width truth
     regardless of family. */
  const width = composition === 'split' || composition === 'centre' || band ? text.width : spec.contentBox.width;
  return { width, height: text.height };
}

function charsPerLine(spec: PlatformSpec, em: number, composition: Composition = 'side'): number {
  return Math.max(1, Math.floor((budgetBoxCanvasPx(spec, composition).width * USABLE_WIDTH) / em));
}

/** The copy budget for one platform. Pure arithmetic on its own rectangles. */
export function copyBudget(spec: PlatformSpec, composition: Composition = 'side'): CopyBudget {
  const minTextPx = Math.round(spec.textSafe.height / MIN_TEXT_DIVISOR);
  /* Rows are counted at the guaranteed headline size, not the giant one: a
     2.2x headline plus three floor-sized rows is ~301px, and no band on any
     platform holds that inside its landing box. Counting rows at 2.2x made
     the budget promise the standard four rows while its own arithmetic said
     two. HEIGHT_FILL belongs to fitted sizing, not to this ceiling — the
     landing box already carries the margin. */
  const headlinePx = Math.round(minTextPx * HEADLINE_BUDGET_SCALE);
  const giantHeadlinePx = Math.round(minTextPx * HEADLINE_SCALE);
  const slot = minTextPx * SMALL_LEADING;
  const lineSlots = budgetBoxCanvasPx(spec, composition).height / slot;
  /* What one headline line costs, measured in small-line slots. */
  const headlineCost = (headlinePx * HEADLINE_LEADING) / slot;
  /* Two headline lines are allowed only when the normal eyebrow + support +
     CTA rows still survive at the minimum size. Previously this reserved only
     one small row and then promised the planner three, producing a contract
     that could not fit before generation even started. */
  const REQUIRED_SMALL_LINES = 3;
  const maxHeadlineLines =
    lineSlots >= headlineCost * 2 + REQUIRED_SMALL_LINES ? 2 : 1;
  const supportLinesWithOneHeadlineLine = Math.max(
    0,
    Math.floor(lineSlots - headlineCost)
  );
  const supportLinesWithMaxHeadline = Math.max(
    0,
    Math.floor(lineSlots - headlineCost * maxHeadlineLines)
  );
  const maxSupportChars = charsPerLine(spec, minTextPx * SMALL_ADVANCE, composition);
  /* eyebrow + support line + CTA are the three small lines a cover always
     wants. Anything past them is an extra row, and it has to be paid for. */
  const extraRows = Math.max(0, supportLinesWithMaxHeadline - 3);
  const maxChips =
    extraRows > 0
      ? Math.min(
          3,
          Math.floor((maxSupportChars * CHIP_ROW_EFFICIENCY) / MIN_CHIP_CHARS)
        )
      : 0;
  return {
    minTextPx,
    headlinePx,
    giantHeadlinePx,
    lineSlots: Math.round(lineSlots * 10) / 10,
    maxHeadlineLines,
    maxHeadlineCharsPerLine: charsPerLine(spec, headlinePx, composition),
    giantHeadlineChars: charsPerLine(spec, giantHeadlinePx, composition),
    maxSupportChars,
    supportLinesWithOneHeadlineLine,
    supportLinesWithMaxHeadline,
    extraRows,
    maxChips,
    maxTotalChars:
      charsPerLine(spec, headlinePx, composition) * maxHeadlineLines +
      maxSupportChars * Math.max(1, supportLinesWithMaxHeadline),
  };
}

/* --------------------------------------------------------------------- */
/* Enforcement                                                            */
/* --------------------------------------------------------------------- */

/** Row cost of each optional content block, in small-line slots. */
const EXTRA_ROW_COST: Array<{ key: string; cost: (value: unknown) => number }> = [
  { key: 'chips', cost: () => 1 },
  { key: 'meta', cost: (value) => (Array.isArray(value) ? value.length : 1) },
  { key: 'role', cost: () => 1 },
  { key: 'stats', cost: () => 1 },
  { key: 'timeline', cost: () => 1 },
  { key: 'mission', cost: () => 2 },
  { key: 'secondaryChip', cost: () => 1 },
];

export interface FitResult {
  content: Record<string, unknown>;
  /** Human-readable list of what was removed and why. Empty when nothing was. */
  dropped: string[];
}

/**
 * Drop the optional blocks a cover has no vertical room for.
 *
 * Only ever removes DECORATIVE blocks — chip rows, stat grids, timelines,
 * mission statements, meta lines. `eyebrow`, `headline`, `subheadline` and
 * `cta` are the message and are never touched, so this cannot silently delete
 * what the user actually asked to say.
 *
 * This runs BEFORE the copy becomes the YAML contract, which is the one window
 * `AGENTS.md` allows for changing it: once `content` is written, generation may
 * not omit, add or paraphrase a single character.
 *
 * Full mode only. The layered/plate templates lay these blocks out themselves
 * on YouTube's canvas and `profile` exists specifically to carry them.
 */
export function fitContentToBudget(
  content: Record<string, unknown>,
  budget: CopyBudget
): FitResult {
  const next = { ...content };
  const dropped: string[] = [];
  let remaining = budget.extraRows;

  for (const { key, cost } of EXTRA_ROW_COST) {
    const value = next[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) && value.length === 0) {
      delete next[key];
      continue;
    }
    /* Chips are the one block that can be trimmed rather than removed: a row of
       two pills is still a row of pills. Everything else is all-or-nothing. */
    if (key === 'chips' && Array.isArray(value)) {
      const keep = remaining >= 1 ? Math.min(budget.maxChips, value.length) : 0;
      if (keep === 0) {
        delete next.chips;
        dropped.push(`chips (${value.length}) — no row left in the content box`);
        continue;
      }
      remaining -= 1;
      if (keep < value.length) {
        next.chips = value.slice(0, keep);
        dropped.push(`chips trimmed ${value.length} -> ${keep}`);
      }
      continue;
    }
    const price = cost(value);
    if (price > remaining) {
      delete next[key];
      dropped.push(`${key} — needs ${price} more line${price === 1 ? '' : 's'} than the content box has`);
      continue;
    }
    remaining -= price;
  }
  return { content: next, dropped };
}

/* --------------------------------------------------------------------- */
/* Prompt surfaces                                                        */
/* --------------------------------------------------------------------- */

function pct(value: number, of: number): number {
  return Math.round((value / of) * 1000) / 10;
}

/* --------------------------------------------------------------------- */
/* Verbatim rich contracts                                                */
/* --------------------------------------------------------------------- */

/**
 * Sizes that a LOCKED rich contract can actually be set at.
 *
 * The standard path clamps every small line at the legibility floor
 * (`minTextPx`), which is correct while the planner can still shorten the
 * copy. A hand-written CLI contract with a dozen locked lines is different:
 * the floor, the verbatim rule and the safe band become jointly
 * unsatisfiable — on YouTube, ~9 counted rows at the floor stack to ~590px
 * against a 343px content box. Given three constraints that cannot all hold,
 * the image model reliably breaks the one that looks softest: the band. That
 * is precisely the spill the XANARIO rounds kept producing.
 *
 * So for rich contracts the floor yields, bounded by an emergency floor, and
 * the row count is modelled the way such layouts are actually built (the
 * client canon this was written against): copy split into two columns around
 * a centred subject, chips as stacked pills, stats as a grid of
 * numeral+caption cells, the timeline as ONE horizontal row, the mission as
 * a heavier closing statement.
 */
export interface RichFitSizes {
  /** Smallest line, in delivery-canvas pixels. */
  smallPx: number;
  headlinePx: number;
  /** Effective stacked rows after the two-column split. */
  effectiveRows: number;
  /** True when smallPx had to drop below the standard floor. */
  floorRelaxed: boolean;
}

/** Below this the type is genuinely unreadable, dense contract or not. */
const EMERGENCY_FLOOR_FRACTION = 0.55;
/** A packed editorial cluster uses more of the box than a four-row lockup. */
const RICH_HEIGHT_FILL = 0.92;

export function richContractSizes(
  spec: PlatformSpec,
  content: Record<string, unknown>,
  composition: Composition = 'side'
): RichFitSizes {
  const budget = copyBudget(spec);
  const has = (key: string): number =>
    typeof content[key] === 'string' && (content[key] as string).trim() ? 1 : 0;
  const len = (key: string): number =>
    Array.isArray(content[key]) ? (content[key] as unknown[]).length : 0;

  /* Column rows: one-line items plus stacked chips. */
  const sideRows =
    has('eyebrow') +
    has('subheadline') +
    has('cta') +
    has('role') +
    has('secondaryChip') +
    len('meta') +
    len('chips');
  /* A stat cell is a numeral over a caption — about two small rows — and the
     grid packs two cells per row. */
  const statRows = Math.ceil(len('stats') / 2) * 2;
  /* One horizontal row however many stops it has. */
  const timelineRows = len('timeline') > 0 ? 1 : 0;
  const mission = content.mission as Record<string, unknown> | undefined;
  const missionRows = mission?.main ? (mission.sub ? 3 : 2) : 0;
  /* The wordmark headline tops one column, at roughly its scale premium. */
  const headlineRows = has('headline') * HEADLINE_SCALE;

  /* Split around the subject: the columns overlap vertically, so only the
     taller side counts; full-width closing rows stack beneath. */
  const columnRows = Math.ceil((sideRows + statRows + headlineRows) / 2);
  const effectiveRows = Math.max(1, columnRows + timelineRows + missionRows);

  const solved =
    (budgetBoxCanvasPx(spec, composition).height * RICH_HEIGHT_FILL) /
    (effectiveRows * SMALL_LEADING);
  const emergencyFloor = budget.minTextPx * EMERGENCY_FLOOR_FRACTION;
  const smallPx = Math.round(
    Math.min(budget.minTextPx, Math.max(emergencyFloor, solved))
  );
  return {
    smallPx,
    headlinePx: Math.round(smallPx * HEADLINE_SCALE),
    effectiveRows,
    floorRelaxed: smallPx < budget.minTextPx,
  };
}

/**
 * The budget as the image model needs to hear it: type SIZE as a share of the
 * delivered cover, because the copy is already fixed by the time it reads this
 * and the only variable left is how big it sets it.
 */
/**
 * Placement tolerance.
 *
 * Measured over ~50 GPT Image 2 generations: the model places a lockup with
 * roughly ±30-40px of vertical noise per generation, and a lockup drawn to
 * exactly fill the band therefore clips an edge most of the time. Aiming the
 * cluster at the middle ~80% of the band turns that noise into margin. The
 * trap on the other side is real too — told that "smaller is safe", the model
 * shrinks the TYPE rather than the margins (one take measured 16px lines
 * against a 47px floor), so the tolerance target is always stated together
 * with the floor, never alone.
 */
export const PLACEMENT_TOLERANCE_RULE: string[] = [
  'THE TEXT BOX IS THE TARGET, AND IT IS ALREADY SMALLER THAN THE BAND ON PURPOSE: lay the whole text cluster out to fill the TEXT BOX stated in the placement block — its full width for the longest line, its height for the stack — and no more. The strip of band around that box is deliberate margin that absorbs placement error; a cluster that reaches the band edge itself is cut on a phone in most generations, and a cluster far smaller than the box wastes the type size it was budgeted.',
  'Earn that margin from layout, never from type: keep every line at or above the sizes above and win the room with side-by-side columns, inline joins (a label row beside a button on one baseline) and tight but readable leading. Shrinking type below the floor to make the cluster safe trades a clipped cover for an unreadable one.',
  'A filled CTA pill, label box or bar counts as ink out to its OUTER EDGE, not just its text: the whole shape sits inside the text box. Filled shapes set on the last row are what keep landing on the phone cut line.',
];

export function copyBudgetRule(
  spec: PlatformSpec,
  /** The copy actually supplied, so the sizes can be fitted to it. */
  content: Record<string, unknown> | undefined,
  /**
   * True when the supplied copy contract already carries a chip row, stat grid
   * or similar. The contract is verbatim by then, so the brief must ask for it
   * to be set BIGGER, not tell the model a row it can see is forbidden — a
   * self-contradicting brief is worse than no rule at all.
   */
  contractHasExtraRows = false,
  composition: Composition = 'side'
): string[] {
  const budget = copyBudget(spec, composition);
  const minPct = pct(budget.minTextPx, spec.canvas.height);
  const fitted = content ? fittedSizes(spec, content, composition) : undefined;
  const headPct = pct(budget.headlinePx, spec.canvas.height);
  /* A locked rich contract gets sizes SOLVED for its own density instead of
     the floor-clamped standard sizes. Handing the model the standard floor
     alongside "render everything" and "stay in the band" is three constraints
     that cannot all hold — and the model resolves that by breaking the band,
     which is the one constraint QA can never forgive. */
  if (contractHasExtraRows && content) {
    const rich = richContractSizes(spec, content, composition);
    const richSmallPct = pct(rich.smallPx, spec.canvas.height);
    const richHeadPct = pct(rich.headlinePx, spec.canvas.height);
    return [
      'TYPE SIZE IS BUDGETED, NOT CHOSEN — THIS IS A DENSE EDITORIAL CONTRACT AND ITS SIZES ARE SOLVED FOR IT:',
      `This cover carries a rich, locked copy contract (about ${rich.effectiveRows} stacked rows after the column split). Set the SMALLEST lines at about ${richSmallPct}% of the cover HEIGHT (${rich.smallPx}px on the delivered ${spec.canvas.width}x${spec.canvas.height} cover) and the main wordmark/headline at about ${richHeadPct}% (${rich.headlinePx}px).`,
      ...(rich.floorRelaxed
        ? [
            `These sizes are deliberately below this platform's usual ${minPct}% floor because the contract is denser than the floor allows. Compensate where legibility is earned, not with size: heavy weights, clean solid fills, strong luminance contrast against calm backdrops, and no hairline strokes anywhere.`,
          ]
        : []),
      'Render every supplied string exactly — nothing may be omitted, added, duplicated or paraphrased. Win the space with a tight two-column split around the subject, stacked pill boxes, a compact stat grid, ONE horizontal timeline row and shared alignment edges — never by pushing any element outside the reserved band or margin strips.',
      'THE BAND IS THE HARD CONSTRAINT AND SIZE IS THE SOFT ONE: if the cluster does not fit, set the whole cluster SMALLER together until it does — but never below the smallest size above; below that, win the fit with columns, inline joins and tighter leading instead. Never resolve the tension by letting any line, box or the head cross the band.',
      ...PLACEMENT_TOLERANCE_RULE,
    ];
  }
  return [
    'TYPE SIZE IS BUDGETED, NOT CHOSEN — THIS COVER HAS ROOM FOR EXACTLY THIS MUCH TEXT:',
    ...(fitted
      ? [
          `This banner carries ${fitted.headlineLines} headline line${fitted.headlineLines === 1 ? '' : 's'} and ${fitted.smallLines} smaller line${fitted.smallLines === 1 ? '' : 's'} — no more, no fewer. These sizes are computed from exactly those lines and this cover's own box. Use them:`,
          `   HEADLINE at about ${Math.round((fitted.headlinePx / spec.canvas.height) * 1000) / 10}% of the image HEIGHT.`,
          `   EVERY OTHER LINE at about ${Math.round((fitted.smallPx / spec.canvas.height) * 1000) / 10}% of the image HEIGHT, and never below ${minPct}%.`,
          ...(fitted.overBudget
            ? [
                `AT THOSE SIZES THIS STACK IS ABOUT ${fitted.overBudgetPct}% TALLER THAN THE TEXT BOX. The sizes stay — small type on this cover is unreadable on a phone — so the height must come from LAYOUT: set two small rows side by side on one baseline (a label row beside the CTA pill, an eyebrow beside a date), keep leading tight, and use the full width of the text box. If the copy still cannot fit at these sizes it is over budget; the type never shrinks to make it fit.`,
              ]
            : [
                `Set those sizes first and lay the lines out afterwards. Do not set the type smaller to buy room — with this few lines there is room already, and small type on this cover is unreadable on a phone.`,
              ]),
        ]
      : [
          `On the delivered ${spec.canvas.width}x${spec.canvas.height} cover the SMALLEST line on the banner must be at least ${minPct}% of the cover HEIGHT (${budget.minTextPx}px), and the headline is budgeted at about ${headPct}% (${budget.headlinePx}px). Set every line to those sizes first, then lay them out — never set the type small so that more of it fits.`,
        ]),
    `At those sizes the padded content box holds a headline of at most ${budget.maxHeadlineCharsPerLine} Japanese characters per line over at most ${budget.maxHeadlineLines} line${budget.maxHeadlineLines === 1 ? '' : 's'}, and small lines of at most ${budget.maxSupportChars} characters each.`,
    budget.extraRows > 0
      ? `Beyond the eyebrow, the support line and the CTA there is room for ${budget.extraRows} further small row (at most ${budget.maxChips} chips in it).`
      : contractHasExtraRows
        ? 'The copy contract below carries more rows than this box comfortably holds. Render every supplied string exactly — nothing may be omitted — but set them at the sizes above and win the space by breaking lines naturally and tightening the composition, never by dropping any line below the minimum size.'
        : 'There is room for an eyebrow, the headline, one support line and one CTA — and nothing else. Do NOT add a chip/pill row, a stat grid, a timeline, a schedule strip or any further label row: this cover has no vertical room for one, and squeezing one in is what forces every other line below the legibility floor.',
    'The Studio has already checked the supplied strings against this budget. Keep every character exact and keep these sizes — never shrink the type, tighten the leading to nothing, or push the block outward past the reserved margin strips to buy width.',
    ...PLACEMENT_TOLERANCE_RULE,
  ];
}

/** The same budget for the Japanese copy planner, which still gets to choose the words. */
export function copyBudgetRuleJa(spec: PlatformSpec): string[] {
  const budget = copyBudget(spec);
  const lines = [
    `見出しは最大${budget.maxHeadlineLines}行、1行あたり全角${budget.maxHeadlineCharsPerLine}文字までです。全角${budget.giantHeadlineChars}文字以内に収めると、見出しを最大サイズ（巨大タイポ）で見せられます。`,
    `アイブロー・補足文・CTAなどの小さい行は、1行あたり全角${budget.maxSupportChars}文字までです。`,
    budget.supportLinesWithOneHeadlineLine >= 3
      ? `使える行は「アイブロー1行 + 見出し${budget.maxHeadlineLines}行 + 補足1行 + CTA1行」までです。`
      : `見出しを大きく見せられるのは、小さい行が${budget.supportLinesWithOneHeadlineLine}行までのときです（例：見出し + 補足 + CTA、またはアイブロー + 見出し + CTA）。アイブロー・補足・CTAの3行をすべて使うと、見出しは最小サイズの約1.25倍までしか大きくできません。`,
  ];
  if (budget.extraRows > 0) {
    lines.push(
      `それに加えて小さい行をあと${budget.extraRows}行だけ置けます（チップは最大${budget.maxChips}個）。`
    );
  } else {
    lines.push(
      'この媒体には chips（タグ列）、stats、timeline、mission、meta を置く縦の余白がありません。これらのフィールドは書かないでください。書いても Studio が自動で削除します。',
      '情報を増やすと文字が小さくなり、スマートフォンで読めなくなります。行を増やすより、言葉を削ってください。'
    );
  }
  lines.push(
    `文字全体の目安は全角${budget.maxTotalChars}文字以内です。これを超える案は、必ず文字が小さくなり不合格になります。`
  );
  return lines;
}

/* --------------------------------------------------------------------- */
/* Measurement                                                            */
/* --------------------------------------------------------------------- */

/**
 * Visual length of a string in full-width units.
 *
 * Japanese type is monospaced by design: kana, kanji and full-width punctuation
 * all occupy one em. Latin letters, digits and ASCII punctuation take roughly
 * half, which is why "公式Facebookページ" is 9 units and not 14. Counting
 * `String.length` instead would reject perfectly good copy on every brand name.
 */
export function fullWidthLength(text: string): number {
  let total = 0;
  for (const char of text.trim()) {
    const code = char.codePointAt(0) ?? 0;
    const halfWidth =
      (code >= 0x20 && code <= 0x7e) || (code >= 0xff61 && code <= 0xff9f);
    total += halfWidth ? 0.5 : 1;
  }
  return Math.ceil(total);
}

export interface FitViolation {
  field: string;
  units: number;
  limit: number;
}

/**
 * Which supplied lines are too long for the box, measured rather than guessed.
 *
 * Used by `verify:platforms` so a shipped `banner.yaml` cannot quietly drift
 * past what its own cover holds — the failure that produced four Facebook runs
 * with the first character of every line cut off.
 */
export function checkContentFits(
  content: Record<string, unknown>,
  budget: CopyBudget
): FitViolation[] {
  const violations: FitViolation[] = [];
  const measure = (field: string, value: unknown, limit: number) => {
    if (typeof value !== 'string' || !value.trim()) return;
    const units = fullWidthLength(value);
    if (units > limit) violations.push({ field, units, limit });
  };
  measure(
    'headline',
    content.headline,
    budget.maxHeadlineCharsPerLine * budget.maxHeadlineLines
  );
  measure('eyebrow', content.eyebrow, budget.maxSupportChars);
  measure('subheadline', content.subheadline, budget.maxSupportChars);
  measure('cta', content.cta, budget.maxSupportChars);
  return violations;
}

/* --------------------------------------------------------------------- */
/* Placement                                                              */
/* --------------------------------------------------------------------- */

/**
 * Where text goes and where the subject goes, as percentages of the image the
 * tool actually produces.
 *
 * The brief already carried this information, but scattered: the safe box in
 * generation-frame pixels, the margin strips as a share of the cover, the head
 * band as a share of canvas height, the keep-clear rectangles in a third place
 * — and all of it a hundred lines down. A model reading that has to reconcile
 * three coordinate systems before it can place a headline.
 *
 * This states both boxes once, in one system, at the top of the brief:
 * percentages of the raster's own width and height. That form survives whatever
 * aspect and pixel size the tool returns, which is the whole reason percentages
 * were introduced in the first place.
 *
 * Every number is derived from `spec`, never written down twice.
 */
/**
 * How copy and subject share the stage.
 *   side  — one text column on the left, the subject box on the right (default).
 *   split — the subject box centred, a text column on EACH side; copy is
 *           divided between them. For client canons that lock "person
 *           centred" (XANARIO). The model follows the guide picture, so this
 *           has to be drawn, not merely requested in prose.
 */
export type Composition = 'side' | 'side-right' | 'centre' | 'split';
/** What a config may say: a concrete mode, or `random` resolved once per build. */
export type CompositionSetting = Composition | 'random';
export const COMPOSITIONS: readonly Composition[] = ['side', 'side-right', 'centre', 'split'];

/**
 * Resolve `random` to a concrete mode, deterministically from a seed. The
 * seed is logged by the build so any take can be reproduced by pinning
 * `ai.seed`; without a seed the caller supplies fresh entropy.
 */
export function resolveComposition(setting: CompositionSetting, seed: string): Composition {
  if (setting !== 'random') return setting;
  let h = 2166136261;
  for (const ch of seed) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return COMPOSITIONS[h % COMPOSITIONS.length] ?? 'side';
}

export interface PlacementBoxes {
  composition: Composition;
  /** Shared padded stage that must contain text and the essential subject. */
  stage: { left: number; right: number; top: number; bottom: number };
  /** Landing text box — every glyph lives here (the LEFT column when split). */
  text: { left: number; right: number; top: number; bottom: number };
  /** The RIGHT text column, present only for `split`. */
  textRight?: { left: number; right: number; top: number; bottom: number };
  /** Where the whole head or the whole product silhouette must sit. Absent for `centre`: nothing essential lives inside the band. */
  subject?: { left: number; right: number; top: number; bottom: number };
  /** Head centre target, as a share of image height. */
  headCentre: { from: number; to: number };
  /** Tallest a head may be, as a share of image height. */
  headMaxHeight: number;
}

/**
 * Model-facing targets are deliberately tighter than the measured acceptance
 * rectangles. Live generations routinely miss a requested boundary by 5–10%
 * of the frame; aiming at the legal edge therefore produces clipped ink. The
 * real safe zone remains unchanged — these are composition buffers inside it.
 */
/* Model-facing landing target inside the contractual content box. Live v8
   followed the wireframe but landed about 5% left and 6–7% low. These insets
   absorb that measured stochastic drift; the real acceptance rectangle stays
   unchanged in the platform spec and QA overlay. */
/* Measured 2026-08-28 over ~50 generations: vertical placement noise is about
   ±30-40px on 1440 (2-3%); the content box's own 40px padding already covers
   part of that. The earlier 4%/6% (58/86px) stacked on top of it cut the text
   box to 200px — shorter than a floor-sized four-row lockup — and the model
   resolved the impossible brief by shrinking type to 16-25px. Horizontally the
   model starts its own optical margin ~70px inside the box, so 4% suffices. */
const STAGE_INSET_LEFT = 0.04;
const STAGE_INSET_RIGHT = 0.04;
const STAGE_INSET_TOP = 0.02;
const STAGE_INSET_BOTTOM = 0.025;
/* The image model tends to enlarge a hero object beyond the drawn wireframe.
   Give it a deliberately compact landing target so that its realised object,
   including any base it invents, still lands inside the contractual box. */
/* 0.62 gave Japanese copy a 724px column on YouTube — a 16-character headline
   at the floor is 880px, so the box bound the headline BELOW the small lines.
   Passing takes used ~800px with the head at 62-70% of width. */
const TEXT_STAGE_RIGHT = 0.66;
const SUBJECT_STAGE_LEFT = 0.68;
const SUBJECT_STAGE_RIGHT = 0.88;
/* split: a centred head box 20% of the stage wide (~250px on 2560 — a whole
   head with margin) and two equal text columns of 37% with a gutter. */
const SPLIT_TEXT_LEFT_RIGHT = 0.37;
const SPLIT_SUBJECT_LEFT = 0.4;
const SPLIT_SUBJECT_RIGHT = 0.6;
const SPLIT_TEXT_RIGHT_LEFT = 0.63;
/* The vertical subject box must be able to hold a whole head. 0.12/0.72 of a
   200px stage was a 120px box on a 1440 canvas — no head fits it, so every
   take ignored it. A head is capped separately by headMaxHeight. */
const SUBJECT_STAGE_TOP = 0.06;
const SUBJECT_STAGE_BOTTOM = 0.94;
/** From the safe-zone contract: a head is at most a quarter of the canvas. */
const HEAD_MAX_HEIGHT = 0.25;

export function placementBoxes(
  spec: PlatformSpec,
  composition: Composition = 'side'
): PlacementBoxes {
  const plan = planGenerationFrame(spec);
  const frame = plan.frame;
  const contentBox = plan.contentBox;
  const mobile = {
    x: plan.delivery.x + spec.crops.mobile.x * plan.scale,
    y: plan.delivery.y + spec.crops.mobile.y * plan.scale,
    width: spec.crops.mobile.width * plan.scale,
    height: spec.crops.mobile.height * plan.scale,
  };
  const round = (value: number): number => Math.round(value * 1000) / 10;
  const roundPct = (value: number): number => Math.round(value * 10) / 10;
  const stage = {
    left: round(
      Math.max(mobile.x, contentBox.x) / frame.width + STAGE_INSET_LEFT
    ),
    right: round(
      Math.min(mobile.x + mobile.width, contentBox.x + contentBox.width) /
        frame.width -
        STAGE_INSET_RIGHT
    ),
    top: round(
      Math.max(mobile.y, contentBox.y) / frame.height + STAGE_INSET_TOP
    ),
    bottom: round(
      Math.min(mobile.y + mobile.height, contentBox.y + contentBox.height) /
        frame.height -
      STAGE_INSET_BOTTOM
    ),
  };
  const stageWidth = stage.right - stage.left;
  const stageHeight = stage.bottom - stage.top;
  const split = composition === 'split';
  const mirrored = composition === 'side-right';
  const centre = composition === 'centre';
  /* side: text column left, subject right. side-right is the exact mirror.
     centre: one column across the whole stage and no subject box at all. */
  const textLeft = mirrored ? stage.left + stageWidth * (1 - TEXT_STAGE_RIGHT) : stage.left;
  const textRight = centre
    ? stage.right
    : mirrored
      ? stage.right
      : stage.left + stageWidth * (split ? SPLIT_TEXT_LEFT_RIGHT : TEXT_STAGE_RIGHT);
  const subjectLeft = stage.left + stageWidth * (split ? SPLIT_SUBJECT_LEFT : mirrored ? 1 - SUBJECT_STAGE_RIGHT : SUBJECT_STAGE_LEFT);
  const subjectRight = stage.left + stageWidth * (split ? SPLIT_SUBJECT_RIGHT : mirrored ? 1 - SUBJECT_STAGE_LEFT : SUBJECT_STAGE_RIGHT);
  const rightColumnLeft = stage.left + stageWidth * SPLIT_TEXT_RIGHT_LEFT;
  const subjectTop = stage.top + stageHeight * SUBJECT_STAGE_TOP;
  const subjectBottom = stage.top + stageHeight * SUBJECT_STAGE_BOTTOM;
  return {
    composition,
    stage,
    text: {
      left: roundPct(textLeft),
      right: roundPct(textRight),
      top: stage.top,
      bottom: stage.bottom,
    },
    ...(split
      ? {
          textRight: {
            left: roundPct(rightColumnLeft),
            right: stage.right,
            top: stage.top,
            bottom: stage.bottom,
          },
        }
      : {}),
    /* Essential subjects must be inside BOTH what the phone shows AND the
       padded content rectangle — the intersection, not either one alone. The
       extra inset gives stochastic placement error somewhere safe to land. */
    ...(centre
      ? {}
      : {
          subject: {
            left: roundPct(subjectLeft),
            right: roundPct(subjectRight),
            top: roundPct(subjectTop),
            bottom: roundPct(subjectBottom),
          },
        }),
    headCentre: { from: 45, to: 55 },
    headMaxHeight: Math.min(
      HEAD_MAX_HEIGHT * 100,
      Math.max(1, Math.round((stage.bottom - stage.top - 2) * 10) / 10)
    ),
  };
}

/**
 * The placement block, written for the image model and placed near the TOP of
 * the brief rather than buried in it.
 */
export function placementRule(spec: PlatformSpec, composition: Composition = 'side'): string[] {
  const box = placementBoxes(spec, composition);
  const split = composition === 'split' && box.textRight !== undefined;
  const right = box.textRight;
  const subject = box.subject;
  const mirrored = composition === 'side-right';
  const centre = composition === 'centre';
  const budget = copyBudget(spec);
  const pctOfHeight = Math.round((budget.minTextPx / spec.canvas.height) * 1000) / 10;
  const keepClear = spec.keepClear.map((item) => {
    const l = Math.round((item.rect.x / spec.canvas.width) * 1000) / 10;
    const r = Math.round(((item.rect.x + item.rect.width) / spec.canvas.width) * 1000) / 10;
    const t = Math.round((item.rect.y / spec.canvas.height) * 1000) / 10;
    const b = Math.round(((item.rect.y + item.rect.height) / spec.canvas.height) * 1000) / 10;
    return `   ${item.name.toUpperCase()} — LEFT ${l}% to RIGHT ${r}%, TOP ${t}% to BOTTOM ${b}%. Quiet, evenly toned dark background ONLY: no glyph, no face, no hand or arm, no product, no lamp, flare or bright highlight. The app paints an opaque avatar over it, so anything there is deleted, not cropped.`;
  });
  return [
    'PLACEMENT — READ THIS BEFORE YOU COMPOSE ANYTHING. MEASURE IT AS PERCENTAGES OF THE IMAGE YOU ACTUALLY PRODUCE:',
    'Whatever pixel size the image tool returns, these percentages hold. Do not convert them to remembered pixel rectangles; measure in from the edges of your own raster every time.',
    '',
    ...(split && right
      ? [
          '1. TEXT BOXES — there are TWO, one on each side of the subject. Every glyph, every punctuation mark, every number, the CTA pill and its shadow must sit COMPLETELY inside one of them:',
          `   LEFT COLUMN: LEFT edge ${box.text.left}%   RIGHT edge ${box.text.right}%   TOP edge ${box.text.top}%   BOTTOM edge ${box.text.bottom}%  (of image width / height)`,
          `   RIGHT COLUMN: LEFT edge ${right.left}%   RIGHT edge ${right.right}%   TOP edge ${right.top}%   BOTTOM edge ${right.bottom}%`,
          '   Divide the copy between the two columns so their stacks are matched in height and baseline — the wordmark and its labels on one side, the stats and closing lines on the other. Nothing sits in the gap between a column and the subject box.',
        ]
      : [
          '1. TEXT BOX — every glyph, every punctuation mark, every number, the CTA pill and its shadow must sit COMPLETELY inside:',
          `   LEFT edge ${box.text.left}%   RIGHT edge ${box.text.right}%   TOP edge ${box.text.top}%   BOTTOM edge ${box.text.bottom}%  (of image width / height)`,
        ]),
    `   Outside that box: background and atmosphere only. Not one stroke, not one shadow may cross those four lines.`,
    /* The one measurement never stated, and the one that kept failing. Type at
       the right size still fails if the rows are spread out: six correctly
       sized lines were laid out over 640px of a 343px box, so the eyebrow rose
       above the band and the CTA fell below it. Naming the block's total height
       is the only way to say "stack them tightly" in a number. */
    `   THE WHOLE BLOCK, TOP OF THE FIRST LINE TO BOTTOM OF THE LAST, MUST BE NO TALLER THAN ${Math.round(((box.text.bottom - box.text.top) * 10)) / 10}% OF THE IMAGE HEIGHT, and its vertical centre must sit at 50% of the image height. Stack the lines tightly, like a corporate hero banner: one consistent, close leading between rows, no generous gaps. Correctly sized type spread out over twice that height fails exactly as badly as oversized type — the first line ends up above the visible band and the last below it.`,
    `   Keep the lockup as ONE compact stack. Use one shared alignment edge and keep its full ink box between ${box.text.left}% and ${box.text.right}% of image width. It may be left-aligned or right-aligned to suit the subject, but it may not be split into two distant text islands.`,
    `   The smallest line on the banner must be at least ${pctOfHeight}% of the image HEIGHT. Set the type to that size FIRST, then fit the words — never shrink type to fit more words in.`,
    '',
    ...(subject
      ? [
        '2. SUBJECT BOX — the ENTIRE head of any person (full skull, hairline, both ears, forehead, jaw, chin) or the ENTIRE silhouette of a hero product (top, body and base) must sit COMPLETELY inside:',
        `   LEFT edge ${subject.left}%   RIGHT edge ${subject.right}%   TOP edge ${subject.top}%   BOTTOM edge ${subject.bottom}%`,
        `   The centre of the head — the eye/nose line — must land between ${box.headCentre.from}% and ${box.headCentre.to}% of the image HEIGHT, i.e. the true vertical middle. The whole head must be no taller than ${box.headMaxHeight}% of image height.`,
        `   For a product or abstract hero object, the complete object must be no taller than ${Math.round((subject.bottom - subject.top) * 10) / 10}% of image height. Render one compact floating object with no pedestal, plinth, stand, floor base or cast shadow counted as part of its silhouette.`,
        '   Normal portrait framing puts the head in the upper third. That is WRONG here and is the most common way this brief fails. Move the whole person DOWN and make them SMALLER until the head sits in the middle with clear margin; shoulders and torso falling below the box are croppable and are meant to be lost.',
        '   THE SHOT TYPE DECIDES THIS, NOT THE CROP: a full-length figure standing on a stage CANNOT put its head at the vertical middle — in a wide shot the head is always in the upper quarter, and no amount of nudging fixes that. Frame the person as a MEDIUM shot instead: waist-up or chest-up, camera at the eye level of the person themselves, so the head lands at the middle of the frame naturally. Wide establishing shots, full-body stage photography and low-angle hero angles all fail this box by construction.',
        '',
        ]
      : [
          '2. NO SUBJECT INSIDE THE BAND — this composition has no subject box. No person, face, hand, product or hero object may sit inside the reserved band or touch its edges. Any hero is scenery placed ENTIRELY outside the band (above, below or beside it as croppable full-bleed background), never straddling a band edge.',
          '',
        ]),
    centre ? '3. HOW THE BAND IS USED — this is fixed, not optional:' : '3. HOW THE TWO BOXES SHARE THE PICTURE — this is fixed, not optional:',
    split
      ? '   Use the exact wireframe in Image 1: the hero stands in the CENTRE box and the copy is split into the LEFT and RIGHT columns beside them. Neither column may cross into the centre box, and the hero may not lean into a column. The gaps between the columns and the centre box stay visibly empty.'
      : centre
        ? '   Use the exact wireframe in Image 1: ONE wide text box across the band and nothing else inside it. The lockup may be left-aligned, centred or right-aligned within that box, but it is one group; the picture carries the atmosphere from outside the band.'
        : mirrored
          ? '   Use the exact wireframe in Image 1: one compact RIGHT text stack and one smaller LEFT hero. Do not mirror it, do not centre either group, and do not let either group use the other zone. The gap between the two boxes stays visibly empty.'
          : '   Use the exact wireframe in Image 1: one compact LEFT text stack and one smaller RIGHT hero. Do not mirror it, do not centre either group, and do not let either group use the other zone. The gap between the two boxes stays visibly empty.',
    '   Treat the lockup and hero as ONE combined group inside the padded stage. If either is too large, scale it down; never solve the collision by pushing the first character or the hero edge beyond its own box.',
    '   A person is either entirely inside the subject box with margin on all four sides, or entirely outside it as croppable full-bleed background. Straddling the boundary is an automatic fail.',
    ...(keepClear.length > 0
      ? ['', '4. AREAS THE APP COVERS — not yours to use:', ...keepClear]
      : []),
    '',
  ];
}

/* --------------------------------------------------------------------- */
/* Fitted sizes for the copy actually supplied                            */
/* --------------------------------------------------------------------- */

export interface FittedSizes {
  headlinePx: number;
  smallPx: number;
  headlineLines: number;
  smallLines: number;
  /** Which dimension stopped the type growing — useful when reporting. */
  boundBy: 'width' | 'height';
  /**
   * True when even the floor-sized small lines plus the minimum headline do
   * not fit the landing box. The sizes above are then the floor, not a fit,
   * and the brief must say so instead of promising room that is not there.
   */
  overBudget: boolean;
  /** How much taller the floor-sized stack is than the box, in percent. */
  overBudgetPct: number;
}

/**
 * The largest type that the SUPPLIED copy can be set at and still fit.
 *
 * `copyBudget` answers "how much copy fits at the minimum size" — the right
 * question when the planner is still choosing words. Once the words are fixed,
 * the useful question is the opposite one: given exactly these lines, how big
 * can the type be? A cover carrying four lines and a cover carrying two are not
 * entitled to the same type size, and telling the model a single fixed size for
 * both wastes the whole difference.
 *
 * That difference is not academic on YouTube: its band is 29% of canvas height
 * and its safe box 60% of the width, the tightest of the four on both axes.
 * Twenty full-mode attempts there never once landed inside the box while the
 * brief asked for four lines. Fewer lines is slack, and slack is what the model
 * needs to keep the lockup inside.
 *
 * Both constraints are honoured: the height available in the content box, and
 * the width of the longest line. Whichever binds first decides the size.
 */
export function fittedSizes(
  spec: PlatformSpec,
  content: Record<string, unknown>,
  composition: Composition = 'side'
): FittedSizes {
  const budget = copyBudget(spec, composition);
  const { width: textBoxWidth, height: textBoxHeight } = budgetBoxCanvasPx(spec, composition);
  const text = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : '';
  const headline = text(content.headline);
  /* EVERY row, not just the three obvious ones. Counting only
     eyebrow/subheadline/cta made a six-row banner look like a three-row one, so
     the brief told the model "there is room, set the type BIGGER" for a cover
     that was already full — and it obliged, at 1.5x the size the same system's
     good work actually used. A chip row and a meta line occupy vertical space
     exactly like any other line. */
  const rows = [content.eyebrow, content.subheadline, content.cta]
    .map(text)
    .filter(Boolean);
  for (const key of ['meta', 'timeline'] as const) {
    const value = content[key];
    if (Array.isArray(value)) rows.push(...value.map(text).filter(Boolean));
  }
  /* A chip row is one row however many pills are in it. */
  if (Array.isArray(content.chips) && content.chips.length > 0) {
    rows.push(content.chips.map(text).join(' '));
  }
  const smalls = rows;
  const headlineUnits = Math.max(1, fullWidthLength(headline));
  /* Split: the small rows are shared between the two columns; the headline
     column carries the headline plus the smaller half. */
  const smallLines = composition === 'split' ? Math.ceil(smalls.length / 2) : smalls.length;
  const longestSmallUnits = Math.max(
    1,
    ...smalls.map((line) => fullWidthLength(line))
  );
  const smallByWidth = (textBoxWidth * USABLE_WIDTH) / (longestSmallUnits * SMALL_ADVANCE);

  /* Height limit: the small lines are held at their own width limit but never
     below the legibility floor, and the headline takes what is left. */
  const smallPx = Math.max(budget.minTextPx, Math.min(smallByWidth, budget.minTextPx * 1.6));
  const heightLeft =
    textBoxHeight * HEIGHT_FILL - smallLines * smallPx * SMALL_LEADING;

  /* One line or two: whichever lets the headline be LARGER. A sixteen-unit
     Japanese headline in a side column is width-bound to ~45px on one line —
     below the floor — while two lines of eight fit at ~79px. Choosing the
     line count from the budget's character ceiling alone kept picking the
     single line and then clamping it to a size the column could not hold. */
  let headlineLines = 1;
  let perLineUnits = headlineUnits;
  let headlineByWidth = (textBoxWidth * USABLE_WIDTH) / perLineUnits;
  let headlineByHeight = heightLeft / (1 * HEADLINE_LEADING);
  for (let lines = 2; lines <= 2; lines++) {
    const units = Math.ceil(headlineUnits / lines);
    const byWidth = (textBoxWidth * USABLE_WIDTH) / units;
    const byHeight = heightLeft / (lines * HEADLINE_LEADING);
    if (Math.min(byWidth, byHeight) > Math.min(headlineByWidth, headlineByHeight)) {
      headlineLines = lines;
      perLineUnits = units;
      headlineByWidth = byWidth;
      headlineByHeight = byHeight;
    }
  }
  void perLineUnits;

  const headlinePx = Math.max(
    budget.minTextPx * HEADLINE_MIN_SCALE,
    Math.min(headlineByWidth, headlineByHeight)
  );
  const stackPx =
    smallLines * smallPx * SMALL_LEADING +
    headlineLines * headlinePx * HEADLINE_LEADING;
  const roomPx = textBoxHeight * HEIGHT_FILL;
  return {
    headlinePx: Math.round(headlinePx),
    smallPx: Math.round(smallPx),
    headlineLines,
    smallLines,
    boundBy: headlineByWidth <= headlineByHeight ? 'width' : 'height',
    overBudget: stackPx > roomPx,
    overBudgetPct: Math.max(0, Math.round(((stackPx - roomPx) / roomPx) * 100)),
  };
}
