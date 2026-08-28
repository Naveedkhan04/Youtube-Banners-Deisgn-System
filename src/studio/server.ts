import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLocalEnv } from '../config/loadenv.js';
import { runPipeline, readStatus, type PipelineStatus } from './pipeline.js';
import { normalizePlatform, type PlatformId } from '../core/platforms.js';
import { resultPageHtml, studioPageHtml } from './page.js';

loadLocalEnv();

const HOST = '127.0.0.1';
const PORT = 8787;
const MAX_BODY_BYTES = 60 * 1024 * 1024;
const MAX_FILE_BYTES = 12 * 1024 * 1024;
// GPT Image 2 accepts five inputs; the fifth is reserved for the mandatory
// YouTube text-safe layout guide.
const MAX_FILES = 4;
const ID_PATTERN = /^[a-z0-9]+-[a-f0-9]{6}$/;
const ALLOWED_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const ALLOWED_KINDS = new Set(['person', 'reference', 'background']);
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(moduleDir, '..', '..');
const requestsRoot = path.join(repoRoot, 'studio-requests');

interface IncomingFile {
  name: string;
  kind: 'person' | 'reference' | 'background';
  dataBase64: string;
}

interface RequestBody {
  brief: string;
  content: string;
  channel: string;
  platform: PlatformId;
  imageUrl?: string;
  files?: IncomingFile[];
}

class HttpError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

function sendJson(response: ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(body));
}

function sendHtml(response: ServerResponse, statusCode: number, body: string): void {
  response.writeHead(statusCode, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  response.end(body);
}

async function readBody(request: IncomingMessage): Promise<string> {
  const declared = Number(request.headers['content-length'] ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new HttpError(413, '送信内容が60MBを超えています。画像の数や大きさを減らしてください。');
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.byteLength;
    if (total > MAX_BODY_BYTES) throw new HttpError(413, '送信内容が60MBを超えています。画像の数や大きさを減らしてください。');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseRequest(raw: string): RequestBody {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'JSON形式が正しくありません。入力内容を確認してください。');
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, '依頼内容の形式が正しくありません。');
  const candidate = value as Record<string, unknown>;
  for (const key of ['brief', 'content', 'channel'] as const) {
    if (typeof candidate[key] !== 'string' || !candidate[key].trim()) throw new HttpError(400, 'バナーの要望、掲載内容、チャンネル名はすべて入力してください。');
  }
  // Absent means the default cover, not an error — an older client or a
  // scripted POST should still work.
  const platform =
    candidate.platform === undefined || candidate.platform === ''
      ? 'youtube'
      : typeof candidate.platform === 'string'
        ? normalizePlatform(candidate.platform)
        : null;
  if (!platform) throw new HttpError(400, '掲載先の媒体が正しく選択されていません。');
  if (candidate.imageUrl !== undefined && typeof candidate.imageUrl !== 'string') throw new HttpError(400, '画像URLの形式が正しくありません。');
  if (candidate.files !== undefined && !Array.isArray(candidate.files)) throw new HttpError(400, '画像データの形式が正しくありません。');
  const files = (candidate.files ?? []) as unknown[];
  const hasImageUrl = typeof candidate.imageUrl === 'string' && candidate.imageUrl.trim().length > 0;
  if (files.length + (hasImageUrl ? 1 : 0) > MAX_FILES) {
    throw new HttpError(400, '画像URLを含め、参考画像は合計4点まで選択できます。');
  }
  for (const item of files) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new HttpError(400, '画像データの形式が正しくありません。');
    const file = item as Record<string, unknown>;
    if (typeof file.name !== 'string' || typeof file.kind !== 'string' || typeof file.dataBase64 !== 'string') throw new HttpError(400, '画像の名前、用途、データが不足しています。');
    const ext = path.extname(file.name).slice(1).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) throw new HttpError(400, `画像「${path.basename(file.name)}」の形式は使用できません。JPG、PNG、WEBPをご利用ください。`);
    if (!ALLOWED_KINDS.has(file.kind)) throw new HttpError(400, `画像「${path.basename(file.name)}」の用途が正しくありません。`);
  }
  return {
    brief: (candidate.brief as string).trim(),
    content: (candidate.content as string).trim(),
    channel: (candidate.channel as string).trim(),
    platform,
    imageUrl: typeof candidate.imageUrl === 'string' ? candidate.imageUrl.trim() : '',
    files: files as IncomingFile[],
  };
}

function decodeBase64(value: string, filename: string): Buffer {
  const body = value.includes(',') ? value.slice(value.indexOf(',') + 1) : value;
  const compact = body.replace(/\s/g, '');
  if (!compact || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact) || compact.length % 4 === 1) throw new HttpError(400, `画像「${filename}」のデータを読み込めません。`);
  const buffer = Buffer.from(compact, 'base64');
  if (buffer.byteLength > MAX_FILE_BYTES) throw new HttpError(413, `画像「${filename}」が12MBを超えています。`);
  if (buffer.byteLength === 0) throw new HttpError(400, `画像「${filename}」のデータが空です。`);
  return buffer;
}

async function createRequest(body: RequestBody): Promise<string> {
  const id = `${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  const directory = path.join(requestsRoot, id);
  const uploads = path.join(directory, 'uploads');
  await mkdir(uploads, { recursive: true });
  const storedFiles: Array<{ name: string; storedName: string; kind: IncomingFile['kind'] }> = [];
  const used = new Set<string>();
  for (const [index, file] of (body.files ?? []).entries()) {
    const original = path.basename(file.name);
    const ext = path.extname(original).slice(1).toLowerCase();
    const stem = path.basename(original, path.extname(original)).replace(/[^A-Za-z0-9._-]/g, '-').replace(/^-+|-+$/g, '') || `image-${index + 1}`;
    let storedName = `${stem}.${ext}`;
    let suffix = 2;
    while (used.has(storedName.toLowerCase())) storedName = `${stem}-${suffix++}.${ext}`;
    used.add(storedName.toLowerCase());
    await writeFile(path.join(uploads, storedName), decodeBase64(file.dataBase64, original));
    storedFiles.push({ name: original, storedName, kind: file.kind });
  }
  await writeFile(path.join(directory, 'request.json'), JSON.stringify({
    brief: body.brief, content: body.content, channel: body.channel,
    platform: body.platform,
    imageUrl: body.imageUrl || undefined, files: storedFiles,
  }, null, 2), 'utf8');
  return id;
}

function safeId(value: string): string {
  if (!ID_PATTERN.test(value)) throw new HttpError(404, '指定された依頼が見つかりません。');
  return value;
}

function contentType(file: string): string {
  switch (path.extname(file).toLowerCase()) {
    case '.jpg': case '.jpeg': return 'image/jpeg';
    case '.png': return 'image/png';
    case '.webp': return 'image/webp';
    case '.svg': return 'image/svg+xml';
    case '.json': return 'application/json; charset=utf-8';
    case '.yaml': case '.yml': return 'text/yaml; charset=utf-8';
    default: return 'application/octet-stream';
  }
}

async function serveFile(response: ServerResponse, id: string, requestedPath: string): Promise<void> {
  safeId(id);
  let decoded: string;
  try { decoded = decodeURIComponent(requestedPath); } catch { throw new HttpError(400, 'ファイルのパスが正しくありません。'); }
  const base = path.resolve(requestsRoot, id);
  const target = path.resolve(base, decoded.replace(/^[/\\]+/, ''));
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new HttpError(403, 'このファイルにはアクセスできません。');
  const info = await stat(target).catch(() => undefined);
  if (!info?.isFile()) throw new HttpError(404, '指定されたファイルが見つかりません。');
  const body = await readFile(target);
  response.writeHead(200, { 'content-type': contentType(target), 'content-length': body.byteLength, 'cache-control': 'no-store' });
  response.end(body);
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', `http://${HOST}:${PORT}`);
  if (request.method === 'GET' && url.pathname === '/') {
    sendHtml(response, 200, studioPageHtml());
    return;
  }
  if (request.method === 'POST' && url.pathname === '/api/request') {
    const type = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') throw new HttpError(415, 'JSON形式で送信してください。');
    const body = parseRequest(await readBody(request));
    const id = await createRequest(body);
    sendJson(response, 202, { id });
    void runPipeline(id);
    return;
  }
  const statusMatch = url.pathname.match(/^\/api\/status\/([^/]+)$/);
  if (request.method === 'GET' && statusMatch?.[1]) {
    const id = safeId(statusMatch[1]);
    try { sendJson(response, 200, await readStatus(id)); }
    catch { throw new HttpError(404, 'この依頼の進行状況はまだありません。'); }
    return;
  }
  const resultMatch = url.pathname.match(/^\/result\/([^/]+)$/);
  if (request.method === 'GET' && resultMatch?.[1]) {
    const id = safeId(resultMatch[1]);
    let status: PipelineStatus;
    try { status = await readStatus(id); }
    catch {
      /* status.json lands a moment after the request is accepted, so the first
         page load routinely arrives here. Start the bar rather than showing an
         empty one. */
      status = { stage: '受付', log: ['依頼を受け付け、制作の準備をしています。'], done: false, progress: 2, progressCap: 6, stageEtaSeconds: 15 };
    }
    sendHtml(response, 200, resultPageHtml(status, id));
    return;
  }
  const fileMatch = url.pathname.match(/^\/files\/([^/]+)\/(.+)$/);
  if (request.method === 'GET' && fileMatch?.[1] && fileMatch[2]) {
    await serveFile(response, fileMatch[1], fileMatch[2]);
    return;
  }
  throw new HttpError(404, 'ページが見つかりません。');
}

await mkdir(requestsRoot, { recursive: true });
const server = createServer((request, response) => {
  void handle(request, response).catch((error: unknown) => {
    if (response.headersSent) {
      response.end();
      return;
    }
    const statusCode = error instanceof HttpError ? error.statusCode : 500;
    const message = error instanceof HttpError ? error.message : 'サーバーで問題が発生しました。もう一度お試しください。';
    if ((request.url ?? '').startsWith('/api/')) sendJson(response, statusCode, { error: message });
    else sendHtml(response, statusCode, `<!doctype html><html lang="ja"><meta charset="utf-8"><title>エラー</title><body><main><h1>エラー</h1><p>${message}</p><p><a href="/">トップページへ戻る</a></p></main></body></html>`);
    if (!(error instanceof HttpError)) console.error('サーバーエラー:', error);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`バナースタジオを http://${HOST}:${PORT}/ で起動しました。`);
});
