// routes/style.js
// ─────────────────────────────────────────────────────────────
// 글 점검 (instagram-agent-skill의 ig-human · ig-reel · ig-viral을 한국어로 옮긴 것)
//   POST /api/style/check           AI 티 점검: 자동 정리 + 표시 + 다섯 가지 점수 (API 호출 없음)
//   POST /api/style/rewrite         표시된 곳을 가벼운 모델로 다듬고 다시 점수
//   POST /api/style/hooks/score     첫 줄 여러 개 점수 매겨 줄 세우기 (API 호출 없음)
//   POST /api/style/hooks/generate  글로 첫 줄 3개 만들기 (가벼운 모델) + 점수
//   POST /api/style/outliers        붙여 넣은 표로 잘 된 글 고르기 (API 호출 없음)
//   GET  /api/style/formulas        첫 줄 틀 16가지
// 규칙과 단어 목록: skills/korean-human-style/
// ─────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const express = require('express');
const { authMiddleware } = require('../middleware/auth');
const { generateText } = require('../services/claudeText');
const ks = require('../services/koreanStyle');

const router = express.Router();
const OWNER_EMAIL = 'drbalance@naver.com';
const KINDS = ['blog', 'thread', 'short', 'any'];
const MAX_TEXT = 40000;

function ownerOnly(req, res, next) {
  if (req.user.email !== OWNER_EMAIL) return res.status(403).json({ error: '접근 권한이 없습니다.' });
  next();
}

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err.status && err.status !== 500) return res.status(err.status).json({ error: err.message, code: err.code });
      next(err);
    }
  };
}

router.use(authMiddleware, ownerOnly);

const kindOf = (k) => (KINDS.includes(k) ? k : 'any');
const textOf = (v) => String(v ?? '').slice(0, MAX_TEXT);

let rulesCache = null;
function rewriteRules() {
  if (rulesCache) return rulesCache;
  const md = fs.readFileSync(path.join(__dirname, '..', 'skills', 'korean-human-style', 'SKILL.md'), 'utf8');
  const m = md.match(/<!-- rewrite-rules:start -->([\s\S]*?)<!-- rewrite-rules:end -->/);
  rulesCache = (m ? m[1] : '').trim();
  return rulesCache;
}

function report(text, kind) {
  const cleaned = ks.humanize(text, { kind });
  return {
    cleaned: cleaned.text,
    changes: cleaned.changes,
    flags: cleaned.flags,
    before: ks.detect(text, { kind }),
    after: ks.detect(cleaned.text, { kind }),
    hook: kind === 'blog' ? null : ks.scoreHook(ks.firstLine(cleaned.text)),
  };
}

// ── AI 티 점검 ──────────────────────────────────────────────
router.post('/check', handle(async (req, res) => {
  const text = textOf(req.body?.text);
  if (!text.trim()) return res.status(400).json({ error: '점검할 글을 넣어 주세요.' });
  res.json(report(text, kindOf(req.body?.kind)));
}));

// ── 표시된 곳 다듬기 ────────────────────────────────────────
router.post('/rewrite', handle(async (req, res) => {
  const kind = kindOf(req.body?.kind);
  const text = textOf(req.body?.text);
  if (!text.trim()) return res.status(400).json({ error: '다듬을 글을 넣어 주세요.' });

  const first = report(text, kind);
  const flagLines = first.flags.slice(0, 30).map((f) => `- ${f.name}: "${f.line}" → ${f.fix}`).join('\n');
  const weak = first.after.weakest ? `가장 약한 점검: ${first.after.weakest.label}. ${first.after.weakest.tip}` : '';
  const what = { blog: '네이버 블로그 글', thread: '스레드 글', short: '쇼츠 대본', any: '글' }[kind];

  const { text: out } = await generateText({
    tier: 'light',
    feature: 'style_rewrite',
    userId: req.user.id,
    system: `당신은 한의사 원장의 글을 원장 말투로 다듬는 편집자입니다.\n\n${rewriteRules()}\n\n다듬은 글 본문만 출력합니다. 설명이나 머리말을 붙이지 않습니다.`,
    prompt: `아래 ${what}에서 AI가 쓴 것처럼 읽히는 곳을 고쳐 주세요.
${flagLines ? `\n점검에서 걸린 곳:\n${flagLines}\n` : ''}${weak ? `\n${weak}\n` : ''}
글 길이는 비슷하게 유지합니다${kind === 'thread' ? ' (공백 포함 500자 이내)' : ''}.

[글]
${first.cleaned}`,
  });

  const second = report(out, kind);
  res.json({
    text: second.cleaned,
    before: first.before,
    after: second.after,
    flags: second.flags,
    changes: second.changes,
    hook: second.hook,
  });
}));

// ── 첫 줄 점수 ─────────────────────────────────────────────
router.post('/hooks/score', handle(async (req, res) => {
  const raw = req.body?.hooks;
  const lines = Array.isArray(raw) ? raw : String(raw || '').split('\n');
  const ranked = ks.rankHooks(lines.map((l) => String(l).slice(0, 300)));
  if (!ranked.length) return res.status(400).json({ error: '첫 줄을 한 줄에 하나씩 넣어 주세요.' });
  res.json({ hooks: ranked });
}));

// ── 첫 줄 3개 만들기 ───────────────────────────────────────
function formulaBrief() {
  const { hooks } = ks.hookFormulas();
  return hooks.map((h) => `${h.id}. ${h.name} — 틀: ${h.template} / 예: ${h.example} / 화면: ${h.on_screen} / 함정: ${h.trap}`).join('\n');
}

function parseHookJson(text) {
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[0]);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

router.post('/hooks/generate', handle(async (req, res) => {
  const kind = kindOf(req.body?.kind);
  const text = textOf(req.body?.text).slice(0, 12000);
  if (!text.trim()) return res.status(400).json({ error: '첫 줄을 만들 글을 넣어 주세요.' });
  const { rules } = ks.hookFormulas();
  const where = { thread: '스레드 글의 첫 줄', short: '쇼츠 영상의 첫 내레이션(3초 안)', blog: '네이버 블로그 글의 제목', any: '글의 첫 줄' }[kind];

  const { text: out } = await generateText({
    tier: 'light',
    feature: 'style_hooks',
    userId: req.user.id,
    system: `당신은 한의사 원장의 ${where}을 쓰는 작가입니다.

원칙:
${rules.map((r) => `- ${r}`).join('\n')}
- 글에 없는 사실이나 숫자를 지어내지 않습니다. 숫자가 꼭 필요한데 글에 없으면 {{숫자}}로 비워 둡니다.

첫 줄 틀:
${formulaBrief()}`,
    prompt: `아래 글에 맞는 틀 세 가지를 서로 다르게 골라 ${where}을 하나씩 써 주세요.
JSON 배열만 출력합니다: [{"formula_id": 번호, "spoken": "첫 문장", "on_screen": "화면 글자 16자 안팎", "why": "이 틀을 고른 이유 한 문장"}]

[글]
${text}`,
  });

  const items = parseHookJson(out).slice(0, 3).filter((x) => x && x.spoken);
  if (!items.length) return res.status(502).json({ error: '첫 줄을 만들지 못했습니다. 다시 시도해 주세요.' });
  const { hooks } = ks.hookFormulas();
  const scored = items.map((x) => {
    const s = ks.scoreHook(String(x.spoken).slice(0, 300));
    const f = hooks.find((h) => h.id === Number(x.formula_id));
    return { ...s, written_as: f ? { id: f.id, name: f.name } : null, on_screen: String(x.on_screen || '').slice(0, 60), why: String(x.why || '').slice(0, 200) };
  }).sort((a, b) => b.score - a.score);
  res.json({ hooks: scored });
}));

// ── 잘 된 글 고르기 ────────────────────────────────────────
router.post('/outliers', handle(async (req, res) => {
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : ks.parseTable(String(req.body?.table || '').slice(0, 200000));
  if (!rows.length) return res.status(400).json({ error: '표를 붙여 넣어 주세요. 머리글: 계정, 조회수, 중앙값(선택), 공유(선택), 첫 줄' });
  res.json(ks.rankOutliers(rows));
}));

router.get('/formulas', handle(async (req, res) => {
  const { hooks, rules, excluded } = ks.hookFormulas();
  res.json({
    rules,
    excluded,
    hooks: hooks.map(({ re, match, ...h }) => h),
  });
}));

module.exports = router;
