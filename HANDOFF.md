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
