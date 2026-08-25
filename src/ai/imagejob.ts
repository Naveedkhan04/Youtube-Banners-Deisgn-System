/**
 * Image-job dispatcher.
 *
 * There is exactly one image path: the logged-in Codex CLI driving its
 * built-in image tool against GPT Image 2. No HTTP image API, no API key, and
 * no externally supplied raster.
 */

import { runCodex } from './fullbanner.js';

export type ImageBackendName = 'none' | 'headless';

export interface ImageJobRequest {
  backend: ImageBackendName;
  prompt: string;
  imagePaths: string[];
  outputPath: string;
  /** Codex reasoning effort for this job. */
  effort?: 'low' | 'medium' | 'high';
  /** Codex orchestration model; never an image-model id. */
  agentModel?: string;
}

export interface ImageJobResult {
  ok: boolean;
  imageModel: 'gpt-image-2' | 'none';
  agentModel: string;
  error?: string;
}

export async function runImageJob(req: ImageJobRequest): Promise<ImageJobResult> {
  if (req.backend === 'none') {
    return { ok: false, imageModel: 'none', agentModel: 'none', error: 'ai.backend is none' };
  }

  const agentModel = req.agentModel ?? 'gpt-5.6-sol';
  const ok = await runCodex(
    req.prompt,
    req.imagePaths,
    agentModel,
    req.outputPath,
    req.effort ?? 'high'
  );
  return {
    ok,
    imageModel: 'gpt-image-2',
    agentModel,
    error: ok ? undefined : 'Codex GPT Image 2 job returned no raster',
  };
}
