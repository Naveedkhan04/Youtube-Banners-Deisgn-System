import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { constants as fsConstants, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config/load.js';
import { resolveCodex } from '../ai/backend.js';
import { resolvePlatform, type PlatformId } from '../core/platforms.js';
import {
  checkContentFits,
  copyBudget,
  copyBudgetRuleJa,
  fitContentToBudget,
} from '../core/copyfit.js';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { storeGeneratedBanner } from "./upload-mcp.js";

export interface PipelineFiles {
  full: string;
  mobile: string;
  guides: string;
  /** Lossless 3840x2160 resolution master; full mode only. */
  master4k?: string;
}

export interface PipelineStatus {
  stage: string;
  log: string[];
  done: boolean;
  error?: string;
  verdict?: 'PASS' | 'FAIL';
  score?: number;
  files?: PipelineFiles;
  /** Which cover was requested; the result page labels its sizes from this. */
  platform?: PlatformId;
  /** The hosted copy of the finished banner. Null when it could not be stored. */
  storedUrl?: string | null;
  storedKey?: string | null;
  /**
   * How far along the job is, 0-100. This is the ONLY progress the result page
   * shows: stage names, the timestamped log and render warnings are engineering
   * detail that told a customer nothing. They stay in status.json.
   */
  progress?: number;
  /** Ceiling the page may creep toward while the current stage runs. */
  progressCap?: number;
  /** When the current stage began, so the page can animate between the two. */
  stageStartedAt?: string;
  /** Roughly how long the current stage takes. */
  stageEtaSeconds?: number;
}

interface StoredFile {
  name: string;
  storedName: string;
  kind: 'person' | 'reference' | 'background';
}

interface StudioRequest {
  brief: string;
  content: string;
  channel: string;
  imageUrl?: string;
  files: StoredFile[];
  /** Absent on requests created before the platform selector existed. */
  platform?: PlatformId;
}

/** The requested platform, defaulting to YouTube for older request folders. */
function requestPlatform(request: StudioRequest) {
  return resolvePlatform(request.platform ?? 'youtube');
}

/**
 * Japanese UI copy for each platform.
 *
 * Every NUMBER comes from `src/core/platforms.ts`; only the words live here,
 * because Studio is the one Japanese-facing surface in the repo. Keep it that
 * way — a size written into this table is a size that will drift.
 */
export const PLATFORM_JA: Record<
  PlatformId,
  { name: string; where: string; note: string; ui?: string }
> = {
  youtube: {
    name: 'YouTube バナー',
    where: 'チャンネルアート',
    note: 'テレビは全体、スマートフォンは中央の帯だけを表示します。',
  },
  facebook: {
    name: 'Facebook カバー写真',
    where: 'ページカバー',
    note: 'スマートフォンでは左右が切り取られ、左下にプロフィール写真が重なります。',
    ui: 'ページのプロフィール写真',
  },
  x: {
    name: 'X（旧Twitter）ヘッダー',
    where: 'プロフィールヘッダー',
    note: '最も横長です。上下が切られ、左下にアイコンが重なります。文字数は短く。',
    ui: 'プロフィールアイコン',
  },
  whatsapp: {
    name: 'WhatsApp Business カバー',
    where: 'ビジネスプロフィール',
    note: '下部中央にロゴが重なります。圧縮が強いため文字は太めにします。',
    ui: 'ビジネスロゴ',
  },
};

interface ReferenceAnalysis {
  mood: string;
  lightOrDark: 'light' | 'dark';
  colors: string[];
  motifs: string[];
}

interface QaResult {
  verdict: 'PASS' | 'FAIL';
  score: number;
  fixes: string[];
}

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(moduleDir, '..', '..');
const requestsRoot = path.join(repoRoot, 'studio-requests');

function requestDir(id: string): string {
  return path.join(requestsRoot, id);
}

function timestamp(): string {
  return new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(new Date());
}

async function atomicJson(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const payload = JSON.stringify(value, null, 2) + '\n';
  const temporary = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temporary, payload, 'utf8');
  /* Windows often returns EPERM when Defender/IDE still has status.json open
     during rename-replace. Retry, then fall back to a direct write so a status
     lock cannot kill the whole Studio job. */
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      await rm(file, { force: true }).catch(() => undefined);
      await rename(temporary, file);
      return;
    } catch (error) {
      const code =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code: unknown }).code)
          : '';
      if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
  await writeFile(file, payload, 'utf8');
  await rm(temporary, { force: true }).catch(() => undefined);
}

async function persist(id: string, status: PipelineStatus): Promise<void> {
  await atomicJson(path.join(requestDir(id), 'status.json'), status);
}

function addLog(status: PipelineStatus, message: string): void {
  status.log.push(`[${timestamp()}] ${message}`);
}

/**
 * Progress, expressed once.
 *
 * A stage owns a band rather than a point, because the two long stages
 * (rendering and judging) are minutes of silence and a bar frozen on one number
 * reads as a hung job. The page creeps from `floor` toward `cap` on the stage's
 * own clock and never reaches it, so the bar always moves and never lies.
 */
interface ProgressStep {
  floor: number;
  cap: number;
  etaSeconds: number;
}

const PROGRESS_STEPS: Record<string, ProgressStep> = {
  受付: { floor: 3, cap: 8, etaSeconds: 15 },
  参考画像分析: { floor: 10, cap: 18, etaSeconds: 90 },
  コピー生成: { floor: 20, cap: 33, etaSeconds: 150 },
  設定検証: { floor: 35, cap: 39, etaSeconds: 30 },
  レンダリング: { floor: 41, cap: 70, etaSeconds: 540 },
  品質テスト: { floor: 73, cap: 79, etaSeconds: 150 },
  完了: { floor: 100, cap: 100, etaSeconds: 1 },
};

/** Where the tail of the bar starts, i.e. what the fix rounds share. */
const FIX_ROUND_FLOOR = 80;
const FIX_ROUND_CEILING = 99;

/**
 * Fix rounds re-enter stages the bar has already passed. They are given the
 * unspent tail instead, so a correction never looks like the job restarted.
 */
function progressStep(stage: string, round: number): ProgressStep | undefined {
  const base = PROGRESS_STEPS[stage];
  if (!base || round <= 0) return base;
  if (stage !== 'レンダリング' && stage !== '品質テスト') return base;
  const span = (FIX_ROUND_CEILING - FIX_ROUND_FLOOR) / (MAX_FIX_ROUNDS * 2);
  const index = (round - 1) * 2 + (stage === '品質テスト' ? 1 : 0);
  const floor = FIX_ROUND_FLOOR + span * index;
  return {
    floor: Math.round(floor),
    cap: Math.round(floor + span),
    etaSeconds: base.etaSeconds,
  };
}

function applyProgress(status: PipelineStatus, stage: string, round: number): void {
  const step = progressStep(stage, round);
  if (!step) return;
  status.progress = Math.max(status.progress ?? 0, step.floor);
  status.progressCap = Math.max(status.progress, step.cap);
  status.stageStartedAt = new Date().toISOString();
  status.stageEtaSeconds = step.etaSeconds;
}

async function enterStage(
  id: string,
  status: PipelineStatus,
  stage: string,
  message: string,
  round = 0
): Promise<void> {
  status.stage = stage;
  applyProgress(status, stage, round);
  addLog(status, message);
  await persist(id, status);
}

export async function readStatus(id: string): Promise<PipelineStatus> {
  const raw = await readFile(path.join(requestDir(id), 'status.json'), 'utf8');
  return JSON.parse(raw) as PipelineStatus;
}

interface SpawnResult {
  stdout: string;
  stderr: string;
}

/* Child stderr can be noisy; keep a single trimmed line for the UI. */
function note(stderr: string | undefined): string {
  if (!stderr) return '';
  return stderr
    .replace(/Reading additional input from stdin\.\.\./g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

async function runChild(
  executable: string,
  args: string[],
  timeoutMs: number,
  env?: NodeJS.ProcessEnv
): Promise<SpawnResult> {
  const absoluteExecutable = path.resolve(executable);
  return await new Promise<SpawnResult>((resolve, reject) => {
    const child = spawn(absoluteExecutable, args, {
      cwd: repoRoot,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: env ?? process.env,
    });
    let stdout = '';
    let stderr = '';
    let expired = false;
    const stopTree = () => {
      if (process.platform === 'win32' && child.pid) {
        const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
        killer.once('error', () => child.kill());
      } else {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      expired = true;
      stopTree();
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (expired) {
        reject(new Error(`処理が制限時間（${Math.round(timeoutMs / 1000)}秒）を超えたため停止しました。${stderr ? `\n${stderr.slice(-2048)}` : ''}`));
        return;
      }
      if (code !== 0) {
        reject(new Error(`子プロセスが正常終了しませんでした（終了コード: ${code ?? '不明'}、シグナル: ${signal ?? 'なし'}）。${stderr ? `\n${stderr.slice(-2048)}` : ''}`));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

/**
 * Studio LLM: the logged-in Codex CLI, same dependency the image path already
 * requires. Deliberately not an HTTP API — Studio must not need a second
 * credential just to plan copy and judge quality.
 *
 * Read-only sandbox: this call reasons about text and images, it never writes.
 */
const STUDIO_TEXT_MODEL = process.env.YBDS_STUDIO_TEXT_MODEL?.trim() || 'gpt-5.6-sol';

async function studioLlm(opts: {
  prompt: string;
  images?: string[];
  timeoutMs?: number;
}): Promise<{ text: string; stderr?: string }> {
  const codex = resolveCodex();
  if (!codex) {
    throw new Error(
      'Codex CLI が見つかりません。Studio のコピー生成・品質審査には、ログイン済みの Codex CLI が必要です。'
    );
  }
  const temporary = path.join(
    requestsRoot,
    `.codex-last-${process.pid}-${randomBytes(6).toString('hex')}.txt`
  );
  const args = [
    ...codex.prefix,
    'exec',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '-m',
    STUDIO_TEXT_MODEL,
    '-c',
    'model_reasoning_effort="high"',
  ];
  for (const image of opts.images ?? []) args.push('-i', path.resolve(image));
  args.push('--output-last-message', path.resolve(temporary), '--', opts.prompt);

  await mkdir(requestsRoot, { recursive: true });
  try {
    const result = await runChild(codex.executable, args, opts.timeoutMs ?? 300_000);
    let text = '';
    try {
      text = (await readFile(temporary, 'utf8')).trim();
    } catch {
      /* Fall back to parsing stdout when the last-message file is missing. */
      const lines = result.stdout.split(/\r?\n/);
      let marker = -1;
      for (let index = 0; index < lines.length; index++) {
        if (/^codex\b/i.test(lines[index]?.trim() ?? '')) marker = index;
      }
      text = lines.slice(marker + 1).join('\n').trim();
    }
    if (!text) {
      throw new Error(
        'Codex から応答本文を取得できませんでした。利用上限に達している可能性があります。'
      );
    }
    return { text, stderr: result.stderr?.trim() ? result.stderr.trim().slice(-600) : undefined };
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

/**
 * The rendering contract is the Studio's decision, not the copywriter's.
 *
 * `sol` writes the YAML from a prompt, and a prompt is a suggestion: it emitted
 * `mode: full` even with `mode: layered` spelled out in the field reference,
 * which cost a request its safe-area guarantee. Every field that decides HOW
 * the banner is rendered is therefore stamped in code, after generation and
 * after every fix round. Only `content`, `palette` and `ai.prompt` are the
 * model's to choose.
 */
/**
 * One complete raster, on every platform.
 *
 * YouTube used to run `layered`: artwork and typography generated separately
 * and composited locally. Sharper type on the one canvas bigger than what the
 * image tool returns — but it is, literally, adding the text separately, which
 * the full-mode architecture forbids and the user ruled against. The cost is
 * stated rather than hidden: on YouTube the canvas is a ~1.5x enlargement of
 * the raster, and `build.ts` warns with the measured factor.
 */
const STUDIO_MODE = 'full';
/** Images come from the logged-in Codex CLI driving GPT Image 2. */
const STUDIO_BACKEND = 'headless';
const STUDIO_REPAIR = 1;
/* Two corrective regenerations after the first attempt, which is what
   AGENTS.md has always promised. The code allowed one, so a job one round from
   converging was reported as a failure. */
const MAX_FIX_ROUNDS = 2;

/**
 * Layered mode places the typographic lockup by arithmetic on YouTube's
 * 2560x1440 canvas, so it exists for YouTube only. Every other platform is
 * full-mode by construction — `build.ts` refuses anything else — and stamping
 * `layered` on a Facebook request would fail the build after the copy stage,
 * minutes in, for a reason the user could not act on.
 */
function studioMode(_platform: PlatformId): 'layered' | 'full' {
  return STUDIO_MODE;
}

/** Exported so `scripts/verify-platforms.mjs` can prove the stamping offline. */
export function enforceAiContract(
  yamlText: string,
  request?: StudioRequest,
  /** Filled with what the copy budget removed, so the caller can report it. */
  droppedOut?: string[]
): string {
  const document = (parseYaml(yamlText) ?? {}) as Record<string, unknown>;
  let droppedCopy: string[] = [];
  const spec = requestPlatform(request ?? ({} as StudioRequest));
  const ai = (document.ai ?? {}) as Record<string, unknown>;
  // The platform is the user's choice from the form, never the copywriter's.
  document.platform = spec.id;
  ai.backend = STUDIO_BACKEND;
  ai.mode = studioMode(spec.id);
  ai.quality = 'high';
  ai.cache = true;
  ai.repair = STUDIO_REPAIR;
  /* The poster archetype is picked in code from the platform's box shape and
     the finished copy (`pickArchetype`), never by the copy model — same reason
     mode and backend are stamped above. `auto` is the instruction to run that
     heuristic; a value the model invented would just be an unverified guess
     that could name a shape this platform cannot hold. */
  ai.poster = 'auto';
  document.ai = ai;
  /* Copy volume is a geometric fact, and a prompt is a suggestion — the same
     lesson as the mode/backend stamping above. In full mode the cover holds an
     eyebrow, the headline, a support line and a CTA; anything past that forces
     every line below the legibility floor and pushes the block into the
     reserved margin strips. Decorative blocks that do not fit are removed HERE,
     in the one window the contract allows: before `content` becomes verbatim.
     The message itself is never touched. */
  if (ai.mode === 'full' && document.content && typeof document.content === 'object') {
    const fitted = fitContentToBudget(
      document.content as Record<string, unknown>,
      copyBudget(spec)
    );
    document.content = fitted.content;
    droppedCopy = fitted.dropped;
  }
  /* The copy model invents phantom asset paths (e.g. bg_ai_stage.jpg) when no upload
     exists. Layered mode then fails before image generation. Only real uploads
     may appear in assets; everything else is dropped. */
  document.assets = (request?.files ?? [])
    .filter((file) => file.kind === 'person' || file.kind === 'background')
    .map((file) => {
      const asset: Record<string, unknown> = {
        path: `./uploads/${file.storedName}`,
        role: file.kind === 'person' ? 'person' : 'background',
        focalPoint: { x: 0.5, y: 0.5 },
      };
      if (file.kind === 'person' && !/cut/i.test(file.storedName)) {
        asset.cutout = true;
      }
      return asset;
    });
  if (droppedOut) droppedOut.push(...droppedCopy);
  return stringifyYaml(document);
}

function firstJsonBlock<T>(text: string): T {
  const matched = text.match(/\{[\s\S]*?\}/);
  if (!matched) throw new Error('JSON オブジェクトが見つかりません。');
  return JSON.parse(matched[0]) as T;
}

function fencedYaml(text: string): string {
  const matched = text.match(/```ya?ml\s*([\s\S]*?)```/i);
  if (!matched?.[1]?.trim()) throw new Error('指定された YAML コードブロックが見つかりません。');
  return matched[1].trim() + '\n';
}

function correctedYaml(text: string): string {
  const fenced = text.match(/```(?:ya?ml)?\s*([\s\S]*?)```/i);
  return (fenced?.[1] ?? text).trim() + '\n';
}

function assertStudioCopyFits(yamlText: string, request: StudioRequest): void {
  const document = (parseYaml(yamlText) ?? {}) as Record<string, unknown>;
  const content =
    document.content && typeof document.content === 'object'
      ? (document.content as Record<string, unknown>)
      : {};
  const violations = checkContentFits(content, copyBudget(requestPlatform(request)));
  if (violations.length === 0) return;
  throw new Error(
    `文字量が安全表示範囲を超えています: ${violations
      .map((item) => `${item.field} ${item.units}/${item.limit}文字`)
      .join('、')}。意味を保ったまま短くしてください。`
  );
}

function appendGenerationFix(
  yamlText: string,
  request: StudioRequest,
  heading: string,
  fixes: string[]
): string {
  const document = (parseYaml(yamlText) ?? {}) as Record<string, unknown>;
  const ai = (document.ai ?? {}) as Record<string, unknown>;
  const previousDirection = typeof ai.prompt === 'string' ? ai.prompt.trim() : '';
  ai.prompt = [previousDirection, heading, ...fixes.map((fix) => `- ${fix}`)]
    .filter((line) => line.length > 0)
    .join('\n');
  document.ai = ai;
  return enforceAiContract(stringifyYaml(document), request);
}

function yamlPrompt(request: StudioRequest, analysis: ReferenceAnalysis | undefined): string {
  const uploads = request.files.length > 0
    ? request.files.map((file) => `- 種別: ${file.kind}\n  パス: ./uploads/${file.storedName}`).join('\n')
    : '- なし';
  const spec = requestPlatform(request);
  const ja = PLATFORM_JA[spec.id];
  const mode = studioMode(spec.id);
  const keepClear = spec.keepClear
    .map(
      (item) =>
        `${ja.ui ?? item.name}（${item.rect.width}×${item.rect.height}px、位置 x=${item.rect.x}, y=${item.rect.y}）`
    )
    .join('、');
  return `あなたは日本の一流ブランドデザイナーです。以下の依頼から、${ja.name}を1案だけ設計してください。

【制作する媒体】
${ja.name}（${ja.where}）
納品サイズ: ${spec.canvas.width}×${spec.canvas.height}px
安全表示範囲: ${spec.textSafe.width}×${spec.textSafe.height}px（中央）
文字が入る枠: ${spec.contentBox.width}×${spec.contentBox.height}px
スマートフォン確認範囲: ${spec.crops.mobile.width}×${spec.crops.mobile.height}px
${keepClear ? `アプリのUIが上に重なる領域: ${keepClear}。この付近には重要な要素を置けません。` : 'アプリのUIがバナーに重なることはありません。'}
${ja.note}
文字が入る枠は媒体ごとに大きく異なります。上の枠に無理なく収まる分量まで、コピーを絞り込んでください。

【この媒体で使える文字量（幾何学的な上限。守らないと必ず不合格になります）】
${copyBudgetRuleJa(spec).map((line) => `・${line}`).join('\n')}
文字を小さくして詰め込むことは禁止です。スマートフォンで読めない文字は、無いのと同じです。
【短くするのは可、作り出すのは不可】
上限に収めるために利用者の文章を短くする・要点だけ残す・自然な日本語に整えることは許可されています。しかし、利用者が書いていない主張・スローガン・キャッチコピー・CTAを新しく作ってはいけません。content の各行は、必ず利用者の【掲載したい内容】または【チャンネル名 / ブランド名】に書かれている言葉から導いてください。収まらない項目は、作り替えるのではなく落としてください。

【デザインの方向性（広告っぽさ・AIっぽさを消すための指針）】
・見出しは一目で読み切れる話し言葉にしてください。長い漢語の複合名詞を並べた見出しは不合格です。
・見出しの中で強調する語は1つだけ選んでください。約束の中心になる語を選び、ブランド名は選ばないでください。
・改行は文節・助詞の切れ目（読点のあと、は／が／を／で のあと、述語の前）で行い、単語・複合名詞・数量表現の途中では絶対に折らないでください。
・「、」「。」は語り口をつくる要素です。利用者の文章にある約物は残し、新しく足さないでください。
・補足文は見出しを平易に言い換える一文、CTAは次の行動を表す短い動詞表現にしてください。見出しと同じ言い回しを繰り返さないでください。
・配色は主役の1色だけを効かせます。背景はほぼ無彩色か淡い一色にし、彩度の高い色を全面に敷かないでください。
・ai.prompt には次を避ける指示を必ず含めてください：レンズフレア、キラキラ、放射状の光、立体的なベベル、過剰な発光、意味のない英字の飾り、いかにも素材写真らしい構図。
・ai.prompt には、この広告の目的（認知／購入／登録／来店／ダウンロードのいずれか）、狙う感情を1つ、主役を1つ（見出し・人物・商品・オファーのいずれか）、避けたい雰囲気を必ず書いてください。主役以外の要素はすべて主役を支える脇役にし、カード・小物・モックアップ・バッジ・矢印を並べて迫力を出す「AI広告サンプル」的な密度は禁止です。
・人物を描く場合は、頬杖・見出しを指差す・タイピングの真似・腕組みの作り笑い・脈絡のないカメラ目線といった素材写真的ポーズを避け、視線と身体の向きと手をオファーや場面に結びつける指示を ai.prompt に入れてください。肌・髪・布の質感は自然に、ブランド色は衣装ではなく空気感として使わせてください。
・ポスターの要素（人物・見出し・補足・カード・CTA・ブランド表記・バッジ）はすべて「文字が入る枠」の内側で完結させ、枠の外は切り取られる背景（色面・光・質感・ぼけた環境）だけにする前提で設計してください。見出しを画面端で切る演出（見切れ文字）は禁止です。

【ユーザーの要望】
${request.brief}

【掲載したい内容】
${request.content}

【チャンネル名 / ブランド名】
${request.channel}

【参考画像の分析】
${analysis ? JSON.stringify(analysis) : 'なし'}

【アップロード一覧】
${uploads}

【出力契約】
出力は、完全な単一バナー設定を収めた fenced \`\`\`yaml ブロック1個だけにしてください。トップレベルの単一設定とし、banners: リストは使わないでください。あなたは日本の一流コピーライターとして、直訳調・説明過多・不自然な漢語を避け、実際の日本ブランド広告で使える簡潔で品のあるネイティブ日本語へ整えてください（ブランド名はラテン文字のままでも構いません）。見出しは短く記憶に残る表現、補足文は自然な一文、CTAは簡潔な動詞表現にしてください。誤字、異体字、簡体字、中国語風の語順を混ぜてはいけません。すべての文字は content の各フィールドにだけ入れてください。文字を装飾として記述してはいけません。

【フィールド参照】
name
platform: ${spec.id}（Studio が指定します。必ずこの値のままにし、変更しないでください）
template: spotlight | centered | split | showcase | editorial | profile（profile は人物写真の素材がある場合のみ。統計、経歴、ミッションのような情報量の多い内容で、かつ人物写真があるときに使う。人物写真がない場合は centered / split / editorial から選ぶ）
palette: midnight | ember | aurora | royal | mono | editorial | circuit
fonts: {display: Clash Display, body: Satoshi}
content: {eyebrow?, headline?, subheadline?, cta?, meta?[], role?, chips?[], stats?[{value, unit, caption}], secondaryChip?, timeline?[], mission?{main, highlight, sub}}
assets: [{path, role: person | background | logo, cutout, focalPoint: {x, y}}]
effects: [{name: aurora | bloom | grain | vignette | grade, intensity: 0..1}]
export: {format: jpg, quality: 98}
qa: {overlay: true, crops: true}
ai: {backend: headless, mode: ${mode}, quality: high, cache: true, repair: 2, prompt: "（日本語のアートディレクション：世界観、光、色、構図、質感を具体的に）"}
${
  mode === 'layered'
    ? `  ※ mode: layered では、Codex CLI の GPT Image 2 が「背景・人物・商品・図版などのアートワーク」と「日本語タイポグラフィ」を別々に生成し、文字を安全表示範囲へ正確に合わせて合成します。文字も含めて全ピクセルが画像生成によるもので、HTML文字やテンプレートは使いません。ai.prompt に書いた美術指示がそのまま制作指示になるため、必ず具体的に記述してください。backend / mode の値は必ずそのまま使ってください。
  ※ layered では文字を専用生成するためスマートフォン表示でも精細に保ちます。文字は横${spec.contentBox.width}×縦${spec.contentBox.height}の枠へ自動で収まりますが、文字数が多いほど小さくなるため、content の各項目は要点だけに絞ってください。`
    : `  ※ mode: full では、Codex CLI の GPT Image 2 が背景・人物・商品・図版・レイアウト・日本語タイポグラフィまで、すべてを1枚の画像として同時に描きます。文字も含めて全ピクセルが画像生成によるもので、HTML文字やテンプレートは使いません。ai.prompt に書いた美術指示がそのまま制作指示になるため、必ず具体的に記述してください。backend / mode の値は必ずそのまま使ってください。
  ※ ${ja.name}は layered に対応していないため mode: full 固定です。文字は横${spec.contentBox.width}×縦${spec.contentBox.height}の枠の中に描かれます。1枚生成では文字が大きいほど鮮明になるため、content の各項目は他媒体よりさらに短く、要点だけに絞ってください。
  ※ ai.prompt には、アプリのUIが重なる領域を静かな背景に保つ指示も日本語で必ず含めてください。`
}
  ※ template と effects は plate / none モード用です。palette は layered モードでも配色の基準として使われます。

【素材の規則】
アップロード一覧が「なし」のときは assets: [] を必ず書いてください。存在しないファイル名や架空のパス（例: bg_ai_stage.jpg）を絶対に invent しないでください。人物・背景は ai.prompt の美術指示だけで描かせます。
person 種別は role: person にし、ファイル名に「cut」が含まれない限り cutout: true にしてください。reference 種別は分析のためだけに使い、asset へ含めないでください。background 種別と url-reference は role: background にし、重要な領域が中央に残る focalPoint を指定してください。アップロード一覧に書いたパス以外を assets に入れてはいけません。

【効果の目安】
暗いパレット: aurora 0.55〜0.75、bloom 0.3〜0.55、grain 0.15〜0.35、vignette 0.22〜0.35、grade 0.4〜0.65。
明るい circuit: aurora 0.15、bloom 0.35、grain 0.28、vignette 0.18、grade 0.30。`;
}

/**
 * Copy the judge may demand, taken from the stamped YAML.
 *
 * The user's raw paste is the BRIEF; the planner is required to shorten it to
 * the geometric budget before it becomes contractual. Judging against the paste
 * is a deadlock and it cost a real job three rasters — the planner correctly
 * trimmed five blocks to four lines and the judge failed every attempt for
 * "掲載内容の大半が欠落している", content the budget had deliberately cut.
 */
function contractLines(yamlText: string): string[] {
  const document = (parseYaml(yamlText) ?? {}) as Record<string, unknown>;
  const content = (document.content ?? {}) as Record<string, unknown>;
  const lines: string[] = [];
  for (const [field, value] of Object.entries(content)) {
    if (typeof value === 'string' && value.trim()) {
      lines.push(`${field}: ${value.trim().split('\n').join(' / ')}`);
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (typeof item === 'string' && item.trim()) lines.push(`${field}[${index}]: ${item.trim()}`);
      });
    }
  }
  return lines;
}

function qaPrompt(request: StudioRequest, warnings: string[], contract: string[]): string {
  const spec = requestPlatform(request);
  const ja = PLATFORM_JA[spec.id];
  const keepClearRule = spec.keepClear
    .map(
      (item, index) =>
        `15${index === 0 ? '' : String.fromCharCode(97 + index)}. ${ja.name}では、${ja.ui ?? item.name}がバナーの上に重ねて表示されます（全体画像の左右${Math.round((item.rect.x / spec.canvas.width) * 100)}〜${Math.round(((item.rect.x + item.rect.width) / spec.canvas.width) * 100)}%、上下${Math.round((item.rect.y / spec.canvas.height) * 100)}〜${Math.round(((item.rect.y + item.rect.height) / spec.canvas.height) * 100)}%）。この領域に文字・顔・商品・強い焦点があれば FAIL とし、その付近を静かな背景に変えるよう指示すること。切り取られるのではなくアプリに覆い隠されるため、失敗が「事故」に見えます。`
    )
    .join('\n');
  return `日本のシニア・アートディレクターとして、完成した全体バナーとスマートフォン表示を審査してください。

審査対象の媒体:
${ja.name}（${ja.where}）
納品サイズ ${spec.canvas.width}×${spec.canvas.height}px / 安全表示範囲 ${spec.textSafe.width}×${spec.textSafe.height}px（中央）/ パッド入りコンテンツ枠 x=${spec.contentBox.x}, y=${spec.contentBox.y}, ${spec.contentBox.width}×${spec.contentBox.height}px / スマートフォン確認範囲 ${spec.crops.mobile.width}×${spec.crops.mobile.height}px
以下で「スマートフォン表示範囲」とは、この媒体の中央${spec.crops.mobile.width}×${spec.crops.mobile.height}pxの範囲を指します。1枚目は全体、2枚目は実際のスマートフォン切り取り、3枚目はガイド重ね合わせです。3枚目の「PADDED CONTENT」枠を、文字と主役被写体の厳格な合格境界として使用してください。
${ja.note}

依頼内容:
${request.brief}

確定した掲載内容（契約コピー。画像に写っていなければならないのは、これだけです）:
${contract.length > 0 ? contract.join('\n') : '（なし）'}

参考：利用者が最初に書いた文章（下書き）。これは依頼の趣旨を判断するための参考であり、審査の対象ではありません。この媒体の文字枠に収まらないため、上の契約コピーへ正式に短縮済みです。下書きにあって契約コピーに無い文が画像に写っていないことは、欠落ではなく仕様です。理由にして FAIL にしないでください:
${request.content}

チャンネル名 / ブランド名:
${request.channel}

ビルド時の注意:
${warnings.length > 0 ? warnings.join('\n') : 'なし'}

次の条件をすべて満たす場合だけ PASS にしてください。
1. スマートフォン画像内に、上の「確定した掲載内容（契約コピー）」の全テキストが1文字も欠けず完全に入っている。契約コピーに無い文字・行・スローガン・CTAが勝手に追加されていないこと（追加も FAIL）。下書きにしか無い文の不在は FAIL の理由にしてはいけない。
2. 日本語の字形、句読点、表記が正しく、ぼけ・ピクセル化・文字化け・簡体字置換がない。
3. 背景、人物または商品、図版、装飾、文字が1枚の統一されたプレミアム広告として成立している。
4. 安価なテンプレート感、汎用的なネオン背景、過剰な発光、低解像度、雑な合成感がない。
4b. 要素を足して迫力を出した「AI広告サンプル」的な密度になっていないこと。カード・小物・モックアップ・バッジ・矢印・ステッカー・ボタン・大きな色面が同時に主張し、主役が1つに定まらず、読む順序（ブランド→見出し→被写体→価値→根拠→CTA）が判別できない場合は FAIL とし、要素を減らして主役を1つに絞るよう指示すること。信頼で売るオファー（メンバーシップ・講座・ニュースレターなど）が安売りバナーのように叫んでいる場合も FAIL。
5. 全体画像とスマートフォン画像の両方で、文字階層、余白、コントラストがプロ品質である。タイポグラフィは見出し・補足・CTAで明確なサイズ・ウェイト差があり、既定フォントのような単調さがない。
5b. スマートフォン画像で全ての文字が鮮明であること。とくにチップ／ラベル行、アイブロー行、注釈などの小さい文字が、にじみ・つぶれ・線の欠けなく読めること。全体画像で読めてもスマートフォン画像でつぶれていれば FAIL とし、文字を大きくするよう指示すること。
6. 人物の「頭部全体」がスマートフォン表示範囲に完全に収まっている。目・鼻・口だけでなく、髪の生え際と頭頂部、両耳、額、顎のラインまで含めて枠内にあり、周囲に余白があること。目鼻口は枠内でも後頭部・耳・髪・顎が枠線で切れている場合は FAIL。
6b. 人物が表示範囲の境界線をまたいでいないこと。人物は「余白を伴って完全に枠内」か「完全に枠外の背景要素」のどちらかでなければならない。枠の左右端に人物を寄せ、境界線が頭部や胴体を横切っている構図は FAIL とし、人物を小さくして枠内へ移動するよう指示すること。
6c. 人物の頭部が高すぎないこと。頭部の中心（目・鼻のライン）が全体画像の高さの約45〜55%、すなわち画面の上下中央にあること。通常のポートレートのように頭部が上三分の一にあり、胸から上が中央に来ている構図は FAIL とし、「人物全体をさらに下げ、かつ小さくして、頭部が中央帯に入るように再構成する」よう具体的に指示すること。頭部の高さは全体画像の約25%以下に収めること。
7. 余白（ネガティブスペース）が左右で管理されている。片側が背景だけの空白で、反対側に全テキストが偏って密集している構図は不可。人物や主役が中央または中央寄りに配置されている場合は、コピーを人物の両側に「異なる内容」で分割して余白のバランスを取ること（同じ語句を両側で繰り返すのは不可。人物が明確に左右いずれかの三分割に収まる場合を除く）。
8. すべての文字・句読点・CTA・ロゴ語句・顔・主役商品は、スマートフォン画像に見えているだけでは不十分で、3枚目の「PADDED CONTENT」枠の内側に完全に入り、上下左右すべてに明確な空きがあること。枠線に触れる、影や発光だけが越える、または枠と重なる場合も FAIL。カード・デバイス画面・ボタン・バッジ・下線・罫線などポスターを構成する要素も同様に枠内で完結していなければならず、枠の外には背景（色面・光・質感）以外があってはならない。見出しが画面端で切れている「見切れ文字」は演出であっても FAIL。
9. 商品や物体が主役の場合、キャップ・蓋・上端・本体・底面・台座を含む全シルエットが3枚目の「PADDED CONTENT」枠内に余白を持って収まっていること。暗い底面でも枠外なら FAIL。スマートフォン表示範囲・タブレット表示範囲・デスクトップ帯表示は同じ縦幅の帯を共有しているため、商品はどのクロップでも欠けず完全に収まっていなければならない。
9b. 主役の商品・器・被写体がスマートフォン画像の中に実際に「見えている」こと。全体画像の下寄り（中央帯より下）に置かれていてスマートフォン画像から完全に消えている、または一部しか写っていない場合は必ず FAIL とし、被写体を小さくして画面中央の帯（縦位置の中心が全体の45〜55%）へ移動するよう指示すること。
10. スマートフォン表示範囲内に写る人物または商品の部分が、最も魅力的で鮮明な角度・構図で切り取られている（不自然な位置での中途半端なクロップは不可）。
11. すべての文字（見出し・補足・CTA・ラベル）の字形が鮮明でにじみ・溶け・二重露光・歪みがなく、フォントのようにくっきりしている。ぼやけた文字や背景に溶け込んだ文字があれば FAIL。
11b. すべての文字が背景に対して十分な明暗差を持ち、スマートフォンで腕を伸ばした距離からでも楽に読める。細かいラベル行・小見出し・注記が、情報量の多い写真背景（草木、田畑、布、反射など）に埋もれて読みにくい場合は FAIL とし、文字の背後をぼかす・陰に落とす・トーンを整えるなどの対策を指示すること。極端に小さい文字や細すぎる文字も FAIL。
11c. 文字の背後の背景が軽く（おおよそ10〜20%程度）ぼかされ、細かい模様が整理されて文字が読みやすくなっている。ぼかしが全くなく背景のディテールが文字と干渉している場合は FAIL。逆に、ぼかしの範囲に四角い枠・輪郭線・にじみの境目が見えている、ぼかしが強すぎて背景が判別できない、主役の商品や人物までぼけている場合も FAIL とし、自然な被写界深度のように滑らかに減衰させるよう指示すること。
12. 掲載内容が依頼のブランド・訴求点と具体的に関連しており、汎用的・的外れなコピーではない。
13. 同じ語句・行・ラベルが画面の左右で重複していない。人物の左右にコピーを分割する場合も、それぞれ異なる内容でなければならない。同一の文が2回出ていれば必ず FAIL。
14. 人物が写っている場合、人物は左右どちらかに寄せて配置され、その反対側にコピーがまとまっている。人物を中央に置いて左右両側に同じ内容を並べる構図は FAIL。片側が空白のまま放置されているのも FAIL。
${keepClearRule || '15. この媒体はアプリのUIがバナーに重ならないため、UIによる隠れの確認は不要です。'}
1項目でも満たさなければ必ず FAIL にしてください。出力は厳密なJSONだけにしてください: {"verdict":"PASS"|"FAIL","score":数値,"fixes":["次回の完全画像生成へ渡す具体的な修正指示(日本語、最大4件）"]}`;
}

async function downloadImage(url: string, destinationBase: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!contentType.startsWith('image/')) throw new Error('画像ではない応答でした。');
    const declared = Number(response.headers.get('content-length') ?? 0);
    if (declared > 15 * 1024 * 1024) throw new Error('画像が15MBを超えています。');
    if (!response.body) throw new Error('画像データがありません。');
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = value;
      total += bytes.byteLength;
      if (total > 15 * 1024 * 1024) {
        await reader.cancel();
        throw new Error('画像が15MBを超えています。');
      }
      chunks.push(bytes);
    }
    const subtype = contentType.slice('image/'.length);
    const ext = subtype === 'jpeg' ? 'jpg' : subtype === 'svg+xml' ? 'svg' : subtype.replace(/[^a-z0-9]/g, '') || 'img';
    const destination = `${destinationBase}.${ext}`;
    await writeFile(destination, Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
    return path.basename(destination);
  } finally {
    clearTimeout(timer);
  }
}

async function ensureOutputs(directory: string, name: string): Promise<{ absolute: PipelineFiles; relative: PipelineFiles }> {
  const full = path.join(directory, `${name}.jpg`);
  const mobile = path.join(directory, 'qa', `${name}.mobile.jpg`);
  const guides = path.join(directory, 'qa', `${name}.guides.jpg`);
  const master4k = path.join(directory, `${name}.master-4k.png`);
  await Promise.all([full, mobile, guides].map((file) => access(file, fsConstants.R_OK)));
  const hasMaster4k = existsSync(master4k);
  return {
    absolute: { full, mobile, guides, ...(hasMaster4k ? { master4k } : {}) },
    relative: {
      full: path.relative(path.dirname(directory), full).split(path.sep).join('/'),
      mobile: path.relative(path.dirname(directory), mobile).split(path.sep).join('/'),
      guides: path.relative(path.dirname(directory), guides).split(path.sep).join('/'),
      ...(hasMaster4k
        ? {
            master4k: path
              .relative(path.dirname(directory), master4k)
              .split(path.sep)
              .join('/'),
          }
        : {}),
    },
  };
}

async function pipeline(id: string, status: PipelineStatus): Promise<void> {
  const directory = requestDir(id);
  const uploadDir = path.join(directory, 'uploads');
  const yamlPath = path.join(directory, 'banner.yaml');
  const outDir = path.join(directory, 'out');

  await enterStage(id, status, '受付', '依頼内容と画像を確認しています。');
  const request = JSON.parse(await readFile(path.join(directory, 'request.json'), 'utf8')) as StudioRequest;
  const spec = requestPlatform(request);
  status.platform = spec.id;
  addLog(
    status,
    `制作する媒体：${PLATFORM_JA[spec.id].name}（${spec.canvas.width}×${spec.canvas.height}px、` +
      `安全表示範囲 ${spec.textSafe.width}×${spec.textSafe.height}px）。`
  );
  for (const file of request.files) {
    const upload = path.join(uploadDir, file.storedName);
    const info = await stat(upload);
    if (!info.isFile()) throw new Error(`アップロード画像「${file.name}」を確認できません。`);
  }
  if (request.imageUrl) {
    try {
      const storedName = await downloadImage(request.imageUrl, path.join(uploadDir, 'url-reference'));
      request.files.push({ name: storedName, storedName, kind: 'background' });
      addLog(status, '画像URLから参考素材を保存しました。');
    } catch (error) {
      addLog(status, `画像URLは取得できなかったため、ほかの素材で続行します（${error instanceof Error ? error.message : String(error)}）。`);
    }
  }
  addLog(status, '受付内容の確認が完了しました。');
  await persist(id, status);

  let analysis: ReferenceAnalysis | undefined;
  const references = request.files.filter((file) => file.kind === 'reference' || file.kind === 'background');
  if (references.length > 0) {
    await enterStage(id, status, '参考画像分析', '参考画像の色、明暗、モチーフを分析しています。');
    try {
      const response = await studioLlm({
        images: references.slice(0, 3).map((file) => path.join(uploadDir, file.storedName)),
        prompt: '参考画像のデザイン言語を分析してください。出力は厳密なJSONだけにしてください: {"mood":"文字列","lightOrDark":"light"|"dark","colors":["#RRGGBB","#RRGGBB","#RRGGBB"],"motifs":["文字列（最大4件）"]}',
      });
      if (note(response.stderr)) addLog(status, `画像分析からの補足: ${note(response.stderr)}`);
      analysis = firstJsonBlock<ReferenceAnalysis>(response.text);
      addLog(status, '参考画像の特徴を設計方針へ反映しました。');
    } catch (error) {
      addLog(status, `参考画像の分析結果を読み取れなかったため、依頼文を基準に続行します（${error instanceof Error ? error.message : String(error)}）。`);
    }
    await persist(id, status);
  } else {
    await enterStage(id, status, '参考画像分析', '参考画像がないため、画像分析を省略しました。');
  }

  await enterStage(id, status, 'コピー生成', '掲載内容を整理し、バナー設定を作成しています。');
  const generated = await studioLlm({ prompt: yamlPrompt(request, analysis) });
  if (note(generated.stderr)) addLog(status, `設定生成からの補足: ${note(generated.stderr)}`);
  const droppedCopy: string[] = [];
  let yaml = enforceAiContract(fencedYaml(generated.text), request, droppedCopy);
  for (const dropped of droppedCopy) {
    addLog(status, `文字量が枠に収まらないため削除しました: ${dropped}`);
  }
  await writeFile(yamlPath, yaml, 'utf8');
  addLog(status, '日本語コピーとレイアウト設定を作成しました。');
  await persist(id, status);

  await enterStage(id, status, '設定検証', '生成した設定を実際のプロジェクトスキーマで検証しています。');
  let bannerName = '';
  try {
    const loaded = await loadConfig(yamlPath);
    bannerName = loaded.banners[0]?.name ?? '';
    if (!bannerName) throw new Error('バナー名が設定されていません。');
    assertStudioCopyFits(yaml, request);
  } catch (firstError) {
    addLog(status, '設定に修正が必要なため、自動修復を1回実行します。');
    const repaired = await studioLlm({
      prompt: `次のYAMLを、検証エラーだけを直して有効な単一バナー設定にしてください。出力は修正済みYAMLだけにし、説明は書かないでください。\n\n【YAML】\n${yaml}\n\n【検証エラー】\n${firstError instanceof Error ? firstError.message : String(firstError)}`,
    });
    if (note(repaired.stderr)) addLog(status, `設定修復からの補足: ${note(repaired.stderr)}`);
    const repairedDropped: string[] = [];
    yaml = enforceAiContract(
      correctedYaml(repaired.text),
      request,
      repairedDropped
    );
    for (const dropped of repairedDropped) {
      addLog(status, `文字量が枠に収まらないため削除しました: ${dropped}`);
    }
    await writeFile(yamlPath, yaml, 'utf8');
    try {
      const loaded = await loadConfig(yamlPath);
      bannerName = loaded.banners[0]?.name ?? '';
      if (!bannerName) throw new Error('バナー名が設定されていません。');
      assertStudioCopyFits(yaml, request);
    } catch (secondError) {
      throw new Error(`設定を自動修復できませんでした。入力内容を少し簡潔にして再試行してください。詳細: ${secondError instanceof Error ? secondError.message : String(secondError)}`);
    }
  }
  addLog(status, '設定の検証が完了しました。');
  await persist(id, status);

  let fixRounds = 0;
  /* A corrective round costs a whole raster. Spending the last one on a job
     that is not converging helps nobody. */
  let previousScore: number | undefined;
  let lastQa: QaResult | undefined;
  let lastFiles: { absolute: PipelineFiles; relative: PipelineFiles } | undefined;
  while (true) {
    await enterStage(id, status, 'レンダリング', fixRounds === 0 ? 'バナー画像と表示範囲ガイドを描画しています。' : `修正案を反映して再描画しています（${fixRounds}回目）。`, fixRounds);
    /* Full mode renders a whole design job (artwork generation included) inside
       this child, and it may take a safe-area fix round with it — minutes, not
       seconds. The old 5-minute budget belonged to the local template path. */
    const renderEnv = { ...process.env };
    /* Studio owns the total first attempt + two correction rounds. Disable the
       CLI's nested retry loop here or one Studio request can quietly spend up
       to nine complete rasters. Direct CLI builds still keep their own bounded
       retries. */
    renderEnv.YBDS_SAFE_ZONE_ATTEMPTS = '1';
    let render: SpawnResult;
    try {
      render = await runChild(
        process.execPath,
        /* Studio has its own judge and its own fix rounds, so a clipped crop must
           come back as a reportable finding rather than a dead child process. */
        [path.join(repoRoot, 'dist', 'cli.js'), 'build', path.resolve(yamlPath), '--qa', '--allow-clipped', '-o', path.resolve(outDir)],
        1_800_000,
        renderEnv
      );
    } catch (renderError) {
      const message = renderError instanceof Error ? renderError.message : String(renderError);
      const badShape = /Image model returned \d+x\d+, which delivers only a \d+x\d+ band/i.test(
        message
      );
      if (!badShape || fixRounds >= MAX_FIX_ROUNDS) throw renderError;
      fixRounds += 1;
      yaml = appendGenerationFix(yaml, request, `【${fixRounds}回目の修正指示】`, [
        '前回は必要解像度を満たさない正方形または縦長画像でした。拒否された画像を加工せず、GPT Image 2で完全に新しい16:9横長画像を生成してください。',
        '文字と人物・商品は、指定済みの安全表示範囲とパッド入りコンテンツ枠の内側に完全に収めてください。',
      ]);
      await writeFile(yamlPath, yaml, 'utf8');
      await loadConfig(yamlPath);
      addLog(
        status,
        `生成画像の縦横比または解像度が規定外だったため、横長の完全画像を再生成します（${fixRounds}/${MAX_FIX_ROUNDS}回）。`
      );
      await persist(id, status);
      continue;
    }
    if (render.stderr.trim()) addLog(status, `描画処理からの補足: ${render.stderr.trim().slice(-2048)}`);
    const warnings = render.stdout.split(/\r?\n/)
      .filter((line) => line.includes('warn:') || line.includes('safe-zone:'))
      .map((line) => line.trim());
    for (const warning of warnings) addLog(status, `描画時の注意: ${warning}`);
    lastFiles = await ensureOutputs(outDir, bannerName);
    status.files = lastFiles.relative;
    addLog(status, '全体画像、スマートフォン表示、表示範囲ガイドを出力しました。');
    await persist(id, status);

    await enterStage(id, status, '品質テスト', '全体画像とスマートフォン表示を品質審査しています。', fixRounds);
    const judged = await studioLlm({
      images: [
        lastFiles.absolute.full,
        lastFiles.absolute.mobile,
        lastFiles.absolute.guides,
      ],
      prompt: qaPrompt(request, warnings, contractLines(yaml)),
    });
    if (note(judged.stderr)) addLog(status, `品質審査からの補足: ${note(judged.stderr)}`);
    lastQa = firstJsonBlock<QaResult>(judged.text);
    if (!['PASS', 'FAIL'].includes(lastQa.verdict) || !Number.isFinite(lastQa.score) || !Array.isArray(lastQa.fixes)) {
      throw new Error('品質審査の応答形式が正しくありませんでした。');
    }
    /* The local gate measures the delivered pixels; the judge looks at them.
       When the gate says designed ink lies on the phone-crop cut line, that is
       not an opinion and the judge does not get to overrule it — a vision model
       reading a wide canvas is exactly what has been calling clipped covers
       acceptable. Its own findings are kept and the measured one is added. */
    const clipped = warnings.filter((line) => line.includes('safe-zone: FAILED'));
    if (clipped.length > 0 && lastQa.verdict === 'PASS') {
      lastQa.verdict = 'FAIL';
      lastQa.score = Math.min(lastQa.score, 55);
      lastQa.fixes = [
        'スマートフォン表示の切り取り線の上に文字またはCTAが乗っており、実機では欠けます。文字組み全体を安全表示範囲の内側へ寄せ、左右の余白を必ず同じにして、完全な画像を再生成してください。',
        ...lastQa.fixes,
      ].slice(0, 4);
      addLog(status, '実測により、切り取り線の上に文字が乗っていることを検出しました。');
    }
    status.verdict = lastQa.verdict;
    status.score = Math.max(0, Math.min(100, lastQa.score));
    addLog(status, lastQa.verdict === 'PASS' ? `品質テストに合格しました（${Math.round(status.score)}点）。` : `品質テストで修正候補が見つかりました（${Math.round(status.score)}点）。`);
    await persist(id, status);

    if (lastQa.verdict === 'PASS') break;
    const currentScore = status.score ?? 0;
    const stalled = previousScore !== undefined && currentScore <= previousScore + 2;
    previousScore = currentScore;
    if (fixRounds >= MAX_FIX_ROUNDS || stalled) {
      throw new Error(
        `完成画像は${fixRounds + 1}回の生成後も品質・文字・安全表示範囲の審査に合格しませんでした。` +
          (stalled ? '修正を重ねても品質が改善しなかったため、ここで終了しました。' : '') +
          `不合格画像は完成品として配信しません。修正点: ${lastQa.fixes.slice(0, 4).join(' / ')}`
      );
    }
    fixRounds += 1;
    /* The image jobs own artwork, copy and layout, so template surgery has
       nothing to act on. The one lever that genuinely changes the result is the
       art direction they receive — and because the job cache is keyed on that
       text, appending the QA fixes forces a real regeneration. `content` is
       never touched, which keeps the copy contractual by construction rather
       than by asking a model nicely. */
    try {
      yaml = appendGenerationFix(
        yaml,
        request,
        `【${fixRounds}回目の修正指示】`,
        lastQa.fixes.slice(0, 4)
      );
      await writeFile(yamlPath, yaml, 'utf8');
      await loadConfig(yamlPath);
    } catch (fixError) {
      addLog(status, `修正指示を設定へ反映できませんでした。直前の結果で終了します（${fixError instanceof Error ? fixError.message : String(fixError)}）。`);
      break;
    }
    addLog(status, `品質修正を反映して再生成します（${fixRounds}/${MAX_FIX_ROUNDS}回）。`);
    await persist(id, status);
  }

  // Store the finished banner from here, on the machine that made it, and only once the
  // pipeline has settled — the fix rounds above rewrite these files, and uploading each
  // round would file work that was about to be replaced.
  if (lastFiles?.absolute.full) {
    const stored = await storeGeneratedBanner(lastFiles.absolute.full, { jobId: id });
    if (stored) {
      status.storedUrl = stored.url;
      status.storedKey = stored.key;
    }
  }

  status.stage = '完了';
  applyProgress(status, '完了', 0);
  status.done = true;
  status.verdict = lastQa?.verdict;
  status.score = lastQa ? Math.max(0, Math.min(100, lastQa.score)) : undefined;
  status.files = lastFiles?.relative;
  addLog(status, 'すべての工程と品質審査が完了しました。');
  await persist(id, status);
}

export async function runPipeline(id: string): Promise<void> {
  const status: PipelineStatus = { stage: '受付', log: [], done: false, progress: 0, progressCap: 3 };
  try {
    await pipeline(id, status);
  } catch (error) {
    status.stage = 'エラー';
    /* Freeze the bar where it stopped rather than creeping toward a cap the
       job will never reach. */
    status.progressCap = status.progress ?? 0;
    status.done = true;
    status.error = error instanceof Error ? error.message : String(error);
    addLog(status, `処理を完了できませんでした: ${status.error}`);
    await persist(id, status).catch(() => undefined);
  }
}
