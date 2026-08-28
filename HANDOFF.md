# Handoff — YouTube Banner Design System

Read this together with `AGENTS.md` (the binding contract) and `README.md` (the
user-facing reference). This file records *where the work stands and why*.

Latest entry: **§6b, 2026-08-19**, branch `fix/safe-zone-legibility-and-layout`
— the system now targets four platforms, not just YouTube. Sections 1–6 below
are the older **2026-08-18** Nano Banana state and describe a different branch;
where they conflict with `AGENTS.md`, `AGENTS.md` wins.

---

## 1. Current state at a glance

| | |
|---|---|
| Branch | `Cursor-Image-by-nanobanana` |
| Image backend | **`cursor`** — Cursor GenerateImage (Nano Banana in-editor); Gemini image API not used |
| Studio LLM | **Gemini** (`gemini-3.6-flash`) for YAML / analysis / QA only |
| Codex status | usage limit until **Aug 20th, 2026 8:29 AM** — Studio must not call it |

### Image generation = Cursor only

Gemini image free-tier quota is **0** on this key. Standing rule on this branch:
artwork + lockup are produced with **Cursor GenerateImage**, then assembled locally.
`ai.backend: cursor` reads layers from the job `cursor/` folder (or `YBDS_CURSOR_LAYER_DIR`).


### Required env

```powershell
$env:GEMINI_API_KEY = "<your key from Google AI Studio>"
npm.cmd run build
npm.cmd run studio
```

---

## 2. What this project is

A config-driven generator for premium YouTube channel banners with native
Japanese copy. A YAML brief goes in; a 2560×1440 JPEG plus QA crops come out.
The hard part is not rendering — it is that YouTube shows a **1544×423 centre
strip** on phones, and that strip is the only thing most viewers ever see.

Every design decision in the repo traces back to that strip.

### Geometry contract (`src/core/canvas.ts`)

```
canvas          2560 × 1440
mobile-safe     1544 × 423   centred
content box     1464 × 343   centred inside the safe box
```

Every glyph, face, CTA, logo and hero silhouette — including its shadow — must
sit fully inside the 1464×343 content box. Anything outside it is decoration
that will be cropped away on a phone.

---

## 3. Rendering routes — and which one actually ships

`ai.mode` (`src/config/schema.ts:118`) takes three values. The schema default is
`full`, but **Studio stamps `layered` in code and that is what real jobs run**
(`src/studio/pipeline.ts:239`, `STUDIO_MODE = 'layered'`).

### `layered` — the shipping path (`src/ai/layeredbanner.ts`, 984 lines)

Two GPT Image 2 generations, assembled by arithmetic:

1. **artwork.png** — full-bleed scene, *no text*, requested at the tool's native
   **3:2** (not 16:9) so there is 267px of vertical slack to pan within.
2. **lockup.png** — the entire Japanese typographic lockup on one flat key
   colour, generated with the artwork attached as `-i` so the type colour and
   key tone are chosen against the real background.

Then locally: key the flat field out, colour-unmix the edge pixels to recover
true ink, measure the ink bounding box, scale it into the content box, centre
it. A skin-tone locator finds the face and pans the 16:9 window so the head
lands inside the band. Cached at `.cache/layered/<key>/{artwork,lockup}.png`.

Why two generations instead of one: **the built-in image tool caps at
1536–1829px wide.** A one-pass 16:9 raster backs the 1544px mobile strip with
only ~926–1103 real pixels — a 1.4–1.67× enlargement of the only region anyone
sees. Photography survives that; glyph edges do not. Spending a whole
generation on typography alone delivers type at 0.61–0.69× native (i.e.
downscaled and genuinely crisp) and measured **+34% edge acuity** in the mobile
crop on the 未来技術研究所 brief.

### `full` — one complete raster (`src/ai/fullbanner.ts`, 476 lines)

The architecture `AGENTS.md` describes as non-negotiable: one GPT Image 2 image
containing artwork *and* every character, with no local design pixel added
afterwards. It works and is maintained, but it inherits the resolution ceiling
above, so type reads soft on a phone. `src/build.ts:161` explicitly tells the
operator to switch to layered for 1:1 typography.

### `plate` — GPT paints, local templates typeset

The legacy route. Templates (`src/templates/index.ts`), palettes and effects
still exist and are exercised here; in layered/full mode they survive only as
the fallback if the design job fails.

> **Documentation drift — know this before editing `AGENTS.md`.**
> `AGENTS.md` states the one-raster full-mode rule as non-negotiable and does
> not mention layered mode anywhere. `README.md` documents layered, and the code
> ships it. The rules in `AGENTS.md` are correct *for full mode* — they are not
> a prohibition on the layered path, which splits artwork and typography on
> purpose, for the sharpness reason above. If you touch the contract, resolve
> this explicitly rather than silently picking a side.

---

## 4. Studio (`src/studio/`) — the self-service UI

`npm.cmd run studio` → `http://127.0.0.1:8787/`. A Japanese form (brief /
content / channel / reference uploads / optional image URL). Each request gets
`studio-requests/<id>/` with `request.json`, `status.json` and `uploads/`.

Pipeline, with model roles (a standing user directive — Claude judges and
directs, Codex implements on the ChatGPT plan):

| Stage | Model | Effort |
|---|---|---|
| Reference-image analysis | `gpt-5.6-terra` | medium |
| YAML authoring (copy planning) | `gpt-5.6-sol` | high |
| YAML repair after zod failure | `gpt-5.6-luna` | low |
| Vision QA verdict | `gpt-5.6-terra` | medium |

Then: render via CLI → QA verdict → up to `MAX_FIX_ROUNDS = 1` corrective
regeneration. The result page reports the verdict honestly, FAIL included.

**`enforceAiContract()` (`pipeline.ts:243`) is load-bearing.** `sol` ignored a
spelled-out `mode: layered` instruction and emitted `full`, and an older fix
round had `ai.mode = 'full'` hardcoded — so retries silently downgraded to the
one-pass path and shipped a banner with copy cut off at the left edge. Backend,
mode, quality, cache and repair are now stamped in code after generation *and*
after every fix round. Only `content`, `palette` and `ai.prompt` are the
model's to choose. **Any mode rename must update `STUDIO_MODE`.**

Timeouts: Studio's render child 30 min; nested image job 15 min
(`fullbanner.ts:24`); backend child 15 min (`backend.ts:144`);
`IMAGE_READY_GRACE_MS` 30s (`fullbanner.ts:30` — was 90s, which was three
minutes of dead wall-clock across two layered jobs).

---

## 5. What the last commit (`63f7cdb`) changed

Four defects in layered mode, all producing unusable banners:

1. **Keying halo.** `keyLockup` built a soft alpha ramp but stored each pixel's
   *original* RGB — on an edge that is a blend of ink and key field, so
   compositing painted a key-coloured fringe around every stroke. On fine kana
   at phone size it read as ragged, pixelated type. Now recovers true ink by
   colour unmixing. Also sharpens on significant *downscales* (the real case is
   a 0.4–0.5× fit where Lanczos leaves edges slack), not the upscale the old
   guard assumed.
2. **Duplicated copy on portraits.** Layout selection was a bare hash with no
   idea whether a person was in frame, so portraits could land on
   `centre-portrait-flanked`, whose brief asked for the wordmark "split … at the
   same size and baseline" — which the model satisfied by cloning the whole
   block (two eyebrows, two support lines, two label rows). Portraits now draw
   only from layouts that leave copy one contiguous side, weighted to
   subject-left/copy-right; the flanked brief now spells out that one headline
   is cut in half, not repeated. Person detection reads the art direction as
   well as the assets, since most briefs describe a person the model invents.
3. **Hero subject below the band.** Products were sized to fit but anchored low
   by photographic instinct, putting them under the band all three narrow crops
   share. The band is now stated as percentages, the subject's centre pinned
   near mid-canvas (45–55% of height), with the camera/surface technique that
   makes that natural.
4. **Type fighting the background.** A 10–20% defocus is now required under the
   lockup, produced inside the raster by GPT (never a local blur — that would be
   a visible design pixel). Both over- and under-application fail QA.

Cache key bumped to **v3** (`layeredbanner.ts:800`) — it hashes user inputs, not
prompt text, so without a bump a stale raster masks every art-direction change.
Remember this whenever you change a prompt.

`AGENTS.md` gained 73 lines in the same commit: the safe-zone band rules, the
text-legibility contract, product/subject enrichment, and the negative-space
and balance contract.

---

## 6. Runtime dependencies and constraints

- **No `OPENAI_API_KEY` on this machine, and none is wanted.** GPT is reachable
  only through the Codex CLI, authenticated via ChatGPT OAuth
  (`~/.codex/auth.json` has `tokens`, no key). The CLI's own `image_gen` tool
  *does* return real rasters headlessly — "no API key" never meant "no
  generated imagery"; it rules out the `api.openai.com/v1/images/*` endpoint
  only.
- **`gpt-2.0` is refused server-side** for ChatGPT auth:
  `400 invalid_request_error — "The 'gpt-2.0' model is not supported when using
  Codex with a ChatGPT account."` Demonstrated live five times. Standing answer:
  *"gpt-2.0 nahi chalega, gpt-5.6-sol chalega"* — and the request behind it
  ("pura banner GPT se") is already fully delivered by layered mode.
- **`gpt-image-2` is the image tool target, never the orchestration model.**
  Never pass it to `codex -m`.
- **Usage limits bite.** The 2026-08-17 10:23 Studio run died with
  `You've hit your usage limit … try again at Aug 20th, 2026 8:29 AM`. Later
  runs the same day (12:29–18:52) succeeded, so credits were evidently
  restored — but check before assuming a long QA loop will complete, and read
  `studio-requests/<id>/status.json` when a job dies at the YAML stage.
- **The image tool caps at 1536×1024 (3:2) / 1672×941 / 1829×860 (wide).**
  Asking for "native 3840×2160" does not work; the agent satisfies it by
  upscaling with PIL, which is pure loss. Prompts now demand raw tool bytes.
  A 1672×941 return is *normal*, not an auth or timeout failure.

---

## 6b. Multi-platform covers — added 2026-08-19

The system now targets four surfaces, not one: YouTube, Facebook page cover,
X (Twitter) header, WhatsApp Business cover. `platform:` in a config selects
everything geometric; nothing else in a brief changes.

- **`src/core/platforms.ts` is the new source of truth** for canvas, text-safe
  rect, padded content box, QA crops, UI keep-clear rects and byte cap.
  `src/core/canvas.ts` is untouched and still owns YouTube — the YouTube entry
  in the registry imports from it, so the shipping path could not regress.
- **Folders**: `facebook-cover/`, `x-cover/`, `whatsapp-business-cover/`, each
  with `SPEC.md` (derivation + sources + QA gate), a runnable `banner.yaml` and
  `uploads/`. `output/` is gitignored per folder.
- **Non-16:9 platforms.** Facebook is 2.63:1 and X is 3:1, but the image tool
  only returns 16:9. GPT Image 2 composes in the 3840×2160 frame and the prompt
  marks the centred delivery band (68% of frame height for FB, 59% for X); the
  existing `fit: cover` resize performs that crop in the same single resample.
  No new local pixel, no second resize.
- **UI keep-clear.** FB profile photo (lower-left), X avatar (lower-left),
  WhatsApp business logo (lower-centre) are painted *over* the cover. They are
  in the prompt, in the reference mask and in the QA overlay.
- **Non-YouTube platforms are `ai.mode: full` only** — layered/plate/none throw
  an explicit error rather than deliver a YouTube-shaped image.
- **New commands**: `ybds platforms` (live geometry) and `ybds prompt <config>`
  (the exact GPT Image 2 brief, no job spent). Both are the cheap pre-flight
  for any prompt or crop-geometry change.

Verified offline: typecheck + build clean; all four platforms export, crop and
overlay correctly through the real `export/output.ts` path against a synthetic
1672×941 raster (`scripts/verify-platforms.mjs`); config aliases resolve
(`twitter`→`x`, `FB`→`facebook`), unknown platforms are rejected, default stays
`youtube`; the guard rejects layered/plate/none for the new platforms; and the
YouTube brief still resolves to the hand-tuned 22–78% / 42–58% / 48% / 56%
lockup values it had before the refactor.

### Studio platform picker

The form now opens with a four-card picker (`platformField()` in
`src/studio/page.ts`). Each card carries a to-scale thumbnail drawn from the
real spec — canvas, safe zone, and the app UI that overlaps it — so the shape
difference is visible before anyone writes a word of copy. A live readout under
the grid restates canvas / safe zone / mobile crop / byte cap / generation mode
for the selected card.

The choice travels the whole way through, which is the part that matters:

`request.json` → `yamlPrompt()` (the copy planner is told the platform, its
content box and its keep-clear rects, so it writes copy that fits) →
`enforceAiContract()` (stamps `platform`, and `mode: full` for every
non-YouTube platform, on the first pass *and* every fix round) → `qaPrompt()`
(judges against that platform's safe zone and adds a keep-clear condition) →
the result page's size labels.

`studioMode()` is the trap to remember: Studio's `layered` path places the
lockup by arithmetic on YouTube's canvas, so it is YouTube-only. Stamping
`layered` on a Facebook request would fail the build minutes in, after the copy
stage. Japanese wording lives in `PLATFORM_JA`; every number comes from the
spec.

Verified offline: `npm.cmd run verify:platforms` now also asserts the picker
offers all four platforms and defaults to YouTube, and that a deliberately
hostile YAML (`mode: plate`, `backend: none`, wrong `platform`) is stamped back
to the right platform and mode for all four. The rendered page was screenshotted
at 1280px and 420px — no overflow, cards stack, arrow keys move the selection,
and the readout repaints on change.

**Not yet done: a live GPT Image 2 build on any of the three new platforms**,
through the CLI or through Studio. Geometry, prompt text, crops, export and the
Studio wiring are proven; the delivered art is not.

## 7. Open items, in priority order

1. **Live-verify `63f7cdb`.** One layered build, inspecting the full image, the
   guide overlay and `qa/*.mobile.jpg`. Specifically confirm: no key fringe on
   kana at phone size; a portrait brief produces exactly one eyebrow / one
   support line / one label row; a hero product sits centred in the band; the
   defocus under the lockup reads as atmosphere, not a rectangle.
2. **Live-verify one cover on each new platform** (§6b) — one `ybds build` per
   folder, inspecting the full image, the guide overlay and `qa/*.mobile.jpg`.
   X is the one to watch: 3:1 discards 41% of the generated frame, so a subject
   composed by landscape instinct disappears entirely.
3. **Merge to `main`** once (1) passes. The branch is three commits ahead.
3. **Resolve the `AGENTS.md` / layered-mode drift** described in §3.
4. **Rio/XANARIO leftovers** (`rio/`): hair-top clearance in the centred pair is
   still only ~9–12px (the hero vars were never applied to `centered`), and the
   ghost backdrop-word in `centered` stays fully legible behind the live
   headline, giving a double brand read. `out/rio-v4/` is the version that
   passed both judges; presentation order 04→03→02→01.

---

## 8. Gotchas that cost real time — do not regress these

**Codex CLI invocation**
- Node-spawned `codex exec` **must** use `stdio: ['ignore', …]`. A piped stdin
  never closes and codex waits for EOF until the timeout.
- `-i` is variadic and will swallow a trailing bare prompt as an image path
  ("No prompt provided via stdin"). Always put `--` between the last `-i` and
  the prompt.
- `--output-last-message` must point at an **existing** directory.
- Image jobs need `--sandbox workspace-write --cd <repo>` and an explicit
  absolute save path in the prompt.
- Codex stderr mirrors whole transcripts — log through `note()` (300-char trim),
  never raw.

**Pipeline**
- Fix rounds must re-validate the YAML before re-rendering, with the valid
  palette/template lists enumerated in the prompt (`luna` invented
  `palette: warm`).
- Copy-lock is enforced in code — the content block is restored verbatim if a
  fix round changed it. Prompt constraints alone were violated twice.
- **Soft metrics must never fail a request.** Three self-inflicted outages came
  from this: a gamma bug in `contrastRatio`, a 4.5:1 threshold that is
  unsatisfiable against a mid-tone photo ground (white reaches 4.94, black
  4.25 — three good layers burned), and skin-exclusion folded into the gradient
  threshold. Now: threshold 3.5, best-of-N fallback instead of throwing, subject
  exclusion evaluated as a hard constraint before any scoring.
- Reasoning effort is per job: artwork `medium`, typography `high`. Dropping
  typography to medium visibly wrecked the design (inverted hierarchy,
  chrome/emboss lettering). **Do not "optimise" that one.**
- More copy = smaller type, always. Trim `content:` rather than expecting the
  strip to grow. The lockup is fitted by its tightest dimension, so a squarer
  lockup renders *smaller* — the prompt pushes a ~4:1 ink block.

**Windows / editing**
- PowerShell 5.1 `Get-Content | Set-Content` on BOM-less UTF-8 mangles all
  non-ASCII (reads as ANSI). Use the Edit tool or node for any file with
  Japanese literals — which is most of `src/studio/` and every YAML brief.
- Studio is long-lived; a rebuild does **not** update a running server. Restart
  only the Node processes belonging to this repo's Studio, then verify HTTP 200
  and the current UI copy.

---

## 9. Commands

```powershell
npm.cmd run typecheck
npm.cmd run build                       # dist/ is compiled output; rebuild after src/ changes
npm.cmd run ybds -- build examples\gpt-full.yaml --qa -o out\<dir>
npm.cmd run studio                      # http://127.0.0.1:8787/
```

A real full/layered verification takes several minutes — plan for it, and do
not claim success from typecheck alone.

---

## 10. Map of the code

| File | Lines | What it owns |
|---|---|---|
| `src/ai/layeredbanner.ts` | 984 | Artwork + keyed-lockup generation, keying, face locator, quiet-region scan, assembly |
| `src/templates/index.ts` | 684 | Template HTML/CSS (plate mode + fallback) |
| `src/studio/pipeline.ts` | 580 | Studio orchestration, model roles, contract enforcement, QA loop |
| `src/ai/fullbanner.ts` | 476 | One-raster full mode, resolution validation |
| `src/core/render.ts` | 400 | Chromium render, data-fit |
| `src/core/effects.ts` | 398 | aurora / bloom / grain / vignette / grade |
| `src/build.ts` | 358 | Mode dispatch; short-circuits AI modes before local processing |
| `src/cli.ts` | 294 | `ybds` command surface |
| `src/export/output.ts` | 222 | Encode, QA crops, `checkSafeZone()` |
| `src/ai/backend.ts` | 214 | Codex CLI spawn, caching |
| `src/config/schema.ts` | 213 | Zod schema — the YAML contract |
| `src/ai/layouts.ts` | 146 | 8 composition archetypes; drives prompts *and* the type zone |
| `src/core/canvas.ts` | 159 | YouTube canvas + safe-zone geometry |
| `src/core/platforms.ts` | 523 | All four platforms: canvas, safe zone, crops, UI keep-clear, generation frame |

Read order before touching generation: `README.md` → `fullbanner.ts` →
`build.ts` → `platforms.ts` → `canvas.ts` → `output.ts` → `studio/pipeline.ts`
→ `studio/page.ts`.

---

## 7. Phase 2 — poster art direction (2026-08-28, branch `fix/safe-zone-legibility-and-layout`)

Phase 1 on this branch is the geometry half and it is unchanged: platform
specs, safe zones, crops, head/hero placement, `copyfit` budget enforcement.
Phase 2 is the visual half, added in `src/ai/artdirection.ts`.

**Why.** Full mode was shipping one sentence of art direction. The output is
what the supplied Japanese reference set calls out in its own opening —
全然おしゃれにはなっている、でもよく見るヤツ. Correct, and completely ordinary.
Nothing in the system described what a good cover actually looks like.

**What was added.**

| Piece | Where |
|---|---|
| Five archetypes + band-family gating | `src/ai/artdirection.ts` |
| `ai.poster` enum (`auto` + five keys) | `src/config/schema.ts` |
| Block spliced into the full-mode brief | `src/ai/fullbanner.ts` |
| `ybds posters` | `src/cli.ts` |
| `ai.poster = 'auto'` stamped; JA art-direction block for the copy planner | `src/studio/pipeline.ts` |
| Contract section | `AGENTS.md` |

**The load-bearing decision.** The reference sheets are ~4:5 posters; our
content boxes are 4.3:1 (YouTube), 4.1:1 (X), 2.1:1 (Facebook), 2.2:1
(WhatsApp) — measured, not assumed, via `ybds posters`. Cover-line stacks,
vertical Japanese columns and five-across device rows do not survive that
change of shape. So archetypes declare which family they suit and the furniture
translates per family. `magazine` is `panel`-only. On `band`, rotated Japanese
is forbidden outright rather than left to the model's judgement.

**Ordering is a contract, not a style choice.** Phase 2 is emitted after the
operator's `ai.prompt` and before every Phase 1 rule, so geometry is always the
later, overriding instruction. Moving it down the brief would let art direction
argue with the safe zone.

**Verified.** `npm.cmd run typecheck`, `npm.cmd run build`,
`npm.cmd run verify:platforms` (all four platforms, mode guard and Studio
stamping pass), and `ybds prompt` on all four platform configs — the block
renders in the right position, the band/panel wording follows the real aspect,
and archetype selection varies with the brief (WhatsApp's clinic brief selects
`street`, the rest default to `giant-type`).

**Still owed: a live build.** Per `AGENTS.md`, a prompt change needs one real
`ybds build` plus inspection of the full image, the guide overlay and
`qa/*.mobile.jpg`. That has NOT been run for Phase 2 — no generation was spent.
Judge the archetypes against a real raster before tuning them further.

---

## 8. Prompt-over-stdin, `poster: none`, batch-merge fix, XANARIO v6 (2026-08-28)

Three system fixes shipped while running the XANARIO final pair:

1. **The Codex prompt now travels over stdin, never argv.** Windows caps a
   command line at 32,767 chars; the full-mode brief crossed it (35k) and every
   Studio run died at 41% with `spawn ENAMETOOLONG` before Codex started.
   `codex exec -- -` reads the brief from stdin, which has no ceiling. Fixed in
   `fullbanner.ts` and `backend.ts`; comments at both sites say never to move
   it back into `args`.
2. **`ai.poster: 'none'`** — when the operator's brief plus an attached
   reference is a complete LOCKED design language (client canon), the Phase 2
   archetype and accent opinions must stand down; only the anti-generic floor
   is emitted. Built for the XANARIO canon, which legitimately runs
   cobalt+violet+yellow against the one-accent discipline.
3. **Batch defaults actually merge now.** Two stacked bugs: `resolveBanners`
   spread was shallow (a banner's `ai:` replaced the whole default block), and
   worse, `BatchSchema` pre-parsed entries through `BannerSchema.partial()`
   whose NESTED defaults filled every gap before the merge — so
   `defaults.ai.poster` could never contribute. Entries now stay raw
   (`z.record`) and are validated once, post-merge, in `resolveBanners`;
   settings blocks (`ai`, `fonts`, `export`, `qa`) merge per-field, creative
   payload still replaces. ZodErrors from that parse are formatted in
   `load.ts`. Invisible until now only because the schema defaults happen to
   equal the values batches usually stamp.

Also: the centred-subject prohibition in the full-mode brief is now
conditional — an art direction that explicitly demands a centred person gets
the AGENTS.md centred/split-lockup form instead of a contradiction
(`FULL_PROMPT_REVISION` → v12).

**XANARIO job** (`rio/banner.v6-final.yaml`): client pack mirrored from Drive
to `rio/drive-pack/` (HANDOFF, canon, identity + face-OK takes, rejection
lock, locked copy — note `8カ国` full-width カ supersedes the old local
`ヵ`). Two full-mode YouTube builds (universe-FINAL / founder-FINAL), person
centered per client lock, 4 refs each (outfit identity, two face-OK takes,
canon as background), `poster: none`, export png. Repo safe zone (1544×423 @
508,509) sits inside the client band (1546×423 @ 507,509), so platform QA
implies client QA. Output → `rio/final/`.

### 8b. Rich-contract type sizes (same day)

Round 1/2 of the XANARIO pair kept spilling the band, and the cause was
measured, not guessed: the brief's three constraints — verbatim 12-line
contract, the 47px type floor, the 423px band — are jointly unsatisfiable
(~590px of stack demanded of a 343px box). Told to do the impossible, the
model breaks the band, the one constraint QA can never forgive. The client
canon itself runs its labels at ~18-27px band-equivalent — below our floor —
so the floor is OUR opinion, not the client's.

Fix: `richContractSizes()` in `copyfit.ts` — when the contract carries extra
rows (already the `contractHasExtraRows` path), the smallest-line size is
SOLVED from the actual row model (two-column split around a centred subject,
chips as stacked pills, stats as numeral+caption grid cells, timeline as one
row, mission as a heavier close), clamped between an emergency floor
(0.55 × standard) and the standard floor. `copyBudgetRule` then states those
sizes plus the ordering rule that matters: THE BAND IS HARD, SIZE IS SOFT.
The standard four-row path is byte-identical. `FULL_PROMPT_REVISION` → v13.
XANARIO solves to 26px small / 57px headline — canon reality.

---

## 10. `generate-ad-visual` skill port — the poster lives in the content box (2026-08-28, session -56)

(Numbered 10 because §9 below — placement tolerance, from the parallel
session -e2 — landed in the same hour. Both are live on this branch.)

The operator supplied the ミニスキル that ships with the same author's note
article (ChatGPTで「手が止まる」広告ポスターを作るためのプロンプト図鑑 #02): a
Codex skill, `generate-ad-visual`, whose `SKILL.md` is a creative director's
rulebook for Japanese ad posters. The instruction was to add it to this system
**with the poster composed only inside the safe zone.** The skill is paid
membership content, so its text is not in the repo; the rules are rewritten
in `src/ai/artdirection.ts` (the one place Phase 2 lives), with the source
named in the module header.

**What changed.**

| Piece | Where |
|---|---|
| Sixth archetype `conversion` (LP誘導型) — the skill's conversion-poster pattern, translated per band family; proof only from contract strings, one offer object, one quiet CTA | `artdirection.ts` `POSTER_ARCHETYPES` |
| `conversion` signal (membership / course / newsletter / trial / launch, JA+EN) after `street`; `street` gains salon / restaurant / hotel / gym | `pickArchetype` `SIGNALS` |
| `HIERARCHY_RESTRAINT`, `AD_FAILURE_MODES` — always emitted with an archetype | `artdirection.ts` |
| `HUMAN_DIRECTION` — only when `mentionsPerson()` (a `role: person` asset or person words in the brief/copy) | `artdirection.ts` |
| `REFERENCE_MATCHING` — only when a `role: background` asset exists; worded conditionally because that role is also used for plain photo backdrops | `artdirection.ts` |
| `POSTER_IN_SAFE_ZONE` — emitted LAST in the Phase 2 block, on `poster: none` too; forbids cropped/bleeding type; "scale hero and lockup down together" | `artdirection.ts` |
| `FULL_PROMPT_REVISION` → v14 (cache key) | `fullbanner.ts` |
| Copy planner: purpose / one emotion / one hero / tone-to-avoid in `ai.prompt`; no stock poses; design on the content-box premise; no 見切れ文字 | `pipeline.ts` `yamlPrompt` |
| QA judge: 4b (AI-sample-ad density, no reading order, trust-led offer as sale banner → FAIL); 8 extended to cards/buttons/badges/rules and edge-cut type | `pipeline.ts` `qaPrompt` |
| Contract | `AGENTS.md` Phase 2 section |
| Offline proof: archetype selection and block ordering on all four platforms | `scripts/verify-platforms.mjs` §6 |

**Two skill habits deliberately not ported**, because they contradict the
contract: cropped edge type as a graphic gesture (a clipped glyph is a QA
failure here) and "put the important Japanese back in Figma/Canva afterwards"
(full mode adds no local pixel). The skill's 4:5 default and its `#`-free
composition list were translated through the existing band/panel families
rather than copied.

**Ordering, restated because it is the whole point.** `POSTER_IN_SAFE_ZONE`
names the padded content rectangle and states no number; the placement rule
earlier in the brief and the text-safe rule after it own the edges. The
block is the last thing in Phase 2 so the model reads "the poster is the
rectangle" immediately before the rectangle's geometry.

**Verified offline** (see §9 verification note in the session log):
`npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd run verify:platforms`
(now also asserts: a plain brief picks `giant-type` and a membership brief
picks `conversion` on all four platforms; the poster-in-box line sits between
`PRIMARY ART DIRECTION:` and the text-safe rule; human direction is emitted
only when a person is named; reference matching only with a background
asset), `ybds posters`, and `ybds prompt` on the YouTube example and the
Facebook cover.

### 10a. Live sample 1 — YouTube `conversion` brief (2026-08-28 21:14, 230s)

Brief: 会員コミュニティ signup, 眼鏡の女性クリエイター, high-key white studio,
pink accent; eyebrow / headline / support / CTA. Tool returned 1672×941, one
attempt, the crop-boundary ink gate passed (no clipped-attempt warnings).

**What the skill port got right, visibly:** one hero (headline), the person
on the right looking into the copy, pink spent exactly twice (underline under
次の一手 + thin CTA frame), no badges, no props, no collage, scene only outside
the band, every glyph crisp and complete. This is the デザインだけじゃ、足りない。
sheet translated to a 4.3:1 strip, and it is not "よく見るやつ".

**What Phase 1 measured, on the delivered 2560×1440** (padded box y 548–891,
mobile-safe y 508–931):

| Element | Measured | Verdict |
|---|---|---|
| Eyebrow top | y=535 | 13px ABOVE the padded top; 27px inside mobile-safe |
| Hair top | y=528 | 20px ABOVE the padded top; 20px inside mobile-safe |
| Support line bottom | y=827 | inside |
| CTA pink frame bottom | y=956 | 65px below padded bottom, **25px below mobile-safe** — the frame is cut in `qa/*.mobile.jpg`; the label itself survives |
| Whole stack, eyebrow → CTA frame | 421px | padded box is 343px |
| Frosted band the model painted | y 425–1059, 634px tall, ~15 luma step at both edges | 1.5× the safe band; a visible rectangle (legibility rule 11c fails it) |

**Root cause, not a guess:** the model drew its own frosted band and composed
the poster to THAT rectangle. Everything is neatly inside the band it painted;
the band is simply the wrong size. The ink gate passed because a pale pink
hairline on cream crossing the boundary in two places is far under its 2%
floor — by design (it is calibrated for glyphs), but it means a cut CTA frame
is invisible to the CLI path. Studio's judge would have failed it on 8 and
11c.

**Fix applied** (`FULL_PROMPT_REVISION` → v15): `POSTER_IN_SAFE_ZONE` gained
"THE RECTANGLE IS INVISIBLE — never paint a panel, band, strip, frosted plate,
scrim or card to mark the poster area" and an explicit VERTICAL BUDGET line
(eyebrow top to CTA bottom including any frame, plus the hair top, shorter
than the rectangle; tighten leading and un-frame the CTA before reducing
type). The `conversion` archetype's `band` furniture now sets the CTA as a
plain accent line or underline, never a framed box, because the frame's
padding is exactly the height a 4.3:1 strip lacks.

### 10b. Live sample 2 — same brief, v15 brief (21:24, 694s, 3 attempts) — FAILED left

The two v15 additions did what they were written to do: **no painted band**
(scrim edge step 3.7 luma vs 15.5 before — the model composed to the invisible
rectangle) and **the vertical spill is gone** (hair top 56px inside
mobile-safe, eyebrow 40px, CTA underline 6px; stack 548→925). But the whole
lockup slid LEFT: text ink x=487–1328, i.e. 21px past the mobile-safe left
edge (508) and 61px past the padded left (548). All three attempts clipped
left (23.6% → 11.6% → 11.6%); the phone crop loses the first character of
every line. Measured type 34/71/39px — the small ranks shrank under the 47px
floor, the trap §9 names.

**Root cause is a Phase 1 contradiction, measured, not the archetype:**

| The brief says | Number (YouTube, this copy) |
|---|---|
| `copyBudgetRule` / `fittedSizes`: headline 75px on ONE line (budget assumes 86% of the 1464px content box = 1259px, "12 chars per line") | 11 chars × 75px = **825px** wide |
| `placementRule` text box (stage insets 7.5/4/6% + 62% of stage width, because the subject zone takes the right) | 28.9–57.2% × 42.1–56% = **724px wide × 200px tall** |
| Four rows of glyphs at the fitted sizes, before any leading | 47+75+47+47 = **216px** in a 200px box |

So the same brief demands a one-line 825px headline inside a 724px box and a
216px+ stack inside a 200px box. Told the impossible, the model kept the
right edge and the vertical band (the two constraints stated most loudly) and
let the left edge go — then shrank type. Same failure class as §8b's rich
contract, one level down: `copyfit`'s width/height assumptions and
`placementBoxes()`'s text box disagree whenever a person is present.

Handed to session -e2 (owner of copyfit/placement tonight) with these numbers.
Two candidate fixes, theirs to choose: (a) `fittedSizes`/`charsPerLine` fit
against the placement text box (width AND height) instead of 86% of the
content box, so the budget tells the truth about the room a subject leaves;
(b) let the headline break at 、 into two lines when the one-line width
exceeds the text box (COPY_SHAPING already allows it; `maxHeadlineLines: 1`
forbids it). Phase 2 can add nothing here — the archetype was right, the
rectangle was invisible, the stack was short; the box the brief drew for the
words was smaller than the words.

**Until that lands:** on YouTube with a person, keep the headline ≤ 9 chars
(9 × 75 = 675px < 724px) and every small line short; Studio's judge + fix
rounds catch the left clip, the CLI gate does too (left 11.6% > 3.5%).

It landed the same night (§9a, v16 → v18 by session -e2: one landing text
box, budget and fitted sizes solved against it, headline line count chosen
by fit). Studio was restarted on v17 with an idle check.

### 10c. Phase 2 stops talking about size (folded into v18)

Session -e2 measured two things that were Phase 2's fault, both fixed in
`artdirection.ts` with no rebuild of my own:

- A brief carrying two voices on headline size — `giant-type`'s "occupy
  roughly half the content box" / "maximum confident size" beside Phase 1's
  numbers — oscillated a banner between 16px and 98px lines across takes.
  Both phrases are gone; dominance is now a RATIO ("largest by an unmistakable
  jump, at exactly the headline size the placement rules give, never larger")
  and `HIERARCHY_RESTRAINT` says "dominates" instead of "huge". Constraint 1
  of the module header (no size voice in Phase 2) now holds literally, not
  just for pixel values.
- A pill row plus a keyword row at legal size is ~2000px wide — wider than
  the band — so it can never share a side column with a person. The
  `conversion` band furniture no longer wishes for a chip run: proof appears
  only if the contract carries it AND the budget leaves a row, as two or
  three chips at the stated small size in the copy column; otherwise none.
- `POSTER_IN_SAFE_ZONE`'s VERTICAL BUDGET now defers to the single landing
  TEXT BOX ("fill that box, never overrun it") instead of naming its own
  margin, so the brief has one landing target, not two.
- `ai.composition: split` (Phase 1, session -e2, v20) gets a Phase 2 branch:
  `SPLIT_COMPOSITION_RULE` is emitted after the archetype lines and the
  SHAPE DISCIPLINE line becomes per-column, so the archetypes' side-based
  furniture ("copy side / other side") cannot argue with a drawn centred
  layout. `side` output is byte-identical to before.
- Same night, for the user's "bigger type, poster-like variety" request:
  Phase 1 (-e2) extends the enum to `side-right | centre | random` (+
  `ai.seed`); Phase 2 gains `compositionRules()` for `side-right` and
  `centre` and per-layout SHAPE DISCIPLINE, reads the RESOLVED value via a
  new 4th argument `artDirectionRules(spec, banner, archetype?,
  composition?)`, and `poster: none` also receives the composition line (a
  locked canon still has to be laid out the way the guide draws it).
  `poster: random` (schema + `pickArchetype`) draws uniformly among the
  archetypes the family can hold. Verified on a scratch compile: each value
  emits its own block, `random` never leaks into wording, 40 draws on
  YouTube cover every eligible archetype.

### 10d. Generation-load audit — what actually makes a job slow or weak (2026-08-29)

Asked to "remove files that make generation long and low quality", measured
first. Files on disk do not slow the image tool; three things do:

| Driver | Measured | Action |
|---|---|---|
| Regeneration attempts | 0 clipped attempts → 230–408s; each clipped attempt +4–5 min (3 attempts ≈ 850s; a pair × 3 ≈ 2000s) | Fewer stacked rows / arrangement lever (§9); not a file |
| Instruction load per job | brief 43 KB **+ AGENTS.md 29.6 KB** — Codex loads the repo's AGENTS.md as project instructions into every `codex exec` (default `project_doc_max_bytes` 32 KiB), so the image agent reads Studio QA rules, the multi-platform contract and "files to read before modifying". **Verified live:** a one-line read-only probe from the repo root answered `DOC_PRESENT: YouTube Banner Design System — Agent Contract` and cost ~23.7k tokens; the same probe with the flag answered `NO_PROJECT_DOC` | `-c project_doc_max_bytes=0` on image jobs in `fullbanner.ts` and `backend.ts` (contract line added to AGENTS.md); the brief on stdin is self-contained by design. Studio's text jobs (`studioLlm`) still load it — deliberate for now |
| Harvest scan | `runCodex` walks every session dir under `~/.codex/generated_images` on every poll tick — 1927 dirs / 4.1 GB accumulated | Pruned entries older than 3 days → 506 dirs / 0.86 GB; harvest only takes files newer than `known` at job start |

Deleted from `.cache/`: experiment dirs nothing in `src/`/`scripts/`
references (`live-4k-safe-v6..v10`, `live-safezone-fix*`, `live-4k-quality`,
`full-layered`, `verify-run`, `studio-shots`, `ai-fullbanner`,
`ai-backgrounds`; ~105 MB) and six `full-raster` job dirs older than two
days. Kept: `layered` (181 MB, a hit saves a generation), `headless-images`,
`full-banner`, `verify-platforms`, all recent job dirs.

NOT deleted, deliberately — user data, not scratch: `studio-requests/`
(246 MB, 86 requests; result pages link into it), `out/` (121 MB),
`mirai-skill/output*`, `rio/` (client pack + archived rounds, in active use
by session -e2), `hospital-youtube/`.

Still the biggest untouched lever: ~15 KB of the 43 KB brief states the same
head/safe-zone geometry six ways (PLACEMENT, BALANCE INSIDE THE SAFE BOX,
PERSON AND HEAD, HERO VERTICAL, WHOLE HEAD, MARGIN STRIPS, POSTER-IN-BOX).
With §9a's single landing box proven, collapsing those into one numeric block
is the next quality/time win — Phase 1 territory, needs a live test.

### 10e. The hospital job — how the left-edge failure was found and closed (2026-08-29)

A real user brief (〇〇病院 公式チャンネル, `hospital-youtube/`) ran five times
tonight and is the cleanest record of the placement bug:

| Take | dist | Copy | Lockup left edge | Result |
|---|---|---|---|---|
| Studio `mtdck6gt-c552cc` gen 1 | v18 | 4 rows, people in band | x=448 (17.5%) | gate FAIL, judge 28 |
| Studio gen 2 (fix round) | v18 | 4 rows + invented CTA pill | x=468 (18.3%) | gate FAIL, judge 24 → stalled |
| `banner-v2` CLI | v18 | 4 rows, people OUTSIDE band | x=476 (18.6%) | 3/3 attempts clipped |
| `banner-v3` CLI | **v19** | **3 rows**, people outside | **x=664 (25.9%)** | **PASS** (attempt 3/4) |

Four pre-v19 takes at 17.5–18.6% regardless of subject → the model was
left-aligning to the GREEN safe box in the guide image (19.8%) minus its own
noise, ignoring the numeric landing box (25.4%). Session -e2 redrew the guide
(v19: landing box the only salient rectangle, green box a thin outline) and
both v19 samples that night — XANARIO founder (x≈717) and this one (x=664) —
landed inside the box. Vertical noise remains (take 3 needed three attempts:
top 8.5% then 17.5% before a clean raster); three rows instead of four is
what made the vertical budget comfortable (stack 599–843 in a 548–891 box).

Delivered: `hospital-youtube/output-v3/hospital-youtube-v3.jpg` (+ QA crops).
Open note: eyebrow measured 35px in the mobile crop (floor 47) — legible, but
Studio's judge would likely flag 5b; the planner's 9-char headline ceiling
and the 3-row lever are the levers if it must be re-run.

Third v19 sample the same night — `mirai-gakushu-academy/banner.yaml`
(e-learning academy, 3 rows, laptop with an abstract learning UI as the hero
object inside the subject box, instructor outside the band): PASS on attempt
1 of 4 in 391s, no borderline note. Lockup left x=610 (23.8%), rows 598–835
inside 548–891, laptop fully inside its box. The three v19 left edges — 23.8 /
25.9 / 28.0% — cluster around the landing box's 25.4% edge with the ±2% noise
the guide fix predicted; every pre-v19 take sat at 17.5–19%. Type 34/72/32px:
the 17-char support line was set at 32px instead of filling the column at
47 — the "shrinks type" habit, note only. Delivered:
`mirai-gakushu-academy/output/mirai-gakushu-academy.jpg`.

## 9. Placement tolerance, measured type, MIYAMA #02 (2026-08-28 evening)

Two jobs ran the same night — the XANARIO finals (rio/, rounds 1-6, configs
v6-v9) and a lecture-channel banner (mirai-skill/, takes 1-10 then v2-v4) —
and both stalled on the same physics for hours: every generation clipped a
band edge by a hair. ~50 generations later the findings are unambiguous and
are now in code, in AGENTS.md and in the auto-memory
(gpt-image-band-placement):

- Prose geometry, relocation requests and a reference with corrected geometry
  (canon pre-compressed into the band) all failed every time. References
  transfer style, not scale.
- What worked: fewer stacked rows (inline the keyword row with the CTA;
  description as a side column), then reference the model's OWN take with a
  concrete percentage shrink, then target the middle four-fifths of the band.
- What that broke: "clearly-too-small is CORRECT" made the model shrink TYPE.
  Measured mobile-crop lines were 16/43/20/22px against a 47px floor and
  looked fine on a monitor. Hence `measureCropTypeSizes()` (note, not gate)
  and `PLACEMENT_TOLERANCE_RULE` (always paired with the floor).
- MIYAMA プロンプト図鑑 #02 restates #01's five pillars (already Phase 2);
  its one new note — the photograph must read as a commissioned shoot, the
  "ordinary AI image" is itself NG — is appended to `ANTI_GENERIC_RULE`.
- `FULL_PROMPT_REVISION` → v15. dist/ was rebuilt at 21:22 (by session -56) with all of this in it, and Studio
  was restarted on that dist; verify:platforms passes against it.

State: mirai v3 (MIYAMA high-key editorial) passed first attempt with nothing
on any edge, lines 18/49/24/16px; v4 (small ranks doubled) queued. XANARIO
round 5 was the first take with clean left/right/bottom; round 6 in flight
with per-option deltas. Rejected rounds are archived under rio/final/round*/.

### 9a. One landing box (same night, after session -56's measurement)

Session -56 measured the contradiction exactly: the placement block handed
the model a 724x200px text box on YouTube (person beside the copy) while
copyBudget/fittedSizes sized the type against 86% of the 1464x343 content
box. Three "aim inside" insets were stacked — content-box padding (40px),
STAGE_INSET 4%/6% OF THE FRAME (58/86px), then my four-fifths rule — and a
floor-sized four-row lockup needs ~283px. The model answered the impossible
brief the only way it could: shrink the type (every take tonight measured
16-25px small ranks) and let the left edge go.

Fix (copyfit.ts, revision v16):
- `textBoxCanvasPx()` / `budgetBoxCanvasPx()`: the copy budget, the fitted
  sizes and the placement block now measure the SAME rectangle. Height is the
  landing box on every platform; width is the side column on band platforms
  (YouTube, X) and the content box on panels (Facebook, WhatsApp — a column
  budget would have forced three-character headlines there).
- Stage insets: left 7.5% → 4%, top 4% → 2%, bottom 6% → 2.5% (the measured
  ±30-40px noise, on top of the content-box padding); text column 62% → 66%
  of the stage; subject box vertical 12-72% → 6-94% (a head never fit the old
  120px box, so every take ignored it).
- SMALL_LEADING 1.4 → 1.3; HEIGHT_FILL 0.82 → 0.9 (slack lives in the insets
  now, not twice); headline minimum 1.6x → 1.25x the floor
  (`HEADLINE_MIN_SCALE`) so an infeasible fit is reported, not masked.
- `fittedSizes()` returns `overBudget`/`overBudgetPct`; the brief says the
  truth ("about N% taller than the text box — sizes stay, height comes from
  layout") and `build.ts` warns `copy: …` before spending a generation.
- Planner ceiling: headline chars at 1.6x the floor (YouTube 12 → 9), with
  `giantHeadlineChars` (6) telling the Studio planner where the giant size
  begins; the Japanese rule now says four rows cost the headline its size.
- PLACEMENT_TOLERANCE_RULE reworded: "fill the TEXT BOX, no smaller, no
  larger" — one target instead of three.

Resulting YouTube numbers: landing box 832x279px; floor 47 / headline 103;
4 rows (eyebrow, headline, support, CTA) fit at 59/47; the mirai 5-row
contract is 24% over at the floor, which is exactly why its keyword row had
to join the CTA line. dist/ rebuild + Studio restart pending the round-6
build exit (never swap dist under a live cli.js; check Studio idle first).

Follow-up after the first v16 rebuild: verify:platforms failed its own
invariant ("copy budget promises fewer than eyebrow + support + CTA") on
YouTube, Facebook and X — the honest budget said only two small rows fit
beside a 2.2x headline. The invariant is right; the 2.2x assumption never
was (three floor rows + a 103px headline is ~301px, more than any landing
box). The budget now counts rows at the GUARANTEED headline size, 1.6x the
floor (`headlinePx`, 75px on YouTube) and exposes `giantHeadlinePx` (103px)
as what short copy earns; `lineSlots` no longer applies HEIGHT_FILL (the
landing box already carries the margin) and HEIGHT_FILL is 0.96 for fitted
sizing. Result: YouTube guarantees four rows at 75/47, X at 67/42, Facebook
99/62, WhatsApp 134/84; a short four-row contract fits at 74/47 with no
over-budget flag; verify:platforms passes on all four. Studio restarted on
this dist after the idle check (no children, newest request done).

v17: `richContractSizes()` now solves against `budgetBoxCanvasPx().height`
too (it still read the content box — the last holdout). First live run of the
v16 instrumentation, mirai v4: `copy:` warned 16% over before generating;
`type:` measured 30/74/37/25px; the model set the headline at exactly the
guaranteed 74px and spilled LEFT — a 16-character headline at 74px is 1184px
in an 832px column. The lever is copy, not wording: v5 drops the eyebrow row
(YouTube prints the channel name under the banner) and breaks the headline
at the 、 into two lines at ~one sixth of the band height.

XANARIO rounds 6-8 (configs v9-v11): round 6 universe measured top 4.7% only
(hair tips + one decorative dot) — the closest XANARIO take of the night; a
small nudge in round 7 re-rolled it to top 20 / bottom 32. The copy: warning
now quantifies the job: universe ~130%, founder ~85% over the landing box at
the repo floor (the canon runs 18-27px; sizes yield, the band cannot). Round
8 keeps round-6 universe as reference with a larger step and switches founder
to the arrangement lever (one row of four pills, one row of four stats,
mission on one line) — the only lever that ever passed. Rejects archived in
rio/final/round{6,7}/. Studio was restarted on the v17 dist (idle-checked).

v18: `fittedSizes()` chooses one or two headline lines by whichever gives the
larger size under both width and height (it used to take the line count from
the budget's character ceiling, then clamp a width-bound single line to 59px
the column could not hold). mirai v5 measured 98/97/34px — the giant-type
archetype's "half the content box" out-shouted the Phase-1 sizes — so v6 sets
`poster: none`, references the geometry-clean v3, and is three rows: a
two-line headline (63px fitted), support, CTA pill. The keyword row is out
of the raster too: pill + 25 characters inline is 37 units ≈ 2000px at the
47px floor, wider than the band. Rebuild + verify chained after round 8.

Round 8 result: the arrangement lever works on founder — wordmark + role on
one row, pills in a row, four stats in ONE row, timeline inside; top and left
clean for the first time; only the mission line sat just below the band
(bottom 37%). Universe (size nudge again) re-rolled to top 22 / bottom 26.
Round 9 (v12): universe gets the arrangement lever (label boxes and catch
boxes paired side by side, program line + slogan on one line, nine stacked
rows → six); founder keeps its round-8 arrangement, moves the mission line
inside under the timeline, −8%. Studio restarted on v18 (idle-checked).

mirai v6 (poster: none, three rows, v18 dist): measured 69/66/26/8px — the
two-line headline landed on the fitted target and the structure is right,
but the lockup ran the full band height (pill bottom over the band on
attempts 1 and 2 alike, i.e. systematic) with the support line starved at
26px. v7 asks for the arithmetic trade: headline lines ~55px, small rows
47px, lockup ~two-thirds of the band, centred. Queued behind XANARIO r9.

Open lever (flagged by session -56's brief audit, Phase 1 territory): ~15 KB
of the 43 KB brief states the same head/safe-zone geometry six ways
(PLACEMENT, BALANCE INSIDE THE SAFE BOX, PERSON AND HEAD, HERO VERTICAL,
WHOLE HEAD, MARGIN STRIPS, plus POSTER-IN-BOX). With one landing box now in
code, consolidating those into one numeric block is the next real quality
lever — needs a live test, not done tonight. Also from -56: `-c
project_doc_max_bytes=0` on both Codex runners so AGENTS.md is no longer
loaded into every image job (lands on the next rebuild; no revision bump —
not prompt text).

Round 9: founder kept the round-8 arrangement but left the mission line
below the band for the fourth time (bottom 40%) and let the wordmark ride
the top (16.9%); universe's pairing lever was applied to the stats too — the
220 numeral vanished (copy defect) and both edges spilled. Round 10 (v13):
universe back to the round-6 reference, pairing ONLY labels and catch boxes,
stat blocks protected by name; founder told physically to move the timeline
up and set the mission line as the last row inside, strip capped at
three-quarters of the band, row gaps closed. Rejects in rio/final/round9/.

v19 (guide saliency, measured by session -56): three live samples landed
the lockup's left edge at 17.5-19% of width — the guide image's filled green
safe box (19.8%) minus noise — not at the numeric landing box (25%). The
model aligns to the most salient rectangle in Image 1; numbers lose to the
picture. The old guide also drew its CTA placeholder bar BELOW the text box
(fixed offsets on a 298px box) — a picture of a pill on the cut line.
`ensureSafeGuide()` now fills only the landing text box (pale, dark stroke)
and the subject box (lavender); the safe box is a thin outline; placeholder
bars scale with the box; legend and the Image-1 brief line say so; guide
file bumped to v7. PLACEMENT_TOLERANCE_RULE adds: a filled pill/box counts
as ink to its outer edge. Lands on the chained rebuild; XANARIO round 10 is
the first live test.

mirai v7 PASSED (attempt 4, nothing on any boundary): two-line MIYAMA
headline 48/47px, support 21px, pill; everything inside the band with
margin. The support line stayed under the floor for a measured reason: two
lines of a 16-character headline plus floor-sized smalls need ~350px in the
279px landing box, and the model holds a ~2:1 hierarchy, so it trades
small-rank size for fit every time. Floor-legal smalls with THIS headline
would need a one-line 59px headline (1.25:1) the model does not render.
Deliverables packaged in mirai-skill/FINAL/ (v1 dark stage, v7 MIYAMA
editorial, each with mobile crop). Lesson for the planner: on a YouTube band
with a person beside the copy, headlines of ≤9 characters are what keep the
small ranks at the floor.

Round 10 (v13, first run on the v19 guide): FOUNDER PASSED the measured gate
— first XANARIO pass in ten rounds — every locked line inside the band,
lockup left edge at 28% (inside the 25.4% landing box; 17.5-19% on every
pre-v19 take). Universe failed and dropped the program line. Founder's one
contract miss: the client lock says "person centered" and he is at ~70%,
because the guide draws text-left/subject-right and the model follows the
picture. v20: `ai.composition: side | split` (schema, copyfit
placementBoxes/textRight, per-column budget and fit, placement block with
two columns, guide with two pale boxes and a centred lavender box; default
side). Round 11 (v14) runs both options with `composition: split`;
session -56 is adding matching `split` branches to Phase 2. Founder r10 is
kept as a candidate in rio/final/FINAL-candidates/.

v19 confirmed on three independent samples (session -56's hospital and
academy takes plus XANARIO founder r10): lockup left edge at 23.8 / 25.9 /
28.0% of width — clustered on the 25.4% landing edge with ±2% noise —
versus 17.5-19% on every pre-v19 take. Operational note: the scripted
"Studio/CLI idle" gate used for dist rebuilds had a PowerShell 5.1 bug —
with exactly one matching process Where-Object returns a scalar and
`.Count` is $null, so one running build read as zero; one rebuild happened
under a live CLI take (harmless: static imports were pinned). Fixed with
`@(...)` in scratchpad/studio-idle.ps1; anyone scripting this check must
force array semantics.

v21: composition modes. `ai.composition` is now `side | side-right | centre |
split | random` (+ `ai.seed`). `side-right` mirrors the boxes; `centre` is
one column across the whole stage with NO subject box (the hero is scenery
outside the band — the route to genuinely bigger type: a 10-character
headline can reach ~140px there against ~83px in a side column); `random`
resolves once per build in build.ts from `ai.seed ?? randomUUID()`, is
logged (`composition: random → X (seed …)`), stamped into the brief
(`COMPOSITION MODE: X`), threaded into the guide filename, the cache key
and `FullBannerResult.composition`; the prompt builder hands Phase 2 a
banner whose `ai.composition` is already concrete. `PlacementBoxes.subject`
is optional now (absent for centre) — guard reads. Session -56 owns the
matching Phase 2 wording branches and `poster: random`. Typechecks; rebuild
chained idle-gated behind XANARIO round 11.

Round 11 (v14, composition: split, first run of the drawn split guide): the
man stands at exactly 50% in BOTH takes with the copy split around him —
the client's canon layout, first time in eleven rounds; drawn composition
works. Containment failed: both columns spread outward past the band's
edges (pills left, stats/mission right, sub-line bar below); universe also
drew a 44%-tall head. Round 12 (v15): founder only, split, reference r11,
two-thirds scale, columns inside their boxes, mission wrapped in-column,
stats 2x2. Founder r10 (side, passed) remains the fallback candidate.
