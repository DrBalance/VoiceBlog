// ─────────────────────────────────────────────────────────────
// Studio.jsx — 작업실: 한 편 글 (2단계)
//   소재 → 원고(녹음·메모 붙이기) → 블로그 → 스레드 → 쇼츠 대본
//   쇼츠 대본은 영상 파이프라인(dr-balance-video) v0.2 YAML. 3단계에서 맥 렌더로 바로 보낸다.
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback, useRef } from 'react'
import { useLocation, useNavigate, Link } from 'react-router-dom'
import ReactMarkdown from 'react-markdown'
import AudioInput from '../components/AudioInput'
import { StylePanel, HookPanel } from '../components/StylePanel'
import {
  listPieces, createPiece, getPiece, updatePiece, deletePiece,
  generatePieceDraft, generatePieceBlog, generatePieceThread, generatePieceShort, getPieceShortStatus,
  listMaterials, transcribeAudio,
  listRenderJobs, sendToRender, cancelRenderJob, retryRenderJob, listRenderWorkers,
  listRenderAssets, forgetRenderAsset,
  getShortStoryboard, makeStoryboardAsset, placeStoryboard,
} from '../services/api'

const STEPS = [
  { key: 'material', label: '소재' },
  { key: 'draft', label: '원고' },
  { key: 'blog', label: '블로그' },
  { key: 'thread', label: '스레드' },
  { key: 'short', label: '쇼츠 대본' },
]
const STAGE_TEXT = { material: '소재', draft: '원고', blog: '블로그', thread: '스레드', short: '쇼츠 대본', done: '마침' }

const s = {
  page: { maxWidth: '1240px', margin: '0 auto', padding: '32px 24px', display: 'grid', gridTemplateColumns: '280px 1fr', gap: '24px' },
  side: { borderRight: '1px solid var(--border)', paddingRight: '20px' },
  h: { fontSize: '0.95rem', fontWeight: 600, color: 'var(--text-primary)', marginBottom: '10px' },
  item: (on) => ({
    padding: '10px 12px', borderRadius: '8px', cursor: 'pointer', marginBottom: '6px',
    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent-dim)' : 'var(--bg-card)',
  }),
  itemTitle: { fontSize: '0.88rem', color: 'var(--text-primary)', lineHeight: 1.4 },
  meta: { fontSize: '0.75rem', color: 'var(--text-muted)' },
  label: { fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px', display: 'block' },
  input: {
    width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '0.9rem',
    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)', boxSizing: 'border-box',
  },
  textarea: (h, mono) => ({
    width: '100%', minHeight: h, padding: '12px', borderRadius: '8px', fontSize: mono ? '0.8rem' : '0.9rem', lineHeight: 1.7,
    fontFamily: mono ? 'ui-monospace, Menlo, monospace' : 'inherit',
    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)', resize: 'vertical', boxSizing: 'border-box',
  }),
  btn: (primary, disabled) => ({
    padding: '9px 16px', borderRadius: '8px', fontSize: '0.86rem', fontWeight: 500,
    cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
    background: primary ? 'var(--accent)' : 'var(--bg-hover)', color: primary ? '#0e0e0e' : 'var(--text-secondary)',
    border: `1px solid ${primary ? 'var(--accent)' : 'var(--border)'}`,
  }),
  small: { padding: '5px 10px', borderRadius: '6px', fontSize: '0.78rem', cursor: 'pointer', background: 'transparent', color: 'var(--text-secondary)', border: '1px solid var(--border)' },
  steps: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '14px 0 18px' },
  step: (on, done) => ({
    padding: '7px 14px', borderRadius: '999px', fontSize: '0.84rem', cursor: 'pointer',
    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
    background: on ? 'var(--accent)' : 'transparent',
    color: on ? '#0e0e0e' : done ? 'var(--success)' : 'var(--text-secondary)',
  }),
  panel: { padding: '20px', borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--bg-card)', display: 'flex', flexDirection: 'column', gap: '14px' },
  row: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' },
  pre: { whiteSpace: 'pre-wrap', fontSize: '0.86rem', lineHeight: 1.7, color: 'var(--text-secondary)', padding: '12px', borderRadius: '8px', background: 'var(--bg-hover)', border: '1px solid var(--border)', maxHeight: '320px', overflow: 'auto' },
  preview: { padding: '18px 22px', borderRadius: '10px', background: '#fff', color: '#222', lineHeight: 1.8, fontSize: '0.92rem' },
  warn: { fontSize: '0.82rem', color: '#fbbf24', lineHeight: 1.6 },
  err: { fontSize: '0.85rem', color: 'var(--error)' },
  ok: { fontSize: '0.85rem', color: 'var(--success)' },
  hint: { fontSize: '0.78rem', color: 'var(--text-muted)', lineHeight: 1.6 },
}

export default function Studio() {
  const location = useLocation()
  const navigate = useNavigate()
  const [pieces, setPieces] = useState([])
  const [materials, setMaterials] = useState([])
  const [current, setCurrent] = useState(null)
  const [step, setStep] = useState('material')
  const [error, setError] = useState('')

  const refreshList = useCallback(() => {
    listPieces().then((r) => setPieces(r.pieces)).catch((e) => setError(e.message))
    listMaterials({ status: 'unused' }).then((r) => setMaterials(r.materials.filter((m) => m.kind === 'writing'))).catch(() => {})
  }, [])

  useEffect(() => { refreshList() }, [refreshList])

  const open = async (id) => {
    setError('')
    try {
      const { piece } = await getPiece(id)
      setCurrent(piece)
      setStep(piece.stage === 'done' ? 'short' : piece.stage)
    } catch (e) { setError(e.message) }
  }

  const startNew = async (materialId) => {
    setError('')
    try {
      const { piece } = await createPiece(materialId ? { materialId } : { title: '새 글' })
      setCurrent(piece); setStep(materialId ? 'draft' : 'material')
      refreshList()
    } catch (e) { setError(e.message) }
  }

  // 소재 창고에서 "작업실에서 쓰기"로 들어온 경우
  const handled = useRef(null)
  useEffect(() => {
    const wanted = new URLSearchParams(location.search).get('material')
    if (wanted && handled.current !== wanted) {
      handled.current = wanted
      startNew(wanted)
      navigate('/studio', { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.search])

  const onChange = (piece) => {
    setCurrent(piece)
    setPieces((list) => {
      const rest = list.filter((p) => p.id !== piece.id)
      return [{ id: piece.id, title: piece.title, stage: piece.stage, topic: piece.topic, updated_at: piece.updated_at }, ...rest]
    })
  }

  const remove = async () => {
    if (!current || !window.confirm(`"${current.title}" 글 묶음을 지울까요?`)) return
    try {
      await deletePiece(current.id)
      setCurrent(null); refreshList()
    } catch (e) { setError(e.message) }
  }

  return (
    <div style={s.page}>
      <aside style={s.side}>
        <div style={s.h}>새 글 시작</div>
        <label style={s.label} htmlFor="st-material">미사용 소재에서</label>
        <select id="st-material" style={{ ...s.input, marginBottom: '8px' }} value="" onChange={(e) => e.target.value && startNew(e.target.value)}>
          <option value="">{materials.length ? '소재 고르기' : '미사용 소재 없음'}</option>
          {materials.map((m) => <option key={m.id} value={m.id}>{m.title}{m.ebe_refs?.length ? ` (에베 ${m.ebe_refs.length}편)` : ''}</option>)}
        </select>
        <div style={{ ...s.row, marginBottom: '20px' }}>
          <button style={s.small} onClick={() => startNew(null)}>소재 없이 시작</button>
          <Link to="/materials" style={{ ...s.small, textDecoration: 'none' }}>소재 창고</Link>
        </div>
        <div style={s.h}>글 묶음</div>
        {!pieces.length && <div style={s.meta}>아직 없습니다.</div>}
        {pieces.map((p) => (
          <div key={p.id} style={s.item(current?.id === p.id)} role="button" tabIndex={0}
            onClick={() => open(p.id)} onKeyDown={(e) => { if (e.key === 'Enter') open(p.id) }}>
            <div style={s.itemTitle}>{p.title}</div>
            <div style={s.meta}>{STAGE_TEXT[p.stage]}까지 · {new Date(p.updated_at).toLocaleDateString('ko-KR')}</div>
          </div>
        ))}
      </aside>

      <main>
        {error && <div style={s.err}>⚠ {error}</div>}
        {!current && (
          <div style={{ ...s.hint, padding: '40px 0' }}>
            왼쪽에서 미사용 소재를 고르거나 글 묶음을 열어 주세요. 소재 → 원고 → 블로그 → 스레드 → 쇼츠 대본이 한 화면에서 이어집니다.
          </div>
        )}
        {current && (
          <PieceEditor key={current.id} piece={current} step={step} setStep={setStep} onChange={onChange} onDelete={remove} />
        )}
      </main>
    </div>
  )
}

function PieceEditor({ piece, step, setStep, onChange, onDelete }) {
  const [form, setForm] = useState({
    title: piece.title || '', topic: piece.topic || '', memo: piece.memo || '',
    recording_transcript: piece.recording_transcript || '', draft: piece.draft || '',
    blog_markdown: piece.blog_markdown || '', thread_final: piece.thread_final || '', short_yaml: piece.short_yaml || '',
  })
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const [blogEdit, setBlogEdit] = useState(false)
  const [direction, setDirection] = useState('')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  // 서버가 새로 만든 값으로 폼을 맞춘다 (AI 생성 뒤)
  const adopt = (p, keys) => {
    onChange(p)
    setForm((f) => {
      const next = { ...f }
      keys.forEach((k) => { next[k] = p[k] || '' })
      return next
    })
  }

  const run = async (label, fn) => {
    setBusy(label); setError(''); setMsg('')
    try { await fn() } catch (e) { setError(e.message) } finally { setBusy('') }
  }

  const save = (keys, note = '저장했습니다.') => run('저장', async () => {
    const patch = {}
    keys.forEach((k) => { patch[k] = form[k] })
    const { piece: p } = await updatePiece(piece.id, patch)
    onChange(p); setMsg(note)
  })

  const onAudio = (file) => run('녹음', async () => {
    const { transcript } = await transcribeAudio(file)
    const merged = [form.recording_transcript, transcript].filter(Boolean).join('\n\n')
    const { piece: p } = await updatePiece(piece.id, { recording_transcript: merged })
    adopt(p, ['recording_transcript']); setMsg('녹음을 글자로 옮겨 붙였습니다.')
  })

  const makeDraft = () => run('원고', async () => {
    await updatePiece(piece.id, { memo: form.memo, recording_transcript: form.recording_transcript })
    const { piece: p } = await generatePieceDraft(piece.id)
    adopt(p, ['draft', 'memo', 'recording_transcript']); setMsg('원고 초안을 만들었습니다. 원장님 말로 고쳐 저장해 주세요.')
  })

  const makeBlog = () => run('블로그', async () => {
    await updatePiece(piece.id, { draft: form.draft })
    const { piece: p, topicSheet } = await generatePieceBlog(piece.id)
    adopt(p, ['blog_markdown']); setBlogEdit(false)
    setMsg(topicSheet ? `블로그 글을 만들었습니다. "${topicSheet}" 주제 시트를 함께 읽었습니다.` : '블로그 글을 만들었습니다.')
  })

  const makeThread = () => run('스레드', async () => {
    const { piece: p } = await generatePieceThread(piece.id, direction)
    onChange(p); setMsg('스레드 샘플을 만들었습니다. 오른쪽에 원장님 말로 고쳐 쓰세요.')
  })

  // 쇼츠 대본: 서버가 뒤에서 만들고, 화면은 4초마다 진행을 묻는다(오래 걸려 연결이 끊겨도 잃지 않게)
  const [shortJob, setShortJob] = useState(null)
  const [shortErr, setShortErr] = useState('')
  const [now, setNow] = useState(Date.now())
  const shortRunning = shortJob?.state === 'running'
  useEffect(() => {
    // 화면을 새로 열었을 때 이미 만드는 중이거나 방금 실패했으면 이어서 보여 준다
    let alive = true
    getPieceShortStatus(piece.id).then(({ status }) => { if (alive && status && status.state !== 'idle' && status.state !== 'done') setShortJob(status) }).catch(() => {})
    return () => { alive = false }
  }, [piece.id])
  useEffect(() => {
    if (!shortRunning) return
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const poll = setInterval(async () => {
      try {
        const { status, piece: p } = await getPieceShortStatus(piece.id)
        setShortJob(status)
        if (status.state === 'done' && p) {
          adopt(p, ['short_yaml'])
          setMsg('쇼츠 대본을 새로 만들었습니다. 맨 위 연출안·콘티를 보고, 아래 그림 콘티에서 그림을 미리 확인해 보세요.')
        }
        if (status.state === 'idle') { setShortJob(null); setShortErr('서버가 다시 켜져 만들던 대본이 사라졌습니다. 한 번 더 눌러 주세요.') }
      } catch (e) { setShortErr(`진행을 묻지 못했습니다: ${e.message}`) }
    }, 4000)
    return () => { clearInterval(tick); clearInterval(poll) }
  }, [shortRunning, piece.id])
  const makeShort = async (fresh = false) => {
    if (form.short_yaml && !window.confirm('지금 대본을 지우고 연출안부터 새로 만들까요? 고친 내용은 사라집니다.')) return
    setShortErr(''); setMsg('')
    try {
      const { status } = await generatePieceShort(piece.id, { fresh })
      setShortJob(status); setNow(Date.now())
    } catch (e) { setShortErr(e.message) }
  }
  const shortSecs = shortJob?.startedAt ? Math.max(0, Math.round(((shortJob.finishedAt ? Date.parse(shortJob.finishedAt) : now) - Date.parse(shortJob.startedAt)) / 1000)) : 0

  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); setMsg('복사했습니다.') } catch { setError('복사하지 못했습니다.') }
  }

  const downloadYaml = () => {
    const id = (form.short_yaml.match(/^\s*id:\s*"?([a-z0-9-]+)"?/m) || [])[1] || `piece-${piece.id.slice(0, 8)}`
    const blob = new Blob([form.short_yaml], { type: 'text/yaml;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob); a.download = `${id}.yaml`; a.click()
    URL.revokeObjectURL(a.href)
  }

  const stageIdx = STEPS.findIndex((x) => x.key === piece.stage)
  const warnings = piece.short_warnings || []
  const threadLen = form.thread_final.length

  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: '10px', alignItems: 'end' }}>
        <div>
          <label style={s.label} htmlFor="pc-title">제목</label>
          <input id="pc-title" style={s.input} value={form.title} onChange={set('title')} onBlur={() => form.title.trim() && form.title !== piece.title && save(['title'], '제목을 저장했습니다.')} />
        </div>
        <div>
          <label style={s.label} htmlFor="pc-topic">주제</label>
          <input id="pc-topic" style={s.input} value={form.topic} placeholder="예: 두드러기" onChange={set('topic')} onBlur={() => form.topic !== (piece.topic || '') && save(['topic'], '주제를 저장했습니다.')} />
        </div>
        <button style={{ ...s.small, color: 'var(--error)' }} onClick={onDelete}>지우기</button>
      </div>

      <div style={s.steps} role="tablist">
        {STEPS.map((x, i) => (
          <button key={x.key} role="tab" aria-selected={step === x.key} style={s.step(step === x.key, i <= stageIdx && step !== x.key)} onClick={() => setStep(x.key)}>
            {i + 1}. {x.label}
          </button>
        ))}
      </div>

      <section style={s.panel}>
        {step === 'material' && (
          <>
            <div style={s.h}>소재</div>
            {piece.source_text
              ? <div style={s.pre}>{piece.source_text}</div>
              : <div style={s.hint}>소재 없이 시작한 글입니다. 원고 단계에서 녹음이나 메모를 붙여 시작하세요.</div>}
            <div style={s.row}><button style={s.btn(true, false)} onClick={() => setStep('draft')}>원고 쓰기 →</button></div>
          </>
        )}

        {step === 'draft' && (
          <>
            <div style={s.h}>원고</div>
            <div style={s.hint}>녹음 파일이나 요약 메모를 붙이면 원고 재료가 됩니다. 원고는 직접 써도 되고, 재료로 초안을 만든 뒤 고쳐도 됩니다.</div>
            <div>
              <div style={s.label}>녹음 붙이기</div>
              {busy === '녹음' ? <div style={s.hint}>글자로 옮기는 중…</div> : <AudioInput onFileReady={onAudio} />}
            </div>
            {form.recording_transcript && (
              <div>
                <label style={s.label} htmlFor="pc-rec">녹음 받아쓰기</label>
                <textarea id="pc-rec" style={s.textarea('90px')} value={form.recording_transcript} onChange={set('recording_transcript')} />
              </div>
            )}
            <div>
              <label style={s.label} htmlFor="pc-memo">요약 메모</label>
              <textarea id="pc-memo" style={s.textarea('70px')} value={form.memo} onChange={set('memo')} placeholder="이 글에서 꼭 말하고 싶은 것, 비유, 방향" />
            </div>
            <div style={s.row}>
              <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={makeDraft}>{busy === '원고' ? '초안 만드는 중…' : '재료로 원고 초안 만들기'}</button>
            </div>
            <div>
              <label style={s.label} htmlFor="pc-draft">원고 · {form.draft.length.toLocaleString('ko-KR')}자</label>
              <textarea id="pc-draft" style={s.textarea('260px')} value={form.draft} onChange={set('draft')} />
            </div>
            <div style={s.row}>
              <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={() => save(['memo', 'recording_transcript', 'draft'])}>저장</button>
              <button style={s.btn(true, !!busy || !form.draft.trim())} disabled={!!busy || !form.draft.trim()} onClick={() => { save(['memo', 'recording_transcript', 'draft']); setStep('blog') }}>블로그로 →</button>
            </div>
          </>
        )}

        {step === 'blog' && (
          <>
            <div style={s.h}>블로그</div>
            <div style={s.hint}>네이버 건강 블로그 규칙과 주제 시트(있으면)를 읽고 원고로 씁니다. 마지막에 의료광고 점검 결과가 붙습니다.</div>
            <div style={s.row}>
              <button style={s.btn(true, !!busy || !form.draft.trim())} disabled={!!busy || !form.draft.trim()} onClick={makeBlog}>
                {busy === '블로그' ? '쓰는 중… (1~2분)' : form.blog_markdown ? '블로그 글 다시 만들기' : '블로그 글 만들기'}
              </button>
              {form.blog_markdown && <button style={s.small} onClick={() => setBlogEdit((v) => !v)}>{blogEdit ? '미리보기' : '고치기'}</button>}
              {form.blog_markdown && <button style={s.small} onClick={() => copy(form.blog_markdown)}>전체 복사</button>}
            </div>
            {form.blog_markdown && (blogEdit
              ? <textarea style={s.textarea('420px')} value={form.blog_markdown} onChange={set('blog_markdown')} />
              : <div style={s.preview}><ReactMarkdown>{form.blog_markdown}</ReactMarkdown></div>)}
            {form.blog_markdown && (
              <div style={s.row}>
                <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={() => save(['blog_markdown'])}>저장</button>
                <button style={s.btn(true, false)} onClick={() => setStep('thread')}>스레드로 →</button>
              </div>
            )}
            {form.blog_markdown && (
              <StylePanel
                text={form.blog_markdown}
                kind="blog"
                onApply={(t) => { setForm((f) => ({ ...f, blog_markdown: t })); setMsg('고친 글을 넣었습니다. 읽어 보시고 저장해 주세요.') }}
              />
            )}
          </>
        )}

        {step === 'thread' && (
          <>
            <div style={s.h}>스레드</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px' }}>
              <div>
                <div style={s.label}>샘플</div>
                {piece.thread_sample ? <div style={s.pre}>{piece.thread_sample}</div> : <div style={s.hint}>아직 샘플이 없습니다.</div>}
                <input style={{ ...s.input, marginTop: '8px' }} value={direction} onChange={(e) => setDirection(e.target.value)} placeholder="방향 메모 (선택): 예) 첫 줄을 질문으로" aria-label="스레드 방향 메모" />
                <div style={{ ...s.row, marginTop: '8px' }}>
                  <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={makeThread}>{busy === '스레드' ? '쓰는 중…' : piece.thread_sample ? '샘플 다시 만들기' : '샘플 만들기'}</button>
                  {piece.thread_sample && <button style={s.small} onClick={() => setForm((f) => ({ ...f, thread_final: piece.thread_sample }))}>샘플을 내 글로 가져오기</button>}
                </div>
              </div>
              <div>
                <label style={s.label} htmlFor="pc-thread">내 글 (최종본) · {threadLen}/500자</label>
                <textarea id="pc-thread" style={{ ...s.textarea('240px'), borderColor: threadLen > 500 ? 'var(--error)' : 'var(--border)' }} value={form.thread_final} onChange={set('thread_final')} />
                <div style={{ ...s.row, marginTop: '8px' }}>
                  <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={() => save(['thread_final'])}>저장</button>
                  {form.thread_final && <button style={s.small} onClick={() => copy(form.thread_final)}>복사</button>}
                </div>
              </div>
            </div>
            {form.thread_final.trim() && (
              <>
                <StylePanel
                  text={form.thread_final}
                  kind="thread"
                  onApply={(t) => { setForm((f) => ({ ...f, thread_final: t })); setMsg('고친 글을 넣었습니다. 읽어 보시고 저장해 주세요.') }}
                />
                <HookPanel
                  text={form.thread_final}
                  kind="thread"
                  onPick={(line) => {
                    setForm((f) => {
                      const rows = f.thread_final.split('\n')
                      const i = rows.findIndex((r) => r.trim())
                      if (i < 0) return { ...f, thread_final: line }
                      rows[i] = line
                      return { ...f, thread_final: rows.join('\n') }
                    })
                    setMsg('첫 줄을 바꿨습니다. 이어지는 문장과 맞는지 보시고 저장해 주세요.')
                  }}
                />
              </>
            )}
            <div style={s.hint}>텍스트로 마쳐도 됩니다. 영상이 어울리는 글이면 쇼츠 대본으로 넘어가세요.</div>
            <div style={s.row}><button style={s.btn(true, false)} onClick={() => setStep('short')}>쇼츠 대본으로 →</button></div>
          </>
        )}

        {step === 'short' && (
          <>
            <div style={s.h}>쇼츠 대본</div>
            <div style={s.hint}>
              감독 스킬로 연출안을 쓰고, 1.5~3초 숏 단위 콘티를 짠 뒤, 콘티대로 9:16 대본을 씁니다. 영상 전체가 크림색 판 하나 위에서 카메라가 날아다니는 방식입니다.
              그림 콘티에서 그림을 미리 보고 고친 뒤 맥으로 렌더를 보내세요. 렌더가 끝나면 Claude가 화면을 점검하고, 고칠 곳이 있으면 한 번 고쳐 다시 렌더합니다.
            </div>
            <div style={s.row}>
              <button style={s.btn(true, !!busy || shortRunning || !(form.draft || form.blog_markdown).trim())} disabled={!!busy || shortRunning || !(form.draft || form.blog_markdown).trim()} onClick={() => makeShort(false)}>
                {shortRunning ? `${shortJob.stepLabel} 쓰는 중 (${shortJob.step}/${shortJob.steps})` : form.short_yaml ? '쇼츠 대본 다시 만들기' : '쇼츠 대본 만들기'}
              </button>
              {form.short_yaml && <button style={s.small} onClick={downloadYaml}>YAML 내려받기</button>}
              {form.short_yaml && <button style={s.small} onClick={() => copy(form.short_yaml)}>복사</button>}
            </div>
            {shortRunning && (
              <div style={s.hint}>
                {shortJob.stepLabel} 쓰는 중 ({shortJob.step}/{shortJob.steps}) · {Math.floor(shortSecs / 60)}분 {shortSecs % 60}초 지남. 보통 3~5분 걸립니다. 이 화면을 닫아도 서버에서 계속 만듭니다.
              </div>
            )}
            {shortJob?.state === 'error' && (
              <div style={s.err}>
                ⚠ {shortJob.failedStep}/{shortJob.steps} 단계({['연출안', '콘티', '대본'][shortJob.failedStep - 1]})에서 멈췄습니다: {shortJob.error}
                {shortJob.kept?.length > 0 && <> 앞에서 쓴 {shortJob.kept.join('·')}은 남겨 두어서, 다시 누르면 거기서부터 이어 씁니다.</>}
                {shortJob.kept?.length > 0 && <> <button style={s.small} onClick={() => makeShort(true)}>처음부터 다시</button></>}
              </div>
            )}
            {shortErr && <div style={s.err}>⚠ {shortErr}</div>}
            {warnings.length > 0 && (
              <div>
                <div style={s.label}>확인할 것 {warnings.length}개</div>
                {warnings.map((w) => <div key={w} style={s.warn}>· {w}</div>)}
              </div>
            )}
            {form.short_yaml && (
              <>
                <textarea style={s.textarea('420px', true)} value={form.short_yaml} onChange={set('short_yaml')} aria-label="쇼츠 대본 YAML" spellCheck={false} />
                <div style={s.row}>
                  <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={() => save(['short_yaml'], '대본을 저장하고 다시 검사했습니다.')}>저장하고 검사</button>
                </div>
                <Storyboard
                  piece={piece}
                  unsaved={form.short_yaml !== (piece.short_yaml || '')}
                  onPiece={(p) => adopt(p, ['short_yaml'])}
                />
                <RenderPanel
                  piece={piece}
                  unsaved={form.short_yaml !== (piece.short_yaml || '')}
                  saveFirst={async () => {
                    const { piece: p } = await updatePiece(piece.id, { short_yaml: form.short_yaml })
                    onChange(p)
                  }}
                />
              </>
            )}
          </>
        )}

        {error && <div style={s.err}>⚠ {error}</div>}
        {msg && <div style={s.ok}>{msg}</div>}
      </section>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// 맥 렌더: 보내기, 진행 상황, 완성 영상
// ─────────────────────────────────────────────────────────────
const JOB_STATUS = {
  queued: { text: '맥을 기다리는 중', color: 'var(--text-secondary)' },
  rendering: { text: '렌더 중', color: 'var(--accent)' },
  done: { text: '완성', color: 'var(--success)' },
  failed: { text: '멈춤', color: 'var(--error)' },
  cancelled: { text: '취소함', color: 'var(--text-muted)' },
}

function ago(iso) {
  if (!iso) return '연결 기록 없음'
  const sec = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (sec < 60) return '방금 확인'
  if (sec < 3600) return `${Math.floor(sec / 60)}분 전 확인`
  if (sec < 86400) return `${Math.floor(sec / 3600)}시간 전 확인`
  return `${Math.floor(sec / 86400)}일 전 확인`
}

// 렌더할 때 서버가 만든 그림. 마음에 안 드는 그림은 "다시 만들기"를 누르면 다음 렌더 때 새로 만든다.
function JobAssets({ jobId }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    try { setData(await listRenderAssets(jobId)) } catch (e) { setError(e.message) }
  }, [jobId])
  useEffect(() => { load() }, [load])

  const forget = async (a) => {
    setBusy(a.cacheKey); setError('')
    try { await forgetRenderAsset(a.cacheKey); await load() } catch (e) { setError(e.message) } finally { setBusy('') }
  }

  if (error) return <div style={s.err}>⚠ {error}</div>
  if (!data) return <div style={s.hint}>그림 목록을 불러오는 중입니다.</div>
  if (!data.assets.length) return <div style={s.hint}>이 대본에는 서버가 만들 그림(required_assets)이 없습니다.</div>
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div style={s.hint}>
        그림 {data.assets.length}장 · 만들어 둔 그림 {data.assets.filter((a) => a.cached).length}장 · 새로 만들 때 한 장 약 ${data.costPerImageUsd}
        {' '}· 다시 만들기를 누른 그림은 렌더를 다시 보내면 새로 만듭니다
      </div>
      {data.problems?.map((p) => <div key={p} style={s.warn}>{p}</div>)}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
        {data.assets.map((a) => (
          <div key={a.file} style={{ width: '120px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ width: '120px', height: '160px', borderRadius: '8px', border: '1px solid var(--border)', background: 'repeating-conic-gradient(#ddd 0% 25%, #fff 0% 50%) 50% / 16px 16px', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
              {a.url ? <img src={a.url} alt={a.file} style={{ maxWidth: '100%', maxHeight: '100%' }} /> : <span style={s.meta}>렌더 때 만듦</span>}
            </div>
            <div style={{ ...s.meta, wordBreak: 'break-all' }}>{a.file}{a.keep ? ' · 고정' : ''}</div>
            {a.cached && (
              <button style={s.small} disabled={!!busy} onClick={() => forget(a)}>{busy === a.cacheKey ? '지우는 중' : '다시 만들기'}</button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// 그림 콘티: 장면 순서대로 그림·말·카드를 한눈에. 그림은 렌더 전에 미리 만들어 확인하고,
// 마음에 안 들면 다시 만든다. 다 되면 Claude가 그림을 보고 확대할 곳·화살표 위치를 맞춘다.
function Storyboard({ piece, unsaved, onPiece }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [open, setOpen] = useState(false)

  const load = useCallback(async () => {
    setError('')
    try { setData(await getShortStoryboard(piece.id)) } catch (e) { setError(e.message) }
  }, [piece.id])
  useEffect(() => { if (open) load() }, [open, load, piece.short_yaml])

  const missing = (data?.assets || []).filter((a) => !a.cached)

  const makeAll = async () => {
    if (!missing.length) return
    const cost = (missing.length * (data.costPerImageUsd || 0.06)).toFixed(2)
    if (!window.confirm(`그림 ${missing.length}장을 새로 만듭니다(약 $${cost}). 렌더 때는 이 그림을 그대로 씁니다.`)) return
    setError('')
    try {
      for (let i = 0; i < missing.length; i++) {
        setBusy(`그림 만드는 중 ${i + 1}/${missing.length}`)
        await makeStoryboardAsset(piece.id, missing[i].file)
      }
      setBusy('그림 보고 위치 맞추는 중')
      const r = await placeStoryboard(piece.id)
      if (r.piece) onPiece(r.piece)
      await load()
    } catch (e) { setError(e.message) } finally { setBusy('') }
  }

  const redo = async (a) => {
    if (!window.confirm(`"${a.file}"을 새로 만듭니다(약 $${data.costPerImageUsd}).`)) return
    setBusy(`${a.file} 다시 만드는 중`); setError('')
    try {
      await forgetRenderAsset(a.cacheKey)
      await makeStoryboardAsset(piece.id, a.file)
      await load()
    } catch (e) { setError(e.message) } finally { setBusy('') }
  }

  const place = async () => {
    setBusy('그림 보고 위치 맞추는 중'); setError('')
    try { const r = await placeStoryboard(piece.id); if (r.piece) onPiece(r.piece); await load() } catch (e) { setError(e.message) } finally { setBusy('') }
  }

  return (
    <div style={{ borderTop: '1px solid var(--border)', paddingTop: '14px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div style={{ ...s.row, justifyContent: 'space-between' }}>
        <div style={s.h}>그림 콘티</div>
        <button style={s.small} onClick={() => setOpen(!open)}>{open ? '닫기' : '열기'}</button>
      </div>
      {open && unsaved && <div style={s.warn}>대본을 고친 뒤 아직 저장하지 않았습니다. 저장해야 콘티에 반영됩니다.</div>}
      {open && error && <div style={s.err}>⚠ {error}</div>}
      {open && !data && !error && <div style={s.hint}>콘티를 불러오는 중입니다.</div>}
      {open && data && (
        <>
          <div style={s.hint}>
            장면 {data.shots.length}개 · 그림 {data.assets.length}장 중 {data.assets.length - missing.length}장 준비됨
            {data.placed ? ' · 그림 보고 위치 맞춤 완료' : ''}
          </div>
          <div style={s.row}>
            {missing.length > 0 && <button style={s.btn(true, !!busy)} disabled={!!busy} onClick={makeAll}>그림 {missing.length}장 미리 만들기</button>}
            {!missing.length && data.assets.length > 0 && !data.placed && <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={place}>그림 보고 위치 맞추기</button>}
            {busy && <span style={s.hint}>{busy}…</span>}
          </div>
          {data.problems?.map((p) => <div key={p} style={s.warn}>{p}</div>)}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '10px' }}>
            {data.shots.map((sh) => {
              const asset = sh.image ? data.assets.find((a) => a.file.toLowerCase().replace(/\.png$/, '') === String(sh.image).toLowerCase().replace(/\.png$/, '')) : null
              return (
                <div key={sh.n} style={{ border: '1px solid var(--border)', borderRadius: '10px', padding: '8px', display: 'flex', flexDirection: 'column', gap: '6px', background: 'var(--bg-hover)' }}>
                  <div style={s.meta}>{sh.n} · {sh.start}초 · {sh.duration}초 · {sh.overview ? '전체 보기' : sh.type}</div>
                  <div style={{ aspectRatio: '9 / 16', borderRadius: '8px', background: '#F5F0EA', border: '1px solid var(--border)', overflow: 'hidden', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '6px', padding: '6px', textAlign: 'center' }}>
                    {sh.cards.map((c, k) => (
                      <div key={k} style={{ background: '#FFFDF8', borderTop: `3px solid ${c.warn ? '#C0392B' : '#C4622D'}`, borderRadius: '6px', padding: '6px', width: '90%', boxShadow: '0 2px 6px rgba(0,0,0,0.08)' }}>
                        <div style={{ fontFamily: "'Noto Serif KR', serif", fontSize: '0.85rem', color: '#1A1A18' }}>{c.title}</div>
                        {c.body && <div style={{ fontSize: '0.7rem', color: '#6B6860' }}>{c.body}</div>}
                      </div>
                    ))}
                    {sh.imageUrl && <img src={sh.imageUrl} alt={sh.image} style={{ maxWidth: '90%', maxHeight: sh.cards.length ? '45%' : '95%', objectFit: 'contain' }} />}
                    {sh.image && !sh.imageUrl && <span style={s.meta}>{sh.image} (아직 없음)</span>}
                    {sh.notes.map((t) => <span key={t} style={{ fontSize: '0.72rem', background: '#FFFDF7', padding: '2px 6px', boxShadow: '0 1px 3px rgba(0,0,0,0.15)', color: '#1A1A18' }}>{t}</span>)}
                    {sh.overview && <span style={s.meta}>지금까지 판 전체</span>}
                    {!sh.cards.length && !sh.image && !sh.notes.length && !sh.overview && sh.title && <span style={{ fontSize: '0.8rem', color: '#1A1A18' }}>{sh.title}</span>}
                  </div>
                  <div style={{ fontSize: '0.78rem', color: 'var(--text-primary)', lineHeight: 1.4 }}>{sh.narration || <span style={s.meta}>말 없음</span>}</div>
                  {asset?.cached && <button style={s.small} disabled={!!busy} onClick={() => redo(asset)}>그림 다시 만들기</button>}
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

function RenderPanel({ piece, unsaved, saveFirst }) {
  const [jobs, setJobs] = useState([])
  const [workers, setWorkers] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showLog, setShowLog] = useState(null)
  const [showAssets, setShowAssets] = useState(null)
  // 영상은 "영상 보기"를 누른 것만, 누른 때의 주소로 고정해 보여 준다.
  // 목록을 새로 받을 때마다 서명 주소가 바뀌어 <video>가 영상을 처음부터 다시 받던 것을 막는다(Supabase 내려받기 초과).
  const [playing, setPlaying] = useState({})

  const load = useCallback(async () => {
    try {
      const [j, w] = await Promise.all([listRenderJobs(piece.id), listRenderWorkers()])
      setJobs(j.jobs); setWorkers(w.workers)
    } catch (e) { setError(e.message) }
  }, [piece.id])

  const active = jobs.some((j) => j.status === 'queued' || j.status === 'rendering')

  useEffect(() => { load() }, [load])
  useEffect(() => {
    const t = setInterval(load, active ? 5000 : 30000)
    return () => clearInterval(t)
  }, [load, active])

  const act = async (fn) => {
    setBusy(true); setError('')
    try { await fn(); await load() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }

  const send = () => act(async () => {
    if (unsaved) await saveFirst()
    await sendToRender(piece.id)
  })

  const online = workers.filter((w) => w.last_seen_at && Date.now() - new Date(w.last_seen_at).getTime() < 2 * 60 * 1000)

  return (
    <div style={{ borderTop: '1px solid var(--border)', paddingTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={s.h}>맥 렌더</div>
      <div style={s.hint}>
        {workers.length
          ? workers.map((w) => `${w.label}: ${ago(w.last_seen_at)}`).join(' · ')
          : '아직 연결된 맥이 없습니다. 맥에서 렌더 작업기를 켜면 여기에 보입니다.'}
      </div>
      <div style={s.row}>
        <button style={s.btn(true, busy || active)} disabled={busy || active} onClick={send}>
          {active ? '렌더가 진행 중입니다' : unsaved ? '저장하고 맥으로 렌더 보내기' : '맥으로 렌더 보내기'}
        </button>
        {!active && !online.length && workers.length > 0 && (
          <span style={s.hint}>지금 켜져 있는 맥이 없어도 보내 두면, 먼저 켜지는 맥이 가져갑니다.</span>
        )}
      </div>
      {error && <div style={s.err}>⚠ {error}</div>}
      {jobs.map((j) => {
        const st = JOB_STATUS[j.status] || { text: j.status, color: 'var(--text-secondary)' }
        return (
          <div key={j.id} style={{ padding: '12px 14px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg-hover)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div style={{ ...s.row, justifyContent: 'space-between' }}>
              <div style={{ fontSize: '0.88rem', color: st.color, fontWeight: 600 }}>
                {st.text}{j.status === 'rendering' && j.step ? ` · ${j.step}` : ''}
              </div>
              <div style={s.meta}>
                {new Date(j.created_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                {j.worker_label ? ` · ${j.worker_label}` : ''}
                {j.attempts > 1 ? ` · ${j.attempts}번째 시도` : ''}
              </div>
            </div>
            {j.error && <div style={s.warn}>{j.error}</div>}
            {j.status === 'done' && playing[j.id] && (
              <video src={playing[j.id]} controls playsInline preload="metadata" style={{ width: '100%', maxWidth: '300px', borderRadius: '8px', background: '#000' }} />
            )}
            <div style={s.row}>
              {j.status === 'done' && j.video_url && (
                <button style={s.small} onClick={() => setPlaying((p) => {
                  const next = { ...p }
                  if (next[j.id]) delete next[j.id]; else next[j.id] = j.video_url
                  return next
                })}>{playing[j.id] ? '영상 닫기' : '영상 보기'}</button>
              )}
              {j.status === 'done' && j.download_url && (
                <a href={j.download_url} style={{ ...s.small, textDecoration: 'none' }}>MP4 내려받기</a>
              )}
              {(j.status === 'queued' || j.status === 'rendering') && (
                <button style={s.small} disabled={busy} onClick={() => act(() => cancelRenderJob(j.id))}>렌더 멈추기</button>
              )}
              {(j.status === 'failed' || j.status === 'cancelled') && (
                <button style={s.small} disabled={busy || active} onClick={() => act(() => retryRenderJob(j.id))}>같은 대본으로 다시</button>
              )}
              {j.log_tail && (
                <button style={s.small} onClick={() => setShowLog(showLog === j.id ? null : j.id)}>{showLog === j.id ? '기록 닫기' : '맥 기록 보기'}</button>
              )}
              <button style={s.small} onClick={() => setShowAssets(showAssets === j.id ? null : j.id)}>{showAssets === j.id ? '그림 닫기' : '영상 그림 보기'}</button>
            </div>
            {showLog === j.id && <div style={{ ...s.pre, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '0.75rem' }}>{j.log_tail}</div>}
            {showAssets === j.id && <JobAssets jobId={j.id} />}
          </div>
        )
      })}
    </div>
  )
}
