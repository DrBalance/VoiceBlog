// services/koreanStyle.js
// ─────────────────────────────────────────────────────────────
// 한국어 글 점검 도구 (API 호출 없음, 글만 보고 계산)
//   humanize(text)     보이지 않는 글자·줄표·둥근 따옴표·맺음말 몇 개를 고치고, AI 티 나는 모양을 표시
//   detect(text)       다섯 가지 점검으로 'AI 티' 점수 (높을수록 사람 글 같음)
//   scoreHook(line)    첫 줄(훅) 점수: 길이, 구체성, 텐션, 앞머리, 독자 부르기
//   classifyHook(line) 첫 줄이 16가지 틀 중 어느 것인지
//   rankOutliers(rows) 계정 중앙값 대비 몇 배 나왔는지로 잘 된 글 고르기
//
// 방식은 instagram-agent-skill (MIT, ig-human · ig-reel · ig-viral)을 따랐고,
// 단어 목록과 기준은 한국어 글에 맞게 새로 만들었다. 데이터는 skills/korean-human-style/ 에 있다.
// 이 점수는 GPTZero 같은 판별기가 아니다. 그 판별기들이 보는 신호를 흉내 낸 어림값이다.
// ─────────────────────────────────────────────────────────────
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'skills', 'korean-human-style');
let cache = null;

function data() {
  if (cache) return cache;
  const tells = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'ai-tells.json'), 'utf8'));
  const hooks = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'hooks.json'), 'utf8'));
  const compile = (src, flags) => {
    try { return new RegExp(src, flags); } catch { return null; }
  };
  tells.phrases.forEach((p) => { p.re = compile(p.find, 'gm'); });
  tells.structures.forEach((s) => { s.re = compile(s.regex, 'gm'); });
  hooks.hooks.forEach((h) => { h.re = compile(h.match, 'im'); });
  cache = { tells, hooks };
  return cache;
}

// ── 공통 ────────────────────────────────────────────────────
const clamp = (n) => Math.max(0, Math.min(100, n));
const scale = (v, human, machine) => (human === machine ? 50 : clamp(((v - machine) / (human - machine)) * 100));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const round1 = (n) => Math.round(n * 10) / 10;

function pstdev(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(mean(a.map((x) => (x - m) ** 2)));
}

const eojeol = (text) => String(text || '').split(/\s+/).filter((w) => /[가-힣A-Za-z0-9]/.test(w));
const syllables = (text) => (String(text || '').match(/[가-힣A-Za-z0-9]/g) || []).length;

// 문장 나누기: 마침표·물음표·느낌표 뒤 또는 줄바꿈. 마크다운 머리표와 태그 줄은 뺀다
function sentences(text, minSyl = 2) {
  return String(text || '')
    .split(/(?<=[.!?。])\s+|\n+/)
    .map((x) => x.replace(/^\s*(?:#{1,6}|[-*•]|\d+\.)\s*/, '').trim())
    .filter((x) => x && !/^#\S/.test(x) && !/^\[[^\]]+\]$/.test(x) && syllables(x) >= minSyl);
}

const INVISIBLE_RE = /[\u200B\u200C\u200E\u200F\u2060-\u2064\uFEFF\u00AD\u180E\u061C]|\uDB40[\uDC00-\uDC7F]/g;
const HARD_SPACE_RE = /[\u00A0\u202F\u2009\u2007\u2002\u2003]/g;

function countMatches(re, text) {
  if (!re) return 0;
  re.lastIndex = 0;
  return (String(text).match(re) || []).length;
}

// 걸린 곳이 들어 있는 문장 하나를 보여 준다
function lineOf(text, index) {
  let start = index;
  while (start > 0 && !/[.!?\n]/.test(text[start - 1])) start -= 1;
  let end = index;
  while (end < text.length && !/[.!?\n]/.test(text[end])) end += 1;
  const line = text.slice(start, Math.min(end + 1, text.length)).trim();
  return line.length > 90 ? `${line.slice(0, 87)}...` : line;
}

function findAll(re, text) {
  if (!re) return [];
  re.lastIndex = 0;
  const out = [];
  let m;
  while ((m = re.exec(text)) && out.length < 20) {
    out.push({ match: m[0].trim(), line: lineOf(text, m.index) });
    if (m[0] === '') re.lastIndex += 1;
  }
  return out;
}

// ── 1. 고치기 + 표시 ────────────────────────────────────────
/**
 * @param {string} text
 * @param {object} [opt]
 * @param {'blog'|'thread'|'short'|'any'} [opt.kind]  blog면 소제목·번호 목록·태그 줄은 표시하지 않음
 * @param {boolean} [opt.fingerprintOnly]  true면 보이지 않는 글자·줄표·따옴표만 고침 (맺음말 지우기 안 함)
 */
function humanize(text, { kind = 'any', fingerprintOnly = false } = {}) {
  const { tells } = data();
  let out = String(text || '');
  const changes = [];
  const note = (name, n) => { if (n) changes.push({ name, count: n }); };

  note('보이지 않는 글자', countMatches(INVISIBLE_RE, out));
  out = out.replace(INVISIBLE_RE, '');
  note('특수 공백', countMatches(HARD_SPACE_RE, out));
  out = out.replace(HARD_SPACE_RE, ' ');

  for (const t of tells.typographic) {
    const n = out.split(t.from).length - 1;
    if (!n) continue;
    note(t.name, n);
    if (t.from === '\u2014') out = out.replace(/[ \t]*\u2014[ \t]*/g, ', ');
    else out = out.split(t.from).join(t.to);
  }
  // 줄표를 쉼표로 바꾸고 남은 자국 정리
  out = out.replace(/,\s*,/g, ',').replace(/,\s*([.!?])/g, '$1').replace(/^\s*,\s*/gm, '').replace(/,[ \t]*$/gm, '');

  if (!fingerprintOnly) {
    for (const p of tells.phrases.filter((x) => x.auto === 'delete' && x.re)) {
      const n = countMatches(p.re, out);
      if (!n) continue;
      note(`맺음말 지움: ${p.find.replace(/\(\?:|\)|\\s|\*|\?|,|\^|\||\\n/g, ' ').trim().split(/\s+/).slice(0, 2).join('·')}`, n);
      p.re.lastIndex = 0;
      out = out.replace(p.re, (m) => (m.startsWith('\n') ? '\n' : ''));
    }
  }
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+$/gm, '');

  return { text: out, changes, flags: fingerprintOnly ? [] : flagsFor(out, kind) };
}

function flagsFor(text, kind) {
  const { tells } = data();
  const flags = [];
  for (const s of tells.structures) {
    if (s.skip && s.skip.includes(kind)) continue;
    for (const hit of findAll(s.re, text)) flags.push({ type: 'structure', id: s.id, name: s.name, fix: s.fix, ...hit });
  }
  for (const p of tells.phrases) {
    if (p.auto) continue;
    for (const hit of findAll(p.re, text)) flags.push({ type: 'phrase', name: `"${hit.match}"`, fix: p.fix, ...hit });
  }
  return flags;
}

// ── 2. 다섯 가지 점검 ──────────────────────────────────────
const BODY = '손목|손가락|손바닥|발목|발가락|발바닥|무릎|허리|골반|엉덩이|어깨|목덜미|뒷목|목|팔꿈치|팔|종아리|허벅지|등|날개뼈|가슴|배|명치|옆구리|머리|눈|턱|피부|두피|위|장|혀|입술';
const PLACE = '진료실|대기실|한의원|침대|부엌|주방|사무실|회사|지하철|버스|헬스장|산책|목욕탕|사우나|샤워|식탁|계단|책상';
const TIME = '어제|그제|오늘 아침|지난주|지난달|작년|올해|새벽|아침|점심|저녁|밤|주말|월요일|화요일|수요일|목요일|금요일|토요일|일요일|봄|여름|가을|겨울';
const NUM_KO = '(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|몇)\\s?(?:번|달|주|해|시간|살|가지|군데|개|명|잔|숟가락|걸음|초|분)';
const SPECIFIC_RE = new RegExp(`\\d[\\d,.]*\\s?(?:%|kg|g|cm|mm|원|만원|년|개월|주|일|시간|분|초|번|살|세|가지|명|회)?|${NUM_KO}|[“"][^”"\\n]{2,40}[”"]|(?:${BODY})(?=[이가은는을를도에의만과와,.\\s]|$)|(?:${PLACE})|(?:${TIME})(?=[에도은는,.\\s]|$)|환자분`, 'g');
const PERSON_RE = /(?:^|[\s"“])(?:저는|제가|저도|저희|제 |나는|내가|나도|우리|환자분|그분|어머님|아버님)/g;
const SPOKEN_END_RE = /(?:요|죠|죠\?|네|데|거든|더라|잖아)[.!?]*$/;

function endingOf(sentence) {
  const core = sentence.replace(/[\s"'”’)\]]+$/, '').replace(/[.!?。~]+$/, '');
  const syl = core.match(/[가-힣]/g) || [];
  return syl.slice(-2).join('');
}

const CV_HUMAN = 0.5;
const CV_MACHINE = 0.2;

function checkBurstiness(text) {
  const lens = sentences(text).map(syllables);
  if (lens.length < 4) return [50, '문장이 적어 판단하기 어려움'];
  const m = mean(lens);
  const cv = m ? pstdev(lens) / m : 0;
  return [scale(cv, CV_HUMAN, CV_MACHINE), `문장 길이 들쭉날쭉한 정도 ${cv.toFixed(2)} (${lens.length}문장, 짧은 문장 ${Math.min(...lens)}음절 ~ 긴 문장 ${Math.max(...lens)}음절)`];
}

function checkSpecificity(text) {
  const w = eojeol(text);
  if (w.length < 25) return [50, '글이 짧아 판단하기 어려움'];
  // 같은 말이 되풀이되면 한 번만 센다 (손목, 손목, 손목은 구체적인 게 아니라 반복이다)
  const found = [...new Set((String(text).match(SPECIFIC_RE) || []).map((x) => x.trim()).filter(Boolean))];
  const density = (found.length * 100) / w.length;
  return [scale(density, 6, 0.5), `숫자·몸 부위·장소·때·직접 들은 말 ${found.length}가지, 100어절당 ${density.toFixed(1)} (4 이상이 좋음)${found.length ? `: ${found.slice(0, 5).join(', ')}` : ''}`];
}

function checkSlop(text) {
  const { tells } = data();
  const w = eojeol(text);
  if (!w.length) return [50, '빈 글'];
  let hits = 0;
  const found = [];
  for (const p of tells.phrases) {
    const n = countMatches(p.re, text);
    if (n) {
      hits += n;
      const first = findAll(p.re, text)[0];
      if (first) found.push(first.match);
    }
  }
  const density = (hits * 100) / w.length;
  let detail = `상투어 ${hits}개, 100어절당 ${density.toFixed(1)}개`;
  if (found.length) detail += ` (${found.slice(0, 4).join(', ')}${found.length > 4 ? ' …' : ''})`;
  return [scale(density, 0, 4), detail];
}

function checkFingerprint(text) {
  const t = String(text);
  const invisible = countMatches(INVISIBLE_RE, t);
  const em = (t.match(/\u2014/g) || []).length;
  const curly = (t.match(/[\u2018\u2019\u201C\u201D]/g) || []).length;
  const ellip = (t.match(/\u2026/g) || []).length;
  const arrows = (t.match(/[→⇒➡]/g) || []).length;
  const hard = countMatches(HARD_SPACE_RE, t);
  const total = invisible * 4 + em * 2 + curly + ellip + arrows + hard;
  const per1k = (total * 1000) / Math.max(t.length, 1);
  return [scale(per1k, 0, 12), `보이지 않는 글자 ${invisible}, 긴 줄표 ${em}, 둥근 따옴표 ${curly}, 말줄임표 글자 ${ellip}, 화살표 ${arrows}`];
}

function checkVoice(text, kind) {
  const { tells } = data();
  const sents = sentences(text);
  const w = eojeol(text);
  if (w.length < 25 || sents.length < 4) return [50, '글이 짧아 판단하기 어려움'];

  // 문장 끝이 몇 가지로 달라지는지, 같은 끝이 몇 번 연달아 나오는지
  const ends = sents.map(endingOf);
  const distinct = new Set(ends).size / ends.length;
  let run = 1;
  let maxRun = 1;
  for (let i = 1; i < ends.length; i += 1) {
    run = ends[i] && ends[i] === ends[i - 1] ? run + 1 : 1;
    maxRun = Math.max(maxRun, run);
  }
  const spoken = sents.filter((x) => SPOKEN_END_RE.test(x.trim())).length / sents.length;
  let endScore = scale(distinct, 0.6, 0.2) - Math.max(0, maxRun - 3) * 15;
  if (spoken >= 0.15) endScore += 10; // 말하듯 끝나는 문장이 섞이면 사람 글에 가깝다
  endScore = clamp(endScore);

  const person = ((String(text).match(PERSON_RE) || []).length * 100) / w.length;
  let tellCount = 0;
  const names = [];
  for (const s of tells.structures) {
    if (s.skip && s.skip.includes(kind)) continue;
    const n = countMatches(s.re, text);
    if (n) { tellCount += n; names.push(s.name); }
  }
  const bullets = (String(text).match(/^\s*[-*•]\s+.+$/gm) || []).map((b) => eojeol(b).length);
  const uniform = bullets.length >= 3 && pstdev(bullets) < 1.6;

  let score = endScore * 0.35 + scale(person, 3, 0) * 0.35 + clamp(100 - tellCount * 22) * 0.3;
  if (uniform) { score -= 12; names.push('길이가 똑같은 글머리표'); }
  let detail = `문장 끝 ${new Set(ends).size}가지/${ends.length}문장, 같은 끝 최대 ${maxRun}번 연속, 말하듯 끝난 문장 ${Math.round(spoken * 100)}%, 화자·사람 ${person.toFixed(1)}/100어절, 모양 ${tellCount}개`;
  if (names.length) detail += ` [${names.slice(0, 3).join(', ')}]`;
  return [clamp(score), detail];
}

const CHECKS = [
  { key: 'burstiness', label: '문장 길이 변화' },
  { key: 'specificity', label: '구체성' },
  { key: 'slop', label: '상투어' },
  { key: 'fingerprint', label: '기계 글자 흔적' },
  { key: 'voice', label: '말투' },
];

const FIX_TIP = {
  burstiness: '아주 짧은 문장 하나와 긴 문장 하나를 섞으세요. 비슷한 길이가 이어지는 게 가장 큰 티입니다.',
  specificity: '숫자, 몸 부위, 진료실 장면, 환자분이 하신 말 그대로를 하나 이상 넣으세요.',
  slop: '표시된 상투어를 원장님 평소 말로 바꾸세요.',
  fingerprint: '자동 정리를 한 번 돌리면 대부분 사라집니다.',
  voice: '같은 끝(~습니다)이 이어지지 않게 "~거든요", "~더라고요"를 섞고, "제가 진료실에서 보면"처럼 원장님을 등장시키세요.',
};

function detect(text, { kind = 'any' } = {}) {
  const results = {
    burstiness: checkBurstiness(text),
    specificity: checkSpecificity(text),
    slop: checkSlop(text),
    fingerprint: checkFingerprint(text),
    voice: checkVoice(text, kind),
  };
  const scores = CHECKS.map((c) => results[c.key][0]);
  const overall = mean(scores) * 0.6 + Math.min(...scores) * 0.4; // 가장 약한 하나가 판정을 끌어내린다
  const verdict = overall >= 70 && Math.min(...scores) >= 55 ? '통과' : overall >= 50 ? '검토' : '주의';
  const weakest = CHECKS.reduce((a, c) => (results[c.key][0] < results[a.key][0] ? c : a), CHECKS[0]);
  return {
    checks: CHECKS.map((c) => ({ key: c.key, label: c.label, score: round1(results[c.key][0]), detail: results[c.key][1] })),
    score: round1(overall),
    verdict,
    weakest: verdict === '통과' ? null : { key: weakest.key, label: weakest.label, tip: FIX_TIP[weakest.key] },
  };
}

// ── 3. 첫 줄(훅) 점수 ──────────────────────────────────────
const STAKES_RE = /(?:아프|아파|시큰|저리|저려|찌릿|결리|뻐근|가렵|가려|따갑|따가|붓|부어|올라오|잠 못|깨요|깹니다|안 |못 |못하|왜|아니|아닙|반대|오히려|사실은|진짜|실수|잘못|틀린|틀렸|그만|멈추|마세요|하지 마|절대|위험|놓치|대신|몰랐|모르|숨은|의외|처음|더 아프|망가|참지|참으|버티|없이|말고|아직|이미|손해|낭비|후회|반만|뜻밖|거꾸로|따로|끊|버리)/g;
const WEAK_OPENERS = /^\s*(?:안녕하세요|반갑습니다|오늘은|여러분|혹시|요즘|많은 분들|이번 (?:영상|글)|제가 오늘|음|자[,\s]|그럼|우선|먼저|일단|사실|오늘도|지난번에)/;
const ADDRESS_RE = /(?:당신|여러분|하시는|하신|있으신|계신|드시는|분(?:들)?[,.\s!?]|세요|시나요|셨나요|으세요|내 |내가 아니)/;
const IMPERATIVE_RE = /(?:마세요|보세요|하세요|두세요|드세요|해 보세요|하지 마)/;
const FIRST_PERSON_RE = /(?:저는|제가|저도|제 |저희|나는|내가)/;
const DEALBREAKERS = [
  [/^\s*(?:안녕하세요|반갑습니다|좋은 아침)/, '인사로 시작합니다. 독자는 인사받으러 오지 않았습니다.'],
  [/(?:오늘은|이번 (?:영상|글|시간)에서?는?)\s?[^.!?\n]{0,25}(?:알아|살펴|이야기|소개|말씀)/, '예고 문장입니다. 지우고 그다음 말로 시작하세요.'],
  [/^\s*(?:아침나라|저희 한의원|[가-힣]{2,8}한의원(?:입니다|에서))/, '병원 이름으로 시작합니다. 장면이나 질문을 먼저 두세요.'],
  [/(?:^|\s)#[^\s#]+/, '첫 줄에 해시태그가 있습니다.'],
  [/[\uD83C-\uDBFF][\uDC00-\uDFFF]|[\u2600-\u27BF]/, '첫 줄에 이모지가 있습니다. 글자 크기 첫 줄에는 말이나 이모지 둘 중 하나만 들어갑니다.'],
  [/완치|100\s?%|확실(?:히|하게)\s?(?:낫|좋아|치료)|무조건\s?(?:낫|좋아)|최고의|유일한|부작용(?:이)? 없|기적|특효|단번에/, '의료광고에서 쓸 수 없는 말이 있습니다.'],
];

function hookChecks(line) {
  const t = String(line || '').trim();
  const syl = syllables(t);
  const chars = t.length;
  const secs = syl / 4.5;
  let len;
  if (syl >= 8 && syl <= 25) len = 100;
  else if (syl < 8) len = clamp(100 - (8 - syl) * 12);
  else len = clamp(100 - (syl - 25) * 5);
  if (chars > 40) len -= 12;

  const spec = (t.match(SPECIFIC_RE) || []).map((x) => x.trim()).filter(Boolean);
  const specScore = spec.length ? clamp(45 + spec.length * 30) : 15;

  const stakes = [...new Set((t.match(STAKES_RE) || []).map((x) => x.trim()))];
  const stakeScore = stakes.length === 0 ? 20 : stakes.length === 1 ? 70 : 100;

  const words = eojeol(t);
  const weak = t.match(WEAK_OPENERS);
  let payload = -1;
  words.some((wd, i) => {
    STAKES_RE.lastIndex = 0;
    SPECIFIC_RE.lastIndex = 0;
    if (new RegExp(STAKES_RE.source).test(wd) || new RegExp(SPECIFIC_RE.source).test(wd)) { payload = i; return true; }
    return false;
  });
  let front = payload < 0 ? 30 : payload <= 2 ? 100 : payload <= 4 ? 70 : 40;
  if (weak) front -= 30;
  const frontDetail = (payload < 0 ? '눈에 걸리는 말이 없음' : `눈에 걸리는 말이 ${payload + 1}번째 어절`) + (weak ? `; 약한 시작 "${weak[0].trim()}"` : '');

  let addr;
  let addrDetail;
  if (IMPERATIVE_RE.test(t)) { addr = 95; addrDetail = '독자에게 바로 권함'; }
  else if (ADDRESS_RE.test(t)) { addr = 100; addrDetail = '독자를 부름'; }
  else if (FIRST_PERSON_RE.test(t) || /환자분|진료/.test(t)) { addr = 70; addrDetail = '원장님 이야기, 독자는 안 부름'; }
  else { addr = 50; addrDetail = '누구에게 하는 말인지 드러나지 않음'; }

  return {
    length: [clamp(len), `${syl}음절, 소리 내면 약 ${secs.toFixed(1)}초 (8~25음절이 좋음)`],
    specificity: [specScore, spec.length ? `구체적인 말 ${spec.length}개: ${spec.slice(0, 3).join(', ')}` : '숫자·부위·장면·직접 들은 말이 없음'],
    stakes: [stakeScore, stakes.length ? `텐션 말 ${stakes.length}개: ${stakes.slice(0, 4).join(', ')}` : '걸린 것이 없음 (무엇을 놓치거나 틀리는지)'],
    frontload: [clamp(front), frontDetail],
    address: [addr, addrDetail],
  };
}

const HOOK_CHECKS = [
  { key: 'length', label: '길이' },
  { key: 'specificity', label: '구체성' },
  { key: 'stakes', label: '텐션' },
  { key: 'frontload', label: '앞머리' },
  { key: 'address', label: '독자 부르기' },
];

function classifyHook(line) {
  const { hooks } = data();
  const t = String(line || '').trim();
  for (const id of hooks.classify_order) {
    const h = hooks.hooks.find((x) => x.id === id);
    if (h && h.re && h.re.test(t)) return { id: h.id, name: h.name };
  }
  return null;
}

function scoreHook(line) {
  const r = hookChecks(line);
  const flags = DEALBREAKERS.filter(([re]) => re.test(String(line || ''))).map(([, msg]) => msg);
  const scores = HOOK_CHECKS.map((c) => r[c.key][0]);
  const overall = clamp(mean(scores) * 0.6 + Math.min(...scores) * 0.4 - flags.length * 15);
  const verdict = overall >= 70 && Math.min(...scores) >= 55 && !flags.length ? '강함' : overall >= 50 ? '보통' : '약함';
  const weakest = HOOK_CHECKS.reduce((a, c) => (r[c.key][0] < r[a.key][0] ? c : a), HOOK_CHECKS[0]);
  return {
    hook: String(line || '').trim(),
    score: round1(overall),
    verdict,
    formula: classifyHook(line),
    checks: HOOK_CHECKS.map((c) => ({ key: c.key, label: c.label, score: round1(r[c.key][0]), detail: r[c.key][1] })),
    flags,
    weakest: verdict === '강함' ? null : weakest.label,
  };
}

function rankHooks(lines) {
  return lines.map((l) => String(l || '').trim()).filter(Boolean).slice(0, 30).map(scoreHook)
    .sort((a, b) => b.score - a.score);
}

function firstLine(text) {
  return String(text || '').split('\n').map((x) => x.trim()).find((x) => x && !/^\[[^\]]+\]/.test(x)) || '';
}

// ── 4. 잘 된 글 고르기 (계정 중앙값 대비 배수) ─────────────
function median(a) {
  const s = [...a].sort((x, y) => x - y);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const toNum = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const t = String(v).trim().replace(/,/g, '');
  const m = t.match(/^(\d+(?:\.\d+)?)\s*(만|천|k|K|m|M)?$/);
  if (!m) return null;
  const mult = { 만: 10000, 천: 1000, k: 1000, K: 1000, m: 1e6, M: 1e6 }[m[2]] || 1;
  return Number(m[1]) * mult;
};

/**
 * @param {Array<{account:string, views:number|string, median?:number|string, shares?:number|string, hook:string}>} rows
 * median이 비어 있으면 같은 계정 줄들의 조회수 중앙값을 쓴다 (3줄 이상일 때)
 */
function rankOutliers(rows) {
  const clean = (rows || []).slice(0, 500).map((r) => ({
    account: String(r.account || '').trim() || '(계정 없음)',
    views: toNum(r.views),
    median: toNum(r.median),
    shares: toNum(r.shares),
    hook: String(r.hook || '').trim(),
  })).filter((r) => r.views !== null);

  const byAccount = {};
  clean.forEach((r) => { (byAccount[r.account] = byAccount[r.account] || []).push(r.views); });

  const ranked = clean.map((r) => {
    const own = byAccount[r.account];
    const med = r.median || (own.length >= 3 ? median(own) : null);
    const multiple = med ? r.views / med : null;
    const sig = multiple === null ? '중앙값 없음' : multiple >= 3 ? '신호' : multiple >= 1.5 ? '조금 잘 됨' : '평소';
    const hs = r.hook ? scoreHook(r.hook) : null;
    return {
      ...r,
      median: med,
      multiple: multiple === null ? null : round1(multiple),
      signal: sig,
      share_rate: r.shares !== null && r.views ? round1((r.shares / r.views) * 1000) : null, // 조회 1,000회당 공유
      formula: hs?.formula || null,
      hook_score: hs?.score ?? null,
    };
  }).sort((a, b) => (b.multiple ?? -1) - (a.multiple ?? -1) || b.views - a.views);

  const scored = ranked.filter((r) => r.multiple !== null);
  const third = Math.max(1, Math.floor(scored.length / 3));
  const describe = (group) => {
    const formulas = {};
    group.forEach((g) => { const n = g.formula?.name || '틀 없음'; formulas[n] = (formulas[n] || 0) + 1; });
    const hookScores = group.map((g) => g.hook_score).filter((x) => x !== null);
    const syl = group.map((g) => syllables(g.hook)).filter(Boolean);
    return {
      count: group.length,
      avg_multiple: group.length ? round1(mean(group.map((g) => g.multiple))) : null,
      avg_hook_score: hookScores.length ? round1(mean(hookScores)) : null,
      avg_hook_syllables: syl.length ? Math.round(mean(syl)) : null,
      formulas: Object.entries(formulas).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, count: n })),
    };
  };
  return {
    rows: ranked,
    top: scored.length >= 3 ? describe(scored.slice(0, third)) : null,
    bottom: scored.length >= 3 ? describe(scored.slice(-third)) : null,
    missing_median: ranked.filter((r) => r.multiple === null).length,
  };
}

// 붙여 넣은 표 읽기: 탭이나 쉼표 구분. 첫 줄이 머리글이면 이름으로, 아니면 계정·중앙값·조회수·공유·첫 줄 순서
const HEADER_ALIASES = {
  account: ['account', '계정', '아이디'],
  median: ['median', '중앙값', '평소'],
  views: ['views', '조회수', '조회', '노출'],
  shares: ['shares', '공유', '보내기', 'sends'],
  hook: ['hook', '첫 줄', '첫줄', '훅', '내용'],
};

function parseTable(src) {
  const lines = String(src || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes('\t') ? '\t' : ',';
  const split = (l) => (sep === ',' ? l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/) : l.split('\t')).map((c) => c.trim().replace(/^"|"$/g, ''));
  const head = split(lines[0]).map((h) => h.toLowerCase());
  const idx = {};
  Object.entries(HEADER_ALIASES).forEach(([k, names]) => {
    const i = head.findIndex((h) => names.includes(h));
    if (i >= 0) idx[k] = i;
  });
  const hasHeader = idx.views !== undefined;
  const order = hasHeader ? idx : { account: 0, median: 1, views: 2, shares: 3, hook: 4 };
  return (hasHeader ? lines.slice(1) : lines).map((l) => {
    const c = split(l);
    const get = (k) => (order[k] === undefined ? '' : c[order[k]] ?? '');
    // 첫 줄에 쉼표가 들어 있어 칸이 더 생겼으면 뒤를 이어 붙인다
    const hook = order.hook !== undefined && c.length > Object.keys(order).length && order.hook === Math.max(...Object.values(order))
      ? c.slice(order.hook).join(sep === ',' ? ',' : ' ') : get('hook');
    return { account: get('account'), median: get('median'), views: get('views'), shares: get('shares'), hook };
  });
}

module.exports = {
  humanize, detect, scoreHook, rankHooks, classifyHook, rankOutliers, parseTable, firstLine,
  hookFormulas: () => data().hooks, tellsData: () => data().tells,
};
