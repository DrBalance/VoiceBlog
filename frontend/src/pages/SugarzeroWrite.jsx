// ─────────────────────────────────────────────────────────────
// SugarzeroWrite.jsx — sugarzero 글쓰기 탭
// 쓴 글을 공통 발행 모듈로 sugarzero 저장소에 커밋한다.
// 발행한 글은 GitHub에서 다시 불러와 고치거나 비공개로 돌릴 수 있다.
// ─────────────────────────────────────────────────────────────
import { useState, useEffect, useRef } from 'react'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import {
  getPublishConfig, listPublishedPosts, getPublishedPost,
  publishPost, getDeployStatus, suggestSlugAndTags,
  getGenerations, getGeneration, uploadPublishImage,
} from '../services/api'

const TARGET = 'sugarzero'
const KIND = 'post'

const EMPTY = {
  slug: '', title: '', description: '', category: '', tags: '',
  sources: '', series: '', order: '', product_link: '', draft: false, body: '', date: '', image: '',
}

const s = {
  page: { maxWidth: '1180px', margin: '0 auto', padding: '32px 24px', display: 'grid', gridTemplateColumns: '280px 1fr', gap: '24px' },
  side: { borderRight: '1px solid var(--border)', paddingRight: '20px' },
  sideHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' },
  h: { fontSize: '1rem', fontWeight: 600, color: 'var(--text-primary)' },
  item: (active) => ({
    padding: '10px 12px', borderRadius: '8px', cursor: 'pointer', marginBottom: '6px',
    border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
    background: active ? 'var(--accent-dim)' : 'var(--bg-card)',
  }),
  itemTitle: { fontSize: '0.88rem', color: 'var(--text-primary)', lineHeight: 1.4 },
  itemMeta: { fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '4px' },
  badge: { fontSize: '0.7rem', padding: '1px 6px', borderRadius: '6px', border: '1px solid var(--border)', color: 'var(--text-muted)', marginLeft: '6px' },
  form: { display: 'flex', flexDirection: 'column', gap: '14px' },
  row: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' },
  label: { fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '6px', display: 'block' },
  hint: { fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' },
  input: {
    width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '0.88rem',
    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)', boxSizing: 'border-box',
  },
  textarea: (h) => ({
    width: '100%', minHeight: h, padding: '12px', borderRadius: '8px', fontSize: '0.9rem', lineHeight: 1.7,
    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)',
    resize: 'vertical', boxSizing: 'border-box',
  }),
  btnRow: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
  btn: (primary) => ({
    padding: '9px 18px', borderRadius: '8px', fontSize: '0.86rem', fontWeight: 500, cursor: 'pointer',
    background: primary ? 'var(--accent)' : 'var(--bg-hover)',
    color: primary ? '#0e0e0e' : 'var(--text-secondary)',
    border: `1px solid ${primary ? 'var(--accent)' : 'var(--border)'}`,
  }),
  smallBtn: { padding: '6px 10px', borderRadius: '6px', fontSize: '0.78rem', cursor: 'pointer', background: 'transparent', color: 'var(--text-secondary)', border: '1px solid var(--border)' },
  preview: { padding: '20px 24px', borderRadius: '10px', background: '#fff', color: '#222', lineHeight: 1.8, minHeight: '300px' },
  err: { fontSize: '0.85rem', color: 'var(--error)' },
  result: { padding: '14px 16px', borderRadius: '10px', border: '1px solid var(--success)', background: 'rgba(92,184,122,0.08)', fontSize: '0.86rem', color: 'var(--text-primary)', lineHeight: 1.7 },
  link: { color: 'var(--accent)' },
  details: { border: '1px solid var(--border)', borderRadius: '8px', padding: '10px 14px' },
  summary: { cursor: 'pointer', fontSize: '0.85rem', color: 'var(--text-secondary)' },
  cover: { width: '100%', maxHeight: '220px', objectFit: 'cover', borderRadius: '8px', border: '1px solid var(--border)' },
  modal: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 200 },
  modalBox: { width: '560px', maxHeight: '70vh', overflow: 'auto', background: 'var(--bg-card)', border: '1px solid var(--border)', borderRadius: '12px', padding: '20px' },
}

// "제목 | 주소" 한 줄씩 → [{title, url}]
function parseSources(text) {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const [title, url] = line.split('|').map((x) => x.trim())
    return url ? { title, url } : { title }
  })
}
function formatSources(list) {
  if (!Array.isArray(list)) return ''
  return list.map((src) => (typeof src === 'string' ? src : src.url ? `${src.title} | ${src.url}` : src.title)).join('\n')
}

// VoiceBlog 이력의 마크다운 → 제목과 본문 (이미지 자리표시는 뺀다)
function splitGenerated(markdown = '') {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  let title = ''
  const idx = lines.findIndex((l) => /^#\s+/.test(l))
  if (idx >= 0) {
    title = lines[idx].replace(/^#\s+/, '').trim()
    lines.splice(idx, 1)
  }
  const body = lines.join('\n').replace(/!\[[^\]]*\]\(IMAGE_PLACEHOLDER_\d+\)\n?/g, '').trim()
  return { title, body }
}

const STATUS_TEXT = {
  waiting: '배포 작업이 시작되기를 기다리는 중',
  queued: '배포 대기 중',
  in_progress: '사이트를 만드는 중',
  completed: '배포 끝',
}

export default function SugarzeroWrite() {
  const [config, setConfig] = useState(null)
  const [posts, setPosts] = useState([])
  const [listLoading, setListLoading] = useState(true)
  const [form, setForm] = useState(EMPTY)
  const [isNew, setIsNew] = useState(true)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [deploy, setDeploy] = useState(null)
  const [importOpen, setImportOpen] = useState(false)
  const [generations, setGenerations] = useState([])
  const pollRef = useRef(null)
  const bodyRef = useRef(null)
  const coverInput = useRef(null)
  const inlineInput = useRef(null)
  const [localImages, setLocalImages] = useState({}) // ref -> 미리보기 주소

  // ./images/... 를 미리보기에서 보이는 주소로 바꾼다
  const imageSrc = (ref) => {
    if (!ref) return ''
    if (localImages[ref]) return localImages[ref]
    if (ref.startsWith('./') && config?.repo) {
      return `https://raw.githubusercontent.com/${config.repo}/${config.branch}/src/content/posts/${ref.slice(2)}`
    }
    return ref
  }

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value
    setForm((f) => ({ ...f, [key]: value }))
  }

  const loadList = async () => {
    setListLoading(true)
    try {
      const { posts } = await listPublishedPosts(TARGET, KIND)
      setPosts(posts)
    } catch (e) {
      setError(e.message)
    } finally {
      setListLoading(false)
    }
  }

  useEffect(() => {
    getPublishConfig(TARGET).then(setConfig).catch((e) => setError(e.message))
    loadList()
    return () => clearInterval(pollRef.current)
  }, [])

  const sendImage = async (file) => {
    const slug = form.slug.trim()
    if (!slug) throw new Error('이미지를 올리기 전에 영문 주소를 먼저 정해 주세요. (제목 입력 후 "추천")')
    const res = await uploadPublishImage(TARGET, KIND, slug, file)
    setLocalImages((m) => ({ ...m, [res.ref]: URL.createObjectURL(file) }))
    return res
  }

  const onCover = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy('이미지 올리는 중'); setError('')
    try {
      const res = await sendImage(file)
      setForm((f) => ({ ...f, image: res.ref }))
      if (!res.originalSaved) setError('사이트용 이미지는 올렸지만 원본 보관(Supabase)은 실패했습니다.')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const onInline = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy('이미지 올리는 중'); setError('')
    try {
      const res = await sendImage(file)
      const md = `\n\n![${file.name.replace(/\.[^.]+$/, '')}](${res.ref})\n\n`
      const el = bodyRef.current
      setForm((f) => {
        const pos = el && !preview ? el.selectionStart : f.body.length
        return { ...f, body: (f.body.slice(0, pos) + md + f.body.slice(pos)).replace(/\n{3,}/g, '\n\n') }
      })
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  const newPost = () => {
    setForm(EMPTY); setIsNew(true); setResult(null); setDeploy(null); setError(''); setPreview(false)
  }

  const openPost = async (slug) => {
    setBusy('불러오는 중'); setError(''); setResult(null); setDeploy(null)
    try {
      const { frontmatter: fm, body } = await getPublishedPost(TARGET, KIND, slug)
      setForm({
        slug,
        title: fm.title || '',
        description: fm.description || '',
        category: fm.category || '',
        tags: Array.isArray(fm.tags) ? fm.tags.join(', ') : '',
        sources: formatSources(fm.sources),
        series: fm.series || '',
        order: fm.order ?? '',
        product_link: fm.product_link || '',
        draft: fm.draft === true,
        body,
        date: fm.date || '',
        image: fm.image || '',
      })
      setIsNew(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  const suggest = async () => {
    setBusy('추천 받는 중'); setError('')
    try {
      const { slug, tags } = await suggestSlugAndTags(form.title, form.body)
      setForm((f) => ({
        ...f,
        slug: isNew && slug ? slug : f.slug,
        tags: f.tags.trim() ? f.tags : tags.join(', '),
      }))
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  const openImport = async () => {
    setImportOpen(true)
    try {
      const { generations } = await getGenerations()
      setGenerations(generations || [])
    } catch (e) {
      setError(e.message)
    }
  }

  const importGeneration = async (id) => {
    setImportOpen(false); setBusy('불러오는 중')
    try {
      const { generation } = await getGeneration(id)
      const { title, body } = splitGenerated(generation.content_markdown || '')
      newPost()
      setForm({ ...EMPTY, title, body })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  const watchDeploy = (sha) => {
    clearInterval(pollRef.current)
    let tries = 0
    const tick = async () => {
      tries += 1
      try {
        const st = await getDeployStatus(TARGET, sha)
        setDeploy(st)
        if (st.status === 'completed' || tries > 40) clearInterval(pollRef.current)
      } catch (_) {
        if (tries > 40) clearInterval(pollRef.current)
      }
    }
    tick()
    pollRef.current = setInterval(tick, 8000)
  }

  const submit = async (draftOverride) => {
    setError(''); setResult(null); setDeploy(null)
    const draft = typeof draftOverride === 'boolean' ? draftOverride : form.draft
    const frontmatter = {
      title: form.title.trim(),
      description: form.description.trim() || undefined,
      date: form.date || undefined,
      category: form.category.trim() || undefined,
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      sources: parseSources(form.sources),
      series: form.series.trim() || undefined,
      order: form.order === '' ? undefined : Number(form.order),
      product_link: form.product_link.trim() || undefined,
      image: form.image || undefined,
      draft,
    }
    setBusy(isNew ? '발행하는 중' : '저장하는 중')
    try {
      const res = await publishPost(TARGET, KIND, { slug: form.slug.trim(), isNew, frontmatter, body: form.body })
      setResult(res)
      setForm((f) => ({ ...f, draft }))
      setIsNew(false)
      if (res.commitSha) watchDeploy(res.commitSha)
      loadList()
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  const categories = Array.isArray(config?.categories) ? config.categories : []

  return (
    <div style={s.page}>
      <aside style={s.side}>
        <div style={s.sideHead}>
          <span style={s.h}>발행한 글</span>
          <button style={s.smallBtn} onClick={newPost}>새 글</button>
        </div>
        {listLoading && <div style={s.itemMeta}>불러오는 중…</div>}
        {!listLoading && posts.length === 0 && <div style={s.itemMeta}>아직 발행한 글이 없습니다.</div>}
        {posts.map((p) => (
          <div key={p.slug} style={s.item(!isNew && form.slug === p.slug)} onClick={() => openPost(p.slug)}>
            <div style={s.itemTitle}>
              {p.title}
              {p.draft && <span style={s.badge}>비공개</span>}
            </div>
            <div style={s.itemMeta}>{p.date}{p.category ? ` · ${p.category}` : ''}</div>
          </div>
        ))}
      </aside>

      <section style={s.form}>
        <div style={s.btnRow}>
          <span style={s.h}>{isNew ? 'sugarzero 새 글' : 'sugarzero 글 고치기'}</span>
          <span style={{ flex: 1 }} />
          {isNew && <button style={s.smallBtn} onClick={openImport}>VoiceBlog 이력에서 가져오기</button>}
          <button style={s.smallBtn} onClick={() => setPreview((v) => !v)}>{preview ? '편집으로' : '미리보기'}</button>
        </div>

        <div>
          <label style={s.label}>제목 (환자나 독자가 물어볼 만한 질문 형태)</label>
          <input style={s.input} value={form.title} onChange={set('title')} placeholder="당질제한을 시작할 때 가장 먼저 바꿀 것" />
        </div>

        <div style={s.row}>
          <div>
            <label style={s.label}>주소 (영문)</label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input style={{ ...s.input, opacity: isNew ? 1 : 0.6 }} value={form.slug} onChange={set('slug')} disabled={!isNew} placeholder="what-to-change-first" />
              <button style={s.smallBtn} onClick={suggest} disabled={!!busy || !form.title.trim()}>추천</button>
            </div>
            <div style={s.hint}>{isNew ? '발행한 뒤에는 바꿀 수 없습니다 (글 주소가 됩니다).' : '발행한 글의 주소는 고정입니다.'}</div>
          </div>
          <div>
            <label style={s.label}>카테고리</label>
            {categories.length > 0 ? (
              <select style={s.input} value={form.category} onChange={set('category')}>
                <option value="">선택</option>
                {categories.map((c) => {
                  const name = typeof c === 'string' ? c : c.name
                  return <option key={name} value={name}>{name}</option>
                })}
              </select>
            ) : (
              <input style={s.input} value={form.category} onChange={set('category')} placeholder="카테고리 목록이 정해지면 드롭다운으로 바뀝니다" />
            )}
          </div>
        </div>

        <div style={s.row}>
          <div>
            <label style={s.label}>태그 (쉼표로 구분)</label>
            <input style={s.input} value={form.tags} onChange={set('tags')} placeholder="혈당, 식사" />
          </div>
          <div>
            <label style={s.label}>요약 한 줄 (검색 결과에 보임, 선택)</label>
            <input style={s.input} value={form.description} onChange={set('description')} />
          </div>
        </div>

        <div>
          <label style={s.label}>대표 이미지 (줄여서 webp로 올라가고, 원본은 따로 보관됩니다)</label>
          {form.image && <img src={imageSrc(form.image)} alt="" style={s.cover} />}
          <div style={{ ...s.btnRow, marginTop: '8px' }}>
            <button style={s.smallBtn} onClick={() => coverInput.current?.click()} disabled={!!busy}>
              {form.image ? '대표 이미지 바꾸기' : '대표 이미지 올리기'}
            </button>
            {form.image && <button style={s.smallBtn} onClick={() => setForm((f) => ({ ...f, image: '' }))}>빼기</button>}
            <button style={s.smallBtn} onClick={() => inlineInput.current?.click()} disabled={!!busy || preview}>본문에 이미지 넣기</button>
            <input ref={coverInput} type="file" accept="image/*" hidden onChange={onCover} />
            <input ref={inlineInput} type="file" accept="image/*" hidden onChange={onInline} />
          </div>
        </div>

        {preview ? (
          <div style={s.preview}>
            <h1 style={{ fontSize: '1.6rem', marginTop: 0 }}>{form.title || '(제목)'}</h1>
            {form.image && <img src={imageSrc(form.image)} alt="" style={{ maxWidth: '100%', borderRadius: '6px' }} />}
            <ReactMarkdown
              urlTransform={(u) => (u.startsWith('./images/') ? imageSrc(u) : defaultUrlTransform(u))}
              components={{ img: (props) => <img {...props} style={{ maxWidth: '100%' }} /> }}
            >
              {form.body || '(본문)'}
            </ReactMarkdown>
          </div>
        ) : (
          <div>
            <label style={s.label}>본문 (마크다운, 첫 한두 문장에 질문의 답을 씁니다)</label>
            <textarea ref={bodyRef} style={s.textarea('360px')} value={form.body} onChange={set('body')} />
          </div>
        )}

        <div>
          <label style={s.label}>출처 (한 줄에 하나, "제목 | 주소")</label>
          <textarea style={s.textarea('80px')} value={form.sources} onChange={set('sources')} placeholder="Ebe Koji 블로그 2019-03-02 | https://..." />
        </div>

        <details style={s.details}>
          <summary style={s.summary}>연재·관련 링크 (선택)</summary>
          <div style={{ ...s.row, marginTop: '10px' }}>
            <div>
              <label style={s.label}>연재 이름</label>
              <input style={s.input} value={form.series} onChange={set('series')} />
            </div>
            <div>
              <label style={s.label}>연재 안 순서</label>
              <input style={s.input} type="number" value={form.order} onChange={set('order')} />
            </div>
          </div>
          <div style={{ marginTop: '10px' }}>
            <label style={s.label}>관련 책·용품 링크</label>
            <input style={s.input} value={form.product_link} onChange={set('product_link')} />
          </div>
        </details>

        <label style={{ ...s.label, display: 'flex', gap: '8px', alignItems: 'center', margin: 0 }}>
          <input type="checkbox" checked={form.draft} onChange={set('draft')} />
          비공개로 저장 (사이트에 보이지 않음)
        </label>

        {error && <div style={s.err}>{error}</div>}

        <div style={s.btnRow}>
          <button style={s.btn(true)} onClick={() => submit()} disabled={!!busy}>
            {busy || (isNew ? (form.draft ? '비공개로 저장' : 'sugarzero에 발행') : '고친 내용 저장')}
          </button>
          {!isNew && !form.draft && (
            <button style={s.btn(false)} onClick={() => submit(true)} disabled={!!busy}>비공개로 돌리기</button>
          )}
          {!isNew && form.draft && (
            <button style={s.btn(false)} onClick={() => submit(false)} disabled={!!busy}>공개로 발행</button>
          )}
        </div>

        {result && (
          <div style={s.result}>
            {result.unchanged ? (
              <div>바뀐 내용이 없어 새로 커밋하지 않았습니다.</div>
            ) : (
              <>
                <div>GitHub에 커밋했습니다. <a style={s.link} href={result.commitUrl} target="_blank" rel="noreferrer">커밋 보기</a></div>
                <div>
                  {result.draft ? '비공개 글이라 사이트에는 나오지 않습니다.' : <>글 주소: <a style={s.link} href={result.url} target="_blank" rel="noreferrer">{result.url}</a></>}
                </div>
                {deploy && (
                  <div>
                    사이트 반영: {STATUS_TEXT[deploy.status] || deploy.status}
                    {deploy.status === 'completed' && (deploy.conclusion === 'success' ? ' (성공)' : ` (${deploy.conclusion})`)}
                    {deploy.runUrl && <> · <a style={s.link} href={deploy.runUrl} target="_blank" rel="noreferrer">작업 보기</a></>}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {importOpen && (
        <div style={s.modal} onClick={() => setImportOpen(false)}>
          <div style={s.modalBox} onClick={(e) => e.stopPropagation()}>
            <div style={{ ...s.h, marginBottom: '12px' }}>VoiceBlog 이력에서 가져오기</div>
            {generations.length === 0 && <div style={s.itemMeta}>불러오는 중이거나 이력이 없습니다.</div>}
            {generations.map((g) => (
              <div key={g.id} style={s.item(false)} onClick={() => importGeneration(g.id)}>
                <div style={s.itemTitle}>{(g.transcript || '').slice(0, 80)}</div>
                <div style={s.itemMeta}>{new Date(g.created_at).toLocaleString('ko-KR')}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
