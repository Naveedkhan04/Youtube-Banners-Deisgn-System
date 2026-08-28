# YouTube Banner Design System — Agent Contract

This file is the canonical project memory and operating contract for every
coding agent working in this repository. It applies to Codex, Claude Code,
Grok, and other tools that support the `AGENTS.md` convention. Do not create a
provider-specific copy of these rules; provider adapters must reference this
file so the instructions cannot drift.

## Product objective

Generate premium social cover art with native Japanese copy for four surfaces:
YouTube channel banners, Facebook page covers, X (Twitter) headers and WhatsApp
Business covers. In `ai.mode: full`, GPT Image 2 must create the complete cover
as one raster image: background, person/product imagery, illustrations, design
elements, layout, and every visible character. The delivered result must remain
legible in the platform's real center mobile crop.

Every rule below applies to all four platforms. Where a rule names YouTube's
numbers, the equivalent number for the other platforms comes from
`src/core/platforms.ts` — never from a second copy written into a prompt, a
config or a doc.

## Non-negotiable full-mode architecture

- Full mode uses one complete GPT Image 2 raster. Never split artwork and
  typography into separate generations.
- Never add local HTML/CSS/SVG/canvas text, local font rendering, a template,
  or a separately generated typography layer over a full-mode banner.
- Never key, cut out, or composite a text layer in full mode.
- Local work after generation is limited to validation, lossless/downscale
  resizing, final encoding, QA overlays, and QA crops. It must not introduce a
  visible design pixel.
- Do not restore Image API mode or require an `OPENAI_API_KEY`. There is
  exactly one image path: the logged-in Codex CLI (`ai.backend: headless`,
  the default) asking its built-in image tool to invoke GPT Image 2. The only
  other accepted value is `ai.backend: none` for a fully local render. No
  HTTP image API, no image API key, and no externally supplied raster.
- Image generation via Cursor GenerateImage and via the Gemini Nano Banana
  image API has been removed. Do not reintroduce either, and do not accept a
  raster that some other tool dropped into the job folder.
- `gpt-image-2` is the Codex image tool target, not the Codex orchestration
  model. Never pass `gpt-image-2` or `gpt-2.0` to `codex -m`.
- The internal Codex orchestration model must remain a supported GPT-5 agent
  model, named by `YBDS_HEADLESS_AGENT_MODEL` (default `gpt-5.6-sol`).
- Studio's own text work — reference analysis, YAML copy planning, repair and
  QA judging — runs on the same logged-in Codex CLI, via
  `YBDS_STUDIO_TEXT_MODEL` (default `gpt-5.6-sol`) in a read-only sandbox.
  There is no text API either: Studio must never require a second credential
  just to plan copy and judge quality. Do not reintroduce a Gemini/HTTP text
  backend.
- Claude Code or Grok may edit, diagnose, and run this repository, but they must
  use the repository commands. They must not simulate a successful generation.
  The runtime image dependency is a locally installed and authenticated Codex
  CLI.
- This file is for coding agents, not for the image agent. Codex would load it
  as project instructions into every `codex exec` it runs from the repo root
  (~30 KB on top of the ~43 KB brief), so image jobs pass
  `-c project_doc_max_bytes=0` in `src/ai/fullbanner.ts` and
  `src/ai/backend.ts`. The brief on stdin is the complete instruction set for
  a generation; never rely on AGENTS.md reaching the image agent, and never
  remove that flag to "give it more context".

## Resolution and quality contract

- Request a native 3840×2160 opaque PNG from GPT Image 2 at highest/final quality.
- The no-API built-in tool may enforce a ~1672×941 landscape output. Accept a
  complete source at or above 1600×900 and normalize only its resolution through
  a lossless 3840×2160 Lanczos3 intermediate before 2560×1440 delivery. Never
  describe a normalized source as native 4K, and never add or replace text,
  templates, imagery, or design elements during normalization.
- Reject sources below 1600×900 rather than hiding genuinely low-resolution art.
- Export at 2560×1440, normally JPEG quality 98 with 4:4:4 chroma, under
  YouTube's 6 MB limit.
- Reject cheap template styling, generic neon wallpaper, stock-thumbnail
  composition, excessive glow, blur, pixelated type, compression artifacts,
  malformed anatomy, or incoherent product geometry.
- A rejection is a valid failure, not permission to fall back to local design.

## Multi-platform contract

- `src/core/platforms.ts` is the single source of truth for every platform's
  canvas, text-safe rectangle, padded content box, QA crops, UI keep-clear
  rectangles and byte cap. Never restate those numbers in a prompt builder, a
  config, a template or a doc — import the spec. `ybds platforms` prints them.
- The `platform:` field selects the surface: `youtube` (default), `facebook`,
  `x`, `whatsapp`. Aliases (`twitter`, `fb`, `yt`, `whatsapp-business`)
  normalise in the schema; an unknown value is a config error, never a silent
  fallback to YouTube.
- Every platform must expose a crop named `mobile`. Studio QA and the whole
  review discipline read `qa/*.mobile.jpg` by name.
- The three non-YouTube platforms are `ai.mode: full` only. The templates, the
  CSS geometry and the layered lockup placement are built on YouTube's
  2560×1440 canvas, so `layered`, `plate` and `ai.backend: none` must fail with
  an explicit error rather than deliver a YouTube-shaped image.
- Facebook (2.63:1) and X (3:1) are not 16:9. GPT Image 2 composes in one
  3840×2160 landscape frame — because that is what the built-in tool returns —
  and only a centred delivery band of that frame is kept. The prompt must state
  the band explicitly and mark everything outside it as croppable spill.
- That delivery crop is performed by the same single `cover` resize that scales
  to the delivery canvas. Cropping and resizing only. It is the one addition to
  the permitted local operations, and it introduces no design pixel; every
  other prohibition in the full-mode architecture section stands unchanged.
- Facebook, X and WhatsApp composite their own UI on top of the cover
  (profile photo, avatar, business logo). Those rectangles must be quiet,
  uncluttered background — no glyph, no face, no product, no focal point.
  Content lost there is covered, not cropped, which reads as a mistake.
- Byte caps are per platform: YouTube 6 MB, Facebook 4 MB, X 2 MB (X
  recompresses aggressively above that), WhatsApp 5 MB. `export.maxBytes` is
  optional and may only lower a cap, never raise it past the platform's.
- Each non-YouTube platform owns a folder — `facebook-cover/`, `x-cover/`,
  `whatsapp-business-cover/` — holding `SPEC.md` (derivation, sources, QA
  gate), a runnable `banner.yaml` and `uploads/`. Update the SPEC in the same
  change as the code whenever geometry moves.
- Where a platform publishes no safe area (X and WhatsApp both refuse to), the
  reserved region is declared policy, not measurement. Say so in the SPEC and
  keep the derivation visible; never present an invented number as official.

## YouTube safe-zone contract

Also the reference model for the other three: same rules, platform numbers.

- Delivery canvas: 2560×1440.
- Text/mobile-safe rectangle: centered 1544×423.
- Padded content rectangle: 1464×343, centered inside the safe rectangle.
- Every glyph, punctuation mark, number, CTA, label, logo wordmark, face, and
  essential subject—including shadow/glow—must be completely inside the padded
  content rectangle.
- No text of any kind may exist outside that rectangle.
- Always inspect the actual generated `qa/*.mobile.jpg`; the full canvas alone
  is not proof of compliance.
- A mobile crop with one clipped or missing character must fail QA and trigger
  a new complete-raster generation. Never repair it with a local overlay.
- The ENTIRE head — full skull and hairline, both ears, forehead, jaw and chin,
  not merely eyes/nose/mouth — must sit inside the mobile-safe rectangle with
  visible margin. Eyes, nose and mouth being inside while the back of the head,
  an ear, the hair or the jaw is sliced by the boundary is the same class of
  failure as missing text.
- A person's head must be vertically centred, not framed by portrait instinct.
  The centre of the head (eye/nose line) belongs at 45-55% of canvas height —
  the true middle — and the whole head must be no taller than about 25% of
  canvas height so margin remains inside the 423px band. A head in the upper
  third fails QA. In layered mode the artwork must place the head centre near
  48% of its own frame height: vertical re-framing can only slide the window
  within its slack (roughly the 40-56% window), so a head framed higher than
  that CANNOT be recovered downstream and ships cut. `assembleBanner` reports
  a framing warning when that clamp binds; treat it as a regeneration trigger,
  never as an accepted result.
- A person must never straddle the safe-box boundary. Either the subject is
  entirely inside with margin on all four sides, or entirely outside as
  croppable full-bleed background. A subject parked against the left or right
  edge so the boundary cuts through the head or torso fails QA.
- A hero product/object must be scaled so its entire silhouette — cap/lid/top,
  body and base — fits inside the mobile-safe rectangle with visible margin on
  every side. A product whose top or bottom is sliced off by the safe-zone
  edge (oversized, not just off-center) must fail QA the same as a clipped
  face or clipped text, and trigger a new complete-raster generation with the
  product rendered smaller.
- Every glyph must be crisp and fully formed — no soft, melted, warped,
  double-exposed or background-dissolved strokes. Blurry or malformed
  characters fail QA even if every character is technically present and
  correctly spelled.
- All three narrow crops (mobile, tablet, desktop strip) share one 423px
  vertical band; only their width differs. A hero subject anchored in the
  lower third of the canvas — the default photographic instinct for a bowl,
  bottle or package resting on a surface — is invisible in every one of them.
  The hero subject's silhouette must sit inside that band, with its vertical
  centre between 45% and 55% of canvas height. A hero subject missing from
  `qa/*.mobile.jpg` is a QA failure, not a stylistic choice.
- Foreground elements below the band are permitted only as croppable
  decoration (grass, petals, cloth, blur), never as the hero subject.

## Text legibility contract

- Contrast is composed, not assumed. Type is never placed over busy
  mid-tone photographic detail and left to fend for itself.
- The area behind the lockup must be resolved in-camera: shallow depth of
  field, shade, haze, open sky/water/wall, or a graded scrim that reads as
  atmospheric light — never a pasted rectangle.
- A light defocus of roughly 10–20% strength is required on the picture area
  directly behind the text lockup: ~10% over an already-simple backdrop, up to
  ~20% over busy detail. It must dissolve distracting micro-detail while
  leaving the scene clearly recognisable.
- That softening is produced by GPT Image 2 inside the single raster. It is
  never a local post-process — a local blur would be a visible design pixel
  and is barred by the full-mode architecture above.
- The softened zone must fade out gradually. A visible rectangle, hard edge,
  seam or halo around the lockup fails QA, as does blurring the hero subject
  or the whole canvas.
- Every line, including eyebrow, chip/label rows and fine print, must clear a
  strong luminance separation from its backdrop and be readable at arm's
  length on a phone.
- No text smaller than roughly one ninth of the safe-box height, and no
  hairline weights at small sizes. The floor governs the SMALLEST element —
  chip rows, eyebrow, fine print — not the headline. The built-in image tool
  often returns a raster well under the nominal source size, so small kanji
  reach delivery with far fewer real pixels than they were drawn with.
- Type legibility is judged on `qa/*.mobile.jpg`, not the full canvas.
- QA crops and the QA overlay must be encoded at the same fidelity as the
  delivered banner (high quality, 4:4:4 chroma). Encoding the evidence at
  4:2:0 made fine Japanese strokes and coloured eyebrow lines read as soft in
  the crop when the delivered banner was actually fine.
- Drop shadows and glow may refine an already-legible edge; they may never be
  used to manufacture legibility that the tonal relationship does not provide.
- Placement is noisy, so the target is smaller than the band. GPT Image 2
  places a lockup with roughly ±30-40px of vertical noise per generation
  (measured over ~50 generations on 2026-08-28); a cluster drawn to fill the
  band exactly clips an edge in most of them. There is therefore exactly ONE landing target: the placement
  TEXT BOX, already inset inside the band by the measured noise. The copy
  budget, the fitted sizes and the placement block all measure against that
  same rectangle (`textBoxCanvasPx()` in `src/core/copyfit.ts`) — they used
  to size against a box a third larger than the one the model was told to
  use, which made every brief self-contradictory. `PLACEMENT_TOLERANCE_RULE`
  says "fill the text box, no smaller, no larger" TOGETHER with the type
  floor, because told only that "smaller is safe" the model shrinks the type,
  not the margins. Row count is the real lever: a fifth or sixth stacked row
  never passed; converting rows to side columns and inline joins (a label row
  beside the CTA on one baseline) did, first attempt.
- The guide image is a target, not a legend. The model aligns the lockup to
  the most salient rectangle in Image 1 and ignores the numbers when they
  disagree (three samples landed the left edge at the old filled green safe
  box's edge, 17.5-19% of width, not at the 25% landing box). `ensureSafeGuide()`
  therefore fills ONLY the landing text box and the subject box; the
  mobile-safe edge is a thin outline, and the placeholder bars scale with the
  box so none is ever drawn outside it. Never add a filled shape to the guide
  that is not a landing target.
- Composition is drawn, not requested. `ai.composition` decides how copy
  and subject share the band: `side` (default) is one text column left of
  the subject box; `side-right` is its mirror; `centre` is one full-width
  column with NO subject box — any hero is scenery outside the band, and it
  is the only honest way to double the type on YouTube; `split` centres the
  subject box and puts a text column on each side, for canons that lock
  "person centred"; `random` is resolved ONCE per build from `ai.seed`
  (fresh entropy when unset) and logged with its seed so a take is
  reproducible by pinning the seed. Both are drawn into the guide image, stated as boxes in the
  placement block, and sized per column by the copy budget — because a
  prose request to centre the person lost to the picture in every take that
  tried it (XANARIO rounds 1-10). Phase 2 reads the same field for its
  furniture; neither may contradict the drawn boxes.
- Type size is measured, not eyeballed. `measureCropTypeSizes()` in
  `src/export/output.ts` scans the delivered mobile crop for text-like row
  bands and reports every full-mode build's line heights against the floor
  (`type: …` warning). It is a note, not a gate — a row scan cannot tell a
  kana line from a mixed-weight one — but two covers cleared the boundary gate
  with 16-22px lines that nobody caught by eye, so the number is always shown.

## Poster art-direction contract (Phase 2)

Phase 1 is everything above: canvas, safe zones, crops, head placement, copy
budget, legibility. It decides where ink may land and how small it may get.
Phase 2 decides what the cover looks like, and it lives in one file —
`src/ai/artdirection.ts`. Do not scatter visual direction anywhere else.

- The vocabulary is six archetypes — `giant-type` (巨大タイポ), `magazine`
  (雑誌表紙風), `street` (都市型), `module-grid` (反復分割), `app-showcase`
  (アプリ広告) and `conversion` (LP誘導型) — derived from the Japanese poster
  reference set and its author's `generate-ad-visual` skill. `ybds posters`
  prints them and shows which platform can hold which. `conversion` is the
  landing-ad pattern for memberships, courses, newsletters, trials and
  launches: one person or product, the headline opposite, ONE offer object
  (card, device or the product), proof only from contract strings, one quiet
  CTA. On a `band` the offer object IS the hero — never a third island.
- **The poster is the content box.** Every element that makes the cover an
  ad — hero, headline, every line, card or device, proof modules, CTA, brand
  mark, badges, rules, underlines — is composed INSIDE the padded content
  rectangle as one finished, self-contained poster. Outside it only the scene
  continues (colour field, light, texture, out-of-focus environment): no
  glyph, face, hand, product, card, button, badge or focal point. Cropped or
  bleeding edge type is forbidden — a clipped glyph is a QA failure, never a
  gesture. If hero and lockup do not both fit with margin they scale down
  TOGETHER; the hero is never pushed into the bleed to buy room for type.
  `POSTER_IN_SAFE_ZONE` states this by name only (no number), is emitted LAST
  in the Phase 2 block so it hands straight over to the geometry rules, and
  is emitted on `poster: none` too.
- The ad-visual craft blocks ported from the `generate-ad-visual` skill on
  2026-08-28 — `HIERARCHY_RESTRAINT` (one true hero, the brand → copy →
  subject → value → proof → CTA reading order, one typographic master, a
  furniture count, one controlled hook), `HUMAN_DIRECTION` (emitted only when
  the brief or a `role: person` asset calls for a person: no stock poses,
  natural texture, brand colour as atmosphere not costume, physical logic),
  `REFERENCE_MATCHING` (emitted only with a `role: background` asset: match
  the layout skeleton, weight order, function, medium and finish; never the
  topic, colours or words) and `AD_FAILURE_MODES` (directions rejected before
  rendering) — are rewritten in this repository's voice. The skill is paid
  membership content: never commit its text verbatim. Two of its habits are
  deliberately NOT ported because they contradict this contract: cropped
  edge type, and "fix the Japanese in Figma/Canva afterwards".
- **Phase 1 always overrides Phase 2.** `artDirectionRules()` is emitted after
  the operator's `ai.prompt` and before every safe-zone, placement and
  copy-budget rule, so the geometry block is always the later instruction. Do
  not move it further down the brief.
- **Phase 2 never restates a number Phase 1 owns.** No canvas size, no safe
  rectangle, no minimum type size. It reads the content box's aspect only, to
  choose a band family.
- Content boxes fall into two families: `band` (>= 3:1 — YouTube 4.3:1, X
  4.1:1) and `panel` (Facebook 2.1:1, WhatsApp 2.2:1). The reference sheets are
  ~4:5 posters, so their furniture must be **translated, not copied**: on a
  `band` a vertical Japanese sidebar becomes a hairline rule plus one
  horizontal label, and rotated Japanese text is forbidden outright. Only
  `panel` platforms may stack cover lines or set a vertical column.
- One accent does the work: near-neutral field, the accent in at most three
  places at roughly 5-10% of the visible area, the secondary accent used once
  and quietly. Rainbow gradients and multi-hue glows are rejected.
- The NG list (`ANTI_GENERIC_RULE`) is contractual, not advisory. Lens flares,
  sparkle bursts, glossy bevels, neon rim glow, stock-thumbnail composition,
  decorative English filler and the visible AI tells are all banned by name,
  because "make it premium" reliably produces exactly those.
- `ai.poster` selects an archetype; `auto` (the default) runs the heuristic in
  `pickArchetype()`. **Studio stamps `auto` in `enforceAiContract()`** — the
  archetype is chosen in code from the platform geometry and the finished copy,
  never by the copy model, for the same reason backend and mode are stamped.
  Naming an archetype a platform cannot hold is allowed for a human operator,
  and the brief then says so explicitly instead of silently substituting.
- Copy *shaping* (where a Japanese line breaks, which clause takes the stress)
  belongs to Phase 2; copy *volume* belongs to `copyfit`. Neither may restate
  the other.
- `ai.composition` (`side` default, `side-right`, `centre`, `split`, `random`)
  is Phase 1's — it decides what the guide draws and what the budget sizes
  against; `random` is resolved once per build (seeded, logged, stamped into
  the brief). Phase 2 only changes its words to match the RESOLVED layout,
  which the prompt builder passes as `artDirectionRules(spec, banner,
  archetype?, composition?)`: `split` re-reads every archetype's "one side /
  the other side" furniture as two columns around a centred subject;
  `side-right` states the mirrored orientation; `centre` makes the copy one
  full-width column with any hero outside the band as scenery and drops
  subject-dependent furniture — the honest way to a headline roughly twice
  as large on YouTube. Phase 2 still names no box, no column width and no
  size.
- `ai.poster: random` draws one archetype the platform can hold, fresh on
  every build; the draw shows in the brief's `POSTER ARCHETYPE —` line. Pair
  it with `cache: false`. Studio keeps stamping `auto`.
- Studio carries the same craft through both ends of its pipeline: the copy
  planner is told to put the ad's purpose, one target emotion, one hero and
  the tone to avoid into `ai.prompt`, to avoid stock poses when a person is
  drawn, and to design on the premise that the poster ends at the content
  box; the QA judge fails "AI sample ad" density with no reading order or a
  trust-led offer shouting like a sale banner (4b), and treats poster
  furniture or edge-cut type outside the padded box exactly like clipped text
  (8).

## Product/subject enrichment contract

- When the hero subject is a product, GPT Image 2 may add one or two
  supporting instances of the SAME product at different angles or distances
  (three-quarter, profile, soft-focus close-up) in the full-bleed background
  outside the safe zone, kept lower-contrast/softer than the hero so they read
  as set-dressing, not a second hero. These never replace or compete with the
  primary hero product inside the safe zone.

## Negative-space and balance contract

- The full canvas is graded, not just the safe box: never accept a result
  where one side of the safe box is empty background/atmosphere while the
  other side carries every line of copy stacked together. That is a rejected
  composition, not a style choice.
- When a person or hero subject sits centred or center-weighted in the frame,
  the copy lockup must be split around them — part on the open side, part on
  the side the subject leans/looks toward — matched in size and baseline, not
  dumped entirely on whichever side happens to be empty.
- When the subject clearly occupies one third (left or right), the opposite
  two-thirds may carry the full stack, but the subject's side must still hold
  real visual weight (texture, light, a supporting motif) — never flat dead
  space.
- QA (`src/studio/pipeline.ts`) must treat a heavy one-sided text stack next
  to an empty opposite half as a visual-quality failure and request a
  corrected complete regeneration, the same as a safe-zone violation.

## Japanese copy contract

- Treat every supplied `content` string as verbatim contractual copy.
- Require correct Japanese glyph forms, punctuation, kana/kanji balance,
  spacing, and natural native-Japanese line breaks.
- Reject simplified-Chinese substitutions, pseudo-Japanese, mojibake, invented
  text, duplicated copy, missing copy, decorative letters, and unreadably small
  micro-copy.
- The Studio copy-planning step may improve user prose before it becomes the
  YAML contract. Once written into `content`, image generation must not
  translate, paraphrase, correct, omit, or add text.

## Japanese casting and styling contract

- Casting is forced, not left to the art direction. `src/ai/casting.ts` exports
  `JAPANESE_CASTING_RULE`, and every prompt builder — full raster, layered
  artwork, and the plate background — must include it verbatim, placed after
  the user's art direction so it overrides on this point.
- Every person rendered must be Japanese: hero subject, secondary figures,
  background people, hands, and reflections. Generic "Asian", Chinese or Korean
  casting is a rejection, as is a Western default when the art direction is
  silent about people.
- Wardrobe, grooming, props, signage, architecture, interiors, food, packaging
  and set dressing must read as contemporary Japan.
- Photographic realism unless the art direction explicitly asks otherwise. No
  caricature, no festival-costume stereotype, no anime/manga/cel-shaded faces
  unless explicitly requested.
- One carve-out: an uploaded `role: person` reference keeps its real identity,
  face and skin tone. Never restyle a supplied face to satisfy this rule.
- Do not duplicate this wording in a prompt builder. Import the constant, so
  the three generation paths cannot drift.

## Required QA behavior

- `src/ai/fullbanner.ts` owns complete-raster generation and minimum-resolution
  validation.
- `src/build.ts` must short-circuit full mode before local asset/template/font/
  Chromium processing.
- **`checkCropBoundaryInk()` in `src/export/output.ts` is a measured gate, not
  an opinion, and it runs on every full-mode build.** It reads the four boundary
  lines of `spec.crops.mobile` in the DELIVERED canvas and reports the fraction
  that looks like designed ink — near-white, or vivid, and in either case
  carrying a >90 luma step within 8px, which photography does not. Above 3.5%
  the banner is rejected: a phone will cut those characters. Between 2% and
  3.5% it passes with a borderline note worth a human glance.
  - The thresholds were calibrated on eight real deliveries of one brief, with
    the verdicts assigned by eye BEFORE the numbers were read. All eight agree.
    Do not retune them from a single new sample; add samples first.
  - The old `checkSafeZone()` passed full mode unconditionally, arguing a flat
    raster cannot separate artwork from text. True of the whole canvas, false of
    the one line that matters — "is there designed material lying ON the cut
    line" is a far narrower question and it has a clean answer.
  - The CLI fails the run on a rejection (artefacts are still written, so the
    failure can be looked at). `--allow-clipped` keeps exit 0 for callers that
    judge and regenerate themselves; Studio passes it.
  - **In Studio the gate overrules the vision judge.** A measured PASS from the
    judge on a banner the gate rejected is forced to FAIL, because a model
    reading the wide canvas is exactly what kept calling clipped covers
    acceptable. The judge's own findings are kept and the measured one added.
- `src/studio/pipeline.ts` must inspect both the full banner and real mobile
  crop. PASS requires exact/readable Japanese, complete safe-zone containment,
  and premium visual quality.
- Studio's form opens with a platform picker, and the choice must travel all
  the way through: `request.json` → the copy-planning prompt → the stamped
  YAML contract → the QA prompt → the result page's size labels. Changing one
  of those without the others is the failure mode to avoid — a planner told
  "YouTube" while the build renders 1500×500 writes copy that cannot fit.
- The picker is generated from `PLATFORMS`; its thumbnails are drawn to scale
  from the real rectangles. Never hand-draw or hardcode a size in the UI.
  Japanese wording for each platform lives in `PLATFORM_JA` in
  `src/studio/pipeline.ts` — words there, numbers from the spec, never both.
- `enforceAiContract()` stamps `platform` as well as backend/mode/quality/
  cache/repair, on the first pass and on every fix round. The copy model may
  choose only `content`, `palette` and `ai.prompt`.
- Studio's `layered` mode is YouTube-only, so `studioMode()` must stamp `full`
  for every other platform. Stamping `layered` on a Facebook request fails the
  build minutes in, after the copy stage, for a reason the user cannot act on.
- Studio may request up to two corrected complete generations after the first
  attempt. If all attempts fail, report failure and do not publish the rejected
  image as a completed result.
- Error messages must expose the concrete rejection reason: no image produced,
  generation timeout/tool failure, source dimensions below minimum, copy error,
  safe-zone failure, or visual-quality failure.

## Known runtime behavior to preserve when diagnosing

The built-in image tool can return a 1672×941 raster even when asked for 4K.
That result is accepted by the recovery floor and normalized as described
above; it is not automatically an API-key, authentication, timeout, or
model-refusal error. Inspect the newest file under
`%USERPROFILE%/.codex/generated_images/` and report its dimensions when
diagnosing a failure. Do not confuse resolution normalization with a separate
local design or typography layer.

## Commands and verification

From the repository root:

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd run verify:platforms
npm.cmd run ybds -- platforms
npm.cmd run ybds -- prompt facebook-cover\banner.yaml
npm.cmd run ybds -- build examples\gpt-full.yaml --qa -o <output-directory>
npm.cmd run ybds -- build facebook-cover\banner.yaml --qa -o facebook-cover\output
npm.cmd run ybds -- build x-cover\banner.yaml --qa -o x-cover\output
npm.cmd run ybds -- build whatsapp-business-cover\banner.yaml --qa -o whatsapp-business-cover\output
npm.cmd run studio
```

- `npm.cmd run verify:platforms` exercises delivery, crops, overlay, export,
  the config contract and the mode guard for all four platforms offline. It
  proves geometry, never artwork.
- `ybds platforms` and `ybds prompt <config>` show the live geometry and the
  exact GPT Image 2 brief without spending a generation job. Use them before a
  live run when changing prompts or crop geometry — they are cheap and they
  catch a broken interpolation that a finished raster would only hint at.
- None of the above replaces a live build. A new or changed platform still
  needs one real `ybds build` and an inspection of the full image, the guide
  overlay and `qa/*.mobile.jpg`.

- `dist/` is compiled output. After changing `src/`, run `npm.cmd run build`.
- Studio is a long-lived process on `http://127.0.0.1:8787/`. A rebuild does
  not update an already-running server. Restart only the Node/npm processes
  whose command line belongs to this repository's Studio, then verify HTTP 200
  and the current UI copy.
- A real full-mode verification can take several minutes. The Studio build
  child timeout is 30 minutes; the nested GPT Image 2 job timeout is 15 minutes.
- Do not claim success from typecheck alone. For changes to generation, quality,
  crop geometry, prompts, process handling, or artifact harvesting, run one live
  banner build and inspect the full image, guide overlay, and mobile crop.

## Files to read before modifying the generation path

1. `README.md`
2. `src/ai/fullbanner.ts`
3. `src/build.ts`
4. `src/core/platforms.ts`
5. `src/core/canvas.ts`
6. `src/export/output.ts`
7. `src/studio/pipeline.ts`
8. `src/studio/page.ts`

When the change touches a non-YouTube platform, also read that platform's
`SPEC.md` (`facebook-cover/`, `x-cover/`, `whatsapp-business-cover/`).

Preserve unrelated user changes in the working tree. Diagnose read-only when
the user asks only for an explanation; implement only when a fix is requested.
