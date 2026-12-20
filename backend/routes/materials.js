// routes/materials.js
// ─────────────────────────────────────────────────────────────
// 1단계 소재 창고
//   GET    /api/materials              저장한 소재 목록 (?status=unused|used&kind=writing|insta)
//   POST   /api/materials              소재 저장 (추천에서 고른 것, 직접 적은 것)
//   PATCH  /api/materials/:id          이름·메모·장면·상태(미사용/사용함)·카드뉴스 글 고치기
//   DELETE /api/materials/:id          소재 지우기
//   GET    /api/materials/usage        이번 달 AI 사용 금액과 상한
//   POST   /api/materials/recommend    주제를 넣으면 글 소재나 인스타 증상 장면 추천 (저장은 안 함)
//   GET    /api/materials/ebe/posts    에베 블로그 검색 (ebe-blog-db 대신 부르기)
//   POST   /api/materials/ebe-bundle   에베 글 여러 편을 하나의 소재로 묶어 저장
//   POST   /api/materials/:id/card-image  카드뉴스 1장(장면 그림) 만들기
// ─────────────────────────────────────────────────────────────
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const OpenAI = require('openai');
const { authMiddleware, supabase } = require('../middleware/auth');
const budget = require('../services/aiBudget');
const ebe = require('../services/ebeClient');

const router = express.Router();
const OWNER_EMAIL = 'drbalance@naver.com';

// 소재 추천은 가벼운 모델로 (바뀌면 환경 변수만 바꾼다)
const LIGHT_MODEL = process.env.MATERIALS_LIGHT_MODEL || 'claude-haiku-5-5';
const IMAGE_COST_USD = parseFloat(process.env.AI_IMAGE_COST_USD) || 0.06;
// 카드이미지 화면과 같은 이미지 모델을 쓴다
const IMAGE_TRANSPARENT_MODE = process.env.IMAGEGEN_TRANSPARENT !== 'false';
const IMAGE_MODEL = process.env.IMAGEGEN_MODEL || (IMAGE_TRANSPARENT_MODE ? 'gpt-image-2.5-flare' : 'gpt-image-2');

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const KINDS = ['writing', 'insta'];
const SOURCES = ['recommend', 'ebe', 'manual'];
const MAX_BUNDLE = 10;
const EXCERPT_CHARS = 1500;

function ownerOnly(req, res, next) {
  if (req.user.email !== OWNER_EMAIL) {
    return res.status(403).json({ error: '접근 권한이 없습니다.' });
  }
  next();
}

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err.status && err.status < 500 || err.code === 'AI_BUDGET_EXCEEDED') {
        return res.status(err.status || 400).json({ error: err.message, code: err.code });
      }
      if (err.status === 502 || err.status === 503) {
        return res.status(err.status).json({ error: err.message });
      }
      next(err);
    }
  };
}

const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);

router.use(authMiddleware, ownerOnly);

// ── 목록 ────────────────────────────────────────────────────
router.get('/', handle(async (req, res) => {
  let q = supabase.from('materials').select('*').eq('user_id', req.user.id)
    .order('created_at', { ascending: false }).limit(300);
  if (['unused', 'used'].includes(req.query.status)) q = q.eq('status', req.query.status);
  if (KINDS.includes(req.query.kind)) q = q.eq('kind', req.query.kind);
  const { data, error } = await q;
  if (error) throw error;
  res.json({ materials: data || [] });
}));

// ── 이번 달 사용 금액 ───────────────────────────────────────
router.get('/usage', handle(async (req, res) => {
  res.json(await budget.summary());
}));

// ── 저장 ────────────────────────────────────────────────────
router.post('/', handle(async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 200);
  if (!title) return res.status(400).json({ error: '소재 이름을 적어 주세요.' });
  const row = {
    user_id: req.user.id,
    title,
    kind: KINDS.includes(b.kind) ? b.kind : 'writing',
    topic: clean(b.topic, 100) || null,
    source: SOURCES.includes(b.source) ? b.source : 'manual',
    note: clean(b.note, 2000) || null,
    scene: clean(b.scene, 1000) || null,
  };
  const { data, error } = await supabase.from('materials').insert(row).select().single();
  if (error) throw error;
  res.json({ material: data });
}));

// ── 고치기 ──────────────────────────────────────────────────
router.patch('/:id', handle(async (req, res) => {
  const b = req.body || {};
  const patch = { updated_at: new Date().toISOString() };
  if (b.title !== undefined) {
    patch.title = clean(b.title, 200);
    if (!patch.title) return res.status(400).json({ error: '소재 이름은 비울 수 없습니다.' });
  }
  if (b.note !== undefined) patch.note = clean(b.note, 2000) || null;
  if (b.scene !== undefined) patch.scene = clean(b.scene, 1000) || null;
  if (b.topic !== undefined) patch.topic = clean(b.topic, 100) || null;
  if (b.status !== undefined) {
    if (!['unused', 'used'].includes(b.status)) return res.status(400).json({ error: '상태 값이 올바르지 않습니다.' });
    patch.status = b.status;
    patch.used_at = b.status === 'used' ? new Date().toISOString() : null;
  }
  if (b.card !== undefined) {
    const { data: cur } = await supabase.from('materials').select('card')
      .eq('id', req.params.id).eq('user_id', req.user.id).single();
    patch.card = {
      ...(cur?.card || {}),
      acupoint: clean(b.card?.acupoint, 100),
      comment: clean(b.card?.comment, 1000),
    };
  }
  const { data, error } = await supabase.from('materials').update(patch)
    .eq('id', req.params.id).eq('user_id', req.user.id).select().single();
  if (error) throw error;
  res.json({ material: data });
}));

// ── 지우기 ──────────────────────────────────────────────────
router.delete('/:id', handle(async (req, res) => {
  const { error } = await supabase.from('materials').delete()
    .eq('id', req.params.id).eq('user_id', req.user.id);
  if (error) throw error;
  res.json({ ok: true });
}));

// ── 추천 ────────────────────────────────────────────────────
const COMMON_RULES = `- 글쓴이는 한의사입니다. 독자는 그 증상을 겪는 일반인입니다.
- 진단을 단정하거나 치료 효과를 약속하는 표현(완치, 특효, 100% 등)은 쓰지 않습니다.
- 이미 저장된 소재와 겹치지 않게 합니다.
- 한국어로, 짧고 구체적으로 씁니다.`;

function recommendPrompt(kind, topic, existing, ebeTitles) {
  const existingText = existing.length ? existing.map((t) => `- ${t}`).join('\n') : '(없음)';
  if (kind === 'insta') {
    return `주제: ${topic}

인스타그램 카드뉴스로 만들 "증상 장면" 8개를 추천해 주세요.
카드뉴스는 2장입니다. 1장은 캐릭터가 그 상황을 연출하는 웹툰풍 그림, 2장은 혈자리 코멘트입니다.

조건:
- title: 환자가 진료실에서 말하듯 1인칭 한 문장. 생활 속 동작 하나가 보여야 합니다. (예: 프라이팬을 들 때 손목이 아파요)
- body_part: 몸 부위 한두 단어
- scene: 1장 그림에 담을 장면. 캐릭터가 하는 동작과 표정을 한 문장으로.
- why: 이 장면이 공감을 얻을 이유 한 문장
${COMMON_RULES}

이미 저장된 소재:
${existingText}

JSON만 출력: {"items":[{"title":"","body_part":"","scene":"","why":""}]}`;
  }
  const ebeText = ebeTitles.length ? ebeTitles.map((t) => `- ${t}`).join('\n') : '(찾은 글 없음)';
  return `주제: ${topic}

블로그·스레드 글로 쓸 소재 8개를 추천해 주세요.
검색하는 사람의 질문, 진료실에서 듣는 질문, 독자가 겪는 생활 장면, 에베 코지 선생 블로그와 이어지는 각도를 고루 섞어 주세요.

조건:
- title: 글 제목처럼 쓸 수 있는 소재 한 줄
- angle: 이 소재를 어떤 관점으로 풀지 한 문장
- why: 독자가 궁금해할 이유 한 문장
- origin: "검색 질문", "환자 질문", "생활 장면", "에베 블로그" 중 하나
${COMMON_RULES}
- 에베 블로그 각도는 아래 글 제목과 실제로 이어질 때만 씁니다.

에베 블로그에서 이 주제로 찾은 글 제목:
${ebeText}

이미 저장된 소재:
${existingText}

JSON만 출력: {"items":[{"title":"","angle":"","why":"","origin":""}]}`;
}

router.post('/recommend', handle(async (req, res) => {
  const topic = clean(req.body?.topic, 100);
  const kind = KINDS.includes(req.body?.kind) ? req.body.kind : 'writing';
  if (!topic) return res.status(400).json({ error: '주제를 적어 주세요.' });

  await budget.assertBudget(0.01);

  const { data: saved } = await supabase.from('materials').select('title')
    .eq('user_id', req.user.id).order('created_at', { ascending: false }).limit(80);
  const existing = (saved || []).map((m) => m.title);

  let ebeTitles = [];
  if (kind === 'writing' && process.env.EBE_API_URL) {
    try {
      const r = await ebe.searchPosts({ q: topic, limit: 8 });
      ebeTitles = (r.posts || []).map((p) => p.title_ko || p.title_ja).filter(Boolean);
    } catch (err) {
      console.error('[materials] 에베 검색 실패(추천은 계속):', err.message);
    }
  }

  const message = await anthropic.messages.create({
    model: LIGHT_MODEL,
    max_tokens: 4000,
    output_config: { effort: 'low' },
    system: '당신은 한의원의 콘텐츠 기획을 돕는 편집자입니다. 요청한 JSON만 출력합니다.',
    messages: [{ role: 'user', content: recommendPrompt(kind, topic, existing, ebeTitles) }],
  });
  await budget.record({ userId: req.user.id, feature: `materials_recommend_${kind}`, model: LIGHT_MODEL, usage: message.usage });

  if (message.stop_reason === 'refusal') {
    return res.status(422).json({ error: '이 주제로는 추천을 받지 못했습니다. 주제를 바꿔 다시 시도해 주세요.' });
  }
  const text = (message.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  const match = text.match(/\{[\s\S]*\}/);
  let items = [];
  try { items = match ? JSON.parse(match[0]).items || [] : []; } catch (_) { items = []; }
  items = items.filter((it) => it && it.title).slice(0, 10).map((it) => ({
    title: clean(it.title, 200),
    angle: clean(it.angle, 300),
    why: clean(it.why, 300),
    origin: clean(it.origin, 20),
    body_part: clean(it.body_part, 30),
    scene: clean(it.scene, 300),
  }));
  if (!items.length) return res.status(502).json({ error: '추천을 읽지 못했습니다. 다시 시도해 주세요.' });
  res.json({ topic, kind, items, ebeFound: ebeTitles.length });
}));

// ── 에베 블로그 검색 ────────────────────────────────────────
router.get('/ebe/posts', handle(async (req, res) => {
  const q = clean(req.query.q, 100);
  const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
  const r = await ebe.searchPosts({ q, page, limit: 20 });
  res.json({
    total: r.total || 0,
    page,
    posts: (r.posts || []).map((p) => ({
      id: p.id,
      title_ko: p.title_ko,
      title_ja: p.title_ja,
      summary_ko: p.summary_ko,
      published_at: p.published_at,
      url: p.url,
      comment_count: Number(p.comment_count || 0),
    })),
  });
}));

// ── 에베 글 여러 편 묶어 저장 ───────────────────────────────
router.post('/ebe-bundle', handle(async (req, res) => {
  const b = req.body || {};
  const title = clean(b.title, 200);
  const ids = Array.isArray(b.postIds) ? [...new Set(b.postIds)].slice(0, MAX_BUNDLE) : [];
  if (!title) return res.status(400).json({ error: '묶은 소재의 이름을 적어 주세요.' });
  if (!ids.length) return res.status(400).json({ error: '에베 글을 한 편 이상 골라 주세요.' });

  const refs = [];
  for (const id of ids) {
    const { post, comments = [] } = await ebe.getPost(id);
    if (!post) continue;
    refs.push({
      id: post.id,
      title_ko: post.title_ko,
      title_ja: post.title_ja,
      url: post.url,
      published_at: post.published_at,
      excerpt_ko: String(post.content_ko || '').slice(0, EXCERPT_CHARS),
      comment_count: comments.length,
      doctor_replies: comments.filter((c) => c.is_doctor_reply).length,
    });
  }
  if (!refs.length) return res.status(404).json({ error: '고른 에베 글을 찾지 못했습니다.' });

  const { data, error } = await supabase.from('materials').insert({
    user_id: req.user.id,
    title,
    kind: 'writing',
    topic: clean(b.topic, 100) || null,
    source: 'ebe',
    note: clean(b.note, 2000) || null,
    ebe_refs: refs,
  }).select().single();
  if (error) throw error;
  res.json({ material: data });
}));

// ── 카드뉴스 1장: 장면 그림 ─────────────────────────────────
async function loadStyleReference(userId) {
  try {
    const { data, error } = await supabase.storage.from('blog-images')
      .download(`imagegen/${userId}/style_reference.png`);
    if (error || !data) return null;
    const buffer = Buffer.from(await data.arrayBuffer());
    if (!buffer.length) return null;
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
    const isWebp = buffer.slice(8, 12).toString() === 'WEBP';
    const type = isJpeg ? 'image/jpeg' : isWebp ? 'image/webp' : 'image/png';
    const ext = isJpeg ? 'jpg' : isWebp ? 'webp' : 'png';
    return new File([new Blob([buffer], { type })], `style_reference.${ext}`, { type });
  } catch (err) {
    console.error('[materials] 캐릭터 기준 이미지 로드 실패:', err.message);
    return null;
  }
}

function cardPrompt(material, hasRef) {
  const scene = material.scene || material.title;
  return [
    'Korean webtoon-style illustration for an Instagram card news page, portrait 4:5 composition.',
    `Situation the patient describes: "${material.title}".`,
    `Scene to draw: ${scene}`,
    'Show the main character doing this everyday motion, with a natural expression of mild discomfort in the body part involved.',
    'Warm, calm colors and clean lines. Leave some empty space at the top for a caption added later.',
    'No text, letters, numbers, speech bubbles or logos in the image. No blood, no medical gore.',
    hasRef ? 'A reference image is provided: keep the same main character and match its illustration style exactly.' : '',
    'Background: simple, opaque.',
  ].filter(Boolean).join('\n');
}

router.post('/:id/card-image', handle(async (req, res) => {
  const { data: material, error } = await supabase.from('materials').select('*')
    .eq('id', req.params.id).eq('user_id', req.user.id).single();
  if (error || !material) return res.status(404).json({ error: '소재를 찾을 수 없습니다.' });

  await budget.assertBudget(IMAGE_COST_USD);

  const ref = await loadStyleReference(req.user.id);
  const params = {
    model: IMAGE_MODEL,
    n: 1,
    output_format: 'png',
    size: '1024x1536',
    quality: 'medium',
    prompt: cardPrompt(material, !!ref),
  };
  if (IMAGE_TRANSPARENT_MODE) params.background = 'opaque';

  const response = ref
    ? await openai.images.edit({ ...params, image: ref })
    : await openai.images.generate(params);
  await budget.record({ userId: req.user.id, feature: 'materials_card_image', model: IMAGE_MODEL, costUsd: IMAGE_COST_USD });

  const buffer = Buffer.from(response.data[0].b64_json, 'base64');
  const storagePath = `materials/${req.user.id}/${material.id}_${Date.now()}.png`;
  const { error: upErr } = await supabase.storage.from('blog-images')
    .upload(storagePath, buffer, { contentType: 'image/png', upsert: true });
  if (upErr) throw upErr;
  const { data: pub } = supabase.storage.from('blog-images').getPublicUrl(storagePath);

  const card = { ...(material.card || {}), scene_image_url: pub.publicUrl, has_reference: !!ref };
  const { data: updated, error: updErr } = await supabase.from('materials')
    .update({ card, updated_at: new Date().toISOString() })
    .eq('id', material.id).eq('user_id', req.user.id).select().single();
  if (updErr) throw updErr;
  res.json({ material: updated, usedReference: !!ref });
}));

module.exports = router;
