# YouTube Banner Design System — Agent Contract

This file is the canonical project memory and operating contract for every
coding agent working in this repository. It applies to Codex, Claude Code,
Grok, and other tools that support the `AGENTS.md` convention. Do not create a
provider-specific copy of these rules; provider adapters must reference this
file so the instructions cannot drift.

## Product objective

Generate premium YouTube banners with native Japanese copy. In `ai.mode: full`,
GPT Image 2 must create the complete banner as one raster image: background,
person/product imagery, illustrations, design elements, layout, and every
visible character. The delivered result must remain legible in YouTube's real
center mobile crop.

## Non-negotiable full-mode architecture

- Full mode uses one complete GPT Image 2 raster. Never split artwork and
  typography into separate generations.
- Never add local HTML/CSS/SVG/canvas text, local font rendering, a template,
  or a separately generated typography layer over a full-mode banner.
- Never key, cut out, or composite a text layer in full mode.
- Local work after generation is limited to validation, lossless/downscale
  resizing, final encoding, QA overlays, and QA crops. It must not introduce a
  visible design pixel.
- Do not restore Image API mode or require an `OPENAI_API_KEY`. The application
  launches the logged-in Codex CLI headlessly and asks its built-in image tool
  to invoke GPT Image 2.
- `gpt-image-2` is the image model/tool target, not the Codex orchestration
  model. Never pass `gpt-image-2` or `gpt-2.0` to `codex -m`.
- The internal Codex orchestration model must remain a supported GPT-5 agent
  model. Its job is only to call the built-in image tool, inspect results, and
  save the selected raster.
- Claude Code or Grok may edit, diagnose, and run this repository, but they must
  use the repository commands. They must not replace GPT Image 2 with their own
  image model or simulate a successful generation. The runtime image dependency
  remains a locally installed and authenticated Codex CLI.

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

## YouTube safe-zone contract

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

## Required QA behavior

- `src/ai/fullbanner.ts` owns complete-raster generation and minimum-resolution
  validation.
- `src/build.ts` must short-circuit full mode before local asset/template/font/
  Chromium processing.
- `src/studio/pipeline.ts` must inspect both the full banner and real mobile
  crop. PASS requires exact/readable Japanese, complete safe-zone containment,
  and premium visual quality.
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
npm.cmd run ybds -- build examples\gpt-full.yaml --qa -o <output-directory>
npm.cmd run studio
```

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
4. `src/core/canvas.ts`
5. `src/export/output.ts`
6. `src/studio/pipeline.ts`
7. `src/studio/page.ts`

Preserve unrelated user changes in the working tree. Diagnose read-only when
the user asks only for an explanation; implement only when a fix is requested.
