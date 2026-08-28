/**
 * Offline verification of the multi-platform delivery path.
 *
 *   node scripts/verify-platforms.mjs
 *
 * Runs after `npm.cmd run build`. Spends no GPT Image 2 job and touches no
 * network: it feeds a synthetic 1672x941 raster — the size the built-in image
 * tool actually returns — through the same cover-fit resize `build.ts` uses,
 * then exercises the real export, crop, overlay and safe-probe code for every
 * platform.
 *
 * This is the cheap pre-flight for any change to geometry, crops or export.
 * It does not and cannot judge delivered artwork; that still needs one live
 * build per platform and an eye on `qa/*.mobile.jpg`.
 */

import sharp from 'sharp';
import path from 'node:path';
import { rm, mkdir } from 'node:fs/promises';
import { PLATFORMS, planGenerationFrame, resolvePlatform } from '../dist/core/platforms.js';
import {
  writeCrops,
  writeQaOverlay,
  exportBanner,
  checkSafeZone,
} from '../dist/export/output.js';
import { BannerSchema } from '../dist/config/schema.js';
import { loadConfig } from '../dist/config/load.js';
import { buildBanner } from '../dist/build.js';
import { copyBudget } from '../dist/core/copyfit.js';
import {
  deliverFullRasterCanvas,
  normalizeFullRasterTo4k,
} from '../dist/export/normalize.js';

const outRoot = path.resolve('.cache/verify-platforms');
await rm(outRoot, { recursive: true, force: true });
await mkdir(outRoot, { recursive: true });

let failures = 0;
const fail = (message) => {
  failures++;
  console.log(`  FAIL  ${message}`);
};

/* ---------------------------------------------------------------- */
/* 1. Delivery, crops, overlay and export for every platform         */
/* ---------------------------------------------------------------- */

// A numbered test pattern with a marked centre, so a wrong crop is obvious
// rather than merely plausible.
const SRC_W = 1672;
const SRC_H = 941;
const bands = Array.from(
  { length: 20 },
  (_, i) =>
    `<rect x="${(i * SRC_W) / 20}" y="0" width="${SRC_W / 20}" height="${SRC_H}" ` +
    `fill="hsl(${i * 18}, 70%, ${i % 2 ? 45 : 30}%)"/>`
).join('');
const source = await sharp(
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SRC_W}" height="${SRC_H}">${bands}
     <circle cx="${SRC_W / 2}" cy="${SRC_H / 2}" r="120" fill="#fff"/>
     <text x="${SRC_W / 2}" y="${SRC_H / 2 + 20}" text-anchor="middle" font-size="60"
       font-family="Arial" font-weight="bold">MID</text></svg>`
  )
)
  .png()
  .toBuffer();
const normalizedMaster = await normalizeFullRasterTo4k(source);
const normalizedMeta = await sharp(normalizedMaster).metadata();
if (normalizedMeta.width !== 3840 || normalizedMeta.height !== 2160) {
  fail(`4K master is ${normalizedMeta.width}x${normalizedMeta.height}`);
}

console.log('\nDelivery, crops, overlay, export');
for (const spec of Object.values(PLATFORMS)) {
  const plan = planGenerationFrame(spec);
  const budget = copyBudget(spec);
  const png = await deliverFullRasterCanvas(source, spec);

  const dir = path.join(outRoot, spec.id);
  const exported = await exportBanner(png, path.join(dir, `${spec.id}.jpg`), {
    format: 'jpg',
    quality: 98,
    maxBytes: spec.maxBytes,
    platform: spec,
  });
  const crops = await writeCrops(png, path.join(dir, 'qa'), spec.id, spec);
  await writeQaOverlay(png, path.join(dir, 'qa', `${spec.id}.guides.jpg`), spec);
  await checkSafeZone(png, spec);
  const meta = await sharp(png).metadata();

  console.log(
    `  ${spec.id.padEnd(9)} ${meta.width}x${meta.height}  ` +
      `${(exported.bytes / 1e6).toFixed(2)}MB q${exported.quality}  ` +
      `band=${plan.delivery.width}x${plan.delivery.height}  ` +
      `crops=[${Object.keys(spec.crops).join(', ')}]`
  );

  if (meta.width !== spec.canvas.width || meta.height !== spec.canvas.height) {
    fail(`${spec.id}: delivered ${meta.width}x${meta.height}`);
  }
  if (exported.bytes > spec.maxBytes) fail(`${spec.id}: over the byte cap`);
  if (crops.length !== Object.keys(spec.crops).length) {
    fail(`${spec.id}: wrote ${crops.length} crops`);
  }
  if (!spec.crops.mobile) fail(`${spec.id}: no mobile crop — Studio QA reads it by name`);
  if (budget.minTextPx !== Math.round(spec.textSafe.height / 9)) {
    fail(`${spec.id}: minimum type is not one ninth of the safe-box height`);
  }
  if (budget.supportLinesWithMaxHeadline < 3) {
    fail(`${spec.id}: copy budget promises fewer than eyebrow + support + CTA`);
  }
  // Every rectangle must be inside the canvas, or `extract` would have thrown
  // on a real banner instead of here.
  for (const [name, r] of Object.entries(spec.crops)) {
    if (
      r.x < 0 ||
      r.y < 0 ||
      r.x + r.width > spec.canvas.width ||
      r.y + r.height > spec.canvas.height
    ) {
      fail(`${spec.id}: crop ${name} escapes the canvas`);
    }
  }
  if (
    spec.contentBox.x < spec.textSafe.x ||
    spec.contentBox.y < spec.textSafe.y ||
    spec.contentBox.x + spec.contentBox.width > spec.textSafe.x + spec.textSafe.width ||
    spec.contentBox.y + spec.contentBox.height > spec.textSafe.y + spec.textSafe.height
  ) {
    fail(`${spec.id}: content box escapes the text-safe box`);
  }
}

/* ---------------------------------------------------------------- */
/* 2. Config contract                                                */
/* ---------------------------------------------------------------- */

console.log('\nConfig contract');
for (const [file, expected] of [
  ['facebook-cover/banner.yaml', 'facebook'],
  ['x-cover/banner.yaml', 'x'],
  ['whatsapp-business-cover/banner.yaml', 'whatsapp'],
  ['examples/gpt-full.yaml', 'youtube'],
]) {
  const { banners } = await loadConfig(file);
  for (const banner of banners) {
    const spec = resolvePlatform(banner.platform);
    console.log(
      `  ${file.padEnd(38)} platform=${banner.platform.padEnd(9)} ` +
        `${spec.canvas.width}x${spec.canvas.height} mode=${banner.ai.mode}`
    );
    if (banner.platform !== expected) fail(`${file}: expected ${expected}`);
  }
}

for (const [input, expected] of [
  ['twitter', 'x'],
  ['FB', 'facebook'],
  ['whatsapp-business', 'whatsapp'],
  ['yt', 'youtube'],
]) {
  const parsed = BannerSchema.safeParse({ platform: input });
  if (!parsed.success || parsed.data.platform !== expected) {
    fail(`alias ${input} did not resolve to ${expected}`);
  }
}
if (BannerSchema.safeParse({ platform: 'linkedin' }).success) {
  fail('an unknown platform was accepted');
}
if (BannerSchema.parse({}).platform !== 'youtube') {
  fail('the default platform is no longer youtube');
}
console.log('  aliases, rejection and the youtube default all hold');

/* ---------------------------------------------------------------- */
/* 3. Non-YouTube platforms are full-mode only                       */
/* ---------------------------------------------------------------- */

console.log('\nMode guard');
for (const [platform, mode, backend] of [
  ['x', 'layered', 'headless'],
  ['facebook', 'plate', 'headless'],
  ['whatsapp', 'full', 'none'],
]) {
  const banner = BannerSchema.parse({
    name: 'guard',
    platform,
    ai: { mode, backend },
  });
  try {
    await buildBanner(banner, path.join(outRoot, 'guard'));
    fail(`${platform}/${mode}/${backend} was allowed through`);
  } catch (err) {
    if (!/requires ai\.mode: full/.test(err.message)) throw err;
    console.log(`  ${platform}/${mode}/${backend} rejected`);
  }
}

/* ---------------------------------------------------------------- */
/* 4. Studio: picker UI and the stamped render contract              */
/* ---------------------------------------------------------------- */

console.log('\nStudio');
const { resultPageHtml, studioPageHtml } = await import('../dist/studio/page.js');
const { enforceAiContract, PLATFORM_JA } = await import('../dist/studio/pipeline.js');
const html = studioPageHtml();

for (const spec of Object.values(PLATFORMS)) {
  if (!PLATFORM_JA[spec.id]?.name) fail(`no Japanese label for ${spec.id}`);
  if (!html.includes(`value="${spec.id}"`)) fail(`the picker is missing ${spec.id}`);
  if (!html.includes(`${spec.canvas.width} × ${spec.canvas.height}`)) {
    fail(`the picker does not show ${spec.id}'s canvas`);
  }
}
if (!html.includes('value="youtube" checked')) fail('the picker does not default to youtube');
console.log(`  picker offers ${Object.keys(PLATFORMS).length} platforms, defaults to youtube`);

const resolutionErrorPage = resultPageHtml(
  {
    stage: 'レンダリング',
    log: [],
    done: false,
    error:
      'Image model returned 1254x1254, which delivers only a 1254x705 band for YouTube channel banner; the minimum is 1600x900.',
  },
  'offline-test'
);
if (!resolutionErrorPage.includes('文字数が原因ではありません')) {
  fail('resolution error page still gives generic copy-length advice');
}
if (resolutionErrorPage.includes('文字数を少し減らすと成功しやすくなります')) {
  fail('resolution error page incorrectly asks the user to shorten copy');
}

// The copy model writes `mode` and `platform`; Studio must overwrite both.
// Non-YouTube platforms have to land on `full`, or the build fails minutes in.
const hostile = 'name: t\nplatform: youtube\nai:\n  mode: plate\n  backend: none\n';
for (const spec of Object.values(PLATFORMS)) {
  const stamped = enforceAiContract(hostile, { files: [], platform: spec.id });
  const stampedFile = path.join(outRoot, `contract-${spec.id}.yaml`);
  await mkdir(path.dirname(stampedFile), { recursive: true });
  await import('node:fs/promises').then((fs) => fs.writeFile(stampedFile, stamped, 'utf8'));
  const { banners } = await loadConfig(stampedFile);
  const banner = banners[0];
  /* One complete raster on every platform now, YouTube included: text is
     painted inside the image, never generated separately and composited. */
  const wantMode = 'full';
  console.log(`  ${spec.id.padEnd(9)} stamped platform=${banner.platform} mode=${banner.ai.mode} backend=${banner.ai.backend}`);
  if (banner.platform !== spec.id) fail(`${spec.id}: the contract did not stamp the platform`);
  if (banner.ai.mode !== wantMode) fail(`${spec.id}: stamped mode ${banner.ai.mode}, wanted ${wantMode}`);
  if (banner.ai.backend !== 'headless') fail(`${spec.id}: stamped backend ${banner.ai.backend}`);
}

/* ---------------------------------------------------------------- */
/* 6. Phase 2 — archetype selection and the poster-in-content-box    */
/*    rule, on every platform, without spending a generation         */
/* ---------------------------------------------------------------- */

const {
  pickArchetype,
  POSTER_IN_SAFE_ZONE,
  HUMAN_DIRECTION,
  REFERENCE_MATCHING,
} = await import('../dist/ai/artdirection.js');
const { previewGenerationPrompt } = await import('../dist/ai/fullbanner.js');
const { PALETTES } = await import('../dist/core/tokens.js');

console.log('\nPhase 2 — archetype selection and poster-in-box ordering');
for (const spec of Object.values(PLATFORMS)) {
  const plain = BannerSchema.parse({
    platform: spec.id,
    content: { headline: 'ひらめきを、すぐ形に。' },
    ai: { prompt: 'Deep indigo night, one bold geometric idea, no clutter.' },
  });
  const membership = BannerSchema.parse({
    platform: spec.id,
    content: { headline: 'デザインだけじゃ、足りない。', cta: 'メンバーシップを見る' },
    ai: { prompt: 'noteメンバーシップへ誘導する広告。女性クリエイターが登場する。' },
  });
  const plainKey = pickArchetype(spec, plain).key;
  const membershipKey = pickArchetype(spec, membership).key;
  console.log(`  ${spec.id.padEnd(9)} plain=${plainKey}  membership=${membershipKey}`);
  if (plainKey !== 'giant-type') fail(`${spec.id}: plain brief picked ${plainKey}, wanted giant-type`);
  if (membershipKey !== 'conversion') fail(`${spec.id}: membership brief picked ${membershipKey}, wanted conversion`);

  for (const [label, banner] of [['plain', plain], ['membership', membership]]) {
    const prompt = previewGenerationPrompt({ banner, palette: PALETTES.midnight });
    const posterAt = prompt.indexOf(POSTER_IN_SAFE_ZONE[0]);
    const artAt = prompt.indexOf('PRIMARY ART DIRECTION:');
    const geometryAt = prompt.indexOf('TEXT-SAFE RULE:');
    if (posterAt < 0) fail(`${spec.id}/${label}: the poster-in-box rule is missing from the brief`);
    if (artAt < 0 || geometryAt <= artAt) fail(`${spec.id}/${label}: the brief lost its art-direction / text-safe landmarks`);
    /* The whole design of Phase 2: art direction proposes, geometry disposes.
       The poster-in-box line must be the hand-off between them. */
    if (!(posterAt > artAt && posterAt < geometryAt)) {
      fail(`${spec.id}/${label}: the poster-in-box rule is not between the art direction and the geometry`);
    }
    const human = prompt.includes(HUMAN_DIRECTION[0]);
    if (label === 'plain' && human) fail(`${spec.id}: human direction emitted for a text-led brief`);
    if (label === 'membership' && !human) fail(`${spec.id}: human direction missing for a brief that names a person`);
    if (prompt.includes(REFERENCE_MATCHING[0])) {
      fail(`${spec.id}/${label}: reference matching emitted with no background asset`);
    }
  }

  /* `ai.composition: split` (Phase 1 draws a centred subject with a text
     column each side) must flip Phase 2's wording from "one side" to
     "two columns" — and `side` must stay exactly as it was. */
  const splitBanner = BannerSchema.parse({
    platform: spec.id,
    content: { headline: 'ひらめきを、すぐ形に。', cta: '毎週金曜更新' },
    ai: { composition: 'split', prompt: 'Deep indigo night, one bold geometric idea.' },
  });
  const splitPrompt = previewGenerationPrompt({ banner: splitBanner, palette: PALETTES.midnight });
  const sidePrompt = previewGenerationPrompt({ banner: plain, palette: PALETTES.midnight });
  if (!splitPrompt.includes('SPLIT COMPOSITION')) fail(`${spec.id}: composition=split did not emit the Phase 2 split block`);
  if (!/SHAPE DISCIPLINE[^\n]*subject at its centre/.test(splitPrompt)) fail(`${spec.id}: composition=split kept the side-based shape discipline`);
  if (sidePrompt.includes('SPLIT COMPOSITION')) fail(`${spec.id}: composition=side emitted the split block`);

  /* The other drawn layouts must each get their own Phase 2 wording, and
     none of them may leak into another's brief. */
  for (const [mode, marker, shapeRe] of [
    ['side-right', 'SIDE-RIGHT COMPOSITION', /SHAPE DISCIPLINE/],
    ['centre', 'CENTRE COMPOSITION', /SHAPE DISCIPLINE[^\n]*owns its full width/],
  ]) {
    const banner = BannerSchema.parse({
      platform: spec.id,
      content: { headline: 'ひらめきを、すぐ形に。', cta: '毎週金曜更新' },
      ai: { composition: mode, prompt: 'Deep indigo night, one bold geometric idea.' },
    });
    const prompt = previewGenerationPrompt({ banner, palette: PALETTES.midnight });
    if (!prompt.includes(marker)) fail(`${spec.id}: composition=${mode} did not emit its Phase 2 block`);
    if (!shapeRe.test(prompt)) fail(`${spec.id}: composition=${mode} has the wrong shape discipline`);
    if (prompt.includes('SPLIT COMPOSITION')) fail(`${spec.id}: composition=${mode} leaked the split block`);
  }
}

console.log(
  failures === 0
    ? `\nok — artifacts in ${outRoot}\n`
    : `\n${failures} check(s) FAILED\n`
);
process.exit(failures === 0 ? 0 : 1);
