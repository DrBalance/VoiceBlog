// ─────────────────────────────────────────────────────────────
// StyleCheck.jsx — 글 점검
//   AI 티 점검 · 첫 줄 점검 · 잘 된 글 고르기 · 첫 줄 틀
//   instagram-agent-skill(MIT)의 ig-human · ig-reel · ig-viral 방식을 한국어 한의원 글에 맞게 옮긴 것
// ─────────────────────────────────────────────────────────────
import { useState, useEffect } from 'react'
import { StylePanel, HookPanel, HookResult, ps } from '../components/StylePanel'
import { scoreHooks, rankOutliers, listHookFormulas } from '../services/api'

const TABS = [
  { key: 'ai', label: 'AI 티 점검' },
  { key: 'hook', label: '첫 줄 점검' },
  { key: 'outlier', label: '잘 된 글 고르기' },
  { key: 'formulas', label: '첫 줄 틀 16가지' },
]
const KINDS = [
  { key: 'thread', label: '스레드' },
  { key: 'blog', label: '블로그' },
  { key: 'short', label: '쇼츠 대본' },
]
const OUTLIER_KEY = 'voiceblog.style.outlierTable'

const s = {
  page: { maxWidth: '980px', margin: '0 auto', padding: '32px 24px', display: 'flex', flexDirection: 'column', gap: '16px' },
  h1: { fontSize: '1.2rem', fontWeight: 600, color: 'var(--text-primary)' },
  tabs: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
  tab: (on) => ({
    padding: '7px 14px', borderRadius: '999px', fontSize: '0.84rem', cursor: 'pointer',
    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent)' : 'transparent',
    color: on ? '#0e0e0e' : 'var(--text-secondary)',
  }),
  panel: { padding: '20px', borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--bg-card)', display: 'flex', flexDirection: 'column', gap: '12px' },
  textarea: (h) => ({
    width: '100%', minHeight: h, padding: '12px', borderRadius: '8px', fontSize: '0.88rem', lineHeight: 1.7,
    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)', resize: 'vertical', boxSizing: 'border-box',
  }),
  select: { padding: '7px 10px', borderRadius: '8px', fontSize: '0.84rem', background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)' },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' },
  th: { textAlign: 'left', padding: '6px 8px', color: 'var(--text-muted)', borderBottom: '1px solid var(--border)', fontWeight: 500 },
  td: { padding: '6px 8px', color: 'var(--text-secondary)', borderBottom: '1px solid var(--border)', verticalAlign: 'top' },
}

export default function StyleCheck() {
  const [tab, setTab] = useState('ai')
  return (
    <div style={s.page}>
      <div style={s.h1}>글 점검</div>
      <div style={ps.small}>
        AI가 쓴 것처럼 읽히는 곳을 찾고, 첫 줄을 점수 매기고, 평소보다 잘 된 글을 골라 그 첫 줄 틀을 배웁니다.
        점검은 글만 보고 계산해서 비용이 들지 않고, "AI 티 다듬기"와 "첫 줄 만들기"만 가벼운 모델을 씁니다.
      </div>
      <div style={s.tabs} role="tablist">
        {TABS.map((t) => <button key={t.key} role="tab" aria-selected={tab === t.key} style={s.tab(tab === t.key)} onClick={() => setTab(t.key)}>{t.label}</button>)}
      </div>
      {tab === 'ai' && <AiTab />}
      {tab === 'hook' && <HookTab />}
      {tab === 'outlier' && <OutlierTab />}
      {tab === 'formulas' && <FormulaTab />}
    </div>
  )
}

function KindSelect({ value, onChange }) {
  return (
    <select style={s.select} value={value} onChange={(e) => onChange(e.target.value)} aria-label="글 종류">
      {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
    </select>
  )
}

function AiTab() {
  const [text, setText] = useState('')
  const [kind, setKind] = useState('thread')
  return (
    <div style={s.panel}>
      <div style={ps.row}><span style={ps.small}>글 종류</span><KindSelect value={kind} onChange={setKind} /></div>
      <textarea style={s.textarea('220px')} value={text} onChange={(e) => setText(e.target.value)} placeholder="점검할 글을 붙여 넣으세요." />
      <StylePanel text={text} kind={kind} onApply={setText} />
    </div>
  )
}

function HookTab() {
  const [lines, setLines] = useState('')
  const [ranked, setRanked] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [source, setSource] = useState('')
  const [kind, setKind] = useState('thread')

  const score = async () => {
    setBusy(true); setError('')
    try { setRanked((await scoreHooks(lines)).hooks) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  return (
    <>
      <div style={s.panel}>
        <span style={ps.title}>가지고 있는 첫 줄 점수 매기기</span>
        <textarea style={s.textarea('120px')} value={lines} onChange={(e) => setLines(e.target.value)} placeholder={'한 줄에 하나씩\n프라이팬 들 때 손목이 시큰하다면, 10초만 보세요.\n오늘은 손목 통증에 대해 알아보겠습니다.'} />
        <div style={ps.row}>
          <button style={ps.btn(true, busy || !lines.trim())} disabled={busy || !lines.trim()} onClick={score}>{busy ? '보는 중…' : '점수 매기기'}</button>
          <span style={ps.small}>길이 · 구체성 · 텐션 · 앞머리 · 독자 부르기 다섯 가지로 봅니다.</span>
        </div>
        {error && <div style={ps.err}>{error}</div>}
        {ranked && ranked[0] && ranked[0].score < 50 && <div style={ps.small}>1등도 50점 아래입니다. 아직 첫 줄이 없는 셈입니다.</div>}
        {ranked && ranked.map((h, i) => <HookResult key={i} h={h} />)}
      </div>
      <div style={s.panel}>
        <span style={ps.title}>글로 첫 줄 만들기</span>
        <div style={ps.row}><span style={ps.small}>어디에 쓸 첫 줄인가요</span><KindSelect value={kind} onChange={setKind} /></div>
        <textarea style={s.textarea('160px')} value={source} onChange={(e) => setSource(e.target.value)} placeholder="원고나 글을 붙여 넣으세요." />
        <HookPanel text={source} kind={kind} onPick={(line) => navigator.clipboard?.writeText(line)} />
        <div style={ps.small}>"이 첫 줄로 바꾸기"를 누르면 여기서는 복사됩니다.</div>
      </div>
    </>
  )
}

function OutlierTab() {
  const [table, setTable] = useState(() => {
    try { return localStorage.getItem(OUTLIER_KEY) || '' } catch { return '' }
  })
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { try { localStorage.setItem(OUTLIER_KEY, table) } catch { /* 저장 못 해도 괜찮음 */ } }, [table])

  const run = async () => {
    setBusy(true); setError('')
    try { setResult(await rankOutliers(table)) } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const Summary = ({ title, g }) => g && (
    <div style={{ ...ps.box, flex: 1, minWidth: '220px' }}>
      <span style={ps.title}>{title} ({g.count}개)</span>
      <div style={ps.small}>평균 {g.avg_multiple}배 · 첫 줄 점수 {g.avg_hook_score ?? '-'} · 첫 줄 길이 {g.avg_hook_syllables ?? '-'}음절</div>
      <div style={ps.small}>틀: {g.formulas.map((f) => `${f.name} ${f.count}`).join(', ')}</div>
    </div>
  )

  return (
    <div style={s.panel}>
      <div style={ps.small}>
        조회수를 그대로 보지 않고, 그 계정 평소 조회수(중앙값)의 몇 배인지로 줄 세웁니다. 3배 이상이면 무언가를 찾은 글입니다.
        스레드·인스타·유튜브에서 직접 보고 적어 주세요(대신 로그인하거나 긁어 오지 않습니다). 내 계정 글을 넣으면 내 글 중 잘 된 것을 찾습니다.
      </div>
      <textarea style={s.textarea('180px')} value={table} onChange={(e) => setTable(e.target.value)}
        placeholder={'계정\t조회수\t중앙값\t공유\t첫 줄\n@drbalance.kr\t820\t\t3\t무릎이 시큰한 분, 계단 내려갈 때 ...\n@다른계정\t2.4만\t3000\t40\t"침은 무서워서요." ...'} />
      <div style={ps.small}>엑셀이나 구글 시트에서 칸째 복사해 붙여도 됩니다. 중앙값이 비어 있으면 같은 계정 글이 3개 이상일 때 그 조회수들로 계산합니다. 표는 이 브라우저에 남겨 둡니다.</div>
      <div style={ps.row}>
        <button style={ps.btn(true, busy || !table.trim())} disabled={busy || !table.trim()} onClick={run}>{busy ? '계산 중…' : '줄 세우기'}</button>
      </div>
      {error && <div style={ps.err}>{error}</div>}
      {result && (
        <>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <Summary title="위쪽 3분의 1" g={result.top} />
            <Summary title="아래쪽 3분의 1" g={result.bottom} />
          </div>
          {result.missing_median > 0 && <div style={ps.small}>중앙값을 알 수 없는 글 {result.missing_median}개는 맨 아래에 두었습니다.</div>}
          <table style={s.table}>
            <thead><tr>{['배수', '', '계정', '조회수', '공유/1천', '첫 줄', '틀', '첫 줄 점수'].map((h) => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
            <tbody>
              {result.rows.map((r, i) => (
                <tr key={i}>
                  <td style={{ ...s.td, fontWeight: 600, color: r.signal === '신호' ? 'var(--success)' : 'var(--text-secondary)' }}>{r.multiple ?? '-'}{r.multiple !== null ? '배' : ''}</td>
                  <td style={s.td}>{r.signal}</td>
                  <td style={s.td}>{r.account}</td>
                  <td style={s.td}>{r.views.toLocaleString()}</td>
                  <td style={s.td}>{r.share_rate ?? '-'}</td>
                  <td style={{ ...s.td, color: 'var(--text-primary)' }}>{r.hook}</td>
                  <td style={s.td}>{r.formula?.name || '-'}</td>
                  <td style={s.td}>{r.hook_score ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={ps.small}>틀만 배우고 글은 베끼지 않습니다.</div>
        </>
      )}
    </div>
  )
}

function FormulaTab() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => { listHookFormulas().then(setData).catch((e) => setError(e.message)) }, [])
  if (error) return <div style={ps.err}>{error}</div>
  if (!data) return <div style={ps.small}>불러오는 중…</div>
  return (
    <div style={s.panel}>
      <span style={ps.title}>원칙</span>
      {data.rules.map((r) => <div key={r} style={ps.small}>- {r}</div>)}
      <span style={ps.title}>틀</span>
      {data.hooks.map((h) => (
        <div key={h.id} style={ps.flag}>
          <b style={{ color: 'var(--text-primary)' }}>{h.id}. {h.name}</b> · {h.template}
          <div style={{ fontSize: '0.84rem', color: 'var(--text-primary)', margin: '2px 0' }}>예: {h.example} <span style={ps.small}>(화면: {h.on_screen})</span></div>
          <div style={ps.small}>잘 맞는 곳: {h.best_for}</div>
          <div style={ps.small}>함정: {h.trap}</div>
        </div>
      ))}
      <span style={ps.title}>뺀 틀</span>
      {data.excluded.map((x) => <div key={x.name} style={ps.small}>- {x.name}: {x.why}</div>)}
    </div>
  )
}
