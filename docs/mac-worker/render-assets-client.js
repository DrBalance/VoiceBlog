// ─────────────────────────────────────────────────────────────
// render-assets-client.js — 맥 렌더 작업기(dr-balance-video pipeline/tools/render-worker.js)에 붙일 코드
//
// 작업을 가져온(claim) 뒤, 렌더 전에 한 번 부른다:
//
//   const { fetchRenderAssets } = require('./render-assets-client');
//   await fetchRenderAssets({
//     server: process.env.VOICEBLOG_API_URL,        // 예: https://…railway.app (끝의 / 없이)
//     token: process.env.RENDER_WORKER_TOKEN,       // 이 맥의 토큰 (RENDER_WORKER_TOKENS에 넣은 값)
//     jobId: job.id,
//     destDir: path.join(projectDir, 'assets'),     // 렌더러가 그림을 찾는 폴더
//     log: (line) => console.log(line),
//   });
//
// 대본의 required_assets 그림을 하나씩 서버에 요청한다. 서버에 이미 있으면 바로 받고,
// 없으면 서버가 OpenAI로 만들어 준다(한 장에 수십 초). 맥에는 OpenAI 키가 필요 없다.
// 이미 assets/에 같은 이름 파일이 있으면(원장님이 직접 넣은 그림) 건드리지 않는다.
// Node 18 이상(내장 fetch). 바깥 패키지는 쓰지 않는다.
// ─────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');

const ENSURE_TIMEOUT_MS = 3 * 60 * 1000;

async function call(server, token, method, route, body, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${server}/api/render-worker${route}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `서버 응답 ${res.status}`);
      err.status = res.status;
      err.code = data.code;
      throw err;
    }
    return data;
  } finally {
    clearTimeout(t);
  }
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`그림 내려받기 실패 ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const tmp = `${file}.part`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
  return buf.length;
}

async function fetchRenderAssets({ server, token, jobId, destDir, log = () => {} }) {
  if (!server || !token) throw new Error('VOICEBLOG_API_URL과 RENDER_WORKER_TOKEN이 필요합니다.');
  fs.mkdirSync(destDir, { recursive: true });
  const { assets, problems } = await call(server, token, 'GET', `/jobs/${jobId}/assets`);
  (problems || []).forEach((p) => log(`[그림] 확인: ${p}`));
  if (!assets.length) { log('[그림] 대본에 서버가 만들 그림이 없습니다.'); return { made: 0, cached: 0, skipped: 0 }; }

  let made = 0; let cached = 0; let skipped = 0;
  for (let i = 0; i < assets.length; i++) {
    const a = assets[i];
    const target = path.resolve(destDir, a.file);
    if (path.dirname(target) !== path.resolve(destDir)) throw new Error(`이상한 파일 이름: ${a.file}`);
    if (fs.existsSync(target)) { skipped++; log(`[그림] ${i + 1}/${assets.length} ${a.file}: 이미 폴더에 있어 그대로 씀`); continue; }
    log(`[그림] ${i + 1}/${assets.length} ${a.file}: ${a.cached ? '서버에 있음, 받는 중' : '서버에서 만드는 중'}`);
    let out;
    try {
      out = await call(server, token, 'POST', `/jobs/${jobId}/assets/ensure`, { file: a.file }, ENSURE_TIMEOUT_MS);
    } catch (err) {
      if (err.code === 'AI_BUDGET_EXCEEDED') throw new Error(`이번 달 AI 사용 상한에 닿아 그림을 만들지 못했습니다: ${err.message}`);
      throw new Error(`${a.file} 준비 실패: ${err.message}`);
    }
    const bytes = await download(out.url, target);
    if (out.cached) cached++; else made++;
    log(`[그림] ${a.file}: ${out.cached ? '저장된 그림' : '새로 만든 그림'} ${(bytes / 1024).toFixed(0)}KB`);
  }
  log(`[그림] 끝: 새로 만듦 ${made}, 저장된 그림 ${cached}, 폴더에 있던 그림 ${skipped}`);
  return { made, cached, skipped };
}

module.exports = { fetchRenderAssets };
