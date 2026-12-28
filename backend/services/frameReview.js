// ─────────────────────────────────────────────────────────────
// frameReview.js — 렌더한 영상을 보여 드리기 전에 Claude가 화면을 점검한다 (2026-12-28)
//
// 맥이 렌더를 마치면 1초 간격 화면표(가로 8칸, 왼쪽 위부터 0초)와 숫자 점검
// (거의 빈 화면, 검은 화면, 가장 오래 멈춘 화면), 장면별 시각, 렌더한 대본을 보낸다.
// Claude는 점검표로 보고 { verdict, issues, patch }를 돌려준다.
// patch는 화면 배치·카메라 칸만 고친다(말·글자·그림 프롬프트는 건드리지 않음). 고친 것이 있으면
// 맥이 한 번만 다시 렌더한다(음성은 그대로).
// ─────────────────────────────────────────────────────────────
const yaml = require('js-yaml');
const { generateText } = require('./claudeText');

const SYSTEM = `당신은 세로 쇼츠 영상의 마지막 검수자입니다. 원장님께 보여 드리기 전에 렌더한 화면을 점검표로 보고, 고칠 곳은 대본의 배치·카메라 칸만 고칩니다.

화면표: 1초 간격, 가로 8칸, 왼쪽 위가 0초. 한 칸 = 1초.

점검표:
1. 글자·카드·라벨이 화면 밖으로 잘림
2. 자막(아래쪽 어두운 띠)이 얼굴·핵심 그림·카드 글자를 가림
3. 강조 표시(화살표·동그라미·점)가 내레이션이 말하는 곳이 아닌 엉뚱한 곳을 가리킴
4. 1초 넘게 거의 빈 화면(바탕만 보임)
5. 3초 넘게 멈춘 듯한 화면
6. 한 화면에 글자가 너무 많아 1초에 못 읽음
7. 장면마다 바탕·색·글꼴이 달라 한 영상처럼 안 보임(룩 고정)
8. 그림이 이상함(손가락·얼굴 깨짐, 글자가 들어간 그림)

고칠 수 있는 칸(이것만): 장면의 focus, zoom, look, turn, camera, beats, marks[k].at, marks[k].to, items[k].at, items[k].w, frames[k].at, frames[k].w, frames[k].rot, notes[k].at.
말(narration), 글자(title, body, text), 그림 파일·프롬프트, 장면 순서와 개수는 고치지 않습니다. 8번처럼 그 칸으로 못 고치는 문제는 issues에만 적고 원장님이 보시게 둡니다.
좌표는 그 칸의 기존 뜻대로(그림 장면은 화면 비율, 판 장면은 판 비율 0~1).

JSON만 출력합니다:
{"verdict":"pass"|"fix","issues":[{"at":초,"scene":장면번호,"problem":"무엇이 문제(한국어 한 줄)","fix":"어떻게 고침(한국어 한 줄)"}],"patch":[{"scene":장면번호,"field":"marks.0.at","value":[x,y]}]}
문제가 없으면 {"verdict":"pass","issues":[],"patch":[]}.`;

const ALLOWED = /^(focus|zoom|look|turn|camera|beats|marks\.\d+\.(at|to)|items\.\d+\.(at|w)|frames\.\d+\.(at|w|rot)|notes\.\d+\.at)$/;
const CAMERAS = new Set(['push_in', 'push_out', 'drift', 'pan_left', 'pan_right', 'pan_up', 'pan_down', 'focus', 'hold']);

function parseJson(text) {
  const m = String(text).match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

function leadingComments(src) {
  const out = [];
  for (const l of String(src).split('\n')) {
    if (/^\s*#/.test(l) || (!l.trim() && out.length)) out.push(l);
    else break;
  }
  return out.join('\n').replace(/\s+$/, '');
}

const isPt = (v) => Array.isArray(v) && v.length === 2 && v.every((x) => Number.isFinite(Number(x)) && Number(x) >= 0 && Number(x) <= 1);

// 허용된 칸에만, 그 칸에 맞는 값만 넣는다
function applyPatch(doc, patch) {
  let applied = 0;
  for (const p of Array.isArray(patch) ? patch : []) {
    const scene = doc.scenes?.[Number(p?.scene) - 1];
    const field = String(p?.field || '');
    if (!scene || !ALLOWED.test(field)) continue;
    const parts = field.split('.');
    const last = parts[parts.length - 1];
    let v = p.value;
    if (['at', 'to', 'focus', 'look'].includes(last)) { if (!isPt(v)) continue; v = v.map((x) => +Number(x).toFixed(3)); }
    else if (['zoom', 'w', 'rot', 'turn'].includes(last)) { if (!Number.isFinite(Number(v))) continue; v = +Number(v).toFixed(3); }
    else if (last === 'camera') { if (!CAMERAS.has(v)) continue; }
    else if (last === 'beats') { if (v !== 'off' && !Array.isArray(v)) continue; }
    let target = scene;
    for (let i = 0; i < parts.length - 1; i++) {
      const k = /^\d+$/.test(parts[i]) ? Number(parts[i]) : parts[i];
      target = target?.[k];
    }
    if (!target || typeof target !== 'object') continue; // 없는 강조·그림은 새로 만들지 않는다
    target[last] = v;
    applied++;
  }
  return applied;
}

/**
 * @returns {Promise<{ verdict, issues, yaml: string|null, applied }>}
 */
async function reviewFrames({ userId, sheetB64, numbers, timeline, script, round }) {
  let doc;
  try { doc = yaml.load(script); } catch { return { verdict: 'pass', issues: [], yaml: null, applied: 0, skipped: '대본을 읽지 못함' }; }
  if (!doc || !Array.isArray(doc.scenes)) return { verdict: 'pass', issues: [], yaml: null, applied: 0, skipped: '장면 없음' };

  const sceneLines = doc.scenes.map((s, i) => {
    const tl = timeline?.scenes?.find((x) => x.scene === i + 1);
    const bits = [
      `장면 ${i + 1} (${s.type}${tl ? `, ${tl.start}초부터 ${tl.duration}초` : ''})`,
      s.narration ? `말: ${String(s.narration).slice(0, 80)}` : '말 없음',
      ...(Array.isArray(s.frames) ? s.frames.map((f, k) => `frames.${k}: "${f.title || ''}" at ${JSON.stringify(f.at)} w ${f.w ?? ''} rot ${f.rot ?? 0}`) : []),
      ...(Array.isArray(s.items) ? s.items.map((it, k) => `items.${k}: ${it.image} at ${JSON.stringify(it.at)} w ${it.w ?? ''}`) : []),
      ...(Array.isArray(s.marks) ? s.marks.map((m, k) => `marks.${k}: ${m.type}${m.text ? ` "${m.text}"` : ''} at ${JSON.stringify(m.at)}${m.to ? ` to ${JSON.stringify(m.to)}` : ''}`) : []),
      ...(s.focus ? [`focus ${JSON.stringify(s.focus)}`] : []),
      ...(s.camera ? [`camera ${s.camera}`] : []),
      ...(s.overview ? ['전체 보기'] : []),
    ];
    return bits.join(' · ');
  });

  const fmt = (arr) => (arr && arr.length ? arr.map(([a, b]) => (a === b ? `${a}초` : `${a}~${b}초`)).join(', ') : '없음');
  const prompt = `점검 ${round}회차. 영상 ${numbers?.seconds ?? '?'}초.
숫자 점검: 거의 빈 화면 ${fmt(numbers?.empty)} / 검은 화면 ${fmt(numbers?.black)} / 가장 오래 멈춘 화면 ${numbers?.longestStill ?? '?'}초${numbers?.stillAt != null ? `(${numbers.stillAt}초부터)` : ''}

장면:
${sceneLines.join('\n')}

화면표를 점검표로 보고 JSON으로 답해 주세요.${round > 1 ? ' 이번은 고친 뒤 다시 본 것이라, 남은 문제만 issues에 적고 patch는 비웁니다.' : ''}`;

  const { text } = await generateText({
    tier: 'strong', system: SYSTEM, prompt, feature: 'render_review', userId, maxTokens: 4000, effort: 'medium',
    images: [{ mediaType: 'image/jpeg', data: sheetB64 }],
  });
  const out = parseJson(text) || {};
  const issues = (Array.isArray(out.issues) ? out.issues : []).slice(0, 12).map((i) => ({
    at: Number.isFinite(Number(i?.at)) ? Number(i.at) : null,
    scene: Number.isFinite(Number(i?.scene)) ? Number(i.scene) : null,
    problem: String(i?.problem || '').slice(0, 160),
    fix: String(i?.fix || '').slice(0, 160),
  })).filter((i) => i.problem);
  const verdict = out.verdict === 'fix' && issues.length ? 'fix' : 'pass';
  if (round > 1 || verdict === 'pass') return { verdict, issues, yaml: null, applied: 0 };

  const applied = applyPatch(doc, out.patch);
  if (!applied) return { verdict, issues, yaml: null, applied: 0 };
  const head = leadingComments(script);
  const body = yaml.dump(doc, { lineWidth: 200, noRefs: true });
  return { verdict, issues, yaml: `${head ? `${head}\n` : ''}# 렌더 후 점검으로 고침: ${new Date().toISOString().slice(0, 16)}Z (${applied}칸)\n${body}`, applied };
}

module.exports = { reviewFrames, applyPatch };
