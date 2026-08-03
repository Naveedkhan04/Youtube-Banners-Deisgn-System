/**
 * Downloads the curated font set into assets/fonts/<Family>/.
 *
 * Run once via `npm run fonts`. Kept out of postinstall on purpose: font CDNs
 * are the flakiest dependency here, and a failed download should never block
 * `npm install`.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FONT_REGISTRY, type FontFamilySpec } from '../core/fonts.js';

const OUT_ROOT = path.resolve(process.cwd(), 'assets', 'fonts');

/** Pretend to be a modern browser so CDNs serve woff2 rather than ttf. */
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/120.0 Safari/537.36';

function cssUrlFor(spec: FontFamilySpec): string {
  if (spec.source === 'fontshare') {
    const weights = spec.weights.join(',');
    return `https://api.fontshare.com/v2/css?f[]=${spec.slug}@${weights}`;
  }
  return `https://fonts.googleapis.com/css2?family=${spec.slug}&display=block`;
}

interface FaceRef {
  url: string;
  weight: number;
  style: 'normal' | 'italic';
}

/**
 * Parse each `@font-face` block for its woff2 URL plus the declared weight and
 * style.
 *
 * Reading the block rather than the filename matters: Fontshare serves opaque
 * hashed filenames like `KFIAZD4RUM...woff2` that carry no weight information
 * at all, so a filename-based guess would collapse every weight to 400.
 */
function extractFaces(css: string): FaceRef[] {
  const faces: FaceRef[] = [];
  const blocks = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];

  for (const block of blocks) {
    // Prefer woff2, then woff, then ttf/otf — smallest first.
    let url: string | undefined;
    for (const ext of ['woff2', 'woff', 'ttf', 'otf']) {
      const m = block.match(
        new RegExp(`url\\(\\s*['"]?((?:https?:)?//[^'")]+\\.${ext})[^'")]*['"]?\\s*\\)`, 'i')
      );
      if (m?.[1]) {
        url = m[1];
        break;
      }
    }
    if (!url) continue;

    // Fontshare emits protocol-relative URLs (//cdn.fontshare.com/...).
    if (url.startsWith('//')) url = `https:${url}`;

    const weightMatch = block.match(/font-weight:\s*([0-9]+)/i);
    const styleMatch = block.match(/font-style:\s*(italic|normal)/i);

    faces.push({
      url,
      weight: weightMatch?.[1] ? parseInt(weightMatch[1], 10) : 400,
      style: styleMatch?.[1]?.toLowerCase() === 'italic' ? 'italic' : 'normal',
    });
  }
  return faces;
}

async function fetchFamily(spec: FontFamilySpec): Promise<number> {
  const cssUrl = cssUrlFor(spec);
  const res = await fetch(cssUrl, { headers: { 'User-Agent': UA } });
  if (!res.ok) {
    throw new Error(`stylesheet ${res.status} ${res.statusText}`);
  }
  const css = await res.text();
  const faces = extractFaces(css);
  if (faces.length === 0) throw new Error('no font files referenced in CSS');

  const dir = path.join(OUT_ROOT, spec.family);
  await mkdir(dir, { recursive: true });

  const slug = spec.family.replace(/\s+/g, '');
  const seen = new Set<string>();
  let saved = 0;

  for (const face of faces) {
    // Encode weight/style into the filename so fonts.ts can recover them.
    const ext = path.extname(new URL(face.url).pathname) || '.woff2';
    const name = `${slug}-${face.weight}${face.style === 'italic' ? 'italic' : ''}${ext}`;
    if (seen.has(name)) continue;
    seen.add(name);

    const fontRes = await fetch(face.url, { headers: { 'User-Agent': UA } });
    if (!fontRes.ok) continue;
    const buf = Buffer.from(await fontRes.arrayBuffer());
    if (buf.byteLength === 0) continue;

    await writeFile(path.join(dir, name), buf);
    saved++;
  }
  if (saved === 0) throw new Error('all font file downloads failed');
  return saved;
}

async function main(): Promise<void> {
  await mkdir(OUT_ROOT, { recursive: true });
  let ok = 0;
  const failures: string[] = [];

  for (const spec of FONT_REGISTRY) {
    process.stdout.write(`  ${spec.family.padEnd(22)} `);
    try {
      const n = await fetchFamily(spec);
      process.stdout.write(`ok (${n} files)\n`);
      ok++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      process.stdout.write(`FAILED — ${msg}\n`);
      failures.push(spec.family);
    }
  }

  console.log(`\n${ok}/${FONT_REGISTRY.length} families installed.`);
  if (failures.length > 0) {
    console.log(
      `Missing: ${failures.join(', ')}\n` +
        `Banners still render using the fallback stack, but premium typography ` +
        `is the point — retry, or drop .woff2 files into assets/fonts/<Family>/ manually.`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
