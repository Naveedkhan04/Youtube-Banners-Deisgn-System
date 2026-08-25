# Claude Code project memory

@AGENTS.md

The imported `AGENTS.md` is the canonical instruction set for this repository —
every banner-generation rule (safe zones, legibility, casting, Japanese copy,
multi-platform geometry, QA behaviour) lives there and nowhere else. Follow it
as project memory in every session. Do not duplicate or rewrite those rules
here; update `AGENTS.md` when the shared contract changes.

This file carries what `AGENTS.md` deliberately does not: how to stand the
project up on a fresh machine, what the runtime needs, which file owns which
job, and the gotchas that have already cost time. Everything below is
operational, so the two files cannot drift into contradicting each other.

`HANDOFF.md` carries the running state of the work in progress: what the current
branch changed, what is verified versus still owed a live QA run, and the open
items. Read it at the start of a session and update it when the state moves.

---

## Setting up on a new machine

```powershell
git clone https://github.com/Naveedkhan04/Youtube-Banners-Deisgn-System.git
cd Youtube-Banners-Deisgn-System
npm.cmd install          # postinstall pulls Chromium via Playwright
npm.cmd run build        # dist/ is compiled output and is gitignored
npm.cmd run ybds -- doctor
```

`doctor` is the fastest way to confirm a new machine is actually ready. It
reports canvas geometry, font availability, background-removal support, whether
the Codex CLI is on PATH, and the Chromium version.

Requirements:

- **Node >= 20** (`engines` in `package.json`).
- **A logged-in Codex CLI.** This is the hard runtime dependency for image
  generation. Install `@openai/codex` globally and authenticate it. There is no
  API-key path and no HTTP image API — if the CLI is missing or logged out,
  image generation fails, and that is a real failure, never a reason to fall
  back to a local render.
- **Chromium**, installed by `postinstall`. Needed for `plate` mode and QA
  rendering, not for `full` mode.
- Fonts live under `assets/fonts/` and are gitignored. Run `npm.cmd run fonts`
  if `doctor` reports any as missing.

### Environment variables

Put these in `.env` or `.env.local` at the repo root — both are gitignored, and
`src/config/loadenv.ts` loads them automatically. Existing shell variables
always win; the loader never overwrites them.

| Variable | Purpose | Default |
| --- | --- | --- |
| `YBDS_HEADLESS_AGENT_MODEL` | Codex **orchestration** model (`codex -m`). Must be a GPT-5 agent model; an invalid value is ignored with a warning. | `gpt-5.6-sol` |
| `YBDS_STUDIO_LLM_MODEL` | Gemini **text** model for Studio copy planning and QA judging. | `gemini-3.6-flash` |
| `GEMINI_API_KEY` | Auth for that text model. `GOOGLE_API_KEY` / `GOOGLE_AI_API_KEY` also accepted. Studio copy generation and QA fail without it. | — |
| `CODEX_HOME` | Where generated rasters are harvested from (`<CODEX_HOME>/generated_images/`). | `~/.codex` |

`GEMINI_API_KEY` is **text only**. It is never used for image generation — that
is exclusively the Codex CLI. No image API key exists in this project.

---

## Commands

Run from the repository root. On Windows use `npm.cmd`, not `npm`.

```powershell
npm.cmd run typecheck                     # tsc --noEmit
npm.cmd run build                         # compile src/ -> dist/
npm.cmd run verify:platforms              # all four platforms, offline, no generation
npm.cmd run ybds -- doctor                # environment health
npm.cmd run ybds -- platforms             # live geometry for every platform
npm.cmd run ybds -- prompt <config.yaml>  # exact GPT Image 2 brief, spends nothing
npm.cmd run ybds -- build <config.yaml> --qa -o <out-dir>
npm.cmd run studio                        # http://127.0.0.1:8787/
```

`ybds` also exposes `init`, `templates` and `palettes`.

`prompt` and `platforms` are the cheap checks. Use them before any live run when
changing prompts or crop geometry — they catch a broken interpolation that a
finished raster would only hint at. Neither replaces a live build: a change to
generation, quality, crop geometry, prompts, process handling or artifact
harvesting still needs one real `ybds build` and an inspection of the full
image, the guide overlay and `qa/*.mobile.jpg`.

### Per-platform builds

```powershell
npm.cmd run ybds -- build facebook-cover\banner.yaml          --qa -o facebook-cover\output
npm.cmd run ybds -- build x-cover\banner.yaml                 --qa -o x-cover\output
npm.cmd run ybds -- build whatsapp-business-cover\banner.yaml --qa -o whatsapp-business-cover\output
```

`output/` directories are gitignored — they hold generated rasters, not source.

---

## Where things live

| Path | Owns |
| --- | --- |
| `src/core/platforms.ts` | Single source of truth for every platform's canvas, safe rectangle, crops, UI keep-clear regions and byte cap. Never restate these numbers anywhere else. |
| `src/core/canvas.ts` | YouTube's fixed 2560x1440 geometry. Still used by the layered path. |
| `src/ai/fullbanner.ts` | Complete-raster generation, the Codex runner (`runCodex`), resolution validation. Platform-aware. |
| `src/ai/layeredbanner.ts` | Artwork + typography as two rasters, keyed and assembled locally. **YouTube-only** — see Known gaps. |
| `src/ai/imagejob.ts` | The one image dispatcher. Codex only. |
| `src/ai/casting.ts` | `JAPANESE_CASTING_RULE`, shared verbatim by all three prompt builders so they cannot drift. |
| `src/ai/backend.ts` | `plate`-mode background generation and Codex CLI resolution. |
| `src/ai/geminillm.ts` | Gemini as a **text** LLM. Never generates pixels. |
| `src/build.ts` | Orchestrates a build; short-circuits full mode before local asset/template/font/Chromium work. |
| `src/export/output.ts` | Delivery encode, QA crops, QA overlay, safe-zone spill check. |
| `src/studio/pipeline.ts` | Studio's copy planning, YAML stamping, QA judging, fix rounds. |
| `src/studio/page.ts` | Studio UI, including the platform picker drawn to scale from real rectangles. |
| `facebook-cover/`, `x-cover/`, `whatsapp-business-cover/` | Each holds `SPEC.md` (derivation, sources, QA gate), a runnable `banner.yaml`, and `uploads/`. |

Read `README.md`, `src/ai/fullbanner.ts`, `src/build.ts`, `src/core/platforms.ts`,
`src/core/canvas.ts`, `src/export/output.ts`, `src/studio/pipeline.ts` and
`src/studio/page.ts` before modifying the generation path. For a non-YouTube
change, read that platform's `SPEC.md` too.

---

## Gotchas that have already cost time

- **A rebuild does not update a running Studio.** It is a long-lived process on
  port 8787. After `npm.cmd run build`, stop the process holding that port and
  start it again, then verify HTTP 200 and the current UI copy. Restart only
  Node processes whose command line belongs to this repository.
- **Studio dies with the terminal that started it.** To keep it up independently:
  ```powershell
  Start-Process node -ArgumentList "--enable-source-maps","dist/studio/server.js" `
    -WorkingDirectory "<repo>" -WindowStyle Hidden
  ```
- **The image tool often returns ~1672x941 even when asked for 4K.** That is
  expected, not an auth/timeout/refusal error. It is accepted by the recovery
  floor and normalised through a lossless 3840x2160 Lanczos3 intermediate. Never
  describe such a result as native 4K. When diagnosing, inspect the newest file
  under `<CODEX_HOME>/generated_images/` and report its real dimensions.
- **Because of that ceiling, small type arrives with far fewer real pixels than
  it was drawn with.** This is why the minimum type size governs the *smallest*
  element, not the headline.
- **`gpt-image-2` is the image tool target, never the `codex -m` model.** Passing
  `gpt-image-2` or `gpt-2.0` as the agent model is refused.
- **Timing.** A real full-mode verification takes minutes. The Studio build child
  timeout is 30 minutes; the nested GPT Image 2 job timeout is 15 minutes.
- **PowerShell 5.1 specifics.** No `&&` or `||`; use `;` with `if ($?)`. Avoid
  `2>&1` on native executables — it wraps stderr in ErrorRecords and reports
  failure on exit code 0. Redirected logs mangle UTF-8 Japanese; the served page
  is unaffected.
- **Line endings.** The working tree is LF and Git converts to CRLF on checkout;
  the `LF will be replaced by CRLF` warnings on staging are expected.
- **Never simulate a successful generation.** A rejection is a valid outcome.
  Report the concrete reason: no image produced, tool failure or timeout, source
  below minimum resolution, copy error, safe-zone failure, or visual-quality
  failure.

---

## Known gaps

- `src/ai/layeredbanner.ts` still uses the hardcoded YouTube geometry from
  `src/core/canvas.ts` and does not import `src/core/platforms.ts`. Layered mode
  is YouTube-only by contract, and the schema rejects `layered` for the other
  three platforms, so this is currently contained — but it is the one generation
  file that is not platform-aware.
- The head-placement and casting rules are verified present in the compiled
  prompts and the QA gate, and the crop-encoder fix is measured. Their effect on
  real output still depends on a live generation.
