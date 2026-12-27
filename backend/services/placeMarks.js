// ─────────────────────────────────────────────────────────────
// placeMarks.js — 만든 그림을 Claude가 직접 보고, 확대할 곳(focus)과 강조 표시 위치(marks)를 맞춘다
//
// 2026-12-27 원장님 영상: 내레이션은 "명치 아래"인데 화살표가 목을 가리켰다.
// 대본을 쓸 때는 그림이 아직 없어서 위치를 짐작하기 때문이다.
// 그래서 렌더 직전(그림이 다 준비된 뒤) 맥이 한 번 부르면, 서버가
//   ① 장면 그림을 영상 화면과 똑같이(9:16, 가운데 맞춰 꽉 채움) 자르고 0.1 간격 눈금을 그려
//   ② 장면별 내레이션·강조 표시와 함께 Claude에게 보여 주고
//   ③ 돌려받은 좌표로 대본의 focus, marks[].at, marks[].to만 고친다(내레이션·장면은 그대로).
// v0.2 대본(scenes에 image_full)만 다룬다. 서버에 없는 그림(원장님이 맥에 직접 넣은 그림)은 건너뛴다.
// ─────────────────────────────────────────────────────────────
const yaml = require('js-yaml');
const sharp = require('sharp');
const renderAssets = require('./renderAssets');
const { generateText } = require('./claudeText');

const MARKER = '# 그림 보고 위치 맞춤';
const VIEW_W = 540;
const VIEW_H = 960;

const SYSTEM = `당신은 세로 쇼츠 영상의 편집자입니다. 장면마다 실제 화면 그림(9:16)을 보고, 카메라가 확대할 곳과 강조 표시가 가리킬 곳의 좌표를 정합니다.

좌표: 화면 비율 0~1. 왼쪽 위가 [0, 0], 오른쪽 아래가 [1, 1]. 그림 위의 옅은 눈금선은 0.1 간격입니다.

규칙:
- focus: 그 장면 내레이션이 말하는 신체 부위·물건의 한가운데. 내레이션이 부위를 말하지 않으면 인물의 표정이나 손처럼 이야기의 중심.
- marks[].at: 표시가 가리킬 바로 그 지점. 내레이션의 부위 이름을 그림 속 실제 위치에 맞춥니다(예: "명치"는 가슴뼈 바로 아래, 목이 아님).
- callout·arrow의 to: 라벨·화살표 꼬리가 놓일 빈 자리. 얼굴과 핵심 부위를 가리지 않고, 가로 0.12~0.88, 세로 0.12~0.7 안.
- 그림에 그 부위가 안 보이면 가장 가까운 보이는 곳을 고르고 note에 한 줄 적습니다.

JSON만 출력합니다:
{"scenes":[{"n":장면번호,"focus":[x,y],"marks":[{"at":[x,y],"to":[x,y]}],"note":"선택"}]}
marks는 그 장면에 주어진 표시와 같은 순서·같은 개수로 씁니다. 표시가 없는 장면은 "marks":[]`;

const GRID_SVG = (() => {
  const lines = [];
  for (let i = 1; i < 10; i++) {
    const x = (VIEW_W * i) / 10;
    const y = (VIEW_H * i) / 10;
    lines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${VIEW_H}" stroke="#00E0FF" stroke-opacity="0.35" stroke-width="1"/>`);
    lines.push(`<line x1="0" y1="${y}" x2="${VIEW_W}" y2="${y}" stroke="#00E0FF" stroke-opacity="0.35" stroke-width="1"/>`);
    lines.push(`<text x="${x + 2}" y="12" font-size="11" fill="#00E0FF">.${i}</text>`);
    lines.push(`<text x="2" y="${y - 2}" font-size="11" fill="#00E0FF">.${i}</text>`);
  }
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${VIEW_W}" height="${VIEW_H}">${lines.join('')}</svg>`);
})();

// 렌더러(image_full)와 같은 화면: 크림색 바탕에 9:16로 꽉 채워 가운데를 자른다
async function screenView(buffer) {
  const base = await sharp(buffer)
    .flatten({ background: '#F5F0EA' })
    .resize(VIEW_W, VIEW_H, { fit: 'cover', position: 'centre' })
    .toBuffer();
  const out = await sharp(base).composite([{ input: GRID_SVG }]).jpeg({ quality: 72 }).toBuffer();
  return out.toString('base64');
}

const isPt = (v) => Array.isArray(v) && v.length >= 2 && v.every((n) => Number.isFinite(Number(n)));
const clampPt = (v, lo = [0, 0], hi = [1, 1]) => [
  +Math.min(hi[0], Math.max(lo[0], Number(v[0]))).toFixed(3),
  +Math.min(hi[1], Math.max(lo[1], Number(v[1]))).toFixed(3),
];

function parseJson(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

function leadingComments(src) {
  const lines = String(src).split('\n');
  const out = [];
  for (const l of lines) {
    if (/^\s*#/.test(l) || (!l.trim() && out.length)) out.push(l);
    else break;
  }
  return out.join('\n').replace(/\s+$/, '');
}

/**
 * @returns {Promise<{ yaml: string|null, changed: number, notes: string[], skipped?: string }>}
 *   yaml이 null이면 고칠 것이 없다(원래 대본 그대로 쓰면 됨)
 */
async function placeScript({ userId, yamlText }) {
  if (String(yamlText).includes(MARKER)) return { yaml: null, changed: 0, notes: [], skipped: '이미 맞춘 대본' };
  let doc;
  try { doc = yaml.load(yamlText); } catch { return { yaml: null, changed: 0, notes: [], skipped: '대본을 읽지 못함' }; }
  const scenes = Array.isArray(doc?.scenes) ? doc.scenes : [];
  const targets = scenes
    .map((s, i) => ({ s, n: i + 1 }))
    .filter(({ s }) => s && s.type === 'image_full' && s.image && (s.narration || (Array.isArray(s.marks) && s.marks.length)));
  if (!targets.length) return { yaml: null, changed: 0, notes: [], skipped: '그림 장면 없음' };

  const { assets } = renderAssets.normalizeAssets(doc);
  const stem = (f) => String(f || '').toLowerCase().replace(/\.png$/, '');
  const stored = await renderAssets.inspectAssets(userId, assets);
  const pathOf = new Map(stored.filter((a) => a.storagePath).map((a) => [stem(a.file), a.storagePath]));

  // 그림 한 장을 여러 장면이 쓰면 한 번만 보낸다
  const imageIndex = new Map();
  const images = [];
  for (const t of targets) {
    const key = stem(t.s.image);
    if (!pathOf.has(key) || imageIndex.has(key)) continue;
    const buf = await renderAssets.download(pathOf.get(key));
    images.push({ mediaType: 'image/jpeg', data: await screenView(buf) });
    imageIndex.set(key, images.length);
  }
  const usable = targets.filter((t) => imageIndex.has(stem(t.s.image)));
  if (!usable.length) return { yaml: null, changed: 0, notes: [], skipped: '서버에 있는 그림 없음' };

  const lines = usable.map(({ s, n }) => {
    const marks = (Array.isArray(s.marks) ? s.marks : []).map((m, k) =>
      `    표시 ${k + 1}: ${m?.type || '?'}${m?.text ? ` "${m.text}"` : ''} (지금 at ${JSON.stringify(m?.at || null)})`);
    return [
      `장면 ${n} — 그림 ${imageIndex.get(stem(s.image))}번`,
      `  내레이션: ${String(s.narration || '(없음)').trim()}`,
      ...(marks.length ? marks : ['  표시 없음']),
    ].join('\n');
  });
  const prompt = `그림은 위에 보낸 순서대로 1번, 2번… 입니다.\n\n${lines.join('\n\n')}\n\n장면마다 focus와 marks 좌표를 JSON으로 주세요.`;

  const { text } = await generateText({
    tier: 'strong', system: SYSTEM, prompt, images, feature: 'render_place', userId, maxTokens: 4000, effort: 'low',
  });
  const out = parseJson(text);
  const rows = Array.isArray(out?.scenes) ? out.scenes : [];
  let changed = 0;
  const notes = [];
  for (const r of rows) {
    const t = usable.find((u) => u.n === Number(r?.n));
    if (!t) continue;
    const s = t.s;
    if (isPt(r.focus)) { s.focus = clampPt(r.focus, [0.05, 0.05], [0.95, 0.95]); changed++; }
    const marks = Array.isArray(s.marks) ? s.marks : [];
    (Array.isArray(r.marks) ? r.marks : []).slice(0, marks.length).forEach((m, k) => {
      if (!marks[k] || !m) return;
      if (isPt(m.at)) { marks[k].at = clampPt(m.at, [0.03, 0.03], [0.97, 0.97]); changed++; }
      if (isPt(m.to) && ['callout', 'arrow'].includes(marks[k].type)) marks[k].to = clampPt(m.to, [0.12, 0.12], [0.88, 0.7]);
    });
    if (r.note) notes.push(`장면 ${t.n}: ${String(r.note).slice(0, 120)}`);
  }
  if (!changed) return { yaml: null, changed: 0, notes, skipped: '돌려받은 좌표 없음' };

  const head = leadingComments(yamlText);
  const stamp = `${MARKER}: ${new Date().toISOString().slice(0, 16)}Z (장면 ${usable.length}개)`;
  const body = yaml.dump(doc, { lineWidth: 200, noRefs: true });
  return { yaml: `${head ? `${head}\n` : ''}${stamp}\n${body}`, changed, notes };
}

module.exports = { placeScript, MARKER, screenView };
