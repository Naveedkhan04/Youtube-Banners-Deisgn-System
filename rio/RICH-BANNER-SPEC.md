# RICH-BANNER-SPEC — `profile` template + `circuit` light palette

Implement verbatim; no design decisions are delegated. Px at the 2560×1440 canvas.
Copy source of truth: `rio/content-pack.md` — render every string exactly.

**Resolved geometry** (use the vars, these are just the resolved values):
`TEXT_SAFE` 508,509→2052,932 · `CONTENT_BOX` 548,549→2012,892 (1464×343) ·
`--subject-hero-w/h/top` 648/740/534 · `--safe-center-x` 1280 → subject box
956,534→1604,1274. Asset `rio-cut-feather.png` is 1024×1457 (aspect 0.703);
`object-fit:contain` in 648×740 renders it 520px wide × 740 tall, so the visible
person is 68px clear of each content column, head at y≈756.

## 1. Schema — `src/config/schema.ts`

Insert above `ContentSchema`, then extend it. All new fields optional; no existing config changes.

```ts
/** A stat block: huge numeral, small unit, caption. YAML may hand us a bare number. */
export const StatSchema = z.object({
  value: z.union([z.string(), z.number()]).transform((v) => String(v)),
  unit: z.string().optional(),
  caption: z.string().optional(),
});

/** The bottom statement. `highlight` is a substring of `main` to mark. */
export const MissionSchema = z.object({
  main: z.string().min(1, 'mission.main cannot be empty'),
  highlight: z.string().optional(),
  sub: z.string().optional(),
});

export const ContentSchema = z.object({
  eyebrow: z.string().optional(),
  headline: z.string().optional(),
  subheadline: z.string().optional(),
  cta: z.string().optional(),
  /** Small supporting lines, e.g. a schedule or handle. */
  meta: z.array(z.string()).optional(),
  /** Role line rendered directly under the wordmark. */
  role: z.string().optional(),
  /** Credential pills, stacked in order. 3 is the tuned count. */
  chips: z.array(z.string()).optional(),
  /** Stat grid; `profile` lays the first 4 out as 2x2. */
  stats: z.array(StatSchema).max(4).optional(),
  /** One extra pill under the stat grid. */
  secondaryChip: z.string().optional(),
  /** Career beats, joined with the ▶ separator in a full-width row. */
  timeline: z.array(z.string()).optional(),
  mission: MissionSchema.optional(),
});
```

Mirror the same six fields onto `TemplateContent` in `src/templates/index.ts`
(`stats?: {value: string; unit?: string; caption?: string}[]`,
`mission?: {main: string; highlight?: string; sub?: string}`, rest as above).
`build.ts` needs no change — it forwards `banner.content` whole.

## 2. Palette `circuit` + every dark-ground assumption

Add to `PALETTES` in `src/core/tokens.ts` (fits `Palette` unchanged):

```ts
circuit: { base:'#F4F5FC', surface:'#E6E8FA', accent:'#5B4BFF',
           accentAlt:'#8B3BFF', ink:'#10132B', inkMuted:'rgba(16,19,43,0.62)' },
```

Measured: ink/base 16.7:1 · inkMuted/base 5.0:1 · white/accent 5.4:1 ·
white/accentAlt 5.0:1 · accent/base 4.96:1 (large text + graphics only).
`#FFC933` is **not** a palette field — it is template-local `--t-highlight`
inside `profile`, used only as a band *behind* ink text or as a ≥6px rule, never
as a text colour.

Add next to `isNeutralHex` in `src/core/effects.ts`:

```ts
/** Rec.709 luma of the palette base > 0.5 → the ground is light. */
export function isLightPalette(p: Palette): boolean {
  const h = p.base.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const v = parseInt(full, 16);
  const [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
}
```

Then, exhaustively, every dark-ground assumption in the stack:

| # | Site | Dark assumption | Light fix |
|---|---|---|---|
| 1 | `subjectTreatmentCss` drop-shadows | `rgba(0,0,0,0.45*i)` + `rgba(0,0,0,0.35)` | `drop-shadow(0 30px 46px rgba(38,42,120,${0.18*i})) drop-shadow(0 3px 9px rgba(38,42,120,0.12))` |
| 2 | `.fx-contact` | `rgba(0,0,0,0.6)`, blur 28 | `rgba(38,42,120,0.22)`, blur 34, height 7% |
| 3 | `.fx-rim` | `mix-blend-mode:screen` — invisible on white | `multiply`; gradient `withAlpha(accent,0.30*i)`→transparent 42%; `opacity:${0.55*i}` |
| 4 | lift filter | `contrast(1.06) saturate(1.05)` | `contrast(1.04) saturate(1.03) brightness(0.985)` — a white suit on white needs edge separation, not a contrast punch |
| 5 | `isNeutralHex` grayscale branch | `grayscale(1)` when both accents are neutral | **unchanged** — circuit's accents are chromatic so it never fires. Add the light case as a separate branch, order `if (neutral) … else if (light) … else …`; do not merge |
| 6 | `gradientTextCss` tail clamp | `isNeutralHex(accentAlt) ? '#D9D9D9'` — light grey on a light ground | on a light palette clamp a neutral tail to `#4A4A4A` |
| 7 | `gradientTextCss` ramp | `ink → ink → accentAlt` | light → `linear-gradient(96deg, ${accent} 0%, ${accentAlt} 100%)`; both ends ≥4.6:1 on base — this is the pack's indigo→violet wordmark |
| 8 | `vignette()` | hardcoded `rgba(0,0,0,…)` — reads as dirt on near-white | signature → `vignette(intensity, palette?)`; light → `rgba(60,64,140,…)` with alphas ×0.45 (`0.126*i` / `0.279*i`) |
| 9 | `filmGrain()` | `overlay` — near no-op on white, banding survives | signature → `filmGrain(intensity, palette?)`; light → `multiply`, `opacity:${0.03+0.07*i}` |
| 10 | `colorGrade()` | `soft-light` — barely registers on white | light → `multiply`, alphas `0.06*i` / `0.05*i` |
| 11 | `auroraMesh()` | blob alphas tuned for dark; ramp `surface → base` top-down | light → every blob alpha ×0.42 and invert the ramp to `radial-gradient(120% 100% at 50% 0%, ${base} 0%, ${surface} 78%)` (light stays at the top) |
| 12 | `bloom()` | `screen` — invisible on white | light → `normal`, `radial-gradient(circle, rgba(255,255,255,${0.85*i}) 0%, ${withAlpha(accentAlt,0.10*i)} 40%, transparent 68%)` |
| 13 | `shafts`/`chroma`/`scanlines` | all screen/overlay | leave the code; they are **not** in the config. If listed with a light palette, `composeEffects` skips them |
| 14 | `ELEVATION.*` | all `rgba(0,0,0,…)` | `profile` never uses `var(--e-*)`; it declares `--sh-chip:0 10px 24px rgba(60,64,140,0.20)` and `--sh-card:0 18px 40px rgba(60,64,140,0.14)` |
| 15 | `glassPanelCss` | `withAlpha(ink,0.06)` = dark film on light | `profile` does not use `.fx-glass`. No change |
| 16 | `build.ts` logo auto-invert | `bgLum > 0.55` inverts a light mark; base luma is 0.962 | no code change — the config ships no logo asset. Do not add one |

`composeEffects` forwards `palette` into `vignette` and `filmGrain`. All new params
are optional and default to today's behaviour, so dark palettes render unchanged.

## 3. Template `profile`

Register as `profile`: *"Rich founder profile — credential chips, stat grid,
career timeline and a mission statement. Built for the `circuit` light palette."*
Subject via `pickAsset(assets, ['person','product','object'])`.

**z ladder** (all inside `#content`, itself z-index 20): `.decor-blobs` 1 ·
`.skyline` 2 · `.decor` 3 · `.subject` 10 · `.tv-scrim` 15 · `.safe-area` 20 ·
`.tv-timeline`/`.tv-mission` 21.

**3.1 Subject** — `position:absolute;left:var(--safe-center-x);transform:translateX(-50%);
top:var(--subject-hero-top);width:var(--subject-hero-w);height:var(--subject-hero-h);z-index:10;`
plus (both prefixed and unprefixed) `mask-image:linear-gradient(180deg,#000 0%,#000 52%,rgba(0,0,0,0.35) 66%,transparent 74%)`
— fade completes at y≈1082, above the mission. Attributes: `data-safe="subject"`,
`data-safe-min-visible="0.5"` (true value 0.538; the torso bleeds below the strip
on purpose). **Do not** set `data-safe-overlap="allow"` — the columns are
geometrically clear, so the collision check must actually run.

**3.2 Strip** — `.safe-area{display:flex;align-items:center;justify-content:space-between;
padding:var(--safe-pad);z-index:20;}`. Two 392px children land at x 548..940 and
1620..2012: inside `CONTENT_BOX`, 16px clear of the subject box.

*Left lockup* — `<div class="col-l" data-fit data-fit-origin="left center" data-safe="content">`,
`width:392px;max-height:343px;display:flex;flex-direction:column;`

| Block | Data | Font | Size / weight | Notes |
|---|---|---|---|---|
| Wordmark | `headline` | `--font-display` | `var(--t-title-size)` 72 / 800, `var(--t-title-track)` | class `fx-gradient-text`; ≈305px wide |
| Role | `role` | `--font-body` | 26 (`--t-eyebrow-size`) / 600, tracking 0.06em | **no** `text-transform` (copy is mixed case); `color:var(--c-accent)`; margin-top 6px |
| Chips | `chips[]` | `--font-jp` | 26 / 700, lh 1.2 | `padding:10px 22px;border-radius:var(--r-pill);background:linear-gradient(96deg,var(--c-accent),var(--c-accent-alt));color:#fff;box-shadow:var(--sh-chip);align-self:flex-start;` gap 10px, block margin-top 18px |

Measured stack ≈303px < 343, so `data-fit` never engages.

*Right stats* — `<div class="col-r" data-fit data-fit-origin="right center" data-safe="content">`,
`width:392px;display:flex;flex-direction:column;align-items:flex-end;gap:20px;`
- `.stats{display:grid;grid-template-columns:184px 184px;gap:22px 24px;}` — first 4 of `stats`.
- `.stat-row{display:flex;align-items:baseline;gap:6px;}`
  - `.stat-value` `--font-display`, 72 / 800, tracking -0.02em, `var(--c-ink)`, `font-variant-numeric:tabular-nums`
  - `.stat-unit` `--font-jp`, 20 / 700, `var(--c-accent)`
  - `.stat-cap` `--font-jp`, 18 / 500, lh 1.3, `var(--c-ink-muted)`, margin-top 4px, `white-space:nowrap`
  - `.stat-rule` `width:56px;height:6px;background:var(--t-highlight);border-radius:3px;margin-top:6px;` (yellow underline; graphic, not text)
- `.chip-2` (`secondaryChip`) `--font-jp`, 22 / 700, `padding:9px 20px;border-radius:var(--r-pill);color:var(--c-accent);background:#FFFFFF;border:2px solid ${withAlpha(accent,0.35)};box-shadow:var(--sh-card);white-space:nowrap;` ≈346px wide.

Stack ≈302px < 343.

**3.3 TV-only zones** — none of these carry a `data-safe` attribute; the inspector must ignore them.
- `.tv-scrim{position:absolute;left:0;right:0;top:940px;height:170px;z-index:15;background:linear-gradient(180deg,transparent 0%,${withAlpha(base,0.72)} 22%,${withAlpha(base,0.92)} 50%,${withAlpha(base,0.72)} 78%,transparent 100%);}` — lifts the timeline off the dissolving torso.
- `.tv-timeline{position:absolute;left:300px;width:1960px;top:968px;height:70px;z-index:21;display:flex;align-items:center;justify-content:center;gap:14px;white-space:nowrap;}` with `::before{content:'';position:absolute;left:0;right:0;top:50%;height:1.5px;background:${withAlpha(accent,0.25)};}`. Items `.tl-item{font-family:var(--font-jp);font-size:var(--t-body-size);font-weight:700;color:var(--c-ink);background:var(--c-base);padding:0 12px;display:flex;align-items:center;gap:8px;}` each led by `.tl-dot{width:9px;height:9px;border-radius:50%;background:var(--c-accent);}`; separator `.tl-sep{color:var(--c-accent-alt);font-size:22px;}` containing `▶`. Budget: 45 JP @32 + 8 Latin @18 + 5 separators @50 ≈ **1834px** of 1960.
- `.tv-mission{position:absolute;left:300px;width:1960px;top:1090px;z-index:21;display:flex;flex-direction:column;align-items:center;gap:22px;text-align:center;}`
  - `.ms-main` `--font-jp`, 72 (`--t-title-size`) / 700, lh 1.15, `var(--c-ink)`, `white-space:nowrap` (23 glyphs ≈1656px of 1960).
  - `mark.hl` = the `mission.highlight` substring: `background:linear-gradient(180deg,transparent 58%,var(--t-highlight) 58%,var(--t-highlight) 92%,transparent 92%);color:var(--c-ink);padding:0 2px;` — a band *behind* ink (11.7:1), never yellow text.
  - `span.em` = the run after the **last** `」` in `main`: weight 800 + class `fx-gradient-text`.
  - Split algorithm, exactly and only this: (a) `i = main.indexOf(highlight)`; if `i >= 0` emit `esc(pre)` + `<mark class="hl">esc(highlight)</mark>` + `esc(post)`; (b) in `post`, `j = post.lastIndexOf('」')`; if `j >= 0` wrap `post.slice(j+1)` in `<span class="em">`. If either marker is absent, render plain — never throw.
  - `.ms-sub` (`mission.sub`) `--font-jp`, 28 / 700, `color:#FFFFFF;background:var(--c-accent);padding:12px 32px;border-radius:10px;` (5.4:1).
- `.skyline{position:absolute;left:0;right:0;bottom:0;height:140px;z-index:2;}` — inline SVG `viewBox="0 0 2560 140" preserveAspectRatio="none"`: back row of 22 rects h30–95 `fill:${withAlpha(accent,0.08)}`; front row of 17 rects h45–130 `fill:${withAlpha(accent,0.14)}`; 3 antennae `stroke-width:2 ${withAlpha(accent,0.16)}`; ~40 window dots 3×5 `${withAlpha(base,0.55)}`. Rect widths 60–150, varied. **Hardcode the list — no `Math.random()`; renders must be reproducible.**

## 4. Decorative layers (inline SVG/CSS, no external assets)

`.decor{position:absolute;inset:0;z-index:3;pointer-events:none;}`,
`.decor svg{position:absolute;overflow:visible;}`. Template-root tokens:
`--dec-w:2px; --dec-w-thin:1.5px; --dec-a-line:0.22; --dec-a-fill:0.12; --dec-a-dot:0.30; --dec-a-sky:0.14;`

**Hard containment rule:** every decorative bounding box must have **zero**
intersection with `TEXT_SAFE` (508,509→2052,932). Legal regions only: `y<500`,
`y>940`, `x<500`, `x>2060`. No partial credit.

| Element | Bounding box | Spec |
|---|---|---|
| Corner blobs (`.decor-blobs`, z 1) | 4 corners, each ≤620×520 | radial gradients of accent/accentAlt at alpha 0.14, `filter:blur(120px)`, clipped by stage overflow |
| Constellation A | 120,60→900,430 | 9 nodes; polyline `stroke:accent` `var(--dec-a-line)` `var(--dec-w)`, `fill:none`, round caps; nodes `r=5 fill:accent var(--dec-a-dot)`; 2 nodes get an `r=10` ring at 1.5px/0.18 |
| Constellation B | 1660,60→2440,430 | same, 7 nodes, mirrored trace |
| Hexagons ×6 | (150,120 96px) (700,300 60px) (1980,150 120px) (240,1010 84px) (2260,1180 150px) (120,620 70px) | `<polygon>` 6-point, `fill:none`, `stroke:accentAlt`, `var(--dec-w)`, `opacity:0.20`, rotated 0/15/30° |
| Dotted grid ×2 | 60,80→420,340 and 2050,1000→2500,1300 | `<pattern>` 26px pitch, `<circle r="3">`, `fill:ink`, `opacity:var(--dec-a-fill)` |
| Brain-circuit + `AI` tag | 60,470→430,900 | brain: two mirrored cubic paths + 3 internal folds, `stroke:accent`, 2.5px, `opacity:0.28`, `fill:none`; 6 orthogonal circuit traces leaving the outline with terminal `r=4` pads; tag = `rect 74×34 rx=8 stroke:accent 2px` + `AI` at 24/700/accent (Latin). Right edge 430 → 78px clear |
| Globe | 2160,520→2500,860 | `circle cx=2330 cy=690 r=170 stroke:accentAlt 2px opacity:0.26 fill:none`; 5 latitude ellipses (ry 28/78/118/78/28), 4 longitude ellipses (rx 44/104/104/44); 3 location dots `r=6 fill:accent 0.34` + 2 connecting arcs at 0.18. Left edge 2160 → 108px clear |
| Skyline | full width, y 1300–1440 | see §3.3 |

Nothing decorative exceeds `opacity 0.34` or `stroke-width 2.5`.

## 5. Japanese type

The six bundled families are Latin-only; JP glyphs must fall through to a system
face or render as tofu. In `src/core/fonts.ts`:

```ts
/** JP faces are never bundled — fall through to the OS. Heavy-capable faces first. */
export const JP_FALLBACK_STACK =
  "'Yu Gothic UI','Yu Gothic','Meiryo','Noto Sans JP','Hiragino Sans','MS PGothic'";
export const JP_SERIF_FALLBACK_STACK =
  "'Yu Mincho','Hiragino Mincho ProN','Noto Serif JP','MS PMincho'";

export function fontStack(family: string): string {
  const spec = FONT_REGISTRY.find((f) => f.family.toLowerCase() === family.toLowerCase());
  const isSerif = spec ? /serif|boska/i.test(spec.slug + spec.family) : false;
  const jp = isSerif ? JP_SERIF_FALLBACK_STACK : JP_FALLBACK_STACK;
  const latin = isSerif ? SERIF_FALLBACK_STACK : FALLBACK_STACK;
  return `'${family}', ${jp}, ${latin}`;
}
```

JP sits **after** the Latin family and **before** the generic keyword (the two
existing stacks already end in `sans-serif`/`serif`), so Latin glyphs still
resolve to Clash/Satoshi and only JP codepoints fall through. In
`src/core/render.ts`, add one var beside the existing two so JP-only blocks lead
with the JP face:

```ts
'--font-jp': `${JP_FALLBACK_STACK}, ${fontStack(input.fonts.body)}`,
```

**Weight rule:** cap every JP block at `font-weight:700`. Yu Gothic UI / Meiryo
ship a real Bold; 800–900 forces Chromium to synthesise, which smears dense
kanji at 72px. Latin blocks (wordmark, stat numerals) keep 800. Do **not** set
`font-synthesis:none` — that would flatten 700 JP back to Regular on any face
without a Bold.

## 6. Config — `rio/banner.v5.yaml`

```yaml
# RIO — rich profile banner, v5.
#   npm run ybds -- build rio/banner.v5.yaml --qa
# Copy is LOCKED client content (rio/content-pack.md). Render verbatim.
name: 05-profile-circuit
template: profile
palette: circuit

fonts: {display: Clash Display, body: Satoshi}

assets:
  - path: ./uploads/rio-cut-feather.png
    role: person
    cutout: false        # pre-cut + elliptically feathered; never re-mat it

# Light-ground intensities. Vignette and grain read completely differently on
# near-white: the vignette becomes visible dirt long before it becomes depth,
# and overlay-blended grain is a near no-op until it switches to multiply.
effects:
  - {name: aurora,   intensity: 0.45}
  - {name: bloom,    intensity: 0.35}
  - {name: grain,    intensity: 0.28}
  - {name: vignette, intensity: 0.18}
  - {name: grade,    intensity: 0.30}

content:
  headline: XANARIO
  role: / AI × Startup Founder
  chips:
    - AIで好きなことを仕事に
    - 8ヵ国12社の起業家
    - 元メジャーアーティスト
  stats:
    - {value: "12",  unit: 社,     caption: 0→1でつくった会社}
    - {value: "8",   unit: ヵ国,   caption: 拠点}
    - {value: "300", unit: 億円超, caption: グループ時価総額}
    - {value: "220", unit: 都市,   caption: 世界ツアー実績}
  secondaryChip: AIと組んで一人で回す / AIMY
  timeline:
    - メジャーデビュー
    - 世界220都市ツアー
    - 好きなことで生きるを掴む
    - でも続く事業にならなかった
    - IT起業
    - 8ヵ国12社
  mission:
    main: 「好きなことでは食べていけない」を終わらせる
    highlight: 好きなこと
    sub: 人の可能性を解放する

ai: {backend: none}   # a generated plate would fight the light ground and the decor
export: {format: jpg, quality: 96}
qa: {overlay: true, crops: true}
```

## 7. Acceptance gates

Run `npm run ybds -- build rio/banner.v5.yaml --qa`, then verify:

1. **Safe report clean** — `safeZone.ok === true`, zero issues: nothing outside
   `CONTENT_BOX`, no `data-fit-applied` under 0.58, no subject/content collision.
   `.col-l` and `.col-r` report `data-fit-applied` absent or 1.
2. **Subject** — reported visibility ≥0.50 and <0.60 (proves the hero bleed is
   intentional, not a mis-scale); head inside the strip at y≈756.
3. **Mobile strip complete** — `qa/…mobile.jpg` alone shows all seven: wordmark,
   role, 3 chips, face, 4 stat blocks with yellow rules, secondary chip. Nothing
   clipped at any edge. Missing or clipped = fail, whatever the full canvas looks like.
4. **No tofu** — zero `□`/`�` in any JP block. In-page: each JP element's
   `document.fonts.check('700 32px …')` resolves and a kanji's measured advance
   ≈ its font-size (a tofu box measures ~0.5em).
5. **Decoration containment** — every element under `.decor`, `.decor-blobs`,
   `.skyline`: `getBoundingClientRect()` has zero intersection with
   508,509→2052,932. Any intersection is a hard fail.
6. **Contrast** — ink `#10132B` on `#F4F5FC` ≥7:1 (expect 16.7:1); every caption
   / muted string ≥4.5:1 (expect 5.0:1); white on accent ≥4.5:1 (5.4:1);
   `#FFC933` never used as a text colour anywhere.
7. **TV-zone collisions** — timeline (y 968–1038) must not intersect the mission
   (y ≥1090) or the skyline (y ≥1300); measured `.tv-timeline` width ≤1960px with
   `white-space:nowrap` intact (no wrap, no clip); `.ms-main` width ≤1960px.
8. **Regression** — `rio/banner.v4.yaml` still renders identically. Every
   effects/fonts signature change is additive and optional; if v4 shifts, a light
   branch leaked into the dark path.
