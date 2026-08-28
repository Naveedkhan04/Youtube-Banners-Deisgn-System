import { PLATFORMS, resolvePlatform, type PlatformSpec } from '../core/platforms.js';
import { PLATFORM_JA, type PipelineStatus } from './pipeline.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fileUrl(id: string, relativePath: string): string {
  const safePath = relativePath.split('/').map(encodeURIComponent).join('/');
  return `/files/${encodeURIComponent(id)}/${safePath}`;
}

const baseStyles = `
  :root{color-scheme:light;--ground:#F7F7FC;--ink:#10132B;--muted:#62677F;--line:#DCDDE9;--accent:#4433CC;--accent-deep:#3023A6;--white:#FFFFFF;--danger:#A3263A;--success:#176B50;--shadow:0 18px 50px rgba(29,31,68,.10)}
  *{box-sizing:border-box}
  html{background:var(--ground);color:var(--ink);font-family:'Yu Gothic UI',system-ui,-apple-system,sans-serif;line-height:1.7}
  body{margin:0;min-height:100vh;background:radial-gradient(circle at 8% 0%,rgba(68,51,204,.08),transparent 28rem),var(--ground)}
  a{color:inherit}
  button,input,textarea,select{font:inherit}
  .shell{width:min(1120px,calc(100% - 40px));margin:0 auto;padding:70px 0 84px}
  .mast{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(260px,.8fr);gap:64px;align-items:end;margin-bottom:42px}
  h1{max-width:760px;margin:0;font-size:clamp(2.45rem,6vw,5.3rem);line-height:1.06;letter-spacing:-.035em;font-weight:760;text-wrap:balance}
  .intro{max-width:36rem;margin:0 0 8px;color:var(--muted);font-size:1.02rem}
  .panel{background:var(--white);border-radius:16px;box-shadow:var(--shadow);overflow:hidden}
  .form-grid{display:grid;grid-template-columns:1fr 1fr}
  .field{padding:30px 32px;border-bottom:1px solid var(--line)}
  .field:nth-child(odd){border-right:1px solid var(--line)}
  .field.full{grid-column:1/-1;border-right:0}
  .field.last{border-bottom:0}
  label,.label{display:block;margin:0 0 10px;font-weight:700;letter-spacing:-.01em}
  .hint{display:block;margin:-4px 0 12px;color:var(--muted);font-size:.88rem}
  input,textarea,select{width:100%;border:1px solid #C9CBD9;border-radius:12px;background:#FBFBFE;color:var(--ink);outline:none;transition:border-color .18s ease,box-shadow .18s ease,background .18s ease}
  input,select{min-height:48px;padding:10px 13px}
  textarea{min-height:154px;padding:13px 14px;resize:vertical}
  input:focus,textarea:focus,select:focus{border-color:var(--accent);background:#fff;box-shadow:0 0 0 4px rgba(68,51,204,.12)}
  input[type=file]{padding:8px;background:#fff}
  input[type=file]::file-selector-button{border:0;border-radius:8px;margin-right:12px;padding:7px 12px;background:#EAE8FF;color:var(--accent-deep);font-weight:700;cursor:pointer}
  .platforms{display:grid;grid-template-columns:repeat(auto-fit,minmax(196px,1fr));gap:12px}
  .platform{position:relative;display:block}
  .platform input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
  .platform-body{display:block;height:100%;padding:14px 16px 15px;border:1.5px solid #C9CBD9;border-radius:14px;background:#FBFBFE;transition:border-color .18s ease,background .18s ease,box-shadow .18s ease}
  .platform input:checked+.platform-body{border-color:var(--accent);background:#F2F0FF;box-shadow:0 0 0 3px rgba(68,51,204,.13)}
  .platform input:focus-visible+.platform-body{outline:3px solid rgba(68,51,204,.34);outline-offset:2px}
  .platform:hover .platform-body{border-color:#A9A6D8}
  .thumb-wrap{display:flex;align-items:center;justify-content:center;height:100px;margin-bottom:10px}
  .thumb{position:relative;border-radius:5px;background:#D9D8E9;box-shadow:inset 0 0 0 1px rgba(16,19,43,.09)}
  .platform input:checked+.platform-body .thumb{background:#CFCCEC}
  .thumb i{position:absolute;display:block;border-radius:2px}
  .thumb .safe{border:1.5px solid var(--accent);background:rgba(68,51,204,.17)}
  .thumb .ui{border:1.5px dashed #C2620A;background:rgba(255,138,0,.3)}
  .platform-name{display:block;font-weight:750;letter-spacing:-.01em}
  .platform-size{display:block;margin-top:2px;color:var(--accent-deep);font-size:.86rem;font-weight:700;font-variant-numeric:tabular-nums}
  .platform-note{display:block;margin-top:6px;color:var(--muted);font-size:.82rem;line-height:1.55}
  .platform-readout{display:grid;gap:4px;margin:14px 0 0;padding:14px 16px;border-radius:12px;background:#F2F1FA;color:#3E4259;font-size:.87rem}
  .platform-readout b{color:var(--ink)}
  .platform-legend{display:flex;flex-wrap:wrap;gap:14px;margin:12px 0 0;color:var(--muted);font-size:.8rem}
  .platform-legend span{display:inline-flex;align-items:center;gap:6px}
  .swatch{width:13px;height:13px;border-radius:3px}
  .swatch.safe{border:1.5px solid var(--accent);background:rgba(68,51,204,.17)}
  .swatch.ui{border:1.5px dashed #C2620A;background:rgba(255,138,0,.3)}
  .swatch.bleed{background:#D9D8E9;box-shadow:inset 0 0 0 1px rgba(16,19,43,.09)}
  .file-kinds{display:grid;gap:8px;margin-top:12px}
  .file-row{display:grid;grid-template-columns:minmax(0,1fr) 180px;gap:12px;align-items:center;padding:10px 12px;border-radius:12px;background:#F2F1FA}
  .file-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.9rem}
  .file-row select{min-height:40px;background:#fff;font-size:.9rem}
  .submit-row{display:flex;align-items:center;justify-content:space-between;gap:22px;padding:28px 32px;background:#F0EFFA}
  .privacy{max-width:34rem;margin:0;color:var(--muted);font-size:.86rem}
  .primary{flex:none;min-width:190px;border:0;border-radius:12px;padding:14px 22px;background:var(--accent);color:#fff;font-weight:750;box-shadow:0 8px 22px rgba(68,51,204,.24);cursor:pointer;transition:transform .18s ease,background .18s ease,box-shadow .18s ease}
  .primary:hover{background:var(--accent-deep);transform:translateY(-1px);box-shadow:0 12px 26px rgba(68,51,204,.28)}
  .primary:focus-visible{outline:3px solid rgba(68,51,204,.32);outline-offset:3px}
  .primary:disabled{background:#8C8DA3;box-shadow:none;cursor:wait;transform:none}
  .form-error{display:none;margin:0;padding:14px 32px;background:#FCECEF;color:var(--danger);font-weight:650}
  .form-error.visible{display:block}
  .ai-note{margin:22px 0 0;padding:16px 18px;border-radius:12px;background:#ECEBFA;color:#3D3F63;font-size:.9rem}
  .result-head{display:flex;align-items:flex-end;justify-content:space-between;gap:28px;margin-bottom:34px}
  .back{color:var(--accent);font-weight:700;text-decoration:none}
  .back:hover{text-decoration:underline}
  .status-title{margin:0;font-size:clamp(2rem,5vw,4.2rem);line-height:1.08;letter-spacing:-.035em}
  .status-grid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(280px,.55fr);gap:20px}
  .status-card{padding:28px 30px;background:#fff;border-radius:16px;box-shadow:var(--shadow)}
  .status-card h2{margin:0 0 16px;font-size:1.05rem}
  .progress-card{display:flex;flex-direction:column;justify-content:center;min-height:200px}
  .progress-value{margin:0 0 16px;font-size:clamp(2.8rem,8vw,4.6rem);line-height:1;letter-spacing:-.04em;font-weight:800;font-variant-numeric:tabular-nums}
  .progress-unit{margin-left:.1em;color:var(--muted);font-size:.32em;font-weight:700;letter-spacing:0}
  .progress-track{position:relative;height:14px;border-radius:999px;background:#E7E6F2;overflow:hidden}
  .progress-fill{display:block;width:100%;height:100%;border-radius:999px;background:linear-gradient(90deg,var(--accent),#6F5BFF);transform-origin:left center;transition:transform .9s linear}
  .progress-fill.failed{background:var(--danger)}
  .pulse{display:inline-block;width:9px;height:9px;margin-right:10px;border-radius:50%;background:var(--accent);box-shadow:0 0 0 0 rgba(68,51,204,.35);animation:pulse 1.8s infinite}
  @keyframes pulse{70%{box-shadow:0 0 0 10px rgba(68,51,204,0)}100%{box-shadow:0 0 0 0 rgba(68,51,204,0)}}
  .verdict{font-size:2.15rem;font-weight:800;letter-spacing:-.035em}
  .verdict.pass{color:var(--success)}.verdict.fail{color:var(--danger)}
  .score{margin:.25rem 0 0;color:var(--muted)}
  .gallery{display:grid;gap:20px;margin-top:20px}
  .banner-frame{margin:0;padding:14px;background:#fff;border-radius:16px;box-shadow:var(--shadow)}
  .banner-frame img{display:block;width:100%;height:auto;border-radius:8px;background:#E8E8F0}
  .banner-frame figcaption{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 4px 0;font-weight:700}
  .downloads{display:flex;flex-wrap:wrap;gap:10px;margin-top:20px}
  .download{display:inline-flex;align-items:center;min-height:44px;padding:9px 14px;border:1px solid var(--line);border-radius:10px;background:#fff;color:var(--accent-deep);font-weight:750;text-decoration:none}
  .download:hover{border-color:var(--accent);background:#F0EFFF}
  .error-box{padding:24px;border-radius:14px;background:#FCECEF;color:#702032}
  .error-box h2{margin:0 0 8px;font-size:1.2rem}.error-box p{margin:0}
  @media(max-width:760px){.shell{width:min(100% - 24px,680px);padding:42px 0 60px}.mast,.status-grid{grid-template-columns:1fr;gap:20px}.form-grid{display:block}.field{padding:24px 20px;border-right:0!important}.submit-row{align-items:stretch;flex-direction:column;padding:24px 20px}.primary{width:100%}.file-row{grid-template-columns:1fr}.result-head{align-items:flex-start;flex-direction:column-reverse}.status-card{padding:23px 20px}}
  @media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;animation:none!important;transition:none!important}}
`;

function documentStart(title: string, refresh = false): string {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${refresh ? '<noscript><meta http-equiv="refresh" content="6"></noscript>' : ''}<style>${baseStyles}</style></head><body><!--
THESIS: 要望から完成バナーまでを、一つの静かな制作卓として見せる。
OWN-WORLD: #F7F7FCの紙面、#10132Bの文字、#4433CCの操作色、境界線で組む白い面。
STORY: 利用者は素材と意図を渡し、制作工程を確認し、検証済み画像を受け取る。
FIRST VIEWPORT: 大きな見出しと説明を上段に置き、主操作を持つフォームを直下に広げる。
FORM: 仕様固定の単一制作フロー。seed key: pinned-studio-spec。
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, and DESIGN.md.
-->`;
}

/**
 * A true-to-scale thumbnail of the platform: canvas, safe zone, and any UI the
 * app paints on top.
 *
 * Drawn from the spec rather than hand-drawn, so it cannot disagree with what
 * the build actually does — and it is the fastest way to explain why X takes
 * three words and YouTube takes a sentence. The width is fixed and the height
 * follows the real aspect, which is exactly the comparison people need.
 */
const THUMB_WIDTH = 168;

function platformThumb(spec: PlatformSpec): string {
  const height = Math.round(THUMB_WIDTH / (spec.canvas.width / spec.canvas.height));
  const scaleX = THUMB_WIDTH / spec.canvas.width;
  const scaleY = height / spec.canvas.height;
  const place = (
    rect: { x: number; y: number; width: number; height: number },
    className: string
  ): string =>
    `<i class="${className}" style="left:${(rect.x * scaleX).toFixed(1)}px;top:${(rect.y * scaleY).toFixed(1)}px;` +
    `width:${(rect.width * scaleX).toFixed(1)}px;height:${(rect.height * scaleY).toFixed(1)}px"></i>`;
  return (
    `<span class="thumb-wrap"><span class="thumb" style="width:${THUMB_WIDTH}px;height:${height}px">` +
    place(spec.textSafe, 'safe') +
    spec.keepClear.map((item) => place(item.rect, 'ui')).join('') +
    '</span></span>'
  );
}

/** Numbers for the live readout under the picker. Words come from PLATFORM_JA. */
function platformFacts(spec: PlatformSpec): Record<string, string> {
  const ja = PLATFORM_JA[spec.id];
  return {
    name: ja.name,
    canvas: `${spec.canvas.width}×${spec.canvas.height}`,
    safe: `${spec.textSafe.width}×${spec.textSafe.height}`,
    mobile: `${spec.crops.mobile.width}×${spec.crops.mobile.height}`,
    cap: `${Math.round(spec.maxBytes / 1e6)}MB`,
    mode: '背景・人物・文字まで、すべてを1枚の画像として一度に描きます（文字は短いほど鮮明になります）。',
    ui:
      spec.keepClear.length > 0
        ? `${ja.ui ?? spec.keepClear.map((item) => item.name).join('・')}がバナーの上に重なるため、その領域は静かな背景にします。`
        : 'アプリのUIがバナーに重なることはありません。',
  };
}

function platformField(): string {
  const cards = Object.values(PLATFORMS)
    .map((spec) => {
      const ja = PLATFORM_JA[spec.id];
      return (
        `<label class="platform"><input type="radio" name="platform" value="${spec.id}"${spec.id === 'youtube' ? ' checked' : ''}>` +
        `<span class="platform-body">${platformThumb(spec)}` +
        `<span class="platform-name">${escapeHtml(ja.name)}</span>` +
        `<span class="platform-size">${spec.canvas.width} × ${spec.canvas.height}</span>` +
        `<span class="platform-note">${escapeHtml(ja.note)}</span></span></label>`
      );
    })
    .join('');
  const facts = Object.fromEntries(
    Object.values(PLATFORMS).map((spec) => [spec.id, platformFacts(spec)])
  );
  return (
    '<div class="field full"><span class="label" id="platform-heading">どの媒体のバナーですか？</span>' +
    '<span class="hint">選んだ媒体に合わせて、納品サイズ・安全表示範囲・検証用の切り取りが自動で切り替わります。</span>' +
    `<div class="platforms" role="radiogroup" aria-labelledby="platform-heading">${cards}</div>` +
    '<div class="platform-legend" aria-hidden="true">' +
    '<span><i class="swatch safe"></i>安全表示範囲（文字はこの中）</span>' +
    '<span><i class="swatch ui"></i>アプリのUIが重なる場所</span>' +
    '<span><i class="swatch bleed"></i>外側：切り取られる可能性のある余白</span>' +
    '</div>' +
    '<p class="platform-readout" id="platform-readout" aria-live="polite"></p>' +
    `<script id="platform-facts" type="application/json">${JSON.stringify(facts)}</script></div>`
  );
}

function aiNote(): string {
  return '<p class="ai-note">フォームはコピーと設定まで自動作成します。画像は Codex CLI の GPT Image 2 が生成し、Studio が表示範囲の検証まで自動で進めます。生成には数分かかる場合があります。</p>';
}

export function studioPageHtml(): string {
  return `${documentStart('バナースタジオ')}<main class="shell"><header class="mast"><h1>伝えたいことから、完成バナーまで。</h1><p class="intro">チャンネルの目的、掲載する言葉、参考素材をまとめてお預かりします。構成、描画、表示範囲の検証まで自動で進みます。</p></header><section class="panel" aria-labelledby="request-heading"><form id="request-form"><div class="form-grid">${platformField()}<div class="field"><label for="brief" id="request-heading">どんなバナーが必要ですか？</label><span class="hint">雰囲気、用途、届けたい印象を自由にお書きください。</span><textarea id="brief" name="brief" required placeholder="例：落ち着きと信頼感があり、新しい視聴者にも活動内容が一目で伝わるバナー"></textarea></div><div class="field"><label for="content">掲載したい内容</label><span class="hint">コピー、数字、実績、タグラインなどを入力してください。</span><textarea id="content" name="content" required placeholder="例：毎週金曜更新／登録者10万人／ものづくりを、もっと身近に。"></textarea></div><div class="field"><label for="channel">チャンネル名 / ブランド名</label><input id="channel" name="channel" type="text" required autocomplete="organization" placeholder="例：暮らしの工房"></div><div class="field"><label for="image-url">画像URL（任意）</label><input id="image-url" name="imageUrl" type="url" inputmode="url" placeholder="https://example.com/image.jpg"></div><div class="field full last"><label for="images">参考画像・写真</label><span class="hint">最大5点。各画像の用途を選んでください。</span><input id="images" type="file" multiple accept="image/*"><div id="file-kinds" class="file-kinds" aria-live="polite"></div></div></div><p id="form-error" class="form-error" role="alert"></p><div class="submit-row"><p class="privacy">画像と入力内容は、このパソコン内の制作フォルダーに保存されます。</p><button id="submit-button" class="primary" type="submit">作成を開始</button></div></form></section>${aiNote()}</main><script>
  const form = document.getElementById('request-form');
  const input = document.getElementById('images');
  const kinds = document.getElementById('file-kinds');
  const errorBox = document.getElementById('form-error');
  const button = document.getElementById('submit-button');
  let selectedFiles = [];
  const facts = JSON.parse(document.getElementById('platform-facts').textContent);
  const readout = document.getElementById('platform-readout');
  function selectedPlatform() {
    return (form.querySelector('input[name="platform"]:checked') || {}).value || 'youtube';
  }
  function paintReadout() {
    const f = facts[selectedPlatform()];
    readout.replaceChildren(
      Object.assign(document.createElement('span'), {
        innerHTML: '<b>' + f.name + '</b>：納品 ' + f.canvas + ' ／ 安全表示範囲 ' + f.safe +
          ' ／ スマートフォン確認 ' + f.mobile + ' ／ ファイル上限 ' + f.cap,
      }),
      Object.assign(document.createElement('span'), { textContent: f.mode }),
      Object.assign(document.createElement('span'), { textContent: f.ui })
    );
  }
  form.querySelectorAll('input[name="platform"]').forEach((radio) => {
    radio.addEventListener('change', paintReadout);
  });
  paintReadout();
  const imageHint = input.previousElementSibling;
  if (imageHint) imageHint.textContent = '画像URLを含め最大4点。各画像の用途を選んでください。';
  const kindOptions = '<option value="person">人物写真</option><option value="reference">参考デザイン</option><option value="background">背景素材</option>';
  input.addEventListener('change', () => {
    selectedFiles = Array.from(input.files || []);
    if (selectedFiles.length > 4) {
      selectedFiles = selectedFiles.slice(0, 4);
      errorBox.textContent = '参考画像は最大4点です。先頭の4点を使用します。';
      errorBox.classList.add('visible');
    }
    kinds.replaceChildren(...selectedFiles.map((file, index) => {
      const row = document.createElement('div'); row.className = 'file-row';
      const name = document.createElement('span'); name.className = 'file-name'; name.textContent = file.name;
      const select = document.createElement('select'); select.setAttribute('aria-label', file.name + ' の用途'); select.dataset.index = String(index); select.innerHTML = kindOptions;
      row.append(name, select); return row;
    }));
  });
  function readBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || '').split(',').pop() || '');
      reader.onerror = () => reject(new Error('画像を読み込めませんでした。'));
      reader.readAsDataURL(file);
    });
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault(); errorBox.classList.remove('visible'); button.disabled = true; button.textContent = '受付中…';
    try {
      if (selectedFiles.length + (form.imageUrl.value.trim() ? 1 : 0) > 4) {
        throw new Error('画像URLを含め、参考画像は合計4点までです。');
      }
      const files = await Promise.all(selectedFiles.map(async (file, index) => ({name:file.name,kind:kinds.querySelector('select[data-index="'+index+'"]')?.value || 'reference',dataBase64:await readBase64(file)})));
      const response = await fetch('/api/request', {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({brief:form.brief.value,content:form.content.value,channel:form.channel.value,platform:selectedPlatform(),imageUrl:form.imageUrl.value,files})});
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.id) throw new Error(payload.error || '受付に失敗しました。入力内容をご確認ください。');
      window.location.assign('/result/' + encodeURIComponent(payload.id));
    } catch (error) {
      errorBox.textContent = error instanceof Error ? error.message : '受付に失敗しました。もう一度お試しください。'; errorBox.classList.add('visible'); button.disabled = false; button.textContent = '作成を開始';
    }
  });
</script></body></html>`.replace(
    '最大5点。各画像の用途を選んでください。',
    '画像URLを含め最大4点。各画像の用途を選んでください。'
  );
}

/**
 * Percent complete, tolerating a status.json written before progress existed.
 *
 * A finished job is 100 whatever it recorded; a failed one is frozen wherever
 * it stopped, because pretending a dead job is at 100% is worse than a bar that
 * simply stops.
 */
function progressPercent(status: PipelineStatus): number {
  if (status.error) return Math.round(status.progress ?? 0);
  if (status.done) return 100;
  return Math.round(status.progress ?? 0);
}

/** Recovery copy must describe the failure that actually happened. */
function errorRecoveryMessage(error: string): string {
  if (
    /Image model returned \d+x\d+|delivers only a \d+x\d+ band|minimum is \d+x\d+/i.test(
      error
    )
  ) {
    return '画像生成モデルが必要な横長解像度を返しませんでした。文字数が原因ではありません。Studio は横長画像の再生成を自動で試みましたが、規定サイズに届きませんでした。時間をおいて同じ内容でもう一度お試しください。';
  }
  if (/safe|crop|clipp|切り取|表示範囲/i.test(error)) {
    return 'スマートフォン表示範囲に文字または重要な要素が収まりませんでした。掲載する文言を短くするか、要素数を減らしてもう一度お試しください。';
  }
  if (/timeout|制限時間|exceeded/i.test(error)) {
    return '画像生成が制限時間内に完了しませんでした。入力内容はそのままで、時間をおいてもう一度お試しください。';
  }
  return '入力内容をご確認のうえ、トップページからもう一度お試しください。問題が続く場合は、エラー内容を制作担当者にお知らせください。';
}

/**
 * The result page.
 *
 * It shows one thing while the job runs: how far along it is. The timestamped
 * production record that used to sit here listed model names, child-process
 * stderr, render warnings and internal stage names — engineering detail that
 * told the person waiting nothing they could act on, and read as a wall of
 * errors whenever a run was healthy but noisy. The log is still written to
 * `studio-requests/<id>/status.json` for diagnosis; it is simply not the
 * customer's view of their own banner.
 *
 * Progress arrives by polling `/api/status/<id>` — a few hundred bytes of JSON
 * — rather than by reloading the whole document. The old four-second meta
 * refresh re-downloaded the page, the stylesheet AND both finished banner JPEGs
 * every four seconds for as long as anyone left the tab open, which on a job
 * that had already produced its images was megabytes a minute of pure waste and
 * made the bar visibly stutter. The page now reloads exactly once: when the job
 * finishes.
 */
export function resultPageHtml(status: PipelineStatus, id: string): string {
  const refreshing = !status.done && !status.error;
  const heading = status.error ? '制作を完了できませんでした' : status.done ? 'バナーが完成しました' : 'バナーを制作しています';
  const percent = progressPercent(status);
  const cap = Math.max(percent, Math.round(status.progressCap ?? percent));
  /* The client creeps from `percent` toward `cap` on the stage's own clock, so
     a nine-minute render still shows a bar that moves. */
  const startedAt = Date.parse(status.stageStartedAt ?? '') || Date.now();
  const eta = Math.max(1, Math.round(status.stageEtaSeconds ?? 60));
  const progress =
    `<section class="status-card progress-card" aria-labelledby="progress-heading">` +
    `<h2 id="progress-heading">進行状況</h2>` +
    `<p class="progress-value"><span id="progress-number">${percent}</span><span class="progress-unit">%</span></p>` +
    `<div class="progress-track" role="progressbar" aria-labelledby="progress-heading" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" id="progress-bar"` +
    ` data-from="${percent}" data-cap="${cap}" data-started="${startedAt}" data-eta="${eta}" data-live="${refreshing ? '1' : '0'}" data-id="${escapeHtml(id)}">` +
    `<i class="progress-fill${status.error ? ' failed' : ''}" style="transform:scaleX(${percent / 100})"></i></div>` +
    `</section>`;
  const verdict = status.verdict
    ? `<div class="verdict ${status.verdict === 'PASS' ? 'pass' : 'fail'}">${status.verdict === 'PASS' ? '合格' : '要修正'}</div>`
    : `<p>${refreshing ? '<span class="pulse"></span>完成すると、ここに品質判定が表示されます。' : '品質判定はありません。'}</p>`;
  const error = status.error
    ? `<div class="error-box"><h2>エラーの内容</h2><p>${escapeHtml(status.error)}</p><p style="margin-top:12px">${escapeHtml(errorRecoveryMessage(status.error))}</p></div>`
    : '';
  let gallery = '';
  let downloads = '';
  if (status.files) {
    const spec = resolvePlatform(status.platform ?? 'youtube');
    const full = fileUrl(id, status.files.full);
    const mobile = fileUrl(id, status.files.mobile);
    const guides = fileUrl(id, status.files.guides);
    const master4k = status.files.master4k
      ? fileUrl(id, status.files.master4k)
      : '';
    gallery = `<section class="gallery" aria-label="完成画像"><figure class="banner-frame"><img src="${full}" alt="完成したバナーの全体画像"><figcaption><span>${escapeHtml(PLATFORM_JA[spec.id].name)}（全体）</span><span>${spec.canvas.width} × ${spec.canvas.height}</span></figcaption></figure><figure class="banner-frame"><img src="${mobile}" alt="スマートフォン表示範囲の確認画像"><figcaption><span>スマートフォン表示</span><span>${spec.crops.mobile.width} × ${spec.crops.mobile.height}</span></figcaption></figure></section>`;
    downloads = `<nav class="downloads" aria-label="ダウンロード"><a class="download" href="${full}" download>バナー全体をダウンロード</a>${master4k ? `<a class="download" href="${master4k}" download>4K解像度PNG（必要時は正規化）</a>` : ''}<a class="download" href="${mobile}" download>スマートフォン版をダウンロード</a><a class="download" href="${guides}" download>表示範囲ガイドをダウンロード</a></nav>`;
  }
  return `${documentStart(`${heading}｜バナースタジオ`, refreshing)}<main class="shell"><header class="result-head"><div><h1 class="status-title">${heading}</h1></div><a class="back" href="/">新しい依頼を作成</a></header>${error}<div class="status-grid"${error ? ' style="margin-top:20px"' : ''}>${progress}<aside class="status-card"><h2>品質判定</h2>${verdict}${downloads}</aside></div>${gallery}${aiNote()}</main><script>
  (function () {
    var bar = document.getElementById('progress-bar');
    var label = document.getElementById('progress-number');
    if (!bar || !label) return;
    var fill = bar.querySelector('.progress-fill');
    var from = Number(bar.dataset.from || 0);
    var cap = Number(bar.dataset.cap || from);
    var started = Number(bar.dataset.started || Date.now());
    var eta = Number(bar.dataset.eta || 60) * 1000;
    var live = bar.dataset.live === '1';
    var shownNow = from;
    function paint() {
      /* Asymptotic: the bar always moves and never touches the cap, so it
         cannot claim a stage finished before the server says so. */
      var elapsed = Math.max(0, Date.now() - started);
      var value = from + (cap - from) * (1 - Math.exp(-elapsed / eta));
      var shown = Math.max(shownNow, Math.min(cap, Math.round(value)));
      shownNow = shown;
      fill.style.transform = 'scaleX(' + (shown / 100) + ')';
      bar.setAttribute('aria-valuenow', String(shown));
      label.textContent = String(shown);
    }
    if (cap > from) { paint(); setInterval(paint, 900); }
    if (!live) return;
    /* Poll a few hundred bytes of JSON instead of reloading the document and
       both banner images. The page reloads exactly once, when the job ends. */
    var polling = false;
    setInterval(function () {
      if (polling) return;
      polling = true;
      fetch('/api/status/' + encodeURIComponent(bar.dataset.id), { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (s) {
          polling = false;
          if (!s) return;
          if (s.done || s.error) { window.location.reload(); return; }
          if (typeof s.progress === 'number' && s.progress > from) {
            from = s.progress;
            shownNow = Math.max(shownNow, s.progress);
            cap = Math.max(from, Number(s.progressCap) || from);
            started = Date.parse(s.stageStartedAt || '') || Date.now();
            eta = Math.max(1, Number(s.stageEtaSeconds) || 60) * 1000;
            paint();
          }
        })
        .catch(function () { polling = false; });
    }, 3000);
  })();
</script></body></html>`;
}
