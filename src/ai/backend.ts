/**
 * Headless GPT Image background generation.
 *
 * There is intentionally no HTTP/API backend in this project. A logged-in
 * Codex CLI is launched non-interactively and asked to use its built-in
 * `$imagegen` skill. That tool uses GPT Image 2 without requiring this app to
 * receive, store or forward an API key.
 *
 * The model paints scenery only. All words, logos and layout are rendered
 * locally by Chromium so typography remains deterministic and sharp.
 */

import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { JAPANESE_CASTING_RULE } from './casting.js';

export interface BackgroundRequest {
  /** Fully composed, layout-aware prompt from `ai/prompt.ts`. */
  prompt: string;
  /** Controls the production language supplied to the headless image tool. */
  quality?: 'low' | 'medium' | 'high' | 'auto';
}

export interface BackgroundBackend {
  name: string;
  generate(req: BackgroundRequest): Promise<Buffer | null>;
}

const CACHE_DIR = path.resolve(process.cwd(), '.cache', 'headless-images');

function cacheKey(req: BackgroundRequest, backend: string): string {
  return createHash('sha256')
    .update(backend)
    .update('\0')
    .update(req.prompt)
    .update('\0')
    .update(req.quality ?? 'high')
    .digest('hex')
    .slice(0, 32);
}

/**
 * Resolve the Codex CLI. On Windows, run the JavaScript entry point behind the
 * `.cmd` shim because Node's spawn(shell:false) cannot execute the shim.
 */
export function resolveCodex(): { executable: string; prefix: string[] } | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const names =
    process.platform === 'win32' ? ['codex.cmd', 'codex.bat', 'codex.exe'] : ['codex'];

  for (const dir of dirs) {
    for (const name of names) {
      const shim = path.join(dir, name);
      if (!existsSync(shim)) continue;
      if (name.endsWith('.exe') || process.platform !== 'win32') {
        return { executable: shim, prefix: [] };
      }
      const script = path.join(
        dir,
        'node_modules',
        '@openai',
        'codex',
        'bin',
        'codex.js'
      );
      if (existsSync(script)) return { executable: process.execPath, prefix: [script] };
    }
  }
  return null;
}

function qualityDirection(quality: BackgroundRequest['quality']): string {
  if (quality === 'low') return 'Produce a clean draft-quality plate.';
  if (quality === 'medium') return 'Produce a polished production-quality plate.';
  return (
    'Produce a final-delivery, high-detail plate with clean edges, natural texture, ' +
    'controlled highlights and no visible compression artifacts.'
  );
}

async function generateHeadless(req: BackgroundRequest): Promise<Buffer | null> {
  const codex = resolveCodex();
  if (!codex) {
    console.warn(
      '  ai: Codex CLI not found — using the deterministic CSS background instead.'
    );
    return null;
  }

  await mkdir(CACHE_DIR, { recursive: true });
  const jobDir = path.join(CACHE_DIR, `job-${randomUUID()}`);
  await mkdir(jobDir, { recursive: true });
  const outputPath = path.join(jobDir, 'plate.png');
  const lastMessage = path.join(jobDir, 'last-message.txt');
  const agentModel = process.env.YBDS_HEADLESS_AGENT_MODEL ?? 'gpt-5.6-sol';

  const prompt = [
    'Use the $imagegen skill and its built-in image_gen tool to create exactly one raster image.',
    'This is a headless production job. Do not use an API, API key, curl, SDK, SVG, HTML or a placeholder.',
    'Use GPT Image 2 through the built-in image-generation tool.',
    qualityDirection(req.quality),
    'Create a 16:9, 3840x2160 landscape background plate intended for a premium YouTube banner.',
    'The plate must contain NO text, letters, numbers, logos, watermarks, UI, borders or signatures.',
    'Do not design the typography. The application adds all copy later as crisp local type.',
    '',
    'ART DIRECTION:',
    req.prompt,
    '',
    ...JAPANESE_CASTING_RULE,
    '',
    `After generation, copy the final PNG into this exact project path: ${outputPath}`,
    'The file must exist at that exact path before you finish. Do not overwrite any other file.',
    'In the final response, output only the saved absolute PNG path.',
  ].join('\n');

  const args = [
    ...codex.prefix,
    'exec',
    '--skip-git-repo-check',
    '--sandbox',
    'workspace-write',
    '--cd',
    process.cwd(),
    '--ephemeral',
    /* Same reason as fullbanner.ts: the plate brief is self-contained, and the
       repository's AGENTS.md is a coding-agent contract, not a painting one. */
    '-c',
    'project_doc_max_bytes=0',
    '-m',
    agentModel,
    '-c',
    'model_reasoning_effort="high"',
    '--output-last-message',
    lastMessage,
    '--',
    /* `-` reads the prompt from stdin; see the stdin write below. */
    '-',
  ];

  try {
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(codex.executable, args, {
        cwd: process.cwd(),
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      /* Same reason as the full-mode runner: a Windows command line stops at
         32767 characters, and a prompt is the one argument here that grows
         without bound. Hand it over on stdin so it can never fail with
         ENAMETOOLONG. */
      child.stdin.on('error', () => {
        /* Child exited before the write drained; the exit code reports it. */
      });
      child.stdin.end(prompt, 'utf8');
      let stderr = '';
      const timer = setTimeout(() => child.kill(), 900_000);
      child.stdout.on('data', () => undefined);
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + String(chunk)).slice(-4000);
      });
      child.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once('close', (code) => {
        clearTimeout(timer);
        if (code !== 0 && stderr.trim()) {
          console.warn(`  ai: headless Codex exited ${code} — ${stderr.trim().slice(-600)}`);
        }
        resolve(code);
      });
    });

    if (exitCode !== 0 || !existsSync(outputPath)) {
      console.warn(
        '  ai: headless GPT Image 2 returned no saved plate — using the CSS background instead.'
      );
      return null;
    }

    const image = await readFile(outputPath);
    return image.byteLength > 0 ? image : null;
  } catch (error) {
    console.warn(
      `  ai: headless GPT Image 2 failed (${String(error)}) — using the CSS background instead.`
    );
    return null;
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

const noneBackend: BackgroundBackend = {
  name: 'none',
  async generate() {
    return null;
  },
};

const headlessBackend: BackgroundBackend = {
  name: 'headless',
  async generate(req) {
    const key = cacheKey(req, 'headless-gpt-image-2');
    const file = path.join(CACHE_DIR, `${key}.png`);
    if (existsSync(file)) {
      try {
        return await readFile(file);
      } catch {
        // Generate a fresh plate when a stale cache entry cannot be read.
      }
    }

    const image = await generateHeadless(req);
    if (image) {
      await mkdir(CACHE_DIR, { recursive: true });
      await writeFile(file, image);
    }
    return image;
  },
};

export function getBackend(
  name: 'none' | 'headless',
  cache = true
): BackgroundBackend {
  if (name === 'none') return noneBackend;
  if (cache) return headlessBackend;
  return { name: 'headless', generate: generateHeadless };
}
