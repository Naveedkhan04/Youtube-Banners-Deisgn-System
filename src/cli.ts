#!/usr/bin/env node
/**
 * ybds — YouTube Banner Design System CLI.
 */

import { writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Command } from 'commander';
import { loadLocalEnv } from './config/loadenv.js';
import { loadConfig } from './config/load.js';
import { buildBanner } from './build.js';
import { closeBrowser, fontStatus } from './core/render.js';
import { TEMPLATES } from './templates/index.js';
import { PALETTES } from './core/tokens.js';
import { FONT_REGISTRY } from './core/fonts.js';
import { CANVAS, TEXT_SAFE, SAFE_ZONES } from './core/canvas.js';
import {
  POSTER_ARCHETYPES,
  bandFamily,
  describeArchetypes,
} from './ai/artdirection.js';
import { PLATFORMS, planGenerationFrame, resolvePlatform } from './core/platforms.js';

loadLocalEnv();

const program = new Command();

program
  .name('ybds')
  .description('Premium YouTube banner design system')
  .version('0.1.0');

/* ------------------------------- build ------------------------------- */

program
  .command('build')
  .argument('<config>', 'path to a .yaml / .yml / .json banner config')
  .option('-o, --out <dir>', 'override the output directory')
  .option('--only <name>', 'build just one named banner from a batch config')
  .option('--qa', 'also write crop guides and per-surface crops')
  .option(
    '--allow-clipped',
    'report a clipped phone crop without failing the run — for callers like Studio that judge and regenerate themselves'
  )
  .description('Render banners from a config file')
  .action(async (configPath: string, opts) => {
    const started = Date.now();
    try {
      const { outDir, banners } = await loadConfig(configPath);
      const targetDir = opts.out ? path.resolve(opts.out) : outDir;

      const selected = opts.only
        ? banners.filter((b) => b.name === opts.only)
        : banners;

      if (selected.length === 0) {
        console.error(
          `No banner named "${opts.only}". Found: ${banners.map((b) => b.name).join(', ')}`
        );
        process.exitCode = 1;
        return;
      }

      const needsLocalFonts = selected.some(
        (banner) => banner.ai.backend === 'none' || banner.ai.mode === 'plate'
      );
      if (needsLocalFonts) {
        const { missing } = await fontStatus();
        if (missing.length > 0) {
          console.log(
            `\nfonts: ${missing.length} of ${FONT_REGISTRY.length} families missing ` +
              `(${missing.join(', ')})\n        run \`npm run fonts\` for the intended typography.\n`
          );
        }
      }

      const sizes = [
        ...new Set(
          selected.map((banner) => {
            const spec = resolvePlatform(banner.platform);
            return `${spec.label} ${spec.canvas.width}x${spec.canvas.height}`;
          })
        ),
      ];
      console.log(`Rendering ${selected.length} banner(s) — ${sizes.join(', ')}\n`);

      let failures = 0;
      for (const banner of selected) {
        if (opts.qa) {
          banner.qa.overlay = true;
          banner.qa.crops = true;
        }
        const how =
          banner.ai.backend !== 'none' && banner.ai.mode === 'full'
            ? 'GPT Image 2 single complete raster'
            : banner.template;
        process.stdout.write(`  ${banner.name} [${banner.platform}] (${how}) ... `);
        try {
          const result = await buildBanner(banner, targetDir);
          const mb = (result.export.bytes / 1e6).toFixed(2);
          process.stdout.write(
            `ok  ${mb} MB  q${result.export.quality}\n`
          );
          for (const w of result.warnings) console.log(`      warn: ${w}`);
          if (result.master4k) {
            console.log(`      4k master: ${path.relative(process.cwd(), result.master4k)}`);
          }
          if (!result.safeZone.ok) {
            /* The artefacts are already on disk so the failure can be looked
               at, but the exit code must say the banner is not deliverable —
               shipping a cover with its first character cut off, quietly, is
               the whole problem this gate exists to stop. */
            if (!opts.allowClipped) failures++;
            console.log(`      safe-zone: FAILED — ${result.safeZone.note}`);
          } else if (!result.safeZone.note.startsWith('nothing designed')) {
            console.log(`      safe-zone: ${result.safeZone.note}`);
          }
          if (result.qaOverlay) console.log(`      qa: ${path.relative(process.cwd(), result.qaOverlay)}`);
          if (result.crops) {
            console.log(`      qa: ${result.crops.length} surface crops written`);
          }
        } catch (err) {
          failures++;
          process.stdout.write('FAILED\n');
          console.error(`      ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      const secs = ((Date.now() - started) / 1000).toFixed(1);
      console.log(
        `\nDone in ${secs}s → ${path.relative(process.cwd(), targetDir) || '.'}`
      );
      if (failures > 0) process.exitCode = 1;
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    } finally {
      await closeBrowser();
    }
  });

/* -------------------------------- init ------------------------------- */

const STARTER = `# YouTube Banner Design System — starter config
# Render with:  npm run ybds -- build banner.yaml --qa
#
# Out of the box this runs in ai.mode: full — built-in GPT Image 2 creates one
# complete raster containing artwork, layout and typography. No API key and no
# local text layer. Set ai.mode: plate to use the local templates below.

name: my-channel-banner
platform: youtube          # youtube | facebook | x | whatsapp — see \`ybds platforms\`
                           # (non-YouTube platforms are ai.mode: full only)
template: spotlight        # spotlight | centered | split | showcase | editorial
palette: midnight          # midnight | ember | aurora | royal | mono | editorial

fonts:
  display: Clash Display
  body: Satoshi

content:
  eyebrow: NEW EPISODE EVERY FRIDAY
  headline: BUILD BETTER
  subheadline: Design systems, shipped weekly.
  cta: Subscribe
  meta:
    - youtube.com/@yourchannel

# Drop your uploads here. Background removal runs automatically for
# person / product / object roles.
assets: []
  # - path: ./uploads/host.jpg
  #   role: person
  # - path: ./uploads/logo.png
  #   role: logo

effects:
  - name: aurora
    intensity: 0.85
  - name: bloom
    intensity: 0.7
  - name: grain
    intensity: 0.5
  - name: vignette
    intensity: 0.6
  - name: grade
    intensity: 0.5

# AI. backend: none gives a fully local render.
ai:
  backend: headless        # headless = Codex CLI + GPT Image 2; none = local
  mode: full               # full = GPT Image 2 paints the complete banner
  quality: high
  cache: true
  repair: 2                # GPT Image 2 inspection/edit rounds for text or crop defects
  # prompt: Cinematic dark studio with volumetric haze

export:
  format: jpg
  quality: 98

qa:
  overlay: true
  crops: true
`;

program
  .command('init')
  .argument('[dir]', 'directory to scaffold into', '.')
  .description('Write a starter banner.yaml and uploads/ folder')
  .action(async (dir: string) => {
    const target = path.resolve(dir);
    const configPath = path.join(target, 'banner.yaml');
    if (existsSync(configPath)) {
      console.error(`Refusing to overwrite existing ${path.relative(process.cwd(), configPath)}`);
      process.exitCode = 1;
      return;
    }
    await mkdir(path.join(target, 'uploads'), { recursive: true });
    await writeFile(configPath, STARTER, 'utf8');
    console.log(
      `Created ${path.relative(process.cwd(), configPath) || 'banner.yaml'}\n` +
        `Put your images in uploads/, list them under \`assets:\`, then:\n` +
        `  npm run ybds -- build ${path.relative(process.cwd(), configPath) || 'banner.yaml'} --qa`
    );
  });

/* ------------------------------ listings ----------------------------- */

program
  .command('templates')
  .description('List available templates')
  .action(() => {
    console.log('\nTemplates:\n');
    for (const t of Object.values(TEMPLATES)) {
      console.log(`  ${t.name.padEnd(12)} ${t.description}`);
    }
    console.log();
  });

program
  .command('prompt')
  .argument('<config>', 'path to a .yaml / .yml / .json banner config')
  .option('--only <name>', 'print just one named banner from a batch config')
  .description('Print the exact GPT Image 2 brief without running a job')
  .action(async (configPath: string, opts) => {
    try {
      const { banners } = await loadConfig(configPath);
      const selected = opts.only
        ? banners.filter((b) => b.name === opts.only)
        : banners;
      const { previewGenerationPrompt } = await import('./ai/fullbanner.js');
      const { PALETTES: palettes } = await import('./core/tokens.js');
      for (const banner of selected) {
        const palette =
          typeof banner.palette === 'string'
            ? palettes[banner.palette]
            : banner.palette;
        if (!palette) {
          throw new Error(`Unknown palette "${String(banner.palette)}"`);
        }
        console.log(`\n===== ${banner.name} [${banner.platform}] =====\n`);
        console.log(previewGenerationPrompt({ banner, palette }));
      }
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  });

program
  .command('platforms')
  .description('List platform canvases, safe zones and QA crops')
  .action(() => {
    for (const spec of Object.values(PLATFORMS)) {
      const plan = planGenerationFrame(spec);
      console.log(`\n${spec.label}  (platform: ${spec.id})`);
      console.log(`  canvas      ${spec.canvas.width}x${spec.canvas.height}`);
      console.log(
        `  text safe   ${spec.textSafe.width}x${spec.textSafe.height} at (${spec.textSafe.x}, ${spec.textSafe.y})`
      );
      console.log(
        `  content     ${spec.contentBox.width}x${spec.contentBox.height} at (${spec.contentBox.x}, ${spec.contentBox.y})`
      );
      for (const [name, r] of Object.entries(spec.crops)) {
        console.log(
          `  crop ${name.padEnd(11)}${r.width}x${r.height} at (${r.x}, ${r.y})`
        );
      }
      for (const item of spec.keepClear) {
        console.log(
          `  ui ${item.name.padEnd(15)}${item.rect.width}x${item.rect.height} at (${item.rect.x}, ${item.rect.y})`
        );
      }
      console.log(`  max upload  ${(spec.maxBytes / 1e6).toFixed(0)} MB`);
      console.log(
        `  generation  ${plan.frame.width}x${plan.frame.height} frame, ` +
          `delivery band ${plan.delivery.width}x${plan.delivery.height} at (${plan.delivery.x}, ${plan.delivery.y})`
      );
      for (const note of spec.display) console.log(`  note        ${note}`);
    }
    console.log();
  });

program
  .command('posters')
  .description('List Phase 2 poster archetypes and which platforms can hold them')
  .action(() => {
    console.log('\nPoster archetypes (ai.poster; default `auto` picks one)');
    for (const line of describeArchetypes()) console.log(`  ${line}`);
    console.log('\nWhat each platform can hold');
    for (const spec of Object.values(PLATFORMS)) {
      const aspect = (spec.contentBox.width / spec.contentBox.height).toFixed(1);
      const family = bandFamily(spec);
      const usable = POSTER_ARCHETYPES.filter((a) => a.suits.includes(family))
        .map((a) => a.key)
        .join(', ');
      console.log(
        `  ${spec.id.padEnd(9)} content box ${aspect}:1  ${family.padEnd(5)}  ${usable}`
      );
    }
    console.log(
      '\n  `band` boxes are too short for stacked cover lines or vertical Japanese;'
    );
    console.log(
      '  naming an archetype they cannot hold still works, but the brief says so.\n'
    );
  });

program
  .command('palettes')
  .description('List available palettes')
  .action(() => {
    console.log('\nPalettes:\n');
    for (const [name, p] of Object.entries(PALETTES)) {
      console.log(
        `  ${name.padEnd(12)} base ${p.base}  accent ${p.accent}  alt ${p.accentAlt}`
      );
    }
    console.log();
  });

/* ------------------------------- doctor ------------------------------ */

program
  .command('doctor')
  .description('Check fonts, headless image generation and canvas geometry')
  .action(async () => {
    console.log('\nCanvas (YouTube — the local template canvas)');
    console.log(`  upload      ${CANVAS.width}x${CANVAS.height}`);
    console.log(
      `  text safe   ${TEXT_SAFE.width}x${TEXT_SAFE.height} at (${TEXT_SAFE.x}, ${TEXT_SAFE.y})`
    );
    console.log(
      `  tablet      ${SAFE_ZONES.tablet.width}x${SAFE_ZONES.tablet.height} at (${SAFE_ZONES.tablet.x}, ${SAFE_ZONES.tablet.y})`
    );

    console.log('\nPlatforms (run `ybds platforms` for the full geometry)');
    for (const spec of Object.values(PLATFORMS)) {
      console.log(
        `  ${spec.id.padEnd(9)} ${String(`${spec.canvas.width}x${spec.canvas.height}`).padEnd(12)}` +
          `safe ${spec.textSafe.width}x${spec.textSafe.height}` +
          `${spec.id === 'youtube' ? '' : '   (ai.mode: full only)'}`
      );
    }

    const { missing } = await fontStatus();
    console.log('\nFonts');
    for (const spec of FONT_REGISTRY) {
      const ok = !missing.includes(spec.family);
      console.log(`  ${ok ? 'ok     ' : 'MISSING'} ${spec.family}`);
    }
    if (missing.length > 0) console.log('  -> run `npm run fonts`');

    console.log('\nBackground removal');
    let cutout = 'none (assets used as-is)';
    try {
      await import('@imgly/background-removal-node');
      cutout = '@imgly/background-removal-node';
    } catch {
      try {
        const { execFile } = await import('node:child_process');
        const { promisify } = await import('node:util');
        await promisify(execFile)('rembg', ['--help'], { timeout: 10_000 });
        cutout = 'rembg CLI';
      } catch {
        /* leave as none */
      }
    }
    console.log(`  ${cutout}`);

    console.log('\nImage generation backends');
    {
      const { resolveCodex } = await import('./ai/backend.js');
      const codex = resolveCodex();
      console.log(
        `  default backend  headless (override with ai.backend: none for a local render)`
      );
      console.log(
        `  headless/codex   ${codex ? 'CLI found' : 'CLI not on PATH'} — gpt-image-2 via the Codex built-in image tool`
      );
      console.log(
        `  agent (codex)    ${process.env.YBDS_HEADLESS_AGENT_MODEL ?? 'gpt-5.6-sol'}`
      );
    }

    console.log('\nRenderer');
    try {
      const { chromium } = await import('playwright');
      const b = await chromium.launch();
      console.log(`  ok      chromium ${b.version()}`);
      await b.close();
    } catch (err) {
      console.log(`  FAILED  ${err instanceof Error ? err.message : String(err)}`);
      console.log('  -> run `npx playwright install chromium`');
    }
    console.log();
  });

program.parseAsync(process.argv).catch(async (err) => {
  console.error(err);
  await closeBrowser();
  process.exit(1);
});
