const express = require('express');
const OpenAI = require('openai');
const multer = require('multer');
const { authMiddleware, supabase } = require('../middleware/auth');

const router = express.Router();
const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// ── 투명 배경 설정 (되돌리기: Railway 환경변수 IMAGEGEN_TRANSPARENT=false) ──
const TRANSPARENT = process.env.IMAGEGEN_TRANSPARENT !== 'false';
// 투명 배경은 gpt-image-2.5 계열에서 지원 (gpt-image-2는 미지원 가능성). 모델은 환경변수로 교체 가능
const IMAGE_MODEL = process.env.IMAGEGEN_MODEL || (TRANSPARENT ? 'gpt-image-2.5-flare' : 'gpt-image-2');

// 배경 처리: 기본은 투명, 사용자가 '흰 배경'을 선택하면 불투명(흰색)으로 생성
// transparent=true → 투명 / false → 흰 배경(2.5 모델에서는 opaque 명시)
function applyBackground(prompt, transparent) {
  if (!TRANSPARENT) return prompt;
  if (transparent) {
    const cleaned = prompt.replace(/^White background\.\s*$/gim, '').trim();
    return `${cleaned}\n\nBackground: fully transparent, subject only (no background, no backdrop, no frame).`;
  }
  return /white background/i.test(prompt) ? prompt : `${prompt}\n\nWhite background.`;
}

function imageParams(extra, transparent) {
  const params = { model: IMAGE_MODEL, n: 1, output_format: 'png', ...extra };
  if (TRANSPARENT) params.background = transparent ? 'transparent' : 'opaque';
  return params;
}

const ALLOWED_EMAILS = ['drbalance@naver.com'];

function privateOnly(req, res, next) {
  if (!ALLOWED_EMAILS.includes(req.user.email)) {
    return res.status(403).json({ error: '접근 권한이 없습니다.' });
  }
  next();
}

function bufferToFile(buffer, filename, mimeType) {
  const blob = new Blob([buffer], { type: mimeType });
  return new File([blob], filename, { type: mimeType });
}

async function uploadToStorage(buffer, storagePath) {
  const { error } = await supabase.storage
    .from('blog-images')
    .upload(storagePath, buffer, { contentType: 'image/png', upsert: true });
  if (error) throw error;
  const { data } = supabase.storage.from('blog-images').getPublicUrl(storagePath);
  return data.publicUrl;
}

// 저장된 스타일 참조 이미지를 Supabase에서 내려받기 (없으면 null)
async function loadSavedStyleImage(userId) {
  try {
    const { data, error } = await supabase.storage
      .from('blog-images')
      .download(`imagegen/${userId}/style_reference.png`);
    if (error || !data) return null;
    const buffer = Buffer.from(await data.arrayBuffer());
    if (!buffer.length) return null;
    // 업로드 시 확장자와 무관하게 png로 저장되므로 실제 바이트로 형식 판별
    const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
    const isWebp = buffer.slice(8, 12).toString() === 'WEBP';
    const mimetype = isJpeg ? 'image/jpeg' : isWebp ? 'image/webp' : 'image/png';
    const ext = isJpeg ? 'jpg' : isWebp ? 'webp' : 'png';
    return { buffer, originalname: `style_reference.${ext}`, mimetype };
  } catch (err) {
    console.error('[ImageGen] 저장된 스타일 이미지 로드 실패:', err.message);
    return null;
  }
}

// 프롬프트의 고정 크기 문구를 실제 size 값에 맞춤
function applySize(prompt, size) {
  const [w, h] = String(size).split('x').map(Number);
  if (!w || !h) return prompt;
  const shape = w === h ? 'square format (1:1 ratio)' : w > h ? 'landscape format' : 'portrait format';
  return prompt.replace(/^Image size:.*$/m, `Image size: ${w} x ${h}px, ${shape}.`);
}

// ── POST /api/imagegen/generate ──────────────────────────────
router.post(
  '/generate',
  authMiddleware,
  privateOnly,
  upload.single('refImage'),
  async (req, res, next) => {
    const { prompt, count = 1, size = '1024x1024', quality = 'medium', scene, korText, whiteBg } = req.body;

    if (!prompt || prompt.trim().length === 0) {
      return res.status(400).json({ error: 'prompt가 필요합니다.' });
    }

    const safeCount = Math.min(Math.max(parseInt(count) || 1, 1), 4);
    const transparent = whiteBg !== 'true' && whiteBg !== true; // 기본: 투명

    try {
      // 참조 이미지: 이번에 직접 올린 파일 > 저장된 스타일 이미지
      const refImage = req.file || (await loadSavedStyleImage(req.user.id));
      const hasRefImage = !!refImage;

      let finalPrompt = applySize(prompt.trim(), size);
      if (hasRefImage && !finalPrompt.includes('A reference image is provided')) {
        finalPrompt += '\n\nA reference image is provided — match its illustration style exactly.';
      }

      const results = [];

      for (let i = 0; i < safeCount; i++) {
        let b64;

        if (hasRefImage) {
          const refFile = bufferToFile(refImage.buffer, refImage.originalname, refImage.mimetype);
          const response = await openai.images.edit(
            imageParams({ image: refFile, prompt: applyBackground(finalPrompt, transparent), size, quality }, transparent),
          );
          b64 = response.data[0].b64_json;
        } else {
          const response = await openai.images.generate(
            imageParams({ prompt: applyBackground(finalPrompt, transparent), size, quality }, transparent),
          );
          b64 = response.data[0].b64_json;
        }

        const buffer = Buffer.from(b64, 'base64');
        const timestamp = Date.now();
        const storagePath = `imagegen/${req.user.id}/${timestamp}_${i + 1}.png`;
        const publicUrl = await uploadToStorage(buffer, storagePath);

        await supabase.from('imagegen_history').insert({
          user_id: req.user.id,
          storage_path: storagePath,
          public_url: publicUrl,
          scene: scene || '',
          kor_text: korText || '',
          size,
          quality,
          has_ref_image: hasRefImage,
          created_at: new Date().toISOString(),
        });

        results.push({ index: i + 1, url: publicUrl });
      }

      res.json({ images: results });
    } catch (err) {
      console.error('[ImageGen] 이미지 생성 오류:', err.message);
      next(err);
    }
  }
);

// ── GET /api/imagegen/style-image ────────────────────────────
router.get('/style-image', authMiddleware, privateOnly, async (req, res, next) => {
  try {
    const { data: publicUrlData } = supabase.storage
      .from('blog-images')
      .getPublicUrl(`imagegen/${req.user.id}/style_reference.png`);

    // 파일 존재 여부 확인
    const { data, error } = await supabase.storage
      .from('blog-images')
      .list(`imagegen/${req.user.id}`, { search: 'style_reference.png' });

    if (error || !data?.length) return res.json({ url: null });
    res.json({ url: publicUrlData.publicUrl });
  } catch (err) {
    next(err);
  }
});

// ── POST /api/imagegen/style-image ───────────────────────────
router.post(
  '/style-image',
  authMiddleware,
  privateOnly,
  upload.single('styleImage'),
  async (req, res, next) => {
    if (!req.file) return res.status(400).json({ error: '이미지가 필요합니다.' });
    try {
      const storagePath = `imagegen/${req.user.id}/style_reference.png`;
      const { error } = await supabase.storage
        .from('blog-images')
        .upload(storagePath, req.file.buffer, { contentType: 'image/png', upsert: true });

      if (error) throw error;
      const { data } = supabase.storage.from('blog-images').getPublicUrl(storagePath);
      res.json({ url: data.publicUrl });
    } catch (err) {
      next(err);
    }
  }
);

// ── POST /api/imagegen/hashtags ──────────────────────────────
router.post('/hashtags', authMiddleware, privateOnly, async (req, res, next) => {
  const { scene, korText } = req.body;

  if (!scene) return res.status(400).json({ error: 'scene이 필요합니다.' });

  try {
    const Anthropic = require('@anthropic-ai/sdk');
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

    const message = await anthropic.messages.create({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 200,
      messages: [{
        role: 'user',
        content: `다음 한의원 카드뉴스 콘텐츠에 맞는 인스타그램 해시태그를 생성해주세요.

장면 설명: ${scene}
${korText ? `이미지 텍스트: ${korText}` : ''}

규칙:
- 총 5개 생성
- 첫 번째는 반드시 #테이프침 (고정)
- 나머지 4개는 콘텐츠에 맞는 한국어 해시태그
- 너무 일반적인 태그(#건강 #운동 등)보다 구체적이고 타겟이 명확한 태그
- 한의원/테이프침/Dr.Balance 브랜드 맥락에 맞게
- JSON 배열로만 응답: ["#테이프침", "#태그2", "#태그3", "#태그4", "#태그5"]`
      }]
    });

    const text = message.content[0].text.trim();
    const hashtags = JSON.parse(text);
    res.json({ hashtags });
  } catch (err) {
    console.error('[ImageGen] 해시태그 생성 오류:', err.message);
    // 실패해도 기본값 반환
    res.json({ hashtags: ['#테이프침', '#한의원', '#Dr_Balance', '#붓기', '#통증'] });
  }
});

// ── GET /api/imagegen/history ─────────────────────────────────
router.get('/history', authMiddleware, privateOnly, async (req, res, next) => {
  try {
    const { data, error } = await supabase
      .from('imagegen_history')
      .select('*')
      .eq('user_id', req.user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw error;
    res.json({ history: data });
  } catch (err) {
    next(err);
  }
});

// ── DELETE /api/imagegen/history/:id ─────────────────────────
router.delete('/history/:id', authMiddleware, privateOnly, async (req, res, next) => {
  try {
    const { data: item } = await supabase
      .from('imagegen_history')
      .select('storage_path')
      .eq('id', req.params.id)
      .eq('user_id', req.user.id)
      .single();

    if (item?.storage_path) {
      await supabase.storage.from('blog-images').remove([item.storage_path]);
    }

    await supabase.from('imagegen_history').delete()
      .eq('id', req.params.id)
      .eq('user_id', req.user.id);

    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
