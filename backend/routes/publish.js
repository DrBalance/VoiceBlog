// routes/publish.js
// ─────────────────────────────────────────────────────────────
// 사이트 발행 (sugarzero, 이후 아침나라 Q&A)
// 원장님 계정에서만 쓸 수 있다. 크레딧은 차감하지 않는다.
//
// GET  /api/publish/targets
// GET  /api/publish/:target/config              카테고리 등 사이트 설정
// GET  /api/publish/:target/:kind               발행한 글 목록
// GET  /api/publish/:target/:kind/:slug         글 하나 불러오기
// POST /api/publish/:target/:kind               발행·수정·비공개 (커밋)
// GET  /api/publish/:target/status/:sha         커밋 뒤 배포 상태
// POST /api/publish/:target/:kind/image        이미지 (원본은 Supabase, 사이트용 webp는 저장소에 커밋)
// POST /api/publish/suggest                     제목·본문으로 영문 주소와 태그 추천
// ─────────────────────────────────────────────────────────────
const express = require('express');
const Anthropic = require('@anthropic-ai/sdk');
const multer = require('multer');
const { authMiddleware, supabase } = require('../middleware/auth');
const publisher = require('../services/githubPublisher');
const { toSiteWebp } = require('../services/imageProcess');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

const router = express.Router();
const OWNER_EMAIL = 'drbalance@naver.com';

// 주소·태그 추천용 모델 (바뀌면 이 한 줄만 고친다)
const SUGGEST_MODEL = process.env.PUBLISH_SUGGEST_MODEL || 'claude-haiku-4-5';
const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function ownerOnly(req, res, next) {
  if (req.user.email !== OWNER_EMAIL) {
    return res.status(403).json({ error: '발행 권한이 없습니다.' });
  }
  next();
}

function handle(fn) {
  return async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof publisher.PublishError) {
        return res.status(err.status).json({ error: err.message });
      }
      next(err);
    }
  };
}

router.use(authMiddleware, ownerOnly);

router.get('/targets', handle(async (req, res) => {
  res.json({ targets: publisher.listTargets() });
}));

router.post('/suggest', handle(async (req, res) => {
  const { title = '', body = '' } = req.body || {};
  if (!String(title).trim()) return res.status(400).json({ error: '제목을 먼저 입력해 주세요.' });

  const message = await client.messages.create({
    model: SUGGEST_MODEL,
    max_tokens: 300,
    messages: [{
      role: 'user',
      content: `다음 글의 웹 주소(slug)와 태그를 추천해 주세요.

[제목]
${String(title).slice(0, 200)}

[본문 앞부분]
${String(body).slice(0, 2000)}

규칙:
- slug: 제목의 뜻을 담은 영어 단어 3~6개, 소문자와 하이픈만 (예: what-to-change-first-on-low-carb)
- tags: 한국어 태그 3~6개, 짧은 명사

JSON만 출력: {"slug": "...", "tags": ["...", "..."]}`,
    }],
  });

  const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const match = text.match(/\{[\s\S]*\}/);
  let parsed = {};
  try { parsed = match ? JSON.parse(match[0]) : {}; } catch (_) { parsed = {}; }

  const slug = String(parsed.slug || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  const tags = Array.isArray(parsed.tags) ? parsed.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 8) : [];
  res.json({ slug, tags });
}));

router.get('/:target/config', handle(async (req, res) => {
  res.json(await publisher.getConfig(req.params.target));
}));

router.get('/:target/status/:sha', handle(async (req, res) => {
  res.json(await publisher.getDeployStatus(req.params.target, req.params.sha));
}));

router.get('/:target/:kind', handle(async (req, res) => {
  res.json({ posts: await publisher.listPosts(req.params.target, req.params.kind) });
}));

router.get('/:target/:kind/:slug', handle(async (req, res) => {
  res.json(await publisher.getPost(req.params.target, req.params.kind, req.params.slug));
}));

router.post('/:target/:kind/image', upload.single('image'), handle(async (req, res) => {
  const { target, kind } = req.params;
  const slug = String(req.body.slug || '').trim();
  if (!req.file) return res.status(400).json({ error: '이미지 파일이 없습니다.' });
  if (!/^image\//.test(req.file.mimetype)) return res.status(400).json({ error: '이미지 파일만 올릴 수 있습니다.' });
  if (!publisher.SLUG_RE.test(slug)) {
    return res.status(400).json({ error: '이미지를 올리기 전에 영문 주소를 먼저 정해 주세요.' });
  }

  // 1) 원본은 Supabase에 보관 (책 제작·네이버·스레드용으로 다시 쓴다)
  const origExt = (req.file.originalname.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const originalPath = `publish/${target}/${slug}/${Date.now().toString(36)}-original.${origExt}`;
  let originalUrl = null;
  const { error: upErr } = await supabase.storage
    .from('blog-images')
    .upload(originalPath, req.file.buffer, { contentType: req.file.mimetype, upsert: false });
  if (!upErr) {
    originalUrl = supabase.storage.from('blog-images').getPublicUrl(originalPath).data.publicUrl;
  } else {
    console.error('원본 보관 실패:', upErr.message);
  }

  // 2) 사이트용으로 줄여 webp 변환 후 커밋
  let webp;
  try {
    webp = await toSiteWebp(req.file.buffer);
  } catch (e) {
    return res.status(400).json({ error: '이미지를 읽을 수 없습니다. 다른 파일로 시도해 주세요.' });
  }
  const committed = await publisher.uploadImage(target, kind, { slug, buffer: webp.buffer, ext: 'webp' });

  res.json({
    ref: committed.ref,
    width: webp.width,
    height: webp.height,
    bytes: webp.buffer.length,
    commitSha: committed.commitSha,
    originalUrl,
    originalSaved: !upErr,
  });
}));

router.post('/:target/:kind', handle(async (req, res) => {
  const { slug, isNew, frontmatter, body } = req.body || {};
  const result = await publisher.publishPost(req.params.target, req.params.kind, {
    slug, isNew: isNew !== false, frontmatter, body,
  });
  res.json(result);
}));

module.exports = router;
