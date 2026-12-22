// ─────────────────────────────────────────────────────────────
// Materials.jsx — 소재 창고 (1단계)
//   소재 추천: 주제 → 글 소재 / 인스타 증상 장면 추천, 골라서 저장
//   에베 블로그: 검색해서 여러 편을 골라 하나의 소재로 묶어 저장
//   저장한 소재: 미사용·사용함, 메모 고치기, 인스타 소재는 카드뉴스 2장
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  listMaterials, createMaterial, updateMaterial, deleteMaterial, getAiUsage,
  recommendMaterials, searchEbePosts, saveEbeBundle, makeCardImage,
} from '../services/api'

const s = {
  page: { maxWidth: '1180px', margin: '0 auto', padding: '32px 24px' },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: '8px', marginBottom: '6px' },
  h1: { fontFamily: 'var(--font-serif)', fontSize: '1.8rem', fontWeight: 400, color: 'var(--text-primary)' },
  sub: { fontSize: '0.86rem', color: 'var(--text-secondary)', marginBottom: '20px' },
  usage: { fontSize: '0.8rem', color: 'var(--text-secondary)' },
  tabs: { display: 'flex', gap: '6px', marginBottom: '20px', flexWrap: 'wrap' },
  tab: (on) => ({
    padding: '8px 16px', borderRadius: '8px', fontSize: '0.88rem', cursor: 'pointer',
    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`,
    background: on ? 'var(--accent-dim)' : 'transparent',
    color: on ? 'var(--accent)' : 'var(--text-secondary)',
  }),
  row: { display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '14px' },
  label: { fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '6px', display: 'block' },
  input: {
    width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '0.9rem',
    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)', boxSizing: 'border-box',
  },
  textarea: (h) => ({
    width: '100%', minHeight: h, padding: '10px 12px', borderRadius: '8px', fontSize: '0.88rem', lineHeight: 1.6,
    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)', resize: 'vertical', boxSizing: 'border-box',
  }),
  btn: (primary, disabled) => ({
    padding: '9px 16px', borderRadius: '8px', fontSize: '0.86rem', fontWeight: 500,
    cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
    background: primary ? 'var(--accent)' : 'var(--bg-hover)',
    color: primary ? '#0e0e0e' : 'var(--text-secondary)',
    border: `1px solid ${primary ? 'var(--accent)' : 'var(--border)'}`,
  }),
  small: { padding: '5px 10px', borderRadius: '6px', fontSize: '0.78rem', cursor: 'pointer', background: 'transparent', color: 'var(--text-secondary)', border: '1px solid var(--border)' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' },
  card: { padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--border)', background: 'var(--bg-card)', display: 'flex', flexDirection: 'column', gap: '6px' },
  meta: { fontSize: '0.75rem', color: 'var(--text-muted)' },
  title: { fontSize: '0.95rem', color: 'var(--text-primary)', fontWeight: 600, lineHeight: 1.45 },
  text: { fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.55 },
  pickRow: (on) => ({
    display: 'flex', gap: '12px', alignItems: 'flex-start', padding: '12px 14px', borderRadius: '10px', cursor: 'pointer', marginBottom: '8px',
    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent-dim)' : 'var(--bg-card)',
  }),
  box: (on) => ({
    flex: '0 0 18px', height: '18px', marginTop: '2px', borderRadius: '4px', fontSize: '0.75rem', textAlign: 'center', lineHeight: '18px',
    border: `1px solid ${on ? 'var(--accent)' : 'var(--border-light)'}`, background: on ? 'var(--accent)' : 'transparent', color: '#0e0e0e',
  }),
  bundleBar: { position: 'sticky', bottom: 0, marginTop: '12px', padding: '14px', borderRadius: '10px', border: '1px solid var(--accent)', background: 'var(--bg-card)', display: 'grid', gap: '10px' },
  split: { display: 'grid', gridTemplateColumns: 'minmax(260px, 340px) 1fr', gap: '20px', alignItems: 'start' },
  item: (on) => ({
    padding: '10px 12px', borderRadius: '8px', cursor: 'pointer', marginBottom: '6px',
    border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent-dim)' : 'var(--bg-card)',
  }),
  badge: (used) => ({
    display: 'inline-block', fontSize: '0.7rem', padding: '1px 8px', borderRadius: '999px', marginLeft: '6px',
    border: `1px solid ${used ? 'var(--success)' : 'var(--accent)'}`, color: used ? 'var(--success)' : 'var(--accent)',
  }),
  panel: { padding: '18px', borderRadius: '12px', border: '1px solid var(--border)', background: 'var(--bg-card)', display: 'flex', flexDirection: 'column', gap: '12px' },
  cards: { display: 'flex', gap: '14px', flexWrap: 'wrap' },
  page1: { width: '216px', height: '270px', borderRadius: '10px', overflow: 'hidden', background: '#efe6d6', color: '#2b2a27', position: 'relative', border: '1px solid var(--border)' },
  page2: { width: '216px', height: '270px', borderRadius: '10px', background: '#2b2a27', color: '#f4efe6', padding: '18px', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', border: '1px solid var(--border)' },
  err: { fontSize: '0.85rem', color: 'var(--error)', margin: '8px 0' },
  ok: { fontSize: '0.85rem', color: 'var(--success)', margin: '8px 0' },
  empty: { fontSize: '0.86rem', color: 'var(--text-muted)', padding: '24px 0' },
}

const SOURCE_TEXT = { recommend: '추천', ebe: '에베 블로그', manual: '직접 입력' }

export default function Materials() {
  const [tab, setTab] = useState('recommend')
  const [usage, setUsage] = useState(null)
  const [unusedCount, setUnusedCount] = useState(0)
  const [openId, setOpenId] = useState(null)

  const refreshUsage = useCallback(() => { getAiUsage().then(setUsage).catch(() => {}) }, [])
  const refreshCount = useCallback(() => {
    listMaterials({ status: 'unused' }).then((r) => setUnusedCount(r.materials.length)).catch(() => {})
  }, [])

  useEffect(() => { refreshUsage(); refreshCount() }, [refreshUsage, refreshCount])

  const openSaved = (id) => { setOpenId(id); setTab('saved') }

  return (
    <div style={s.page}>
      <div style={s.head}>
        <h1 style={s.h1}>소재 창고</h1>
        {usage && (
          <span style={s.usage}>
            이번 달 AI 사용 ${usage.spentUsd.toFixed(2)}{usage.capUsd ? ` / 상한 $${usage.capUsd}` : ' · 상한 없음'}
          </span>
        )}
      </div>
      <p style={s.sub}>추천을 받거나 에베 블로그에서 골라 소재로 저장합니다. 저장한 소재는 새 포스트 화면에서 미사용 소재로 불러올 수 있습니다.</p>

      <div style={s.tabs} role="tablist">
        <button role="tab" aria-selected={tab === 'recommend'} style={s.tab(tab === 'recommend')} onClick={() => setTab('recommend')}>소재 추천</button>
        <button role="tab" aria-selected={tab === 'ebe'} style={s.tab(tab === 'ebe')} onClick={() => setTab('ebe')}>에베 블로그</button>
        <button role="tab" aria-selected={tab === 'saved'} style={s.tab(tab === 'saved')} onClick={() => setTab('saved')}>저장한 소재 · 미사용 {unusedCount}</button>
      </div>

      {tab === 'recommend' && <RecommendTab onSaved={() => { refreshCount(); refreshUsage() }} onOpen={openSaved} onUsage={refreshUsage} />}
      {tab === 'ebe' && <EbeTab onSaved={(m) => { refreshCount(); openSaved(m.id) }} />}
      {tab === 'saved' && <SavedTab openId={openId} setOpenId={setOpenId} onChanged={() => { refreshCount(); refreshUsage() }} />}
    </div>
  )
}

// ── 소재 추천 ──────────────────────────────────────────────
function RecommendTab({ onSaved, onOpen, onUsage }) {
  const [topic, setTopic] = useState('')
  const [kind, setKind] = useState('writing')
  const [items, setItems] = useState([])
  const [savedMap, setSavedMap] = useState({}) // title → material id
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ebeFound, setEbeFound] = useState(null)

  const run = async () => {
    if (!topic.trim() || busy) return
    setBusy(true); setError(''); setItems([])
    try {
      const r = await recommendMaterials(topic.trim(), kind)
      setItems(r.items); setEbeFound(kind === 'writing' ? r.ebeFound : null)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false); onUsage()
    }
  }

  const save = async (it) => {
    if (savedMap[it.title]) return
    try {
      const note = kind === 'insta'
        ? [it.body_part && `부위: ${it.body_part}`, it.why].filter(Boolean).join(' · ')
        : [it.angle, it.why && `이유: ${it.why}`, it.origin && `(${it.origin})`].filter(Boolean).join('\n')
      const { material } = await createMaterial({ title: it.title, kind, topic: topic.trim(), source: 'recommend', note, scene: it.scene })
      setSavedMap((m) => ({ ...m, [it.title]: material.id }))
      onSaved()
    } catch (err) {
      setError(err.message)
    }
  }

  return (
    <>
      <div style={s.row}>
        <div style={{ flex: '1 1 260px' }}>
          <label style={s.label} htmlFor="mat-topic">주제</label>
          <input id="mat-topic" style={s.input} value={topic} placeholder="예: 두드러기, 손목 통증, 아침 공복 혈당"
            onChange={(e) => setTopic(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') run() }} />
        </div>
        <div style={{ display: 'flex', gap: '6px' }} role="group" aria-label="추천 종류">
          <button style={s.tab(kind === 'writing')} onClick={() => setKind('writing')}>글 소재</button>
          <button style={s.tab(kind === 'insta')} onClick={() => setKind('insta')}>인스타 증상 장면</button>
        </div>
        <button style={s.btn(true, busy || !topic.trim())} disabled={busy || !topic.trim()} onClick={run}>
          {busy ? '추천 받는 중…' : '추천 받기'}
        </button>
      </div>
      <p style={s.meta}>
        {kind === 'insta'
          ? '생활 속 동작 하나로 보이는 증상 장면을 추천합니다. 저장한 뒤 카드뉴스(장면 그림 + 혈자리)로 만들 수 있습니다.'
          : '검색 질문, 환자 질문, 생활 장면, 에베 블로그와 이어지는 각도를 섞어 추천합니다.'}
        {ebeFound != null && ` 에베 블로그에서 이 주제로 ${ebeFound}편을 찾아 참고했습니다.`}
      </p>
      {error && <div style={s.err}>⚠ {error}</div>}
      <div style={{ ...s.grid, marginTop: '14px' }}>
        {items.map((it) => {
          const savedId = savedMap[it.title]
          return (
            <div key={it.title} style={s.card}>
              <span style={s.meta}>{kind === 'insta' ? `인스타 증상 장면${it.body_part ? ` · ${it.body_part}` : ''}` : (it.origin || '글 소재')}</span>
              <span style={s.title}>{it.title}</span>
              {kind === 'insta' ? <span style={s.text}>장면: {it.scene}</span> : <span style={s.text}>{it.angle}</span>}
              <span style={s.text}>{it.why}</span>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                <button style={s.btn(!savedId, false)} onClick={() => save(it)}>{savedId ? '저장됨 ✓' : '소재로 저장'}</button>
                {savedId && kind === 'insta' && <button style={s.btn(false, false)} onClick={() => onOpen(savedId)}>카드뉴스 만들기</button>}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

// ── 에베 블로그 ────────────────────────────────────────────
function EbeTab({ onSaved }) {
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState(null)
  const [picked, setPicked] = useState({}) // id → post
  const [title, setTitle] = useState('')
  const [topic, setTopic] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const search = async (p = 1) => {
    setBusy(true); setError('')
    try {
      const r = await searchEbePosts(q.trim(), p)
      setResult(r); setPage(p)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const toggle = (post) => setPicked((m) => {
    const next = { ...m }
    if (next[post.id]) delete next[post.id]
    else next[post.id] = post
    return next
  })

  const pickedList = Object.values(picked)
  const save = async () => {
    if (!title.trim() || !pickedList.length) return
    setBusy(true); setError('')
    try {
      const { material } = await saveEbeBundle({ title: title.trim(), topic: topic.trim(), note: note.trim(), postIds: pickedList.map((p) => p.id) })
      setPicked({}); setTitle(''); setNote('')
      onSaved(material)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const totalPages = result ? Math.max(1, Math.ceil(result.total / 20)) : 1

  return (
    <>
      <div style={s.row}>
        <div style={{ flex: '1 1 300px' }}>
          <label style={s.label} htmlFor="ebe-q">에베 블로그 검색 (한국어 번역·일본어 원문)</label>
          <input id="ebe-q" style={s.input} value={q} placeholder="예: 공복 혈당, 두드러기, 새벽 현상"
            onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') search(1) }} />
        </div>
        <button style={s.btn(true, busy)} disabled={busy} onClick={() => search(1)}>{busy ? '찾는 중…' : '검색'}</button>
      </div>
      <p style={s.meta}>여러 편을 골라 하나의 소재로 묶으면, 글을 쓸 때 원문 여러 편을 함께 근거로 씁니다. 한 소재에 10편까지 묶을 수 있습니다.</p>
      {error && <div style={s.err}>⚠ {error}</div>}

      {result && (
        <div style={{ marginTop: '12px' }}>
          <div style={{ ...s.meta, marginBottom: '8px' }}>{result.total.toLocaleString('ko-KR')}편 · {page}/{totalPages}쪽</div>
          {result.posts.map((p) => {
            const on = !!picked[p.id]
            return (
              <div key={p.id} style={s.pickRow(on)} role="checkbox" aria-checked={on} tabIndex={0}
                onClick={() => toggle(p)} onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(p) } }}>
                <span style={s.box(on)}>{on ? '✓' : ''}</span>
                <span style={{ flex: 1 }}>
                  <span style={{ ...s.title, display: 'block' }}>{p.title_ko || p.title_ja}</span>
                  <span style={{ ...s.meta, display: 'block' }}>{p.published_at} · 댓글 {p.comment_count}개</span>
                  {p.summary_ko && <span style={{ ...s.text, display: 'block', marginTop: '4px' }}>{p.summary_ko}…</span>}
                </span>
              </div>
            )
          })}
          <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
            <button style={s.small} disabled={page <= 1 || busy} onClick={() => search(page - 1)}>이전 쪽</button>
            <button style={s.small} disabled={page >= totalPages || busy} onClick={() => search(page + 1)}>다음 쪽</button>
          </div>
        </div>
      )}

      {pickedList.length > 0 && (
        <div style={s.bundleBar}>
          <div style={s.meta}>{pickedList.length}편 고름: {pickedList.map((p) => p.title_ko || p.title_ja).join(' / ')}</div>
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '10px' }}>
            <div>
              <label style={s.label} htmlFor="bundle-title">묶은 소재 이름</label>
              <input id="bundle-title" style={s.input} value={title} placeholder="예: 굶었는데 오른 아침 혈당" onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div>
              <label style={s.label} htmlFor="bundle-topic">주제 (선택)</label>
              <input id="bundle-topic" style={s.input} value={topic} placeholder="예: 당질제한" onChange={(e) => setTopic(e.target.value)} />
            </div>
          </div>
          <div>
            <label style={s.label} htmlFor="bundle-note">메모 (선택)</label>
            <textarea id="bundle-note" style={s.textarea('56px')} value={note} placeholder="어떤 방향으로 쓸지" onChange={(e) => setNote(e.target.value)} />
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button style={s.btn(true, busy || !title.trim())} disabled={busy || !title.trim()} onClick={save}>묶어서 소재로 저장</button>
            <button style={s.btn(false, false)} onClick={() => setPicked({})}>고른 글 비우기</button>
          </div>
        </div>
      )}
    </>
  )
}

// ── 저장한 소재 ────────────────────────────────────────────
function SavedTab({ openId, setOpenId, onChanged }) {
  const [filter, setFilter] = useState('unused')
  const [list, setList] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true); setError('')
    try {
      const r = await listMaterials(filter === 'all' ? {} : filter === 'insta' ? { kind: 'insta' } : { status: filter })
      setList(r.materials)
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }, [filter])

  useEffect(() => { load() }, [load])

  const current = list.find((m) => m.id === openId) || null

  const replace = (m) => { setList((l) => l.map((x) => (x.id === m.id ? m : x))); onChanged() }
  const remove = (id) => { setList((l) => l.filter((x) => x.id !== id)); setOpenId(null); onChanged() }

  return (
    <>
      <div style={s.tabs}>
        {[['unused', '미사용'], ['used', '사용함'], ['insta', '인스타용'], ['all', '전체']].map(([k, label]) => (
          <button key={k} style={s.tab(filter === k)} onClick={() => setFilter(k)}>{label}</button>
        ))}
      </div>
      {error && <div style={s.err}>⚠ {error}</div>}
      <div style={s.split}>
        <div>
          {loading && <div style={s.empty}>불러오는 중…</div>}
          {!loading && !list.length && <div style={s.empty}>저장한 소재가 없습니다.</div>}
          {list.map((m) => (
            <div key={m.id} style={s.item(m.id === openId)} role="button" tabIndex={0}
              onClick={() => setOpenId(m.id)} onKeyDown={(e) => { if (e.key === 'Enter') setOpenId(m.id) }}>
              <div style={s.title}>{m.title}<span style={s.badge(m.status === 'used')}>{m.status === 'used' ? '사용함' : '미사용'}</span></div>
              <div style={s.meta}>
                {m.kind === 'insta' ? '인스타 증상 장면' : '글 소재'} · {SOURCE_TEXT[m.source]}
                {m.ebe_refs?.length ? ` ${m.ebe_refs.length}편` : ''}{m.topic ? ` · ${m.topic}` : ''}
              </div>
            </div>
          ))}
        </div>
        <div>
          {current
            ? <MaterialDetail key={current.id} material={current} onChange={replace} onDelete={remove} />
            : <div style={s.empty}>왼쪽에서 소재를 고르면 내용을 보고 고칠 수 있습니다.</div>}
        </div>
      </div>
    </>
  )
}

function MaterialDetail({ material, onChange, onDelete }) {
  const navigate = useNavigate()
  const [form, setForm] = useState({
    title: material.title, note: material.note || '', scene: material.scene || '',
    acupoint: material.card?.acupoint || '', comment: material.card?.comment || '',
  })
  const [busy, setBusy] = useState('')
  const [msg, setMsg] = useState('')
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))
  const isInsta = material.kind === 'insta'

  const run = async (label, fn) => {
    setBusy(label); setError(''); setMsg('')
    try { await fn() } catch (err) { setError(err.message) } finally { setBusy('') }
  }

  const save = () => run('저장', async () => {
    const patch = { title: form.title, note: form.note, scene: form.scene }
    if (isInsta) patch.card = { acupoint: form.acupoint, comment: form.comment }
    const { material: m } = await updateMaterial(material.id, patch)
    onChange(m); setMsg('저장했습니다.')
  })

  const toggleStatus = () => run('상태', async () => {
    const { material: m } = await updateMaterial(material.id, { status: material.status === 'used' ? 'unused' : 'used' })
    onChange(m)
  })

  const makeImage = () => run('그림', async () => {
    if (form.scene !== (material.scene || '')) {
      await updateMaterial(material.id, { scene: form.scene })
    }
    const { material: m, usedReference } = await makeCardImage(material.id)
    onChange(m)
    setMsg(usedReference ? '캐릭터 기준 이미지에 맞춰 그렸습니다.' : '캐릭터 기준 이미지가 없어 기본 그림체로 그렸습니다. 카드이미지 화면에서 기준 이미지를 올릴 수 있습니다.')
  })

  const remove = () => run('삭제', async () => {
    if (!window.confirm(`"${material.title}" 소재를 지울까요?`)) return
    await deleteMaterial(material.id)
    onDelete(material.id)
  })

  const imageUrl = material.card?.scene_image_url

  return (
    <div style={s.panel}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
        <span style={s.meta}>{isInsta ? '인스타 증상 장면' : '글 소재'} · {SOURCE_TEXT[material.source]} · {new Date(material.created_at).toLocaleDateString('ko-KR')}</span>
        <span style={s.badge(material.status === 'used')}>{material.status === 'used' ? '사용함' : '미사용'}</span>
      </div>
      <div>
        <label style={s.label} htmlFor="md-title">소재 이름</label>
        <input id="md-title" style={s.input} value={form.title} onChange={set('title')} />
      </div>
      <div>
        <label style={s.label} htmlFor="md-note">메모</label>
        <textarea id="md-note" style={s.textarea('70px')} value={form.note} onChange={set('note')} />
      </div>
      {isInsta && (
        <div>
          <label style={s.label} htmlFor="md-scene">1장 그림에 담을 장면</label>
          <textarea id="md-scene" style={s.textarea('56px')} value={form.scene} onChange={set('scene')} />
        </div>
      )}

      {material.ebe_refs?.length > 0 && (
        <div>
          <div style={s.label}>묶은 에베 글 {material.ebe_refs.length}편</div>
          {material.ebe_refs.map((r) => (
            <details key={r.id} style={{ marginBottom: '6px' }}>
              <summary style={{ ...s.text, cursor: 'pointer' }}>
                {r.title_ko || r.title_ja} <span style={s.meta}>({r.published_at} · 댓글 {r.comment_count})</span>
              </summary>
              <p style={{ ...s.text, whiteSpace: 'pre-line', marginTop: '6px' }}>{r.excerpt_ko}</p>
              {r.url && <a href={r.url} target="_blank" rel="noreferrer" style={{ fontSize: '0.78rem', color: 'var(--accent)' }}>원문 열기</a>}
            </details>
          ))}
        </div>
      )}

      {isInsta && (
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div style={s.label}>카드뉴스 2장</div>
          <div style={s.cards}>
            <div style={s.page1}>
              {imageUrl
                ? <img src={imageUrl} alt={`카드뉴스 1장: ${material.title}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                : <div style={{ padding: '16px', fontSize: '0.8rem', color: '#6b655b' }}>장면 그림을 만들면 여기에 보입니다.</div>}
              <div style={{ position: 'absolute', left: 0, right: 0, top: 0, padding: '12px', fontSize: '0.86rem', fontWeight: 700, background: 'linear-gradient(rgba(239,230,214,0.95), rgba(239,230,214,0))' }}>
                "{form.title}"
              </div>
            </div>
            <div style={s.page2}>
              <span style={{ fontSize: '0.68rem', letterSpacing: '0.1em', color: '#cdbf9f' }}>혈자리</span>
              <span style={{ fontFamily: 'var(--font-serif)', fontSize: '1.5rem' }}>{form.acupoint || '혈자리 이름'}</span>
              <span style={{ fontSize: '0.82rem', lineHeight: 1.6, whiteSpace: 'pre-line' }}>{form.comment || '원장님 코멘트: 어느 자리를, 왜'}</span>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '10px' }}>
            <div>
              <label style={s.label} htmlFor="md-acu">혈자리</label>
              <input id="md-acu" style={s.input} value={form.acupoint} onChange={set('acupoint')} placeholder="예: 양계" />
            </div>
            <div>
              <label style={s.label} htmlFor="md-comment">코멘트</label>
              <textarea id="md-comment" style={s.textarea('56px')} value={form.comment} onChange={set('comment')} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button style={s.btn(true, !!busy)} disabled={!!busy} onClick={makeImage}>
              {busy === '그림' ? '그리는 중… (30초쯤)' : imageUrl ? '장면 그림 다시 만들기' : '장면 그림 만들기'}
            </button>
            {imageUrl && <a href={imageUrl} target="_blank" rel="noreferrer" style={{ ...s.btn(false, false), textDecoration: 'none' }}>그림 원본 열기</a>}
          </div>
          <p style={s.meta}>2장 혈자리 그림은 손그림 일러스트를 쓰는 단계에서 붙입니다. 지금은 혈자리 이름과 코멘트를 적어 둡니다.</p>
        </div>
      )}

      {error && <div style={s.err}>⚠ {error}</div>}
      {msg && <div style={s.ok}>{msg}</div>}

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', borderTop: '1px solid var(--border)', paddingTop: '12px' }}>
        <button style={s.btn(true, !!busy)} disabled={!!busy} onClick={save}>저장</button>
        {!isInsta && material.status === 'unused' && (
          <>
            <button style={s.btn(true, false)} onClick={() => navigate(`/studio?material=${material.id}`)}>작업실에서 쓰기</button>
            <button style={s.btn(false, false)} onClick={() => navigate(`/?material=${material.id}`)}>이 소재로 새 포스트 쓰기</button>
          </>
        )}
        <button style={s.btn(false, !!busy)} disabled={!!busy} onClick={toggleStatus}>
          {material.status === 'used' ? '미사용으로 되돌리기' : '사용함으로 표시'}
        </button>
        <button style={{ ...s.small, marginLeft: 'auto', color: 'var(--error)' }} onClick={remove}>지우기</button>
      </div>
    </div>
  )
}
