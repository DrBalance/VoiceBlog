// routes/pieces.js
// ─────────────────────────────────────────────────────────────
// 2단계 작업실: 한 편 글 (소재 → 원고 → 블로그 → 스레드 → 쇼츠 대본)
//   GET    /api/pieces                 글 묶음 목록
//   POST   /api/pieces                 새 글 묶음 (소재에서 또는 빈 것)
//   GET    /api/pieces/:id             하나 보기
//   PATCH  /api/pieces/:id             고쳐 저장 (제목, 메모, 녹음 글, 원고, 블로그, 스레드 최종본, 대본)
//   DELETE /api/pieces/:id             지우기
//   POST   /api/pieces/:id/draft       재료로 원고 초안 (가벼운 모델)
//   POST   /api/pieces/:id/blog        원고 → 네이버 건강 블로그 글 (강한 모델, 블로그 규칙 + 주제 시트)
//   POST   /api/pieces/:id/thread      블로그·원고 → 스레드 샘플 (가벼운 모델)
//   POST   /api/pieces/:id/short       블로그·원고 → 쇼츠 대본 YAML (강한 모델, 영상 파이프라인 v0.2 형식)
// ─────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');
const express = require('express');
const yaml = require('js-yaml');
const { authMiddleware, supabase } = require('../middleware/auth');
const { generateText } = require('../services/claudeText');
const { humanize } = require('../services/koreanStyle');
const renderAssets = require('../services/renderAssets');
const placeMarks = require('../services/placeMarks');

const router = express.Router();
const OWNER_EMAIL = 'drbalance@naver.com';

const STAGES = ['material', 'draft', 'blog', 'thread', 'short', 'done'];
const TEXT_FIELDS = {
  title: 200, topic: 100, memo: 5000, recording_transcript: 30000, draft: 30000,
  blog_markdown: 40000, thread_final: 2000, short_yaml: 30000,
};

function ownerOnly(req, res, next) {
  if (req.user.email !== OWNER_EMAIL) return res.status(403).json({ error: '접근 권한이 없습니다.' });
  next();
}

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

router.use(authMiddleware, ownerOnly);

const clean = (v, max) => String(v ?? '').slice(0, max);

async function loadPiece(req) {
  const { data, error } = await supabase.from('pieces').select('*')
    .eq('id', req.params.id).eq('user_id', req.user.id).single();
  if (error || !data) {
    const err = new Error('글 묶음을 찾을 수 없습니다.');
    err.status = 404;
    throw err;
  }
  return data;
}

async function savePiece(req, patch) {
  const { data, error } = await supabase.from('pieces')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', req.params.id).eq('user_id', req.user.id).select().single();
  if (error) throw error;
  return data;
}

// 단계는 앞으로만 간다 (뒤 단계 작업 뒤에 앞 단계를 다시 만들어도 표시가 뒤로 가지 않게)
function advance(current, next) {
  return STAGES.indexOf(next) > STAGES.indexOf(current) ? next : current;
}

function materialToText(m) {
  const parts = [`[소재] ${m.title}`];
  if (m.topic) parts.push(`[주제] ${m.topic}`);
  if (m.note) parts.push(`[메모] ${m.note}`);
  if (m.scene) parts.push(`[장면] ${m.scene}`);
  (m.ebe_refs || []).forEach((r, i) => {
    parts.push(`\n[에베 코지 블로그 ${i + 1}] ${r.title_ko || r.title_ja || ''} (${r.published_at || ''})\n${r.excerpt_ko || ''}`);
  });
  return parts.join('\n');
}

// 재료 묶기: 원고가 있으면 원고 중심, 나머지는 참고
function materialsBlock(p, { includeDraft = true } = {}) {
  const parts = [];
  if (includeDraft && p.draft) parts.push(`[원고 — 원장이 확정한 글감]\n${p.draft}`);
  if (p.recording_transcript) parts.push(`[녹음 받아쓰기]\n${p.recording_transcript}`);
  if (p.memo) parts.push(`[원장 메모]\n${p.memo}`);
  if (p.source_text) parts.push(`[소재]\n${p.source_text}`);
  return parts.join('\n\n');
}

// ── 블로그 규칙과 주제 시트 ─────────────────────────────────
const SKILL_DIR = path.join(__dirname, '..', 'skills', 'naver-health-blog');

function stripFrontmatter(text) {
  return text.replace(/^---[\s\S]*?\n---\n?/, '').trim();
}

function readBlogSkill() {
  return stripFrontmatter(fs.readFileSync(path.join(SKILL_DIR, 'SKILL.md'), 'utf8'));
}

// topics/*.md 머리말의 topic 값이 주제·제목에 들어 있으면 그 시트를 쓴다
function findTopicSheet(topic, title) {
  const dir = path.join(SKILL_DIR, 'topics');
  if (!fs.existsSync(dir)) return null;
  const hay = `${topic || ''} ${title || ''}`;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    const m = text.match(/^---[\s\S]*?\ntopic:\s*(.+)\n[\s\S]*?---/);
    const name = m && m[1].trim();
    if (name && hay.includes(name)) return { name, text: stripFrontmatter(text) };
  }
  return null;
}

// 사람 글처럼 쓰는 규칙 (skills/korean-human-style/SKILL.md 2장)
const STYLE_SKILL = path.join(__dirname, '..', 'skills', 'korean-human-style', 'SKILL.md');
function humanStyleRules() {
  const md = fs.readFileSync(STYLE_SKILL, 'utf8');
  const m = md.match(/<!-- rewrite-rules:start -->([\s\S]*?)<!-- rewrite-rules:end -->/);
  return m ? m[1].trim() : '';
}

// 만든 글에 남은 기계 글자 흔적(보이지 않는 글자, 긴 줄표, 둥근 따옴표)만 지운다. 말은 건드리지 않는다
const tidy = (text) => humanize(text, { fingerprintOnly: true }).text;

// ── 목록·만들기·보기·고치기·지우기 ──────────────────────────
router.get('/', handle(async (req, res) => {
  const { data, error } = await supabase.from('pieces')
    .select('id, title, topic, stage, material_id, created_at, updated_at')
    .eq('user_id', req.user.id).order('updated_at', { ascending: false }).limit(200);
  if (error) throw error;
  res.json({ pieces: data || [] });
}));

router.post('/', handle(async (req, res) => {
  const { materialId, title } = req.body || {};
  let row = { user_id: req.user.id, title: clean(title, 200).trim() || '새 글', stage: 'material' };
  if (materialId) {
    const { data: m, error } = await supabase.from('materials').select('*')
      .eq('id', materialId).eq('user_id', req.user.id).single();
    if (error || !m) return res.status(404).json({ error: '소재를 찾을 수 없습니다.' });
    row = { ...row, material_id: m.id, title: m.title, topic: m.topic, source_text: materialToText(m) };
  }
  const { data, error } = await supabase.from('pieces').insert(row).select().single();
  if (error) throw error;
  res.json({ piece: data });
}));

router.get('/:id', handle(async (req, res) => {
  res.json({ piece: await loadPiece(req) });
}));

router.patch('/:id', handle(async (req, res) => {
  const b = req.body || {};
  const patch = {};
  for (const [k, max] of Object.entries(TEXT_FIELDS)) {
    if (b[k] !== undefined) patch[k] = clean(b[k], max);
  }
  if (patch.title !== undefined && !patch.title.trim()) return res.status(400).json({ error: '제목은 비울 수 없습니다.' });
  if (b.stage !== undefined) {
    if (!STAGES.includes(b.stage)) return res.status(400).json({ error: '단계 값이 올바르지 않습니다.' });
    patch.stage = b.stage;
  }
  if (patch.short_yaml !== undefined) patch.short_warnings = checkShortYaml(patch.short_yaml).warnings;
  res.json({ piece: await savePiece(req, patch) });
}));

router.delete('/:id', handle(async (req, res) => {
  const { error } = await supabase.from('pieces').delete().eq('id', req.params.id).eq('user_id', req.user.id);
  if (error) throw error;
  res.json({ ok: true });
}));

// ── 원고 초안 ───────────────────────────────────────────────
router.post('/:id/draft', handle(async (req, res) => {
  const p = await loadPiece(req);
  const block = materialsBlock(p, { includeDraft: false });
  if (!block.trim()) return res.status(400).json({ error: '녹음, 메모, 소재 중 하나 이상을 먼저 붙여 주세요.' });

  const { text } = await generateText({
    tier: 'light',
    feature: 'studio_draft',
    userId: req.user.id,
    system: '당신은 한의사의 글을 정리하는 편집자입니다. 글쓴이의 말과 비유를 살리고, 없는 내용을 지어내지 않습니다.',
    prompt: `아래 재료를 하나의 원고로 정리해 주세요. 이 원고가 블로그·스레드·영상 대본의 원재료가 됩니다.

정리 규칙:
- 녹음 받아쓰기가 있으면 그 말투와 비유를 최대한 살립니다. 말을 매끄럽게 다듬되 표준어 문어체로 바꾸지 않습니다.
- 재료에 없는 의학적 주장, 수치, 사례를 새로 만들지 않습니다.
- 에베 코지 선생 블로그 내용을 쓸 때는 "에베 코지 선생은 ~라고 말합니다"처럼 출처를 밝힙니다.
- 흐름: 독자가 겪는 장면 → 왜 그럴까(원장의 관점) → 생활에서 살펴볼 것 → 정리.
- 1,500~2,500자. 소제목 없이 문단으로. 원고 본문만 출력합니다.
- "알아보겠습니다", "중요한 역할을 합니다", "많은 분들이", "결론적으로" 같은 상투어와 긴 줄표(—)를 쓰지 않습니다.

${block}`,
  });
  res.json({ piece: await savePiece(req, { draft: tidy(text), stage: advance(p.stage, 'draft') }) });
}));

// ── 블로그 ──────────────────────────────────────────────────
router.post('/:id/blog', handle(async (req, res) => {
  const p = await loadPiece(req);
  if (!(p.draft || '').trim()) return res.status(400).json({ error: '원고를 먼저 써 주세요.' });

  const sheet = findTopicSheet(p.topic, p.title);
  const system = [
    readBlogSkill(),
    sheet ? `\n\n# 주제 시트: ${sheet.name}\n\n${sheet.text}` : '',
    `\n\n# 사람 글처럼 쓰기\n\n${humanStyleRules()}`,
  ].join('');

  const { text } = await generateText({
    tier: 'strong',
    feature: 'studio_blog',
    userId: req.user.id,
    system,
    prompt: `아래 원고로 네이버 건강 블로그 글을 써 주세요. 규칙의 9장 출력 형식을 그대로 따릅니다.

${materialsBlock(p)}`,
  });

  const piece = await savePiece(req, { blog_markdown: tidy(text), stage: advance(p.stage, 'blog') });
  if (p.material_id) {
    await supabase.from('materials').update({ status: 'used', used_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', p.material_id).eq('user_id', req.user.id).eq('status', 'unused');
  }
  res.json({ piece, topicSheet: sheet ? sheet.name : null });
}));

// ── 스레드 ──────────────────────────────────────────────────
router.post('/:id/thread', handle(async (req, res) => {
  const p = await loadPiece(req);
  const base = p.blog_markdown || p.draft;
  if (!(base || '').trim()) return res.status(400).json({ error: '원고나 블로그 글을 먼저 만들어 주세요.' });
  const direction = clean(req.body?.direction, 500).trim();

  const { text } = await generateText({
    tier: 'light',
    feature: 'studio_thread',
    userId: req.user.id,
    system: `당신은 한국어 스레드(Threads) 글을 쓰는 작가입니다. 글쓴이는 한의사입니다.

스레드 글 원칙:
- 첫 줄에서 독자가 멈추게 합니다: 독자가 겪는 장면, 상식을 뒤집는 사실, 구체적인 숫자, 질문 중 하나.
- 짧은 문장, 줄바꿈을 자주. 공백 포함 500자 이내. 해시태그·이모지는 0~1개.
- 마지막은 독자에게 묻는 한 문장으로 끝냅니다.
- 원고에 없는 사실이나 수치를 지어내지 않습니다. 에베 코지 선생의 견해는 출처를 밝힙니다.
- 진단이나 치료 효과를 단정하지 않습니다. 치료 결과·후기·전후 비교는 쓰지 않습니다.
- 말투는 차분한 1인칭. 글 본문만 출력합니다.

사람 글처럼 쓰기:
${humanStyleRules()}`,
    prompt: `아래 글을 스레드 글 하나로 줄여 주세요.${direction ? `\n글쓴이의 방향 메모(반영하세요): ${direction}` : ''}

${base}`,
  });
  res.json({ piece: await savePiece(req, { thread_sample: tidy(text), stage: advance(p.stage, 'thread') }) });
}));

// ── 쇼츠 대본 (영상 파이프라인 v0.2 YAML) ───────────────────
// 두 단계로 만든다: ① 감독 지시문(skills/story-director)으로 연출안 → ② 연출안대로 YAML.
// 연출안은 YAML 맨 위에 # 주석으로 붙여 작업실에서 함께 보이고, 파이프라인은 주석을 무시한다.
const DIRECTOR_SKILL = path.join(__dirname, '..', 'skills', 'story-director', 'SKILL.md');
function readDirectorSkill() {
  return stripFrontmatter(fs.readFileSync(DIRECTOR_SKILL, 'utf8'));
}
function planAsComments(plan, conti) {
  const asComment = (t) => String(t || '').replace(/\r/g, '').trim().split('\n').map((l) => (l ? `# ${l}` : '#'));
  return [
    '# ── 연출안 (감독 지시문으로 먼저 쓴 것, 렌더에는 쓰이지 않음) ──', ...asComment(plan),
    ...(conti ? ['# ── 콘티 (숏 표, 렌더에는 쓰이지 않음) ──', ...asComment(conti)] : []),
    '# ── 대본 ──',
  ].join('\n');
}
function stripPlanComments(src) {
  // 다시 만들 때 앞의 연출안 주석이 쌓이지 않게 한다
  return String(src || '').replace(/^# ── 연출안[\s\S]*?# ── 대본 ──\n?/, '');
}
// 지금 렌더러(render.js)가 그릴 수 있는 장면 유형만 쓴다
const RENDERABLE = ['image_full', 'text_punch', 'point_reveal', 'point_detail', 'vector_anim', 'diagram', 'collage', 'endcard'];
// diagram 장면의 몸 그림 부위 이름 (dr-balance-video pipeline/templates/scenes/diagram.js BODY와 같은 이름)
const BODY_PARTS = ['머리', '얼굴', '목', '어깨', '가슴', '명치', '위', '옆구리', '배꼽', '배', '아랫배', '허리', '골반', '손목', '손', '팔꿈치', '허벅지', '무릎', '종아리', '발목', '발'];
// 프레지 판 카드 아이콘 (dr-balance-video templates/scenes/collage.js ICONS와 같은 이름)
const ICONS = ['drop', 'thought', 'pill', 'x', 'check', 'hand', 'question', 'scale', 'body', 'stomach', 'arrow', 'flow', 'block'];

// 콘티(스토리보드) 단계: 연출안 → 1.5~3초 숏 표. 2026-12-28 원장님 결정
//   화면 전환은 프레지 판(카메라가 판 위를 날아다님), 화면 구성은 종이 콜라주(카드·오려 낸 그림·쪽지·펜)
const CONTI_RULES = `

---

# 콘티 단계 (이번에 할 일)

연출안은 이미 정했습니다. 이번에는 그 연출안을 **숏 표(글 콘티)**로 바꿉니다. 렌더러는 이 표대로만 움직이므로, 화면에서 무엇이 언제 보일지 여기서 모두 정합니다.

## 룩은 하나로 고정
- 영상 전체가 **크림색 큰 판 하나**(프레지 판) 위에서 벌어집니다. 화면이 바뀌는 방법은 카메라가 판 위를 날아가는 것, 화면을 채우는 방법은 종이 콜라주(카드, 오려 낸 실사 그림, 종이 쪽지, 펜 화살표·동그라미)입니다.
- 카드 = 아이콘 하나 + 세리프 제목(8자 안팎) + 산세리프 한 줄(12자 안팎). 아이콘: ${ICONS.join(', ')}.
- 실사 그림(투명 배경 컷아웃)은 영상 전체에서 1~3장. 그림 한 장이 화면을 꽉 채우는 생활 장면은 첫 숏 훅에만 쓸 수 있습니다(선택).
- "왜 그런지"는 기전 그림 숏 하나(사람 실루엣 위로 흐름이 흐르다 막히는 그림)로 보여 줄 수 있습니다.
- 어두운 글자 카드, 장면마다 다른 바탕은 쓰지 않습니다.

## 여는 법과 말 빠르기 (2026-12-29)
- **곤란한 장면부터 엽니다.** 첫 숏(늦어도 15초 안)에 문제를 겪는 사람이 그 순간 화면에 나옵니다. 예: 저녁에 양말을 벗었더니 발목에 고무줄 자국이 깊게 팬 장면. "붓기는 왜 생길까" 같은 설명이나 질문 글자로 열지 않습니다. 원리 설명은 그 장면 뒤에 짧게.
- **말을 빽빽하게.** 공백 빼고 1초에 8~10자(잘 되는 쇼츠는 9자 안팎). 말 없는 숏은 전체 보기·의도한 멈춤 말고는 두지 않습니다.

## 숏 규칙 (팀 루니아)
- 숏 하나 = 말 한 덩어리 = 1.5~3초(8~14음절). 한 숏에 생각 하나.
- 숏마다 **느낌 한 단어**와 **크기 하나**: 전체(지금 이야기가 어디쯤인지, 정리), 넓게(상황·관계), 가깝게(감정·핵심 한 단어). 크기는 느낌으로 고르고, 같은 크기를 세 숏 넘게 잇지 않습니다.
- 원고 논리를 **덩어리 3~5개**로 나눕니다(예: 증상 → 오해 → 진짜 원인 → 해볼 것). 덩어리마다 판 위 자리를 줍니다(위 줄 왼쪽→오른쪽, 다음 줄 오른쪽→왼쪽처럼 지그재그). 덩어리가 끝나면 **전체 보기 숏**(말 없이 2초, 또는 다음 말 첫머리)으로 지금까지의 지도를 보여 줍니다.
- 원인과 증상은 펜 화살표로 이어, 전체 보기에서 관계가 보이게 합니다.
- 카메라는 숏마다 하나: 날아감(다음 카드로), 다가감, 물러남(전체 보기), 머묾.
- 강조는 숏마다 하나 이하: 펜 화살표, 펜 동그라미, 쪽지, 자막의 노란 핵심 단어.
- 소리는 숏마다 하나 이하(종이·테이프·펜·톡·휙은 렌더러가 자동으로 넣음). 가장 센 순간 바로 앞에서 음악을 한 번 끕니다.
- 연출안의 짊어질 물건·의도한 멈춤·처음과 끝이 맞물리는 구도를 숏으로 옮깁니다.

## 출력 (마크다운만)
| 숏 | 초 | 덩어리 | 크기 | 화면 | 카메라 | 강조 | 소리 | 말 | 느낌 |

그 아래:
## 그림
- 파일명.png: 무엇(실사 컷아웃, 투명 배경)
`;

const FX = ['sparkle', 'warning_pulse', 'surprise', 'underline_sweep', 'point_ripple', 'label_draw'];
// 렌더러가 재생하는 움직임·소리 메뉴 (dr-balance-video pipeline/templates/common/motion.js와 같은 이름)
const MOTION = {
  camera: ['push_in', 'push_out', 'drift', 'pan_left', 'pan_right', 'pan_up', 'pan_down', 'focus', 'hold'],
  marks: ['circle', 'arrow', 'underline', 'marker', 'callout', 'pulse', 'pain'],
  text_in: ['rise', 'typewriter', 'slam', 'blur'],
  transition: ['cut', 'fade', 'wipe', 'match', 'zoom'],
  sfx: ['whoosh', 'click', 'pop', 'impact', 'riser', 'ding', 'paper', 'tape', 'pen', 'slide'],
};

const SHORT_SYSTEM = `당신은 한의원 채널의 쇼츠(9:16, 35~55초) 대본 작가입니다. 결과는 영상 파이프라인이 그대로 읽는 YAML입니다.

YAML 형식:
type: acupoint 또는 lowcarb      # 당질제한·식사 주제는 lowcarb, 그 밖은 acupoint
title: "영상 제목"
music: auto                       # 항상 이 값. 잔잔한 배경 음악이 깔린다
look: map                         # 항상 이 값. 영상 전체를 크림색 판 하나(프레지 판 + 종이 콜라주)로 고정
grok_clip: "TODO — 그록 클립 파일명 지정 필요"   # 항상 이 값
scenes:                           # 12~20개 (콘티의 숏 하나 = 장면 하나)
  - type: 장면 유형
    duration: 초 (1.5~3, 전체 보기는 2)            # 원장 확정 전 초안값
    narration: "진료실에서 말하듯 한 문장"
    key: "막힌"                   # 선택. 자막에서 색으로 띄울 핵심 단어(내레이션에 그대로 있는 말, 장면당 하나)
    transition: fade              # 선택. 이 장면으로 들어오는 전환
    sfx: whoosh                   # 선택. 효과음 이름 또는 [{ name: impact, t: 1.2 }] (t = 장면 시작 뒤 초)
    music: off                    # 선택. 이 장면 동안 음악을 끔(의도한 멈춤)
    ...유형별 필드
meta:
  id: "영문-소문자-하이픈-슬러그"
  hook: "훅 한 줄"
  topic_track: tape_needle 또는 low_carb
  format: symptom 또는 explainer
  duration_target_sec: 45
  status: draft
  compliance_note: "의료광고 점검 결과 한 줄"
required_assets:                  # image_full 장면의 그림마다 하나. 렌더할 때 서버가 이 프롬프트로 그림을 만든다
  - file: "파일명.png"            # 영문 소문자·숫자·하이픈 + .png
    prompt: "영어 이미지 생성 프롬프트. 실사 사진 느낌(photorealistic photo), 글자 없음"
    # 선택 항목:
    # transparent: true            # 오려 낸 인물·소품(투명 배경). 기본으로 쓴다. 배경까지 있는 분위기 장면 그림만 빼기
    # size: "1024x1536"            # 1024x1024 | 1024x1536(기본) | 1536x1024
    # ref: "앞 그림 파일명.png"     # 같은 사람·같은 옷으로 이어질 때, 처음 나온 그림을 가리킴
    # keep: true                   # 영상마다 다시 쓰는 고정 그림. 이름으로 한 번만 만든다

그림 규칙 (움직이는 프레젠테이션):
- 그림은 실사 사진 느낌으로 만듭니다. 일러스트·웹툰·만화풍으로 쓰지 않습니다.
- 사람·물건은 transparent: true 컷아웃으로 만들고, 프롬프트에 "full body, soft studio light, isolated subject"처럼 오려 쓰기 좋은 말을 넣습니다.
- 사례 인물은 상황마다 다른 가상 인물입니다. 얼굴이 보여도 되지만 실존 인물·연예인과 닮게 하지 않습니다. 실제 환자, 피부 질환 실사는 쓰지 않습니다.
- 같은 인물의 다른 자세는 ref로 첫 그림을 가리킵니다.
- 원장이 직접 그리거나 고를 그림은 required_assets에 넣지 않습니다(넣으면 서버가 자동으로 만들어 버립니다).

장면 유형 (이것만 씁니다):
- image_full: image: "파일명.png" — 장면 그림. 파일명은 required_assets에 꼭 등록
    camera: push_in | push_out | drift | pan_left | pan_right | pan_up | pan_down | focus | hold
    focus: [x, y]                 # camera: focus일 때 확대할 곳(화면 비율 0~1, 왼쪽 위가 [0,0]), zoom: 1.3~1.6
    marks:                        # 강조 표시 0~2개. 그림 속 위치를 화면 비율로
      - { type: circle | arrow | underline | marker | callout | pulse | pain, at: [x, y], t: 초, to: [x, y], w: 0.1~0.5, text: "callout 라벨 10자" }
- text_punch: text: "16자 이내", style: emphasis | question | quote — 글자 단독 강조
    text_in: rise | typewriter | slam | blur   # 글자 등장. 질문은 typewriter, 뒤집는 한 줄은 slam(한 번만)
- point_reveal: image: "인체 부위 파일명", points: ["혈자리 이름"] — 원고에 혈자리 이름이 나올 때만
- point_detail: point: "혈자리 이름" — 원고에 혈자리 이름이 나올 때만. 이름만 쓰고 코드(GB41 등)는 쓰지 않음
- diagram: "왜 그런지"를 보여 주는 기전 그림. 크림색 바탕의 사람 실루엣 위에서 흐름이 점으로 흐르다 막히고 붓는다
    title: "왜 붓나?"                       # 위쪽 제목, 12자 이내
    flow: [명치, 배꼽, 아랫배, 무릎, 발목]   # 흐름 길. 부위 이름 2~6개(아래 목록) 또는 [x, y]
    block: 아랫배                           # 선택. 막히는 곳(flow 위). X가 꽂히고 점들이 쌓인다
    swell: [종아리, 발목]                    # 선택. 부어오르는 곳
    labels: [{ at: 명치, text: "소화는 잘 됨" }]   # 선택. 0~3개, 12자 이내
    flow_color: water                       # 선택. 물·붓기는 water(파랑), 기운·혈은 생략(주황)
    부위 이름: ${BODY_PARTS.join(', ')}
- collage: 판 장면(기본 장면). 큰 판(화면 가로 3장 × 세로 2장) 위에 카드·오려 낸 그림·쪽지·펜 화살표를 붙이고, 같은 board의 다음 장면에서는 카메라가 판 위를 날아 옮겨 간다(멀면 잠깐 물러났다 다가감, 카드 기울기만큼 화면이 돌아 카드가 바로 섬). 앞 장면에 붙인 것은 그대로 남는다
    board: map                              # 판 이름. 영상 전체가 한 판(map)을 쓴다
    style: plain                            # 판의 첫 장면에만. plain = 크림색 판(프레지). paper = 진한 종이 질감
    frames: [{ at: [x, y], w: 0.2, rot: -6, icon: drop, title: "자주 붓는 사람", body: "아침엔 반지, 저녁엔 다리", tone: warn }]   # 덩어리 카드 0~1개. icon: ${ICONS.join(' | ')}. title 8자 안팎, body 12자 안팎. tone: warn = 붉은 강조(막힘·오해)
    overview: true                          # 전체 보기: 지금까지 판에 붙인 것이 다 보이게 물러남(말 없이 2초). 덩어리가 끝날 때마다
    items: [{ image: "파일명.png", at: [x, y], w: 0.15, rot: -4, enter: drop }]   # 0~3개. at = 판 비율, w = 판 가로 비율(0.1~0.25), enter: drop | slide | pop
    notes: [{ text: "반지가 꽉", at: [x, y], rot: 3, circle: true }]            # 종이 쪽지 0~2개, 10자 이내. circle: 펜 동그라미
    lines: [{ from: [x, y], to: [x, y], color: accent, t: 1.5 }]   # 펜 화살표 0~2개. 앞 카드 → 이번 카드, 원인 → 증상을 잇는다
    look: [x, y]                            # 선택. 카메라가 볼 자리. 없으면 이번에 붙인 것들의 가운데
    zoom: 0.55                              # 선택. 판을 넓게 보여 줄 때(모아 놓은 것을 한눈에). 기본 1
    판 배치: 카드는 서로 가로 0.3쯤 떨어뜨린다. 덩어리마다 한 줄(세로 0.13 / 0.45 / 0.75 근처), 줄마다 방향을 바꿔 지그재그로 놓는다. rot은 -8~8에서 카드마다 다르게. 카드 옆 그림은 카드에서 가로 0.15 안. 쪽지는 카드 위쪽(아래쪽은 자막 자리)
    items의 그림은 required_assets에 transparent: true 컷아웃으로 등록. 효과음(종이·테이프·펜)은 자동으로 붙는다
- endcard: 마지막 장면 하나, narration은 다음 영상을 기대하게 하는 한 문장

카메라·강조·소리 (연출안의 카메라·강조·소리 칸을 그대로 옮깁니다):
- camera는 그림 장면의 절반쯤에만 겁니다. 나머지는 hold. 뒤집기 직전 push_in, 아픈 곳은 focus, 답이 놓인 뒤 push_out.
- marks의 at은 그 그림에서 가리킬 곳입니다. 인물이 가운데 서 있는 세로 그림이면 허리는 [0.5, 0.52], 손목은 [0.38, 0.55], 어깨는 [0.42, 0.32] 정도입니다. 렌더 직전에 Claude가 그림을 보고 focus·at·to를 다시 맞추므로, 그 장면에서 가리킬 부위를 내레이션에 분명히 말하고 focus를 꼭 적습니다.
- 그림 장면이 3초를 넘으면 렌더러가 2~2.5초마다 같은 그림을 넓게·가깝게 다시 잡습니다(짧은 박자). 순서를 직접 정할 때만 beats: [{ t: 0, shot: wide }, { t: 1.8, shot: close }]를 씁니다(shot: wide | medium | close). 의도한 멈춤 장면은 camera: hold로 둡니다.
- 효과음은 장면당 하나까지, 전체 4~6개. 가장 센 순간 바로 앞 멈춤 장면에 music: off를 한 번 둡니다.
- 전환은 기본이 그냥 넘김입니다. fade는 분위기가 바뀔 때만.
- 이름은 위 목록에 있는 것만 씁니다.

원칙:
- 첫 장면은 독자가 겪는 장면이나 질문으로 3초 안에 멈추게 합니다. 인사·병원 이름으로 시작하지 않습니다.
- 문제를 겪는 사람이 그 순간 보이는 장면(곤란한 장면)이 15초 안에, 되도록 첫 장면에 나옵니다. 그 장면에는 그림(image 또는 items)이 있고 \`symptom: "무엇을 겪는 장면인지 한 줄"\`을 붙입니다. 예: \`symptom: "저녁에 양말을 벗자 발목에 고무줄 자국"\`. 설명은 그 뒤에 짧게.
- 말은 공백 빼고 1초에 8~10자로 빽빽하게 씁니다. 장면 길이(duration)는 말 글자 수 ÷ 9 안팎으로 잡고, 말 없는 장면은 전체 보기·의도한 멈춤에만 둡니다.
- 룩은 하나로 고정합니다(look: map). 장면은 거의 모두 board: map 한 판의 collage 장면이고, 화면 전환은 판 위 카메라 이동, 화면 구성은 카드·오려 낸 그림·쪽지·펜 화살표입니다. text_punch(어두운 글자 카드)는 쓰지 않습니다. 글자로 꽂을 말은 tone: warn 카드로 씁니다.
- image_full(그림 한 장 꽉 찬 화면)은 첫 장면 훅에만 쓸 수 있습니다(선택). 실사 그림은 영상 전체 1~3장.
- 원리를 말하는 대목("왜 그런지")은 diagram 장면 하나로 보여 줄 수 있습니다. 판에서 들어갈 때는 transition: zoom(앞 장면이 마지막에 붙인 카드 속으로 뚫고 들어감).
- 효과는 줄입니다. 효과음은 판 장면이 자동으로 넣으니 sfx는 거의 쓰지 않고, 가장 센 순간 바로 앞에 music: off 한 번.
- 한 장면 = 숏 하나 = 한 생각. 1.5~3초.
- 원고에 없는 의학적 주장·수치를 만들지 않습니다. 치료 효과를 약속하지 않고, 후기·전후 비교를 쓰지 않습니다.
- narration 전체를 소리 내 읽으면 duration 합과 비슷해야 합니다(초당 약 4~5음절).
- 연출안이 주어지면 그 장면 순서·내레이션·짊어질 물건·멈춤을 그대로 따릅니다. 연출안의 의도한 멈춤은 narration 없는 장면(같은 그림, 1~1.5초)으로 넣습니다.
- 콘티가 주어지면 숏 하나를 장면 하나로 그대로 옮깁니다. 숏의 화면 → frames·items·notes, 크기 → 가깝게는 카드 하나, 넓게는 카드와 그림, 전체는 overview: true, 강조 → lines·notes circle·key, 말 → narration.
- meta.director에 연출안의 logline(한 문장), question(질문), form(전개), motif(짊어질 물건), cut_material(뺀 것), confirm(원장님이 확인할 것)을 짧게 옮깁니다.

YAML만 \`\`\`yaml 코드 블록 하나로 출력합니다.`;

function extractYaml(text) {
  const m = text.match(/```ya?ml\s*([\s\S]*?)```/i);
  return (m ? m[1] : text).trim();
}

function checkShortYaml(src) {
  const warnings = [];
  let doc;
  try {
    doc = yaml.load(src);
  } catch (err) {
    return { doc: null, warnings: [`YAML을 읽을 수 없습니다: ${err.message.split('\n')[0]}`] };
  }
  if (!doc || typeof doc !== 'object') return { doc: null, warnings: ['대본이 비어 있습니다.'] };
  if (!['acupoint', 'lowcarb'].includes(doc.type)) warnings.push('type은 acupoint 또는 lowcarb여야 합니다.');
  if (!doc.title) warnings.push('title이 없습니다.');
  if (!doc.meta?.id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(doc.meta.id)) warnings.push('meta.id는 영문 소문자·하이픈 슬러그여야 합니다.');
  const scenes = Array.isArray(doc.scenes) ? doc.scenes : [];
  if (!scenes.length) warnings.push('scenes가 없습니다.');
  const stem = (f) => String(f || '').replace(/\.[a-z0-9]+$/i, '');
  const assets = new Set((doc.required_assets || []).map((a) => stem(a && a.file)));
  renderAssets.normalizeAssets(doc).problems.forEach((p) => warnings.push(p));
  let total = 0;
  scenes.forEach((s, i) => {
    const n = i + 1;
    if (!RENDERABLE.includes(s?.type)) warnings.push(`${n}번 장면 유형 "${s?.type}"은 지금 렌더러가 그리지 못해 건너뜁니다.`);
    if (typeof s?.duration !== 'number') warnings.push(`${n}번 장면에 duration(초)이 없습니다.`);
    else total += s.duration;
    if (s?.type === 'image_full' && s.image && !assets.has(stem(s.image))) warnings.push(`${n}번 장면 그림 "${s.image}"가 required_assets에 없습니다.`);
    if (s?.type === 'text_punch' && String(s.text || '').length > 20) warnings.push(`${n}번 장면 글자가 20자를 넘어 화면에서 두 줄 이상이 됩니다.`);
    (s?.fx || []).forEach((f) => { if (!FX.includes(f)) warnings.push(`${n}번 장면 효과 "${f}"는 없는 이름입니다.`); });
    if (s?.camera && !MOTION.camera.includes(s.camera)) warnings.push(`${n}번 장면 카메라 "${s.camera}"는 없는 이름입니다.`);
    if (s?.camera && s.type !== 'image_full') warnings.push(`${n}번 장면 카메라는 그림 장면(image_full)에서만 움직입니다.`);
    (Array.isArray(s?.marks) ? s.marks : []).forEach((m, k) => {
      if (!m || !MOTION.marks.includes(m.type)) warnings.push(`${n}번 장면 강조 ${k + 1}번 "${m && m.type}"는 없는 이름입니다.`);
      else if (!Array.isArray(m.at)) warnings.push(`${n}번 장면 강조 ${k + 1}번에 위치(at)가 없어 가운데에 그려집니다.`);
    });
    if (s?.text_in && !MOTION.text_in.includes(s.text_in)) warnings.push(`${n}번 장면 글자 등장 "${s.text_in}"는 없는 이름입니다.`);
    if (s?.transition && !MOTION.transition.includes(s.transition)) warnings.push(`${n}번 장면 전환 "${s.transition}"는 없는 이름입니다.`);
    (Array.isArray(s?.sfx) ? s.sfx : s?.sfx ? [s.sfx] : []).forEach((x) => {
      const name = typeof x === 'string' ? x : x && x.name;
      if (!MOTION.sfx.includes(name)) warnings.push(`${n}번 장면 효과음 "${name}"는 없는 이름입니다.`);
    });
    if (s?.type === 'collage') {
      (Array.isArray(s.frames) ? s.frames : []).forEach((f) => {
        if (f?.icon && !ICONS.includes(f.icon)) warnings.push(`${n}번 판 카드 아이콘 "${f.icon}"는 없는 이름입니다.`);
        if (String(f?.title || '').length > 16) warnings.push(`${n}번 판 카드 제목이 16자를 넘습니다.`);
      });
      const items = Array.isArray(s.items) ? s.items : [];
      const notes = Array.isArray(s.notes) ? s.notes : [];
      if (!items.length && !notes.length && !(Array.isArray(s.frames) && s.frames.length) && !s.overview) warnings.push(`${n}번 판 장면에 붙일 카드(frames)·그림(items)·쪽지(notes)가 없습니다.`);
      items.forEach((it, k) => {
        if (!it?.image) warnings.push(`${n}번 콜라주 그림 ${k + 1}번에 image가 없습니다.`);
        else if (!assets.has(stem(it.image))) warnings.push(`${n}번 콜라주 그림 "${it.image}"가 required_assets에 없습니다.`);
        else if (!(doc.required_assets || []).some((a) => stem(a?.file) === stem(it.image) && a.transparent === true)) {
          warnings.push(`${n}번 콜라주 그림 "${it.image}"는 오려 붙이므로 transparent: true로 만드는 게 좋습니다.`);
        }
      });
      notes.forEach((nt) => { if (String(nt?.text || '').length > 12) warnings.push(`${n}번 콜라주 쪽지 "${nt.text}"가 12자를 넘습니다.`); });
    }
    if (s?.type === 'diagram') {
      const isPart = (v) => (typeof v === 'string' && BODY_PARTS.includes(v.trim())) || (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number'));
      const flow = Array.isArray(s.flow) ? s.flow : [];
      if (flow.length < 2) warnings.push(`${n}번 기전 그림에 흐름 길(flow)이 2곳 이상 없어 기본 길(명치→발목)로 그립니다.`);
      flow.forEach((v) => { if (!isPart(v)) warnings.push(`${n}번 기전 그림의 부위 "${v}"는 없는 이름입니다.`); });
      if (s.block != null && !isPart(s.block)) warnings.push(`${n}번 기전 그림의 막히는 곳 "${s.block}"는 없는 이름입니다.`);
    }
    if (s?.type === 'point_detail' || s?.type === 'point_reveal') {
      warnings.push(`${n}번 장면 혈자리는 맥의 acupoints.json에 확인(verified)된 것만 그려집니다.`);
    }
  });
  if (scenes.length && scenes[scenes.length - 1]?.type !== 'endcard') warnings.push('마지막 장면이 endcard가 아닙니다.');
  // 룩 고정: look: map이면 판 장면 중심, 어두운 글자 카드와 꽉 찬 그림 장면을 줄인다
  if (doc.look === 'map') {
    const punch = scenes.filter((x) => x?.type === 'text_punch').length;
    if (punch) warnings.push(`룩 고정(look: map)인데 어두운 글자 카드(text_punch)가 ${punch}개 있습니다. 판 위 카드(tone: warn)로 바꾸는 게 좋습니다.`);
    const full = scenes.filter((x, i) => x?.type === 'image_full' && i > 0).length;
    if (full) warnings.push(`룩 고정(look: map)인데 첫 장면 말고도 꽉 찬 그림 장면(image_full)이 ${full}개 있습니다.`);
  }
  if (total && (total < 30 || total > 60)) warnings.push(`장면 길이 합이 ${total}초입니다 (권장 35~55초).`);
  // 다시 쓸 것: 첫 15초 안의 곤란한 장면, 말 빠르기(2026-12-29, 잘 되는 쇼츠는 공백 빼고 초당 9자 안팎)
  const rewrite = [];
  if (scenes.length) {
    let at = 0; let hookAt = null;
    for (const sc of scenes) {
      const pic = !!(sc?.image || (Array.isArray(sc?.items) && sc.items.some((it) => it?.image)) || sc?.grok_clip);
      if (sc?.symptom && pic) { hookAt = at; break; }
      at += typeof sc?.duration === 'number' ? sc.duration : 0;
    }
    if (hookAt === null) rewrite.push('첫 15초 안에 곤란한 장면(문제를 겪는 사람이 보이는 장면, symptom 표시와 그림)이 없습니다. 그 장면으로 열고 설명은 뒤로 미뤄 주세요.');
    else if (hookAt >= 15) rewrite.push(`곤란한 장면이 ${hookAt.toFixed(1)}초에야 나옵니다. 15초 안, 되도록 첫 장면으로 당기고 설명은 뒤로 미뤄 주세요.`);
    // 끝 화면(endcard)은 말이 없는 게 보통이라 빼고 잰다
    const body = scenes.filter((sc) => sc?.type !== 'endcard');
    const chars = body.reduce((n, sc) => n + String(sc?.narration || '').replace(/\s/g, '').length, 0);
    const secs = body.reduce((n, sc) => n + (typeof sc?.duration === 'number' ? sc.duration : 0), 0);
    if (secs > 0) {
      const rate = chars / secs;
      if (rate < 7) rewrite.push(`말이 공백 빼고 1초에 ${rate.toFixed(1)}자로 느슨합니다(${chars}자 / ${+secs.toFixed(1)}초, 끝 화면 빼고). 7자 이상, 잘 되는 쇼츠는 9자 안팎입니다. 장면을 줄이거나 말을 채워 주세요.`);
    }
  }
  warnings.push(...rewrite);
  return { doc, warnings, rewrite };
}

// 대본 만들기는 Claude를 세 번 부르느라 몇 분 걸린다. 한 요청으로 기다리면 중간에 연결이 끊겨도
// 화면에 아무 표시가 없어서, 서버가 뒤에서 만들고 화면은 GET .../short/status로 진행을 묻는다.
// 상태는 이 서버 메모리에만 둔다(서버가 다시 켜지면 사라짐). 완성본은 늘 pieces.short_yaml에 저장된다.
const SHORT_STEPS = ['연출안', '콘티', '대본', '고쳐 쓰기'];
const shortJobs = new Map(); // pieceId → { state, step, startedAt, finishedAt, error, failedStep, plan, conti, userId }
const PARTIAL_KEEP_MS = 3 * 60 * 60 * 1000;
function shortStatus(job) {
  if (!job) return { state: 'idle' };
  return {
    state: job.state,
    step: job.step,
    stepLabel: SHORT_STEPS[job.step - 1] || '',
    steps: job.step > 3 ? 4 : 3, // 4단계(고쳐 쓰기)는 여는 장면·말 빠르기 검사에 걸릴 때만
    failedLabel: job.failedStep ? SHORT_STEPS[job.failedStep - 1] : null,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt || null,
    error: job.error || null,
    failedStep: job.failedStep || null,
    // 실패했어도 앞 단계 결과는 남겨 두고, 다시 누르면 거기서부터 잇는다
    kept: job.state === 'error' ? [job.plan ? '연출안' : null, job.conti ? '콘티' : null].filter(Boolean) : [],
  };
}
async function runShortJob(job, ctx, material) {
  const tag = `[short] piece=${ctx.params.id}`;
  const t0 = Date.now();
  const step = async (n, fn) => {
    job.step = n;
    const s0 = Date.now();
    console.log(`${tag} ${n}단계 ${SHORT_STEPS[n - 1]} 시작`);
    try {
      const out = await fn();
      console.log(`${tag} ${n}단계 ${SHORT_STEPS[n - 1]} 끝 ${((Date.now() - s0) / 1000).toFixed(0)}초`);
      return out;
    } catch (err) {
      err.failedStep = n;
      throw err;
    }
  };
  try {
    // ① 연출안: 이야기 한 문장, 질문, 짊어질 물건, 느낌 지도, 장면, 뺀 것
    if (!job.plan) {
      job.plan = await step(1, async () => (await generateText({
        tier: 'strong',
        feature: 'studio_short_plan',
        userId: ctx.user.id,
        maxTokens: 8000,
        system: readDirectorSkill(),
        prompt: `아래 글로 쇼츠(30~55초) 연출안을 써 주세요. 연출안만 씁니다.\n${material}`,
      })).text.trim());
    } else console.log(`${tag} 1/3 연출안: 앞에서 쓴 것을 이어 씀`);

    // ② 콘티: 1.5~3초 숏 표 (화면·크기·카메라·강조·소리·말·느낌)
    if (!job.conti) {
      job.conti = await step(2, async () => (await generateText({
        tier: 'strong',
        feature: 'studio_short_conti',
        userId: ctx.user.id,
        maxTokens: 8000,
        system: readDirectorSkill() + CONTI_RULES,
        prompt: `아래 연출안을 숏 표(콘티)로 바꿔 주세요. 표와 그림 목록만 씁니다.

[연출안]
${job.plan}

[원고 자료]
${material}`,
      })).text.trim());
    } else console.log(`${tag} 2/3 콘티: 앞에서 쓴 것을 이어 씀`);

    // ③ 콘티대로 YAML (숏 하나 = 장면 하나)
    const text = await step(3, async () => (await generateText({
      tier: 'strong',
      feature: 'studio_short',
      userId: ctx.user.id,
      maxTokens: 16000,
      system: SHORT_SYSTEM,
      prompt: `아래 연출안과 콘티를 따라 쇼츠 대본을 써 주세요. 콘티의 숏 하나를 장면 하나로 옮깁니다.

[연출안]
${job.plan}

[콘티]
${job.conti}

[원고 자료]
${material}`,
    })).text);

    let body = stripPlanComments(extractYaml(text));
    if (!body.trim()) { const e = new Error('대본(YAML)이 비어 있습니다.'); e.failedStep = 3; throw e; }
    let src = `${planAsComments(job.plan, job.conti)}\n${body}`;
    let { warnings, rewrite } = checkShortYaml(src);
    // ④ 고쳐 쓰기: 곤란한 장면이 15초 안에 없거나 말이 느슨하면 한 번만 다시 쓴다
    if (rewrite && rewrite.length) {
      console.log(`${tag} 고쳐 쓸 것: ${rewrite.join(' / ')}`);
      // 고쳐 쓰기가 실패해도 앞에서 쓴 대본은 저장한다(검사 경고가 함께 남음)
      const fixed = await step(4, async () => (await generateText({
        tier: 'strong',
        feature: 'studio_short_fix',
        userId: ctx.user.id,
        maxTokens: 16000,
        system: SHORT_SYSTEM,
        prompt: `아래 쇼츠 대본을 고쳐 주세요. 고칠 것만 고치고 나머지(그림 파일, 판 자리, 카드)는 되도록 그대로 둡니다. 대본(YAML)만 씁니다.

[고칠 것]
${rewrite.map((r) => `- ${r}`).join('\n')}

[고치는 법]
- 곤란한 장면(문제를 겪는 사람이 그 순간 보이는 장면, 그림과 symptom 표시)을 첫 장면으로 옮기고, 원리 설명은 그 뒤로 짧게 미룹니다.
- 말은 공백 빼고 1초에 8~10자가 되게 채우거나, 장면 길이(duration)를 말 글자 수 ÷ 9 안팎으로 줄입니다. 원고에 없는 효과·약속은 넣지 않습니다.

[지금 대본]
${body}

[콘티]
${job.conti}`,
      })).text).catch((err) => { console.error(`${tag} 4단계 고쳐 쓰기 실패, 고치기 전 대본을 저장: ${String(err.message || err).slice(0, 300)}`); return ''; });
      const fixedBody = stripPlanComments(extractYaml(fixed));
      if (fixedBody.trim()) {
        const fixedSrc = `${planAsComments(job.plan, job.conti)}\n${fixedBody}`;
        const again = checkShortYaml(fixedSrc);
        if (again.doc) { body = fixedBody; src = fixedSrc; warnings = again.warnings; }
      }
    }
    const p = await loadPiece(ctx);
    await savePiece(ctx, { short_yaml: src, short_warnings: warnings, stage: advance(p.stage, 'short') });
    job.state = 'done';
    job.plan = null; job.conti = null;
    job.finishedAt = new Date().toISOString();
    console.log(`${tag} 완성 ${((Date.now() - t0) / 1000).toFixed(0)}초, 확인할 것 ${warnings.length}개`);
  } catch (err) {
    job.state = 'error';
    job.failedStep = err.failedStep || job.step;
    job.error = String(err.message || err).slice(0, 400);
    job.finishedAt = new Date().toISOString();
    console.error(`${tag} ${job.failedStep}단계 ${SHORT_STEPS[job.failedStep - 1] || ''} 실패: ${job.error}`);
    if (err.stack) console.error(err.stack);
  }
}
router.post('/:id/short', handle(async (req, res) => {
  const p = await loadPiece(req);
  const base = p.blog_markdown || p.draft;
  if (!(base || '').trim()) return res.status(400).json({ error: '원고나 블로그 글을 먼저 만들어 주세요.' });
  const prev = shortJobs.get(p.id);
  if (prev && prev.state === 'running') return res.status(202).json({ status: shortStatus(prev) });

  const material = `제목 참고: ${p.title}${p.topic ? ` / 주제: ${p.topic}` : ''}

${p.draft ? `[원고]\n${p.draft}\n\n` : ''}${p.blog_markdown ? `[블로그 글]\n${p.blog_markdown}` : ''}`;

  // 바로 앞에서 실패했고, 원장님이 처음부터 다시를 고르지 않았으면 남은 연출안·콘티부터 잇는다
  const fresh = !!(req.body && req.body.fresh);
  const keep = !fresh && prev && prev.state === 'error' && Date.now() - Date.parse(prev.finishedAt || 0) < PARTIAL_KEEP_MS;
  const job = {
    state: 'running', step: 1, startedAt: new Date().toISOString(), finishedAt: null, error: null, failedStep: null,
    plan: keep ? prev.plan : null, conti: keep ? prev.conti : null, userId: req.user.id,
  };
  shortJobs.set(p.id, job);
  const ctx = { params: { id: req.params.id }, user: { id: req.user.id, email: req.user.email } };
  runShortJob(job, ctx, material); // 기다리지 않는다
  res.status(202).json({ status: shortStatus(job) });
}));
router.get('/:id/short/status', handle(async (req, res) => {
  const p = await loadPiece(req);
  const job = shortJobs.get(p.id);
  const status = shortStatus(job);
  // 다 됐으면 새 대본을 함께 돌려준다
  res.json(job && job.state === 'done' ? { status, piece: p } : { status });
}));

// ─────────────────────────────────────────────────────────────
// 그림 콘티(스토리보드): 렌더 전에 대본의 그림을 미리 만들어 장면 순서대로 보여 준다.
// 같은 그림 열쇠(renderAssets.cacheKey)라 렌더 때는 새로 만들지 않고 그대로 쓴다. 그림 검수도 여기서 한다.
// ─────────────────────────────────────────────────────────────
function shortDoc(p) {
  let doc;
  try { doc = yaml.load(p.short_yaml || ''); } catch (e) {
    const err = new Error(`대본 YAML을 읽지 못했습니다: ${e.message.split('\n')[0]}`); err.status = 400; throw err;
  }
  if (!doc || !Array.isArray(doc.scenes)) { const err = new Error('쇼츠 대본을 먼저 만들어 주세요.'); err.status = 400; throw err; }
  return doc;
}

// 장면마다 콘티 한 칸: 그림, 말, 화면에 붙는 것
function boardOf(doc, urls) {
  const stem = (f) => String(f || '').toLowerCase().replace(/\.png$/, '');
  const imgOf = (f) => (f ? urls.get(stem(f)) || null : null);
  let t = 0;
  return doc.scenes.map((sc, i) => {
    const start = t;
    t += Number(sc?.duration) || 0;
    const frames = Array.isArray(sc?.frames) ? sc.frames : [];
    const items = Array.isArray(sc?.items) ? sc.items : [];
    const notes = Array.isArray(sc?.notes) ? sc.notes : [];
    const image = sc?.image || items[0]?.image || null;
    return {
      n: i + 1,
      type: sc?.type,
      start: +start.toFixed(1),
      duration: Number(sc?.duration) || 0,
      narration: sc?.narration || '',
      key: sc?.key || '',
      image,
      imageUrl: imgOf(image),
      cards: frames.map((f) => ({ icon: f?.icon || '', title: f?.title || '', body: f?.body || '', warn: f?.tone === 'warn' })),
      notes: notes.map((x) => x?.text).filter(Boolean),
      overview: !!sc?.overview,
      title: sc?.title || sc?.text || '',
    };
  });
}

router.get('/:id/short/storyboard', handle(async (req, res) => {
  const p = await loadPiece(req);
  const doc = shortDoc(p);
  const { assets, problems } = renderAssets.normalizeAssets(doc);
  const list = await renderAssets.inspectAssets(req.user.id, assets);
  const urls = new Map();
  const withUrls = await Promise.all(list.map(async (a) => {
    const url = a.storagePath ? await renderAssets.signedUrl(a.storagePath, 3600) : null;
    if (url) urls.set(a.file.toLowerCase().replace(/\.png$/, ''), url);
    return { ...a, url };
  }));
  res.json({
    shots: boardOf(doc, urls),
    assets: withUrls,
    problems,
    costPerImageUsd: renderAssets.COST_USD,
    placed: String(p.short_yaml || '').includes(placeMarks.MARKER),
  });
}));

// 그림 한 장 만들기(있으면 그대로). 작업실이 한 장씩 불러 진행 상황을 보여 준다.
router.post('/:id/short/storyboard/asset', handle(async (req, res) => {
  const p = await loadPiece(req);
  const doc = shortDoc(p);
  const { assets } = renderAssets.normalizeAssets(doc);
  const out = await renderAssets.ensureAsset({ userId: req.user.id, assets, file: String(req.body?.file || '') });
  res.json({ file: out.file, cached: out.cached, cacheKey: out.cacheKey, url: await renderAssets.signedUrl(out.storagePath, 3600) });
}));

// 그림이 다 있으면 Claude가 그림을 보고 확대할 곳·강조 위치를 맞춰 대본에 저장한다.
router.post('/:id/short/storyboard/place', handle(async (req, res) => {
  const p = await loadPiece(req);
  const out = await placeMarks.placeScript({ userId: req.user.id, yamlText: p.short_yaml || '' });
  if (!out.yaml) return res.json({ piece: p, changed: 0, notes: out.notes, skipped: out.skipped });
  const { warnings } = checkShortYaml(out.yaml);
  const piece = await savePiece(req, { short_yaml: out.yaml, short_warnings: warnings });
  res.json({ piece, changed: out.changed, notes: out.notes });
}));

module.exports = router;
module.exports.checkShortYaml = checkShortYaml;
