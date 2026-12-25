// ─────────────────────────────────────────────────────────────
// StylePanel.jsx — 글 점검 조각 (작업실과 글 점검 화면이 함께 씀)
//   <StylePanel text kind onApply />  AI 티 점검 · 자동 정리 · AI 티 다듬기
//   <HookPanel text kind onPick />     첫 줄 3개 만들기 · 점수
//   <ScoreBars checks />               다섯 가지 점수 막대
// ─────────────────────────────────────────────────────────────
import { useState } from 'react'
import { checkStyle, rewriteStyle, generateHooks } from '../services/api'

export const ps = {
  box: { padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg-hover)', display: 'flex', flexDirection: 'column', gap: '10px' },
  row: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
  btn: (primary, disabled) => ({
    padding: '7px 14px', borderRadius: '8px', fontSize: '0.82rem', fontWeight: 500,
    cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
    background: primary ? 'var(--accent)' : 'var(--bg-card)', color: primary ? '#0e0e0e' : 'var(--text-secondary)',
    border: `1px solid ${primary ? 'var(--accent)' : 'var(--border)'}`,
  }),
  small: { fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.6 },
  title: { fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-primary)' },
  err: { fontSize: '0.82rem', color: 'var(--error)' },
  flag: { fontSize: '0.8rem', lineHeight: 1.6, color: 'var(--text-secondary)', padding: '6px 0', borderTop: '1px solid var(--border)' },
  pre: { whiteSpace: 'pre-wrap', fontSize: '0.84rem', lineHeight: 1.7, color: 'var(--text-secondary)', padding: '10px', borderRadius: '8px', background: 'var(--bg-card)', border: '1px solid var(--border)', maxHeight: '280px', overflow: 'auto' },
}

const tone = (score) => (score >= 70 ? 'var(--success)' : score >= 50 ? '#fbbf24' : 'var(--error)')

export function Verdict({ score, verdict }) {
  return (
    <span style={{ fontSize: '0.86rem', fontWeight: 600, color: tone(score) }}>
      {score}점 · {verdict}
    </span>
  )
}

export function ScoreBars({ checks }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
      {checks.map((c) => (
        <div key={c.key}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ width: '92px', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{c.label}</span>
            <div style={{ flex: 1, height: '6px', borderRadius: '3px', background: 'var(--border)' }}>
              <div style={{ width: `${c.score}%`, height: '100%', borderRadius: '3px', background: tone(c.score) }} />
            </div>
            <span style={{ width: '34px', textAlign: 'right', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{Math.round(c.score)}</span>
          </div>
          <div style={{ ...ps.small, marginLeft: '100px' }}>{c.detail}</div>
        </div>
      ))}
    </div>
  )
}

export function HookResult({ h, onPick }) {
  return (
    <div style={ps.flag}>
      <div style={ps.row}>
        <Verdict score={h.score} verdict={h.verdict} />
        <span style={{ color: 'var(--text-primary)', fontSize: '0.86rem' }}>{h.hook}</span>
      </div>
      <div style={ps.small}>
        {h.formula ? `틀: ${h.formula.name}` : '틀: 알 수 없음'}
        {h.on_screen ? ` · 화면 글자: ${h.on_screen}` : ''}
        {h.weakest ? ` · 가장 약한 곳: ${h.weakest}` : ''}
      </div>
      {h.why && <div style={ps.small}>{h.why}</div>}
      <div style={ps.small}>{h.checks.map((c) => `${c.label} ${Math.round(c.score)}`).join(' · ')}</div>
      {h.flags.map((f) => <div key={f} style={{ ...ps.small, color: 'var(--error)' }}>탈락 사유: {f}</div>)}
      {onPick && <div style={{ marginTop: '4px' }}><button style={ps.btn(false, false)} onClick={() => onPick(h.hook)}>이 첫 줄로 바꾸기</button></div>}
    </div>
  )
}

/**
 * AI 티 점검
 * @param {string} text
 * @param {'blog'|'thread'|'short'|'any'} kind
 * @param {(newText: string) => void} [onApply]  고친 글을 원래 칸에 넣기 (없으면 복사만)
 */
export function StylePanel({ text, kind = 'any', onApply }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [rewrite, setRewrite] = useState(null)

  const run = async (label, fn) => {
    setBusy(label); setError('')
    try { await fn() } catch (e) { setError(e.message) } finally { setBusy('') }
  }
  const check = () => run('점검', async () => { setRewrite(null); setResult(await checkStyle(text, kind)) })
  const polish = () => run('다듬기', async () => setRewrite(await rewriteStyle(text, kind)))
  const apply = (t) => { if (onApply) onApply(t); else navigator.clipboard?.writeText(t) }

  const empty = !String(text || '').trim()

  return (
    <div style={ps.box}>
      <div style={ps.row}>
        <span style={ps.title}>AI 티 점검</span>
        <button style={ps.btn(true, !!busy || empty)} disabled={!!busy || empty} onClick={check}>
          {busy === '점검' ? '보는 중…' : result ? '다시 점검' : '점검하기'}
        </button>
        {result && (
          <button style={ps.btn(false, !!busy)} disabled={!!busy} onClick={polish} title="표시된 곳을 원장님 말투로 고쳐 씁니다 (가벼운 모델)">
            {busy === '다듬기' ? '다듬는 중… (20초쯤)' : 'AI 티 다듬기'}
          </button>
        )}
      </div>
      {error && <div style={ps.err}>{error}</div>}

      {result && !rewrite && (
        <>
          <div style={ps.row}>
            <Verdict score={result.before.score} verdict={result.before.verdict} />
            {result.changes.length > 0 && (
              <span style={ps.small}>→ 자동 정리 후 {result.after.score}점 ({result.changes.map((c) => `${c.name} ${c.count}`).join(', ')})</span>
            )}
          </div>
          <ScoreBars checks={result.after.checks} />
          {result.after.weakest && <div style={ps.small}>먼저 고칠 곳: <b>{result.after.weakest.label}</b>. {result.after.weakest.tip}</div>}
          {result.changes.length > 0 && (
            <div><button style={ps.btn(false, false)} onClick={() => apply(result.cleaned)}>{onApply ? '자동 정리 적용' : '정리한 글 복사'}</button></div>
          )}
          {result.flags.length > 0 && (
            <div>
              <div style={{ ...ps.small, marginBottom: '4px' }}>직접 보실 곳 {result.flags.length}군데</div>
              {result.flags.slice(0, 20).map((f, i) => (
                <div key={i} style={ps.flag}>
                  <b style={{ color: 'var(--text-primary)' }}>{f.name}</b> · {f.fix}
                  <div style={ps.small}>"{f.line}"</div>
                </div>
              ))}
            </div>
          )}
          {result.hook && (
            <div>
              <div style={ps.small}>첫 줄</div>
              <HookResult h={result.hook} />
            </div>
          )}
          <div style={ps.small}>글만 보고 계산한 어림 점수입니다. 판별기 결과를 약속하지 않습니다.</div>
        </>
      )}

      {rewrite && (
        <>
          <div style={ps.row}>
            <Verdict score={rewrite.before.score} verdict={rewrite.before.verdict} />
            <span style={ps.small}>→</span>
            <Verdict score={rewrite.after.score} verdict={rewrite.after.verdict} />
          </div>
          <div style={ps.pre}>{rewrite.text}</div>
          <ScoreBars checks={rewrite.after.checks} />
          {rewrite.flags.length > 0 && <div style={ps.small}>아직 걸리는 곳: {rewrite.flags.slice(0, 6).map((f) => f.name).join(', ')}</div>}
          <div style={ps.small}>글에 없는 내용이 들어가지 않았는지 꼭 읽어 보세요.</div>
          <div style={ps.row}>
            <button style={ps.btn(true, false)} onClick={() => { apply(rewrite.text); setRewrite(null); setResult(null) }}>{onApply ? '이 글로 바꾸기' : '다듬은 글 복사'}</button>
            <button style={ps.btn(false, false)} onClick={() => setRewrite(null)}>그대로 두기</button>
          </div>
        </>
      )}
    </div>
  )
}

/**
 * 첫 줄 3개 만들기
 * @param {(line: string) => void} [onPick]  고른 첫 줄로 바꾸기
 */
export function HookPanel({ text, kind = 'thread', onPick }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hooks, setHooks] = useState(null)
  const empty = !String(text || '').trim()

  const make = async () => {
    setBusy(true); setError('')
    try { setHooks((await generateHooks(text, kind)).hooks) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <div style={ps.box}>
      <div style={ps.row}>
        <span style={ps.title}>첫 줄 3개 만들기</span>
        <button style={ps.btn(false, busy || empty)} disabled={busy || empty} onClick={make}>
          {busy ? '만드는 중…' : hooks ? '다시 만들기' : '만들기'}
        </button>
        <span style={ps.small}>16가지 틀 중 세 가지로 쓰고 점수 순으로 보여 드립니다.</span>
      </div>
      {error && <div style={ps.err}>{error}</div>}
      {hooks && hooks[0] && hooks[0].score < 50 && <div style={ps.small}>1등도 50점 아래입니다. 원장님만 아는 장면이나 숫자를 원고에 하나 더 넣어 보세요.</div>}
      {hooks && hooks.map((h, i) => <HookResult key={i} h={h} onPick={onPick} />)}
    </div>
  )
}
