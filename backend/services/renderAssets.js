// ─────────────────────────────────────────────────────────────
// renderAssets.js — 렌더용 그림을 서버가 만들어 주고, 한 번 만든 그림은 다시 쓴다
//
// 맥 작업기가 작업을 가져가면, 대본의 required_assets 그림마다 서버에 요청한다.
// 서버는 OpenAI 이미지 API로 그림을 만들어 renders 버킷에 두고(맥은 키가 없어도 됨),
// 같은 그림 요청이 다시 오면 새로 만들지 않고 저장해 둔 것을 내려준다.
//
// required_assets 한 줄:
//   - file: "man-backpain.png"      # 맥 프로젝트 assets/ 안에 저장될 이름
//     prompt: "…"                   # 이미지 생성 프롬프트
//     transparent: true             # 선택. 오려 낸 인물·소품(투명 배경 PNG). 기본 false(배경 있는 장면 그림)
//     size: "1024x1536"             # 선택. 1024x1024 | 1024x1536(기본) | 1536x1024
//     ref: "man-stepout.png"        # 선택. 같은 사람·같은 옷으로 맞출 앞 그림(같은 목록 안의 file)
//     keep: true                    # 선택. 고정 모델처럼 영상마다 다시 쓰는 그림. 이름(file)으로 한 번만 만든다
//
// 비용은 그림 한 장마다 어림값(RENDER_ASSET_COST_USD)으로 ai_usage에 적고,
// 한 달 상한(AI_MONTHLY_CAP_USD)을 넘으면 만들지 않는다(aiBudget).
// ─────────────────────────────────────────────────────────────
const crypto = require('crypto');
const OpenAI = require('openai');
const { supabase } = require('../middleware/auth');
const budget = require('./aiBudget');

const BUCKET = 'renders';
const SIZES = ['1024x1024', '1024x1536', '1536x1024'];
const DEFAULT_SIZE = '1024x1536';
const TRANSPARENT_SUPPORTED = process.env.IMAGEGEN_TRANSPARENT !== 'false';
const MODEL = process.env.RENDER_ASSET_MODEL || process.env.IMAGEGEN_MODEL
  || (TRANSPARENT_SUPPORTED ? 'gpt-image-2.5-flare' : 'gpt-image-2');
const QUALITY = process.env.RENDER_ASSET_QUALITY || 'medium';
const COST_USD = parseFloat(process.env.RENDER_ASSET_COST_USD)
  || parseFloat(process.env.AI_IMAGE_COST_USD) || 0.06;
const MAX_ASSETS = 24;

let openaiClient = null;
function openai() {
  if (!openaiClient) openaiClient = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return openaiClient;
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const FILE_RE = /^[a-z0-9][a-z0-9._-]{0,80}\.png$/i;

// 대본(YAML을 읽은 객체)에서 그림 목록을 고르게 정리한다. 잘못된 줄은 problems에 모은다.
function normalizeAssets(doc) {
  const list = Array.isArray(doc?.required_assets) ? doc.required_assets : [];
  const assets = [];
  const problems = [];
  const seen = new Set();
  list.slice(0, MAX_ASSETS).forEach((a, i) => {
    const n = i + 1;
    const file = String(a?.file || '').trim();
    const prompt = String(a?.prompt || '').trim();
    if (!FILE_RE.test(file)) { problems.push(`${n}번 그림 파일 이름 "${file}"은 영문·숫자·하이픈과 .png만 쓸 수 있습니다.`); return; }
    if (seen.has(file.toLowerCase())) { problems.push(`${n}번 그림 "${file}"이 목록에 두 번 있습니다.`); return; }
    if (!prompt) { problems.push(`${n}번 그림 "${file}"에 prompt가 없습니다.`); return; }
    const size = SIZES.includes(String(a?.size)) ? String(a.size) : DEFAULT_SIZE;
    seen.add(file.toLowerCase());
    assets.push({
      file,
      prompt: prompt.slice(0, 3000),
      size,
      transparent: a?.transparent === true,
      ref: a?.ref ? String(a.ref).trim() : null,
      keep: a?.keep === true,
    });
  });
  if (list.length > MAX_ASSETS) problems.push(`그림은 한 영상에 ${MAX_ASSETS}장까지만 만듭니다.`);
  const files = new Set(assets.map((a) => a.file.toLowerCase()));
  for (const a of assets) {
    if (a.ref && !files.has(a.ref.toLowerCase())) {
      problems.push(`"${a.file}"의 ref "${a.ref}"가 목록에 없어 참고 없이 만듭니다.`);
      a.ref = null;
    }
  }
  return { assets, problems };
}

// 영상 그림은 실사 사진 느낌이 기본이다(카드뉴스의 웹툰풍 지시문·기준 그림은 쓰지 않는다).
// 프롬프트가 일러스트·도해를 직접 청하면 그대로 둔다.
const DRAWN = /illustrat|drawing|diagram|cartoon|webtoon|sketch|line art|일러스트|그림체|손그림|도해|웹툰|만화/i;
const PHOTO_STYLE = 'Style: photorealistic photograph, natural skin and materials, soft studio lighting. Not an illustration, not cartoon, anime or webtoon style.';

function finalPrompt(asset, hasRef) {
  const parts = [asset.prompt];
  if (!DRAWN.test(asset.prompt)) parts.push(PHOTO_STYLE);
  if (hasRef) parts.push('A reference image is provided: keep the same person, face, hair and clothes, and the same photographic style.');
  parts.push('No text, letters, numbers, logos or watermarks in the image.');
  parts.push(asset.transparent
    ? 'Background: fully transparent, subject only (no background, no backdrop, no floor shadow).'
    : 'Background: simple and opaque.');
  return parts.join('\n\n');
}

// 같은 그림인지 가리는 열쇠. keep 그림은 이름만으로, 나머지는 내용(프롬프트·크기·참고 그림)으로.
function cacheKey(asset, refKey) {
  if (asset.keep) return `keep:${asset.file.toLowerCase()}`;
  const h = crypto.createHash('sha256')
    .update([MODEL, finalPrompt(asset, !!refKey), asset.size, asset.transparent ? 't' : 'o', refKey || ''].join('\n'))
    .digest('hex');
  return `h:${h.slice(0, 40)}`;
}

function storagePathFor(userId, key) {
  const safe = key.replace(/[^a-z0-9._-]/gi, '_');
  return `assets/${userId}/${safe}.png`;
}

async function findCached(userId, key) {
  const { data, error } = await supabase.from('render_assets').select('*')
    .eq('user_id', userId).eq('cache_key', key).maybeSingle();
  if (error) throw error;
  return data || null;
}

async function download(path) {
  const { data, error } = await supabase.storage.from(BUCKET).download(path);
  if (error || !data) throw httpError(500, `저장된 그림을 읽지 못했습니다: ${path}`);
  return Buffer.from(await data.arrayBuffer());
}

async function signedUrl(path, seconds = 7200) {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, seconds);
  if (error) throw error;
  return data.signedUrl;
}

async function generate(asset, refBuffer) {
  const params = {
    model: MODEL,
    n: 1,
    output_format: 'png',
    size: asset.size,
    quality: QUALITY,
    prompt: finalPrompt(asset, !!refBuffer),
  };
  if (TRANSPARENT_SUPPORTED) params.background = asset.transparent ? 'transparent' : 'opaque';
  const response = refBuffer
    ? await openai().images.edit({ ...params, image: new File([new Blob([refBuffer], { type: 'image/png' })], 'reference.png', { type: 'image/png' }) })
    : await openai().images.generate(params);
  const b64 = response?.data?.[0]?.b64_json;
  if (!b64) throw httpError(502, '이미지 API가 그림을 돌려주지 않았습니다.');
  return Buffer.from(b64, 'base64');
}

// 그림 하나를 준비한다(있으면 다시 쓰고, 없으면 만든다). ref 그림은 먼저 준비한다.
// 돌려주는 값: { file, cacheKey, storagePath, cached, costUsd }
async function ensureAsset({ userId, assets, file, jobId, depth = 0 }) {
  const asset = assets.find((a) => a.file.toLowerCase() === String(file).toLowerCase());
  if (!asset) throw httpError(404, `대본에 "${file}" 그림이 없습니다.`);
  if (depth > 3) throw httpError(400, `"${file}"의 ref가 너무 깊게 이어져 있습니다.`);

  let refRow = null;
  if (asset.ref && asset.ref.toLowerCase() !== asset.file.toLowerCase()) {
    refRow = await ensureAsset({ userId, assets, file: asset.ref, jobId, depth: depth + 1 });
  }
  const key = cacheKey(asset, refRow?.cacheKey);

  const hit = await findCached(userId, key);
  if (hit) return { file: asset.file, cacheKey: key, storagePath: hit.storage_path, cached: true, costUsd: 0 };

  await budget.assertBudget(COST_USD);
  const refBuffer = refRow ? await download(refRow.storagePath) : null;
  const buffer = await generate(asset, refBuffer);
  await budget.record({ userId, feature: 'render_asset', model: MODEL, costUsd: COST_USD });

  const path = storagePathFor(userId, key);
  const { error: upErr } = await supabase.storage.from(BUCKET)
    .upload(path, buffer, { contentType: 'image/png', upsert: true });
  if (upErr) throw upErr;

  const { error: insErr } = await supabase.from('render_assets').upsert({
    user_id: userId,
    cache_key: key,
    file: asset.file,
    prompt: asset.prompt,
    size: asset.size,
    transparent: asset.transparent,
    keep: asset.keep,
    ref_key: refRow?.cacheKey || null,
    model: MODEL,
    storage_path: path,
    bytes: buffer.length,
    cost_usd: COST_USD,
    job_id: jobId || null,
    created_at: new Date().toISOString(),
  }, { onConflict: 'user_id,cache_key' });
  if (insErr) throw insErr;

  return { file: asset.file, cacheKey: key, storagePath: path, cached: false, costUsd: COST_USD };
}

// 만들지 않고 지금 상태만 본다(맥이 시작 전에 몇 장을 새로 만들지 알 수 있게).
async function inspectAssets(userId, assets) {
  const keys = new Map();
  const keyOf = (a) => {
    if (keys.has(a.file)) return keys.get(a.file);
    const ref = a.ref ? assets.find((x) => x.file.toLowerCase() === a.ref.toLowerCase()) : null;
    const k = cacheKey(a, ref && ref !== a ? keyOf(ref) : null);
    keys.set(a.file, k);
    return k;
  };
  const out = [];
  for (const a of assets) {
    const key = keyOf(a);
    const hit = await findCached(userId, key);
    out.push({ file: a.file, cacheKey: key, cached: !!hit, storagePath: hit?.storage_path || null, transparent: a.transparent, keep: a.keep, ref: a.ref });
  }
  return out;
}

// 원장님이 "다시 만들기"를 누르면 저장해 둔 그림을 잊는다. 다음 렌더 때 새로 만든다.
// 이 그림을 참고(ref)로 만든 그림도 함께 잊는다. 같은 사람이 새 얼굴로 바뀌면 뒤 그림도 맞춰야 하므로.
async function forgetAsset(userId, cacheKeyValue, depth = 0) {
  const { data, error } = await supabase.from('render_assets').delete()
    .eq('user_id', userId).eq('cache_key', cacheKeyValue).select('storage_path');
  if (error) throw error;
  const paths = (data || []).map((r) => r.storage_path).filter(Boolean);
  if (paths.length) await supabase.storage.from(BUCKET).remove(paths);
  let count = paths.length;
  if (depth < 3) {
    const { data: kids } = await supabase.from('render_assets').select('cache_key')
      .eq('user_id', userId).eq('ref_key', cacheKeyValue);
    for (const k of kids || []) count += await forgetAsset(userId, k.cache_key, depth + 1);
  }
  return count;
}

module.exports = {
  normalizeAssets, ensureAsset, inspectAssets, forgetAsset, signedUrl, download, cacheKey, finalPrompt,
  COST_USD, MODEL,
};
