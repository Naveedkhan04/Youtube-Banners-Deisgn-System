/**
 * Complete one-pass banner generation through headless Codex and GPT Image 2.
 *
 * GPT Image 2 paints every visible pixel in one raster: background, subjects,
 * products, design elements and Japanese typography. Local code only validates,
 * resizes and exports that finished raster. It never typesets or composites it.
 */

import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { resolveCodex } from './backend.js';
import { CANVAS, CONTENT_BOX, TEXT_SAFE } from '../core/canvas.js';
import type { Palette } from '../core/tokens.js';
import type { Banner } from '../config/schema.js';

const JOB_ROOT = path.resolve(process.cwd(), '.cache', 'full-raster');
const OUTPUT_FILE = 'banner.png';
const GUIDE_FILE = path.join(JOB_ROOT, '_youtube-text-safe-guide-v3.png');
const JOB_TIMEOUT_MS = 15 * 60_000;
// How long to keep a job alive after its newest raster lands, so the agent can
// still run its own inspect/correct round. Measured against real runs this is
// pure wall-clock: the tool had already written the file, and at 90s a layered
// banner (two jobs) spent three minutes doing nothing. 30s still covers a
// same-turn correction, and the job ends naturally when the agent finishes.
const IMAGE_READY_GRACE_MS = 30_000;
const SOURCE_WIDTH = 3840;
const SOURCE_HEIGHT = 2160;
// The no-API built-in image tool currently returns a fixed ~1672x941 raster
// for some landscape jobs even when the prompt requests 4K. Keep a genuine HD
// floor, then let the export path perform resolution-only normalization. This
// never permits a local text, template or compositing fallback.
const MIN_RECOVERABLE_WIDTH = 1600;
const MIN_RECOVERABLE_HEIGHT = 900;
const SOURCE_SCALE = SOURCE_WIDTH / CANVAS.width;
// image_gen accepts five inputs. One is permanently reserved for the safe guide.
const MAX_USER_REFERENCES = 4;

export interface FullBannerInput {
  banner: Banner;
  palette: Palette;
}

export interface FullBannerResult {
  image: Buffer;
  cached: boolean;
  imageModel: 'gpt-image-2';
  agentModel: string;
  sourceWidth: number;
  sourceHeight: number;
  warnings: string[];
}

function copyContract(content: Banner['content']): string[] {
  const lines: string[] = [];
  const add = (field: string, value?: string) => {
    if (value?.trim()) lines.push(`${field} = ${JSON.stringify(value.trim())}`);
  };
  add('eyebrow', content.eyebrow);
  add('headline', content.headline);
  add('subheadline', content.subheadline);
  add('cta', content.cta);
  add('role', content.role);
  add('secondaryChip', content.secondaryChip);
  content.meta?.forEach((value, index) => add(`meta[${index}]`, value));
  content.chips?.forEach((value, index) => add(`chip[${index}]`, value));
  content.stats?.forEach((item, index) => {
    add(`stat[${index}].value`, item.value);
    add(`stat[${index}].unit`, item.unit);
    add(`stat[${index}].caption`, item.caption);
  });
  content.timeline?.forEach((value, index) => add(`timeline[${index}]`, value));
  if (content.mission) {
    add('mission.main', content.mission.main);
    add('mission.highlight', content.mission.highlight);
    add('mission.sub', content.mission.sub);
  }
  return lines;
}

function sourceRect(rect: { x: number; y: number; width: number; height: number }) {
  return {
    x: Math.round(rect.x * SOURCE_SCALE),
    y: Math.round(rect.y * SOURCE_SCALE),
    width: Math.round(rect.width * SOURCE_SCALE),
    height: Math.round(rect.height * SOURCE_SCALE),
  };
}

/** Reference-only diagram. It is never composited into the finished banner. */
async function ensureSafeGuide(): Promise<string> {
  if (existsSync(GUIDE_FILE)) return GUIDE_FILE;
  await mkdir(JOB_ROOT, { recursive: true });
  const safe = sourceRect(TEXT_SAFE);
  const content = sourceRect(CONTENT_BOX);
  const inner = {
    x: content.x,
    y: Math.round(SOURCE_HEIGHT * 0.42),
    width: content.width,
    height: Math.round(SOURCE_HEIGHT * 0.16),
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SOURCE_WIDTH}" height="${SOURCE_HEIGHT}" viewBox="0 0 ${SOURCE_WIDTH} ${SOURCE_HEIGHT}">
    <rect width="${SOURCE_WIDTH}" height="${SOURCE_HEIGHT}" fill="#7A101D"/>
    <rect x="${safe.x}" y="${safe.y}" width="${safe.width}" height="${safe.height}" rx="28" fill="#B8FF3D"/>
    <rect x="${inner.x}" y="${inner.y}" width="${inner.width}" height="${inner.height}" rx="20" fill="#F7FFE8" stroke="#102D18" stroke-width="18"/>
    <text x="${SOURCE_WIDTH / 2}" y="250" text-anchor="middle" fill="#FFF" font-family="Arial" font-size="116" font-weight="700">REFERENCE MASK — DO NOT COPY</text>
    <text x="${SOURCE_WIDTH / 2}" y="${SOURCE_HEIGHT / 2 - 28}" text-anchor="middle" fill="#102D18" font-family="Arial" font-size="102" font-weight="800">ALL BANNER TEXT MUST FIT</text>
    <text x="${SOURCE_WIDTH / 2}" y="${SOURCE_HEIGHT / 2 + 104}" text-anchor="middle" fill="#102D18" font-family="Arial" font-size="102" font-weight="800">COMPLETELY INSIDE THIS BOX</text>
    <text x="${SOURCE_WIDTH / 2}" y="${SOURCE_HEIGHT - 190}" text-anchor="middle" fill="#FFF" font-family="Arial" font-size="92" font-weight="700">OUTSIDE = ARTWORK ONLY</text>
  </svg>`;
  await sharp(Buffer.from(svg)).png().toFile(GUIDE_FILE);
  return GUIDE_FILE;
}

function assetBrief(banner: Banner): string[] {
  const references = banner.assets.slice(0, MAX_USER_REFERENCES);
  return [
    'Image 1 is a layout constraint diagram only. Never reproduce its colours, labels, border, measurements or flat shapes in the artwork.',
    'Use only its inner pale rectangle as the mandatory boundary for every displayed character. The rest of the final image must be a natural premium design.',
    ...(references.length === 0
      ? ['No user reference images are attached.']
      : ['User references follow the layout diagram:']),
    ...references.map((asset, index) => {
      const rule =
        asset.role === 'person'
          ? 'Preserve identity, face, skin tone and recognisable features.'
          : asset.role === 'logo'
            ? 'Preserve the logo form and spelling exactly.'
            : asset.role === 'background'
              ? 'Use it as a visual reference and integrate its design language.'
              : 'Preserve the product/object identity, silhouette and key details.';
      return `Image ${index + 2}: role=${asset.role}. ${rule}`;
    }),
  ];
}

function qualityDirection(quality: Banner['ai']['quality']): string {
  if (quality === 'low') return 'Use polished draft quality.';
  if (quality === 'medium') return 'Use premium production quality.';
  return 'Use the highest final-delivery quality: 4K detail, crisp glyph edges, refined materials, natural texture, controlled light, deep tonal separation and no compression, pixelation, blur, cheap glow, generic stock styling or template look.';
}

function generationPrompt(input: FullBannerInput, outputPath: string): string {
  const { banner, palette } = input;
  const copy = copyContract(banner.content);
  const safe = sourceRect(TEXT_SAFE);
  const content = sourceRect(CONTENT_BOX);

  return [
    'Use the $imagegen skill and its built-in image_gen tool.',
    'Generate ONE COMPLETE FINAL YouTube banner in a SINGLE GPT Image 2 raster generation.',
    'GPT Image 2 itself must paint every visible pixel together: background, environment, lighting, product/person imagery, illustrations, graphic design elements, logos requested by the user, layout and all Japanese text.',
    'Do not generate separate artwork and typography layers. Do not composite layers. Do not use HTML, CSS, SVG, canvas, local fonts, local templates, an API, API key, SDK or curl.',
    'Do not run Codex with gpt-2.0 or gpt-image-2 as the agent model. You are the orchestration agent; invoke the built-in image tool.',
    '',
    'Use case: ads-marketing',
    'Asset type: premium finished YouTube channel banner',
    'Output: landscape, opaque PNG, at the LARGEST size the built-in image tool can natively produce.',
    'RESOLUTION HANDLING — this materially affects the delivered quality:',
    'Save the image tool\'s own output byte-for-byte. Do NOT upscale, resize, crop, pad, re-encode or "improve" it with python, PIL, numpy, sharp, ffmpeg or any other local tool.',
    'Every local resample you add is a permanent loss of detail: the runtime performs exactly ONE high-quality resize from your native raster to the delivery canvas, and a raster you have already stretched arrives softer and cannot be recovered.',
    qualityDirection(banner.ai.quality),
    '',
    'PRIMARY ART DIRECTION:',
    banner.ai.prompt?.trim() || 'Create an original, premium Japanese campaign visual with a single confident idea, disciplined composition, sophisticated lighting and generous negative space.',
    '',
    ...assetBrief(banner),
    '',
    'PALETTE ANCHORS:',
    `Base ${palette.base}; surface ${palette.surface}; accent ${palette.accent}; secondary accent ${palette.accentAlt}; primary text ${palette.ink}; secondary text ${palette.inkMuted}.`,
    'Treat these as art-direction anchors, not a request for a flat gradient.',
    '',
    'ABSOLUTE YOUTUBE TEXT-SAFE RULE:',
    `Full source is ${SOURCE_WIDTH}x${SOURCE_HEIGHT}. YouTube text-safe area is x=${safe.x}, y=${safe.y}, width=${safe.width}, height=${safe.height}.`,
    `The padded text box is x=${content.x}, y=${content.y}, width=${content.width}, height=${content.height}.`,
    'Every displayed glyph, punctuation mark, number, CTA, label, logo wordmark and its shadow/glow must be completely inside the inner pale rectangle in Image 1.',
    'Keep the whole text lockup between 22% and 78% of canvas width and between 42% and 58% of canvas height.',
    'The longest line must be no wider than 48% of the full canvas. Reduce type size or use a natural Japanese line break when necessary.',
    'The CTA bottom edge must stay above 56% of canvas height. Leave clear empty breathing room below it.',
    'No text of any kind may appear outside this region. Outside it, paint visual atmosphere and non-text design only.',
    'The center mobile crop must read as a complete standalone banner, not a fragment of the TV composition.',
    '',
    'BALANCE INSIDE THE SAFE BOX:',
    'Give the lockup even optical margins — the space above the first line and below the last should match, and the left inset should match the right inset of whatever balances it.',
    'Use one consistent vertical rhythm between blocks instead of arbitrary gaps, align every element to a small number of shared edges, and let the subject and the type share the width in a deliberate ratio rather than colliding or drifting apart.',
    'Fill the safe box confidently: it should look composed to that width, not like a small lockup floating in it, and not crammed against its edges.',
    '',
    'THE FULL CANVAS MUST NOT BE EMPTY:',
    'A TV shows the entire image, so the area around the safe box is part of the design, not padding. Dead black space, an empty gradient or a plain vignette reads as an unfinished banner.',
    'Continue the same world outward at full bleed: extend the environment, structures, terrain or set; carry the lighting, atmosphere, particles, depth haze and reflections; add supporting graphic elements from the same design language (fine linework, data motifs, geometric accents, texture) sized for a large screen.',
    'Keep that outer material lower in contrast and detail than the safe box so it supports the focal idea instead of competing with it, and make sure nothing there is essential — it is all croppable.',
    '',
    'JAPANESE COPY AND TYPOGRAPHY:',
    'Use premium native Japanese advertising typography with correct Japanese glyph forms, kana/kanji balance, punctuation, spacing and natural line breaks.',
    'No simplified-Chinese substitutions, pseudo-Japanese, mojibake, invented characters, tiny micro-copy or accidental decorative letters.',
    copy.length
      ? 'Render each supplied string exactly, character for character. Do not translate, paraphrase, correct, omit, duplicate or invent text:'
      : 'No fixed copy was supplied. Write one concise, natural Japanese eyebrow, headline, support line and CTA based on the brief.',
    ...(copy.length ? copy.map((line) => `- ${line}`) : []),
    'ASCII quotation marks, field names, equals signs and bullets above are contract syntax only and must never appear in the banner.',
    '',
    'PREMIUM ART-DIRECTION FLOOR:',
    'Create a coherent senior-art-directed campaign image, not a collage, flat template, stock thumbnail, generic neon wallpaper or UI mockup.',
    'Use intentional hierarchy, real depth, sophisticated material response, controlled highlights, detailed focal imagery and restrained effects.',
    'No watermark, signature, mockup frame, browser chrome, lorem ipsum, random symbols or unrequested text.',
    '',
    'MANDATORY SELF-QA:',
    'Generate the banner, then inspect the actual full-resolution image with view_image.',
    'Compare every visible character with the exact copy contract and inspect the real center phone crop.',
    'The built-in tool caps its landscape output well below the delivery canvas, so the phone crop is enlarged from a fraction of your raster. Set the type larger and heavier than looks necessary at full size: thin hairlines, small captions and tight counters are exactly what break up when the centre band is enlarged.',
    `If any text is wrong, blurry, cheap-looking or even one pixel outside the inner safe box, or the outer canvas is empty, regenerate/edit the COMPLETE banner — not a separate text layer. Make up to ${Math.max(2, banner.ai.repair)} correction rounds and keep the best complete raster, saved exactly as the tool produced it.`,
    '',
    `Copy only the selected final complete PNG to this exact path: ${outputPath}`,
    'The file must exist before finishing. Do not modify any other project file.',
    'Final response: output only the saved absolute PNG path.',
  ].join('\n');
}

export function resolveAgentModel(): { model: string; warning?: string } {
  const configured = process.env.YBDS_HEADLESS_AGENT_MODEL?.trim();
  if (!configured) return { model: 'gpt-5.6-sol' };
  if (/^gpt-5(?:[.-]|$)/i.test(configured) && !/^gpt-image/i.test(configured)) {
    return { model: configured };
  }
  return {
    model: 'gpt-5.6-sol',
    warning: `ignored invalid Codex agent model "${configured}"; GPT Image 2 is invoked through the built-in image tool`,
  };
}

export async function runCodex(
  prompt: string,
  imagePaths: string[],
  agentModel: string,
  outputPath: string,
  /* Reasoning effort is per job, not global. Dropping the whole pipeline to
     "medium" for speed cost visible design quality on the typography layer —
     inverted hierarchy and a chrome/emboss treatment — because that job is the
     one making real typographic judgements. Artwork jobs mostly drive the tool
     and do fine at medium. */
  effort: 'low' | 'medium' | 'high' = 'high'
): Promise<boolean> {
  const codex = resolveCodex();
  if (!codex) return false;
  const generatedRoot = path.join(
    process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex'),
    'generated_images'
  );
  const scanGenerated = async () => {
    if (!existsSync(generatedRoot)) return [] as { file: string; mtimeMs: number }[];
    const found: { file: string; mtimeMs: number }[] = [];
    for (const session of await readdir(generatedRoot, { withFileTypes: true }).catch(() => [])) {
      if (!session.isDirectory()) continue;
      const dir = path.join(generatedRoot, session.name);
      for (const file of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (!file.isFile() || !/\.(?:png|jpe?g|webp)$/i.test(file.name)) continue;
        const absolute = path.join(dir, file.name);
        const info = await stat(absolute).catch(() => null);
        if (info?.size) found.push({ file: absolute, mtimeMs: info.mtimeMs });
      }
    }
    return found;
  };
  const known = new Set((await scanGenerated()).map((item) => item.file));
  const args = [
    ...codex.prefix,
    'exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', '--cd', process.cwd(),
    '--ephemeral', '--json',
    ...imagePaths.flatMap((imagePath) => ['--image', imagePath]),
    '-m', agentModel, '-c', `model_reasoning_effort="${effort}"`, '--', prompt,
  ];

  return await new Promise<boolean>((resolve) => {
    const child = spawn(codex.executable, args, {
      cwd: process.cwd(), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    let stdout = '';
    let threadId = '';
    let latest: { file: string; mtimeMs: number } | null = null;
    let latestAt = 0;
    let settled = false;
    let timedOut = false;
    let stoppedAfterImage = false;

    const stopTree = () => {
      if (process.platform === 'win32' && child.pid) {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true, stdio: 'ignore',
        });
        killer.once('error', () => child.kill());
      } else child.kill('SIGKILL');
    };
    const timer = setTimeout(() => { timedOut = true; stopTree(); }, JOB_TIMEOUT_MS);
    let scanning = false;
    const monitor = setInterval(async () => {
      if (scanning) return;
      scanning = true;
      try {
        const fresh = (await scanGenerated())
          .filter((item) => !known.has(item.file))
          .filter((item) => !threadId || item.file.includes(threadId))
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        if (fresh[0] && fresh[0].file !== latest?.file) {
          latest = fresh[0];
          latestAt = Date.now();
        }
        if (latest && !stoppedAfterImage && Date.now() - latestAt >= IMAGE_READY_GRACE_MS) {
          stoppedAfterImage = true;
          stopTree();
        }
      } finally { scanning = false; }
    }, 2_000);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += String(chunk);
      const lines = stdout.split(/\r?\n/);
      stdout = lines.pop() ?? '';
      for (const line of lines) {
        try {
          const event = JSON.parse(line) as Record<string, any>;
          const id = event.thread_id ?? event.threadId ?? event.session_id ?? event.thread?.id;
          if (typeof id === 'string') threadId = id;
        } catch { /* JSONL can contain diagnostics. */ }
      }
    });
    child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + String(chunk)).slice(-5000); });
    child.once('error', () => {
      clearTimeout(timer); clearInterval(monitor);
      if (!settled) { settled = true; resolve(false); }
    });
    child.once('close', async (code) => {
      clearTimeout(timer); clearInterval(monitor);
      if (settled) return;
      settled = true;
      if (!existsSync(outputPath) && latest?.file) {
        await copyFile(latest.file, outputPath).catch(() => undefined);
      }
      if (timedOut && !existsSync(outputPath)) {
        console.warn(`  ai: GPT Image 2 job exceeded ${Math.round(JOB_TIMEOUT_MS / 60_000)} minutes.`);
        resolve(false);
        return;
      }
      if (code !== 0 && stderr.trim() && !existsSync(outputPath)) {
        console.warn(`  ai: GPT Image 2 job exited ${code} — ${stderr.trim().slice(-800)}`);
      }
      resolve(existsSync(outputPath));
    });
  });
}

async function jobKey(input: FullBannerInput): Promise<string> {
  const hash = createHash('sha256')
    .update('single-complete-gpt-image-2-v1-super-hd-safe')
    .update('\0').update(JSON.stringify(input.banner.content))
    .update('\0').update(input.banner.ai.prompt ?? '')
    .update('\0').update(JSON.stringify(input.palette))
    .update('\0').update(input.banner.ai.quality)
    .update('\0').update(String(input.banner.ai.repair));
  for (const asset of input.banner.assets.slice(0, MAX_USER_REFERENCES)) {
    hash.update('\0').update(asset.role).update('\0').update(asset.path);
    try { hash.update(await readFile(asset.path)); } catch { /* validation below */ }
  }
  return hash.digest('hex').slice(0, 32);
}

export async function generateFullBanner(
  input: FullBannerInput
): Promise<FullBannerResult> {
  const missing = input.banner.assets.map((asset) => asset.path).filter((file) => !existsSync(file));
  if (missing.length) throw new Error(`Missing reference image(s): ${missing.join(', ')}`);
  if (input.banner.assets.length > MAX_USER_REFERENCES) {
    throw new Error(`Full mode supports up to ${MAX_USER_REFERENCES} reference images because one GPT Image 2 input is reserved for the mandatory YouTube text-safe guide.`);
  }

  await mkdir(JOB_ROOT, { recursive: true });
  const cache = input.banner.ai.cache;
  const dir = cache
    ? path.join(JOB_ROOT, await jobKey(input))
    : path.join(JOB_ROOT, `job-${randomUUID()}`);
  const outputPath = path.join(dir, OUTPUT_FILE);
  const agent = resolveAgentModel();
  const warnings: string[] = agent.warning ? [`ai(full): ${agent.warning}.`] : [];
  const cached = cache && existsSync(outputPath);

  try {
    if (!cached) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await mkdir(dir, { recursive: true });
      const guide = await ensureSafeGuide();
      const references = input.banner.assets.map((asset) => asset.path);
      const ok = await runCodex(
        generationPrompt(input, outputPath),
        [guide, ...references],
        agent.model,
        outputPath
      );
      if (!ok || !existsSync(outputPath)) {
        throw new Error(
          'GPT Image 2 did not produce a saved complete banner raster. ' +
            'The headless image job failed or returned no image; no local design fallback was used.'
        );
      }
    }

    const image = await readFile(outputPath);
    const meta = await sharp(image).metadata();
    if (!meta.width || !meta.height) {
      throw new Error('GPT Image 2 returned an unreadable image with no valid pixel dimensions.');
    }
    if (meta.width < MIN_RECOVERABLE_WIDTH || meta.height < MIN_RECOVERABLE_HEIGHT) {
      if (cache) await rm(outputPath, { force: true }).catch(() => undefined);
      throw new Error(
        `GPT Image 2 returned only ${meta.width}x${meta.height}; the minimum recoverable complete raster is ` +
          `${MIN_RECOVERABLE_WIDTH}x${MIN_RECOVERABLE_HEIGHT}. No local text, template or design fallback was used.`
      );
    }
    if (meta.width < CANVAS.width || meta.height < CANVAS.height) {
      warnings.push(
        `ai(full): GPT Image 2 returned ${meta.width}x${meta.height}; the complete single raster will be ` +
          `normalized through a lossless ${SOURCE_WIDTH}x${SOURCE_HEIGHT} Lanczos3 intermediate before ` +
          `${CANVAS.width}x${CANVAS.height} delivery. No text or design layer is added.`
      );
    }
    if (cached) warnings.push('ai(full): reused the cached complete GPT Image 2 raster.');
    return {
      image,
      cached,
      imageModel: 'gpt-image-2',
      agentModel: agent.model,
      sourceWidth: meta.width,
      sourceHeight: meta.height,
      warnings,
    };
  } finally {
    if (!cache) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
