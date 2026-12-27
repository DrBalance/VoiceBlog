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
function planAsComments(plan) {
  const lines = String(plan || '').replace(/\r/g, '').trim().split('\n');
  return ['# ── 연출안 (감독 지시문으로 먼저 쓴 것, 렌더에는 쓰이지 않음) ──', ...lines.map((l) => (l ? `# ${l}` : '#')), '# ── 대본 ──'].join('\n');
}
function stripPlanComments(src) {
  // 다시 만들 때 앞의 연출안 주석이 쌓이지 않게 한다
  return String(src || '').replace(/^# ── 연출안[\s\S]*?# ── 대본 ──\n?/, '');
}
// 지금 렌더러(render.js)가 그릴 수 있는 장면 유형만 쓴다
const RENDERABLE = ['image_full', 'text_punch', 'point_reveal', 'point_detail', 'vector_anim', 'diagram', 'collage', 'endcard'];
// diagram 장면의 몸 그림 부위 이름 (dr-balance-video pipeline/templates/scenes/diagram.js BODY와 같은 이름)
const BODY_PARTS = ['머리', '얼굴', '목', '어깨', '가슴', '명치', '위', '옆구리', '배꼽', '배', '아랫배', '허리', '골반', '손목', '손', '팔꿈치', '허벅지', '무릎', '종아리', '발목', '발'];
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
grok_clip: "TODO — 그록 클립 파일명 지정 필요"   # 항상 이 값
scenes:                           # 8~12개
  - type: 장면 유형
    duration: 초 (2~5)            # 원장 확정 전 초안값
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
- collage: Vox식 종이 콜라주. 종이 질감의 큰 판(화면 가로 3장 × 세로 2장) 위에 오려 낸 그림과 쪽지를 붙이고, 같은 board의 다음 장면에서는 카메라가 판 위를 옮겨 간다. 앞 장면에 붙인 것은 그대로 남는다
    board: body                             # 판 이름. 같은 이름 장면이 한 판을 쓴다
    items: [{ image: "파일명.png", at: [x, y], w: 0.15, rot: -4, enter: drop }]   # 0~3개. at = 판 비율, w = 판 가로 비율(0.1~0.25), enter: drop | slide | pop
    notes: [{ text: "반지가 꽉", at: [x, y], rot: 3, circle: true }]            # 종이 쪽지 0~2개, 10자 이내. circle: 펜 동그라미
    lines: [{ from: [x, y], to: [x, y] }]   # 펜 화살표 0~2개. 앞 장면 그림 → 이번 그림을 잇는 데 쓴다
    look: [x, y]                            # 선택. 카메라가 볼 자리. 없으면 이번에 붙인 것들의 가운데
    zoom: 0.55                              # 선택. 판을 넓게 보여 줄 때(모아 놓은 것을 한눈에). 기본 1
    판 배치: 한 장면 것은 가로 0.3 안에 모으고, 다음 장면 것은 옆(가로 +0.25~0.35)에 둔다. 쪽지는 그림 위쪽에 둔다(아래쪽은 자막 자리)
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
- 한 장면 = 한 생각. 그림 장면과 글자 장면을 번갈아 리듬을 만듭니다. 한 장면은 한 문장, 2~5초.
- 원리를 말하는 대목("왜 그런지")은 글자 카드 대신 diagram 장면 하나로 보여 줍니다. 영상마다 한 번.
- 증상·단서를 모으는 대목은 collage 장면 2~4개를 한 판에 이어 씁니다. 증상이 하나씩 판에 붙고 펜 화살표로 이어지다, 마지막 장면에서 zoom: 0.55로 넓게 보여 준 뒤, 다음 diagram 장면을 transition: zoom으로 넣어 판 속으로 뚫고 들어갑니다(앞 장면이 마지막에 붙인 그림으로 들어감).
- 생활 장면은 image_full 컷으로, 몸속·원리는 collage 판과 diagram 이동으로 나눕니다.
- 원고에 없는 의학적 주장·수치를 만들지 않습니다. 치료 효과를 약속하지 않고, 후기·전후 비교를 쓰지 않습니다.
- narration 전체를 소리 내 읽으면 duration 합과 비슷해야 합니다(초당 약 4~5음절).
- 연출안이 주어지면 그 장면 순서·내레이션·짊어질 물건·멈춤을 그대로 따릅니다. 연출안의 의도한 멈춤은 narration 없는 장면(같은 그림, 1~1.5초)으로 넣습니다.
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
      const items = Array.isArray(s.items) ? s.items : [];
      const notes = Array.isArray(s.notes) ? s.notes : [];
      if (!items.length && !notes.length) warnings.push(`${n}번 콜라주 장면에 붙일 그림(items)이나 쪽지(notes)가 없습니다.`);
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
  if (total && (total < 30 || total > 60)) warnings.push(`장면 길이 합이 ${total}초입니다 (권장 35~55초).`);
  return { doc, warnings };
}

router.post('/:id/short', handle(async (req, res) => {
  const p = await loadPiece(req);
  const base = p.blog_markdown || p.draft;
  if (!(base || '').trim()) return res.status(400).json({ error: '원고나 블로그 글을 먼저 만들어 주세요.' });

  const material = `제목 참고: ${p.title}${p.topic ? ` / 주제: ${p.topic}` : ''}

${p.draft ? `[원고]\n${p.draft}\n\n` : ''}${p.blog_markdown ? `[블로그 글]\n${p.blog_markdown}` : ''}`;

  // ① 연출안: 이야기 한 문장, 질문, 짊어질 물건, 느낌 지도, 장면, 뺀 것
  const { text: plan } = await generateText({
    tier: 'strong',
    feature: 'studio_short_plan',
    userId: req.user.id,
    maxTokens: 8000,
    system: readDirectorSkill(),
    prompt: `아래 글로 쇼츠(30~55초) 연출안을 써 주세요. 연출안만 씁니다.\n${material}`,
  });

  // ② 연출안대로 YAML
  const { text } = await generateText({
    tier: 'strong',
    feature: 'studio_short',
    userId: req.user.id,
    maxTokens: 16000,
    system: SHORT_SYSTEM,
    prompt: `아래 연출안을 따라 쇼츠 대본을 써 주세요.

[연출안]
${plan.trim()}

[원고 자료]
${material}`,
  });

  const body = stripPlanComments(extractYaml(text));
  const src = `${planAsComments(plan)}\n${body}`;
  const { warnings } = checkShortYaml(src);
  const piece = await savePiece(req, { short_yaml: src, short_warnings: warnings, stage: advance(p.stage, 'short') });
  res.json({ piece });
}));

module.exports = router;
module.exports.checkShortYaml = checkShortYaml;
