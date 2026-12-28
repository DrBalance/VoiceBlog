// ─────────────────────────────────────────────────────────────
// renders.js — 3단계 맥 렌더 연결
//
//   /api/render-jobs    작업실(소유자)용: 렌더 보내기, 상태 보기, 취소·다시 하기, 맥 연결 상태
//   /api/render-worker  맥용: 한 건 가져가기, 진행 알리기, 영상 올릴 주소 받기, 완료·실패 알리기
//
// 맥은 서버에 먼저 묻기만 한다(바깥에서 맥으로 들어오는 접속 없음).
// 맥마다 토큰을 따로 두고(RENDER_WORKER_TOKENS="studio:토큰,macbook:토큰"),
// claim_render_job() SQL 함수가 행을 잠그고 가져가므로 두 대가 동시에 물어도 한 작업은 한 대만 맡는다.
// ─────────────────────────────────────────────────────────────
const crypto = require('crypto');
const express = require('express');
const yaml = require('js-yaml');
const { authMiddleware, supabase } = require('../middleware/auth');
const renderAssets = require('../services/renderAssets');
const placeMarks = require('../services/placeMarks');
const frameReview = require('../services/frameReview');

const OWNER_EMAIL = 'drbalance@naver.com';
const BUCKET = 'renders';
const ACTIVE = ['queued', 'rendering'];
const STALE_MINUTES = Number(process.env.RENDER_STALE_MINUTES || 15);
const LOG_MAX = 8000;

// 맥 이름 → 작업실에 보일 이름 (모르는 이름은 그대로)
const WORKER_LABELS = { studio: '집 Mac Studio', macbook: '한의원 MacBook Pro' };
const labelOf = (name) => (name ? WORKER_LABELS[name] || name : null);

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err.status && err.status !== 500) {
        return res.status(err.status).json({ error: err.message, code: err.code });
      }
      next(err);
    }
  };
}

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const JOB_FIELDS = 'id, piece_id, slug, status, worker_name, step, log_tail, error, attempts, video_path, video_bytes, video_seconds, claimed_at, heartbeat_at, finished_at, created_at, updated_at';

async function withVideoUrl(job) {
  const out = { ...job, worker_label: labelOf(job.worker_name) };
  if (job.status === 'done' && job.video_path) {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(job.video_path, 3600, {
      download: `${job.slug}.mp4`,
    });
    const { data: view } = await supabase.storage.from(BUCKET).createSignedUrl(job.video_path, 3600);
    out.video_url = view?.signedUrl || null;
    out.download_url = data?.signedUrl || null;
  }
  return out;
}

// ═════════════════════════════════════════════════════════════
// 작업실(소유자)용
// ═════════════════════════════════════════════════════════════
const ownerRouter = express.Router();

ownerRouter.use(authMiddleware, (req, res, next) => {
  if (req.user.email !== OWNER_EMAIL) return res.status(403).json({ error: '접근 권한이 없습니다.' });
  next();
});

// 맥 연결 상태
ownerRouter.get('/workers', handle(async (req, res) => {
  const { data, error } = await supabase.from('render_workers').select('*').order('name');
  if (error) throw error;
  const configured = parseTokens().map((t) => t.name);
  const seen = new Map((data || []).map((w) => [w.name, w]));
  const names = [...new Set([...configured, ...seen.keys()])];
  res.json({
    workers: names.map((name) => {
      const w = seen.get(name);
      return {
        name,
        label: labelOf(name),
        last_seen_at: w?.last_seen_at || null,
        current_job: w?.current_job || null,
        version: w?.version || null,
      };
    }),
    pollSeconds: 15,
  });
}));

// 한 글 묶음의 렌더 목록 (최근 것 먼저)
ownerRouter.get('/', handle(async (req, res) => {
  let q = supabase.from('render_jobs').select(JOB_FIELDS).eq('user_id', req.user.id)
    .order('created_at', { ascending: false }).limit(20);
  if (req.query.pieceId) q = q.eq('piece_id', req.query.pieceId);
  const { data, error } = await q;
  if (error) throw error;
  res.json({ jobs: await Promise.all((data || []).map(withVideoUrl)) });
}));

// 렌더 보내기: 저장된 쇼츠 대본을 그대로 대기열에 넣는다
ownerRouter.post('/', handle(async (req, res) => {
  const pieceId = String(req.body?.pieceId || '');
  const { data: piece, error } = await supabase.from('pieces').select('id, short_yaml')
    .eq('id', pieceId).eq('user_id', req.user.id).single();
  if (error || !piece) throw httpError(404, '글 묶음을 찾을 수 없습니다.');
  if (!piece.short_yaml || !piece.short_yaml.trim()) throw httpError(400, '저장된 쇼츠 대본이 없습니다.');

  let doc;
  try {
    doc = yaml.load(piece.short_yaml);
  } catch (e) {
    throw httpError(400, `대본 YAML을 읽지 못했습니다: ${e.message}`);
  }
  const slug = String(doc?.meta?.id || '');
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(slug)) {
    throw httpError(400, '대본의 meta.id가 영문 소문자·숫자·하이픈이어야 맥에서 폴더를 만들 수 있습니다.');
  }
  if (!Array.isArray(doc?.scenes) || !doc.scenes.length) throw httpError(400, '대본에 장면(scenes)이 없습니다.');

  const { data: active } = await supabase.from('render_jobs').select('id')
    .eq('piece_id', piece.id).in('status', ACTIVE).limit(1);
  if (active && active.length) throw httpError(409, '이 글의 렌더가 이미 대기 중이거나 진행 중입니다.');

  const { data: job, error: insErr } = await supabase.from('render_jobs').insert({
    user_id: req.user.id, piece_id: piece.id, slug, yaml: piece.short_yaml,
  }).select(JOB_FIELDS).single();
  if (insErr) throw insErr;
  res.json({ job: await withVideoUrl(job) });
}));

async function loadOwnJob(req) {
  const { data, error } = await supabase.from('render_jobs').select(JOB_FIELDS)
    .eq('id', req.params.id).eq('user_id', req.user.id).single();
  if (error || !data) throw httpError(404, '렌더 작업을 찾을 수 없습니다.');
  return data;
}

ownerRouter.post('/:id/cancel', handle(async (req, res) => {
  const job = await loadOwnJob(req);
  if (!ACTIVE.includes(job.status)) throw httpError(400, '대기 중이거나 진행 중인 작업만 멈출 수 있습니다.');
  const { data, error } = await supabase.from('render_jobs')
    .update({ status: 'cancelled', finished_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', job.id).in('status', ACTIVE).select(JOB_FIELDS).single();
  if (error) throw error;
  res.json({ job: await withVideoUrl(data) });
}));

// 실패·취소된 작업을 같은 대본으로 다시 대기열에
ownerRouter.post('/:id/retry', handle(async (req, res) => {
  const job = await loadOwnJob(req);
  if (!['failed', 'cancelled'].includes(job.status)) throw httpError(400, '멈춘 작업만 다시 보낼 수 있습니다.');
  if (job.piece_id) {
    const { data: active } = await supabase.from('render_jobs').select('id')
      .eq('piece_id', job.piece_id).in('status', ACTIVE).limit(1);
    if (active && active.length) throw httpError(409, '이 글의 렌더가 이미 대기 중이거나 진행 중입니다.');
  }
  const { data, error } = await supabase.from('render_jobs').update({
    status: 'queued', worker_name: null, step: null, log_tail: null, error: null, attempts: 0,
    claimed_at: null, heartbeat_at: null, finished_at: null, updated_at: new Date().toISOString(),
  }).eq('id', job.id).select(JOB_FIELDS).single();
  if (error) throw error;
  res.json({ job: await withVideoUrl(data) });
}));

// 이 작업 대본의 그림 상태 (만들어 둔 그림은 1시간 미리보기 주소)
ownerRouter.get('/:id/assets', handle(async (req, res) => {
  const { data: job, error } = await supabase.from('render_jobs').select('id, yaml')
    .eq('id', req.params.id).eq('user_id', req.user.id).single();
  if (error || !job) throw httpError(404, '렌더 작업을 찾을 수 없습니다.');
  const { assets, problems } = assetsOfYaml(job.yaml);
  const list = await renderAssets.inspectAssets(req.user.id, assets);
  const withUrls = await Promise.all(list.map(async (a) => ({
    ...a, url: a.storagePath ? await renderAssets.signedUrl(a.storagePath, 3600) : null,
  })));
  res.json({ assets: withUrls, problems, costPerImageUsd: renderAssets.COST_USD });
}));

// 그림 다시 만들기: 저장한 그림을 지우면 다음 렌더 때 새로 만든다 (그 그림을 참고한 그림도 함께)
ownerRouter.post('/assets/forget', handle(async (req, res) => {
  const key = String(req.body?.cacheKey || '');
  if (!/^(h|keep):[a-z0-9._-]{1,90}$/i.test(key)) throw httpError(400, '그림 열쇠가 올바르지 않습니다.');
  const removed = await renderAssets.forgetAsset(req.user.id, key);
  res.json({ removed });
}));

function assetsOfYaml(src) {
  let doc;
  try {
    doc = yaml.load(src);
  } catch (e) {
    throw httpError(400, `대본 YAML을 읽지 못했습니다: ${e.message}`);
  }
  return renderAssets.normalizeAssets(doc);
}

// ═════════════════════════════════════════════════════════════
// 맥용
// ═════════════════════════════════════════════════════════════
function parseTokens() {
  return String(process.env.RENDER_WORKER_TOKENS || '')
    .split(',').map((s) => s.trim()).filter(Boolean)
    .map((pair) => {
      const i = pair.indexOf(':');
      return i > 0 ? { name: pair.slice(0, i).trim(), token: pair.slice(i + 1).trim() } : null;
    })
    .filter((t) => t && /^[a-z0-9-]{1,30}$/.test(t.name) && t.token.length >= 24);
}

function sameSecret(a, b) {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function workerAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  const hit = token && parseTokens().find((t) => sameSecret(t.token, token));
  if (!hit) return res.status(401).json({ error: '맥 토큰이 맞지 않습니다.' });
  req.worker = hit.name;
  next();
}

async function touchWorker(name, currentJob, version) {
  await supabase.from('render_workers').upsert({
    name, last_seen_at: new Date().toISOString(), current_job: currentJob || null, version: version || null,
  });
}

const workerRouter = express.Router();
workerRouter.use(workerAuth);

// 한 건 가져가기. 일이 없으면 204.
workerRouter.post('/claim', handle(async (req, res) => {
  const version = String(req.body?.version || '').slice(0, 40);
  const { data, error } = await supabase.rpc('claim_render_job', {
    p_worker: req.worker, p_stale_minutes: STALE_MINUTES,
  });
  if (error) throw error;
  const job = Array.isArray(data) ? data[0] : data;
  await touchWorker(req.worker, job?.id, version);
  if (!job) return res.status(204).end();
  res.json({ job: { id: job.id, slug: job.slug, yaml: job.yaml, attempts: job.attempts } });
}));

async function loadWorkerJob(req) {
  const { data, error } = await supabase.from('render_jobs')
    .select('id, user_id, slug, status, worker_name')
    .eq('id', req.params.id).single();
  if (error || !data) throw httpError(404, '렌더 작업을 찾을 수 없습니다.');
  if (data.worker_name !== req.worker) throw httpError(409, '이 맥이 맡은 작업이 아닙니다.');
  return data;
}

// 진행 알리기. 작업실에서 멈췄으면 stop: true로 답한다.
workerRouter.post('/jobs/:id/progress', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  await touchWorker(req.worker, job.id, String(req.body?.version || '').slice(0, 40));
  if (job.status !== 'rendering') return res.json({ stop: true, status: job.status });
  const patch = { heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString() };
  if (req.body?.step) patch.step = String(req.body.step).slice(0, 60);
  if (req.body?.log != null) patch.log_tail = String(req.body.log).slice(-LOG_MAX);
  await supabase.from('render_jobs').update(patch).eq('id', job.id).eq('status', 'rendering');
  res.json({ stop: false });
}));

// 영상 올릴 주소 (2시간 유효, 서버를 거치지 않고 저장소로 바로 올림)
workerRouter.post('/jobs/:id/upload-url', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  if (job.status !== 'rendering') throw httpError(409, '진행 중인 작업이 아닙니다.');
  const storagePath = `${job.user_id}/${job.id}/${job.slug}.mp4`;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(storagePath, { upsert: true });
  if (error) throw error;
  res.json({ path: storagePath, signedUrl: data.signedUrl });
}));

// 렌더 전에: 이 작업 대본의 그림 목록과, 서버에 이미 있는지
workerRouter.get('/jobs/:id/assets', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  if (job.status !== 'rendering') throw httpError(409, '진행 중인 작업이 아닙니다.');
  const { data } = await supabase.from('render_jobs').select('yaml').eq('id', job.id).single();
  const { assets, problems } = assetsOfYaml(data?.yaml || '');
  const list = await renderAssets.inspectAssets(job.user_id, assets);
  res.json({
    assets: list.map((a) => ({ file: a.file, cached: a.cached, transparent: a.transparent, keep: a.keep, ref: a.ref })),
    problems,
  });
}));

// 그림 한 장 준비: 있으면 그대로, 없으면 만든다. 맥은 돌려받은 주소(2시간)에서 내려받는다.
// 만드는 데 수십 초가 걸릴 수 있으니 맥은 넉넉히(3분) 기다린다.
workerRouter.post('/jobs/:id/assets/ensure', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  if (job.status !== 'rendering') throw httpError(409, '진행 중인 작업이 아닙니다.');
  const file = String(req.body?.file || '');
  const { data } = await supabase.from('render_jobs').select('yaml').eq('id', job.id).single();
  const { assets } = assetsOfYaml(data?.yaml || '');
  const index = assets.findIndex((a) => a.file.toLowerCase() === file.toLowerCase());
  if (index < 0) throw httpError(404, `대본에 "${file}" 그림이 없습니다.`);
  await supabase.from('render_jobs').update({
    step: `그림 준비 ${index + 1}/${assets.length}`, heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('status', 'rendering');
  const out = await renderAssets.ensureAsset({ userId: job.user_id, assets, file, jobId: job.id });
  res.json({ file: out.file, cached: out.cached, url: await renderAssets.signedUrl(out.storagePath, 7200) });
}));

// 그림이 다 준비된 뒤 한 번: Claude가 그림을 보고 확대할 곳·강조 표시 위치를 맞춘 대본을 돌려준다.
// 고친 대본은 작업에 저장해 다시 하기 때 또 부르지 않는다. 실패해도 렌더는 원래 대본으로 계속한다.
workerRouter.post('/jobs/:id/place', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  if (job.status !== 'rendering') throw httpError(409, '진행 중인 작업이 아닙니다.');
  const { data } = await supabase.from('render_jobs').select('yaml').eq('id', job.id).single();
  await supabase.from('render_jobs').update({
    step: '그림 보고 위치 맞추기', heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('status', 'rendering');
  let out;
  try {
    out = await placeMarks.placeScript({ userId: job.user_id, yamlText: data?.yaml || '' });
  } catch (err) {
    return res.json({ yaml: null, changed: 0, notes: [], error: String(err.message || err).slice(0, 300) });
  }
  if (out.yaml) {
    await supabase.from('render_jobs').update({ yaml: out.yaml, updated_at: new Date().toISOString() })
      .eq('id', job.id).eq('status', 'rendering');
  }
  res.json(out);
}));

// 렌더 후 점검: 맥이 화면표(JPEG base64)·숫자 점검·장면 시각·렌더한 대본을 보낸다.
// Claude가 점검표로 보고, 고칠 곳이 있으면 배치·카메라 칸만 고친 대본을 돌려준다(1회차만).
// 실패해도 맥은 그대로 올린다. 점검 결과는 맥 기록에 남는다.
workerRouter.post('/jobs/:id/review', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  if (job.status !== 'rendering') throw httpError(409, '진행 중인 작업이 아닙니다.');
  const sheet = String(req.body?.sheet || '');
  if (!sheet || sheet.length > 5 * 1024 * 1024 || !/^[A-Za-z0-9+/=]+$/.test(sheet.slice(0, 200))) throw httpError(400, '화면표 그림이 없거나 너무 큽니다.');
  await supabase.from('render_jobs').update({
    step: '화면 점검', heartbeat_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  }).eq('id', job.id).eq('status', 'rendering');
  try {
    const out = await frameReview.reviewFrames({
      userId: job.user_id,
      sheetB64: sheet,
      numbers: req.body?.numbers || {},
      timeline: req.body?.timeline || null,
      script: String(req.body?.script || ''),
      round: Number(req.body?.round) || 1,
    });
    if (out.yaml) {
      await supabase.from('render_jobs').update({ yaml: out.yaml, updated_at: new Date().toISOString() })
        .eq('id', job.id).eq('status', 'rendering');
    }
    res.json(out);
  } catch (err) {
    res.json({ verdict: 'pass', issues: [], yaml: null, error: String(err.message || err).slice(0, 300) });
  }
}));

workerRouter.post('/jobs/:id/complete', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  if (job.status !== 'rendering') throw httpError(409, '진행 중인 작업이 아닙니다.');
  const storagePath = `${job.user_id}/${job.id}/${job.slug}.mp4`;
  const now = new Date().toISOString();
  const { data, error } = await supabase.from('render_jobs').update({
    status: 'done', step: '완료', error: null, video_path: storagePath,
    video_bytes: Number(req.body?.bytes) || null,
    video_seconds: Number(req.body?.seconds) || null,
    log_tail: req.body?.log != null ? String(req.body.log).slice(-LOG_MAX) : undefined,
    finished_at: now, heartbeat_at: now, updated_at: now,
  }).eq('id', job.id).eq('status', 'rendering').select('piece_id').single();
  if (error) throw error;
  if (data?.piece_id) {
    await supabase.from('pieces').update({ stage: 'done', updated_at: now }).eq('id', data.piece_id);
  }
  await touchWorker(req.worker, null);
  res.json({ ok: true });
}));

workerRouter.post('/jobs/:id/fail', handle(async (req, res) => {
  const job = await loadWorkerJob(req);
  const now = new Date().toISOString();
  if (job.status === 'rendering') {
    await supabase.from('render_jobs').update({
      status: 'failed',
      error: String(req.body?.error || '맥에서 렌더가 실패했습니다.').slice(0, 2000),
      log_tail: req.body?.log != null ? String(req.body.log).slice(-LOG_MAX) : undefined,
      finished_at: now, heartbeat_at: now, updated_at: now,
    }).eq('id', job.id).eq('status', 'rendering');
  }
  await touchWorker(req.worker, null);
  res.json({ ok: true });
}));

module.exports = { ownerRouter, workerRouter, parseTokens };
