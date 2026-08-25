/**
 * Gemini text / vision LLM for Studio orchestration (YAML, analysis, QA).
 * Replaces Codex CLI when ChatGPT usage is exhausted.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_TEXT_MODEL = 'gemini-3.6-flash';
const TIMEOUT_MS = 5 * 60_000;

function resolveApiKey(): string | null {
  return (
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.GOOGLE_API_KEY?.trim() ||
    process.env.GOOGLE_AI_API_KEY?.trim() ||
    null
  );
}

export function resolveStudioLlmModel(): string {
  return process.env.YBDS_STUDIO_LLM_MODEL?.trim() || DEFAULT_TEXT_MODEL;
}

function mimeOf(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  return 'image/png';
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  inline_data?: { mime_type: string; data: string };
}

interface GeminiResponse {
  error?: { message?: string };
  candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
}

export async function geminiText(opts: {
  prompt: string;
  images?: string[];
  model?: string;
  timeoutMs?: number;
}): Promise<{ text: string; stderr?: string }> {
  const apiKey = resolveApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY (or GOOGLE_API_KEY) が未設定です。Studio のコピー生成・品質審査には Gemini が必要です。'
    );
  }

  const model = opts.model?.trim() || resolveStudioLlmModel();
  const parts: Array<Record<string, unknown>> = [{ text: opts.prompt }];
  for (const imagePath of opts.images ?? []) {
    const bytes = await readFile(imagePath);
    parts.push({
      inline_data: {
        mime_type: mimeOf(imagePath),
        data: bytes.toString('base64'),
      },
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? TIMEOUT_MS);
  try {
    const response = await fetch(
      `${API_ROOT}/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.4,
          },
        }),
        signal: controller.signal,
      }
    );
    const raw = await response.text();
    let payload: GeminiResponse;
    try {
      payload = JSON.parse(raw) as GeminiResponse;
    } catch {
      throw new Error(`Gemini が非JSON応答を返しました (${response.status}): ${raw.slice(0, 400)}`);
    }
    if (!response.ok || payload.error) {
      throw new Error(payload.error?.message || `Gemini HTTP ${response.status}`);
    }
    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    if (!text) throw new Error('Gemini から応答本文を取得できませんでした。');
    return { text, stderr: `gemini:${model}` };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Gemini の応答が制限時間を超えました（${Math.round((opts.timeoutMs ?? TIMEOUT_MS) / 1000)}秒）。`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
