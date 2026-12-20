import { useState, useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import AudioInput from '../components/AudioInput'
import OptionPanel from '../components/OptionPanel'
import BlogPreview from '../components/BlogPreview'
import { transcribeAudio, generateBlog, getProfiles, deductCredits, listMaterials, updateMaterial, materialToText } from '../services/api'
import { useCredits } from '../App'

const STEPS = ['음성 입력', '옵션 설정', '생성 중', '결과 확인']

const styles = {
  page: { maxWidth: '800px', margin: '0 auto', padding: '48px 24px' },
  header: { marginBottom: '48px' },
  title: {
    fontFamily: 'var(--font-serif)', fontSize: '2.8rem',
    fontWeight: 400, color: 'var(--text-primary)', marginBottom: '8px',
    letterSpacing: '-0.02em',
  },
  titleAccent: { color: 'var(--accent)', fontStyle: 'italic' },
  subtitle: { color: 'var(--text-secondary)', fontSize: '1rem' },
  stepper: { display: 'flex', gap: '0', marginBottom: '40px' },
  stepItem: (active, done, clickable) => ({
    flex: 1, padding: '10px 4px', textAlign: 'center', fontSize: '0.8rem',
    fontWeight: active ? 600 : 400,
    color: done ? 'var(--accent)' : active ? 'var(--text-primary)' : 'var(--text-muted)',
    borderBottom: `2px solid ${done || active ? 'var(--accent)' : 'var(--border)'}`,
    transition: 'all 0.3s',
    cursor: clickable ? 'pointer' : 'default',
    userSelect: 'none',
  }),
  card: {
    background: 'var(--bg-card)', border: '1px solid var(--border)',
    borderRadius: '16px', padding: '28px', marginBottom: '20px',
  },
  cardTitle: { fontSize: '1rem', fontWeight: 600, marginBottom: '20px', color: 'var(--text-primary)' },
  generateBtn: {
    width: '100%', padding: '16px', borderRadius: '12px', fontSize: '1rem',
    fontWeight: 600, cursor: 'pointer', transition: 'all 0.2s',
    background: 'var(--accent)', color: '#0e0e0e', border: 'none',
    marginTop: '8px',
  },
  error: {
    padding: '14px 16px', borderRadius: '8px', marginBottom: '16px',
    background: 'rgba(224,92,92,0.1)', border: '1px solid var(--error)',
    color: 'var(--error)', fontSize: '0.9rem',
  },
  transcript: {
    padding: '16px', borderRadius: '8px', background: 'var(--bg-hover)',
    border: '1px solid var(--border)', fontSize: '0.9rem',
    color: 'var(--text-secondary)', lineHeight: 1.7, marginTop: '12px',
    maxHeight: '120px', overflowY: 'auto',
  },
  // 프로그레스
  progressWrap: {
    display: 'flex', flexDirection: 'column', alignItems: 'center',
    padding: '48px 32px', gap: '20px',
  },
  progressLabel: { color: 'var(--text-primary)', fontSize: '1rem', fontWeight: 500 },
  progressSub: { color: 'var(--text-muted)', fontSize: '0.85rem' },
  progressBarWrap: {
    width: '100%', height: '6px', borderRadius: '3px',
    background: 'var(--border)', overflow: 'hidden',
  },
  progressBarFill: (pct) => ({
    height: '100%', borderRadius: '3px',
    background: 'var(--accent)',
    width: `${Math.min(pct, 100)}%`,
    transition: 'width 0.5s linear',
  }),
}

// SSE 기반 실시간 프로그레스바
function ProgressBar({ phase, blogProgress, imageProgress, imageTotal, liveText }) {
  const liveRef = useRef(null)

  // 단계 전환 시 100% 유지 0.3초 → 다음 단계로
  const [displayPct, setDisplayPct] = useState(0)
  const [prevPhase, setPrevPhase] = useState(phase)

  const targetPct = phase === 'blog'
    ? Math.min(blogProgress, 98)
    : phase === 'image'
      ? imageTotal > 0 ? Math.round((imageProgress / imageTotal) * 100) : 0
      : 40  // stt

  const [transitioning, setTransitioning] = useState(false)

  useEffect(() => {
    if (phase !== prevPhase) {
      setDisplayPct(100)
      const t = setTimeout(() => {
        setDisplayPct(0)
        setPrevPhase(phase)
      }, 400)
      return () => clearTimeout(t)
    } else {
      setDisplayPct(targetPct)
    }
  }, [phase, targetPct])

  const label = {
    stt: '🎙 음성을 텍스트로 변환하는 중...',
    blog: '✍️ 블로그 글을 작성하는 중...',
    image: `🎨 이미지 생성 중... (${imageProgress} / ${imageTotal}장)`,
  }[phase] || '처리 중...'

  // 새 텍스트가 올 때마다 스크롤 끝으로
  useEffect(() => {
    if (liveRef.current) {
      liveRef.current.scrollTop = liveRef.current.scrollHeight
    }
  }, [liveText])

  return (
    <div style={styles.progressWrap}>
      <div style={styles.progressLabel}>{label}</div>
      <div style={{ width: '100%' }}>
        <div style={styles.progressBarWrap}>
          <div style={{
            ...styles.progressBarFill(displayPct),
            transition: displayPct === 0 ? 'none' : 'width 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
          }} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px' }}>
          <span style={styles.progressSub}>
            {phase === 'image'
              ? `${imageProgress} / ${imageTotal}장 완료`
              : phase === 'blog'
                ? `${displayPct}% 작성됨`
                : 'STT 변환 중...'}
          </span>
          <span style={styles.progressSub}>{displayPct}%</span>
        </div>
      </div>
      {phase === 'blog' && liveText && (
        <div
          ref={liveRef}
          style={{
            width: '100%', fontSize: '0.8rem', color: 'var(--text-muted)',
            lineHeight: 1.7, fontFamily: 'var(--font-mono, monospace)',
            background: 'var(--bg-hover)', borderRadius: '6px', padding: '10px 12px',
            height: '90px', overflowY: 'auto',
            borderLeft: '3px solid var(--accent)',
            whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          }}
        >
          {liveText}
          <span style={{ opacity: 0.5, animation: 'blink 1s step-end infinite' }}>▌</span>
        </div>
      )}
    </div>
  )
}

export default function Home() {
  const [step, setStep] = useState(0)
  const [audioFile, setAudioFile] = useState(null)
  const [transcript, setTranscript] = useState('')
  const [options, setOptions] = useState({
    imageCount: 3, imageSource: 'dalle', tone: 'informative',
    contentLength: 'normal', useWebSearch: false,
  })
  const [progressPhase, setProgressPhase] = useState('blog')
  const [markdown, setMarkdown] = useState('')
  const [images, setImages] = useState([])
  const [hashtags, setHashtags] = useState({ naver: [], instagram: [] })
  const [error, setError] = useState('')
  const [reuseImages, setReuseImages] = useState(false)

  // SSE 실시간 상태
  const [liveText, setLiveText] = useState('')        // 타이핑 중인 텍스트
  const [blogChars, setBlogChars] = useState(0)       // 수신된 글자 수
  const [imageProgress, setImageProgress] = useState(0)
  const [imageTotal, setImageTotal] = useState(0)

  // 프로필 관련
  const [profiles, setProfiles] = useState([])
  const [selectedProfileId, setSelectedProfileId] = useState('')
  const [selectedGroupIds, setSelectedGroupIds] = useState([])
  const [selectedSigId, setSelectedSigId] = useState('')

  const { refreshCredits } = useCredits()
  const location = useLocation()

  useEffect(() => {
    getProfiles().then(({ profiles: p }) => setProfiles(p)).catch(() => {})
  }, [])

  // 소재 창고의 미사용 소재 (권한이 없으면 조용히 건너뜀)
  const [materials, setMaterials] = useState([])
  const [materialId, setMaterialId] = useState(null)

  const applyMaterial = (m) => {
    if (!m) { setMaterialId(null); return }
    setTranscript(materialToText(m))
    setMaterialId(m.id)
  }

  useEffect(() => {
    listMaterials({ status: 'unused' })
      .then(({ materials: list }) => {
        const writing = (list || []).filter((m) => m.kind === 'writing')
        setMaterials(writing)
        const wanted = new URLSearchParams(location.search).get('material')
        if (wanted) applyMaterial(writing.find((m) => m.id === wanted))
      })
      .catch(() => {})
  }, [location.search])

  useEffect(() => {
    const restore = location.state?.restore
    if (restore) {
      setMarkdown(restore.markdown || '')
      setImages(restore.images || [])
      setHashtags(restore.hashtags || { naver: [], instagram: [] })
      setStep(3)
      window.history.replaceState({}, '')
    }
  }, [location.state])

  // 예상 글자 수 (contentLength 기준, 프로그레스 계산용)
  const expectedChars = {
    short: 800, normal: 1800, long: 3200, very_long: 5500,
  }[options.contentLength] || 1800

  // blogProgress: 수신 글자 수 / 예상 글자 수 * 100
  const blogProgress = Math.min(Math.round((blogChars / expectedChars) * 100), 98)

  async function handleGenerate(prevMarkdown = '') {
    if (!audioFile && !transcript) return
    setError('')
    setStep(2)
    setProgressPhase('blog')
    setLiveText('')
    setBlogChars(0)
    setImageProgress(0)
    setImageTotal(options.imageCount || 0)

    try {
      let text = transcript

      if (audioFile && !transcript) {
        setProgressPhase('stt')
        const { transcript: t } = await transcribeAudio(audioFile)
        text = t
        setTranscript(t)
      }

      setProgressPhase('blog')
      const isCustomTone = !['informative', 'friendly', 'expert', 'storytelling'].includes(options.tone)
      const blogOptions = {
        ...options,
        customStyleId: isCustomTone ? options.tone : undefined,
        tone: isCustomTone ? 'informative' : options.tone,
        prevMarkdown: prevMarkdown || undefined,
        // reuseImages면 이미지 생성 안 함
        imageCount: reuseImages ? 0 : options.imageCount,
      }

      const { generationId, markdown: md, hashtags: tags, images: imgs } = await generateBlog(
        text,
        blogOptions,
        {
          onProgress: (data) => {
            if (data.phase === 'blog' && data.status === 'done') {
              setBlogChars(c => c) // 100% 처리는 done 이벤트
            }
            if (data.phase === 'image') {
              setProgressPhase('image')
              setImageProgress(data.current ?? 0)
              setImageTotal(data.total ?? options.imageCount)
            }
          },
          onBlogChunk: (chunk) => {
            setLiveText(prev => prev + chunk)
            setBlogChars(prev => prev + chunk.length)
          },
        },
      )

      setMarkdown(md)
      setHashtags(tags || { naver: [], instagram: [] })
      if (!reuseImages) setImages(imgs || [])

      const creditCost = 1 + options.imageCount + (options.useWebSearch ? 1 : 0)
      await deductCredits(creditCost, options.useWebSearch ? 'blog_generate+web_search' : 'blog_generate')
      refreshCredits()
      if (materialId) {
        updateMaterial(materialId, { status: 'used' }).catch(() => {})
        setMaterials((list) => list.filter((m) => m.id !== materialId))
        setMaterialId(null)
      }
      setStep(3)
    } catch (err) {
      setError(err.message || '오류가 발생했습니다.')
      setStep(1)
    }
  }

  // 탭 클릭 핸들러
  function handleStepClick(i) {
    if (step === 2) return // 생성 중엔 이동 불가
    if (i >= step && i !== 3) return // 아직 안 간 단계는 클릭 불가 (결과 제외)
    if (i === 3 && !markdown) return // 결과 없으면 결과 탭 불가
    setStep(i)
  }

  function reset() {
    setStep(0)
    setAudioFile(null)
    setTranscript('')
    setMarkdown('')
    setImages([])
    setHashtags({ naver: [], instagram: [] })
    setError('')
    setSelectedProfileId('')
    setSelectedGroupIds([])
    setSelectedSigId('')
  }

  const progressLabel = {
    stt: '🎙 음성을 텍스트로 변환하는 중...',
    blog: '✍️ 블로그 글을 작성하는 중...',
    image: '🎨 이미지를 생성하는 중...',
  }[progressPhase] || '처리 중...'

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <h1 style={styles.title}>
          Voice<span style={styles.titleAccent}>Blog</span>
        </h1>
        <p style={styles.subtitle}>음성을 녹음하거나 파일을 업로드하면 블로그 포스트를 자동으로 작성해드립니다</p>
      </header>

      {/* 스텝 인디케이터 — 클릭 가능 */}
      <div style={styles.stepper}>
        {STEPS.map((s, i) => {
          const clickable = step !== 2 && (i < step || (i === 3 && markdown))
          return (
            <div key={i}
              style={styles.stepItem(step === i, step > i, clickable)}
              onClick={() => handleStepClick(i)}
              title={clickable ? `${s}으로 돌아가기` : ''}
            >
              {s}
            </div>
          )
        })}
      </div>

      {error && <div style={styles.error}>⚠ {error}</div>}

      {/* Step 0: 음성 입력 */}
      {step === 0 && (
        <>
          <div style={styles.card}>
            <div style={styles.cardTitle}>음성 입력</div>
            <AudioInput onFileReady={(f) => { setAudioFile(f); setStep(1) }} />
          </div>
          <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem', margin: '8px 0' }}>또는</div>
          <div style={styles.card}>
            <div style={styles.cardTitle}>텍스트 직접 입력</div>
            {materials.length > 0 && (
              <div style={{ marginBottom: '10px' }}>
                <label htmlFor="home-material" style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', display: 'block', marginBottom: '6px' }}>
                  소재 창고의 미사용 소재 불러오기
                </label>
                <select
                  id="home-material"
                  value={materialId || ''}
                  onChange={(e) => applyMaterial(materials.find((m) => m.id === e.target.value))}
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px', fontSize: '0.88rem',
                    background: 'var(--bg-hover)', border: '1px solid var(--border)', color: 'var(--text-primary)',
                  }}
                >
                  <option value="">고르지 않음</option>
                  {materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}{m.ebe_refs?.length ? ` (에베 ${m.ebe_refs.length}편)` : ''}
                    </option>
                  ))}
                </select>
                {materialId && (
                  <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                    블로그 글을 다 만들면 이 소재는 사용함으로 바뀝니다.
                  </div>
                )}
              </div>
            )}
            <textarea
              placeholder="글감을 직접 입력하세요..."
              value={transcript}
              onChange={(e) => setTranscript(e.target.value)}
              style={{
                width: '100%', minHeight: '120px', background: 'var(--bg-hover)',
                border: '1px solid var(--border)', borderRadius: '8px', padding: '12px',
                color: 'var(--text-primary)', fontSize: '0.9rem', lineHeight: 1.7, resize: 'vertical',
                boxSizing: 'border-box',
              }}
            />
            {transcript.length > 10 && (
              <button style={{ ...styles.generateBtn, marginTop: '16px' }} onClick={() => setStep(1)}>
                다음 단계 →
              </button>
            )}
          </div>
        </>
      )}

      {/* Step 1: 옵션 설정 */}
      {step === 1 && (
        <>
          {transcript && (
            <div style={styles.card}>
              <div style={styles.cardTitle}>변환된 텍스트</div>
              <div style={styles.transcript}>{transcript}</div>
            </div>
          )}
          {audioFile && !transcript && (
            <div style={styles.card}>
              <div style={styles.cardTitle}>업로드된 파일</div>
              <div style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>🎵 {audioFile.name}</div>
            </div>
          )}

          {/* 이전 생성 글이 있으면 참고글 안내 */}
          {markdown && (
            <div style={{
              padding: '12px 16px', borderRadius: '8px', marginBottom: '16px',
              background: 'var(--accent-dim)', border: '1px solid var(--accent)',
              fontSize: '0.85rem', color: 'var(--text-secondary)',
            }}>
              ✦ 이전에 생성된 글을 참고해서 새 버전을 작성합니다. 옵션을 변경하고 재생성하세요.
            </div>
          )}

          {/* 이전 이미지 재사용 — OptionPanel 내부로 이동 */}

          <div style={styles.card}>
            <div style={styles.cardTitle}>생성 옵션</div>
            <OptionPanel
              options={options}
              onChange={setOptions}
              transcriptLength={transcript.length}
              prevImageCount={images.length}
              reuseImages={reuseImages}
              onReuseImagesChange={setReuseImages}
            />
          </div>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button style={{ ...styles.generateBtn, flex: '0 0 auto', width: 'auto', padding: '16px 24px', background: 'var(--bg-hover)', color: 'var(--text-secondary)' }}
              onClick={reset}>← 처음으로</button>
            <button style={styles.generateBtn} onClick={() => handleGenerate(markdown)}>
              🚀 {markdown ? '다시 생성' : '블로그 포스트 생성'}
            </button>
          </div>
        </>
      )}

      {/* Step 2: 생성 중 */}
      {step === 2 && (
        <div style={styles.card}>
          <ProgressBar
            phase={progressPhase}
            blogProgress={blogProgress}
            imageProgress={imageProgress}
            imageTotal={imageTotal}
            liveText={liveText}
          />
        </div>
      )}

      {/* Step 3: 결과 */}
      {step === 3 && (() => {
        const selectedProfile = profiles.find(p => p.id === selectedProfileId)
        const selectedGroups = selectedProfile?.hashtag_groups?.filter(g => selectedGroupIds.includes(g.id)) || []
        const selectedSig = selectedProfile?.blog_signatures?.find(s => s.id === selectedSigId) || null

        const mergedHashtags = {
          naver: [...hashtags.naver, ...selectedGroups.flatMap(g => g.naver_tags || [])],
          instagram: [...hashtags.instagram, ...selectedGroups.flatMap(g => g.instagram_tags || [])],
        }

        return (
          <>
            {/* 결과 화면 액션 버튼 */}
            <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
              <button style={{ ...styles.generateBtn, flex: 1, marginTop: 0, background: 'var(--bg-hover)', color: 'var(--text-secondary)', fontSize: '0.88rem', padding: '12px' }}
                onClick={() => setStep(1)}>
                ⚙ 옵션 재설정
              </button>
              <button style={{ ...styles.generateBtn, flex: 1, marginTop: 0, fontSize: '0.88rem', padding: '12px' }}
                onClick={reset}>
                + 새 포스트 만들기
              </button>
            </div>

            <div style={styles.card}>
              <BlogPreview
                markdown={markdown}
                images={images}
                hashtags={mergedHashtags}
                signature={selectedSig}
              />

              {/* 프로필 선택 — 해시태그 섹션 아래 */}
              {profiles.length > 0 && (
                <div style={{ marginTop: '24px', borderTop: '1px solid var(--border)', paddingTop: '20px' }}>
                  <div style={{ fontSize: '0.88rem', fontWeight: 600, color: 'var(--text-secondary)', marginBottom: '12px' }}>
                    📋 프로필에서 해시태그 / 서명 추가
                  </div>

                  {/* 프로필 카드 목록 */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {profiles.map(p => (
                      <div key={p.id}>
                        {/* 프로필 클릭 토글 */}
                        <div
                          onClick={() => setSelectedProfileId(prev => prev === p.id ? '' : p.id)}
                          style={{
                            padding: '10px 14px', borderRadius: '8px', cursor: 'pointer',
                            background: selectedProfileId === p.id ? 'var(--accent-dim)' : 'var(--bg-hover)',
                            border: `1px solid ${selectedProfileId === p.id ? 'var(--accent)' : 'var(--border)'}`,
                            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                            fontSize: '0.88rem', fontWeight: 500, color: 'var(--text-primary)',
                          }}
                        >
                          <span>{p.name}</span>
                          <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>
                            {selectedProfileId === p.id ? '▲' : '▼'}
                          </span>
                        </div>

                        {/* 펼쳐지면 해시태그 그룹 + 서명 */}
                        {selectedProfileId === p.id && (
                          <div style={{ paddingLeft: '12px', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {/* 해시태그 그룹 */}
                            {p.hashtag_groups?.map(g => (
                              <label key={g.id} style={{
                                display: 'flex', alignItems: 'center', gap: '10px',
                                padding: '8px 12px', borderRadius: '8px', cursor: 'pointer',
                                background: selectedGroupIds.includes(g.id) ? 'var(--accent-dim)' : 'var(--bg-card)',
                                border: `1px solid ${selectedGroupIds.includes(g.id) ? 'var(--accent)' : 'var(--border)'}`,
                                fontSize: '0.85rem',
                              }}>
                                <input type='checkbox' checked={selectedGroupIds.includes(g.id)}
                                  onChange={e => setSelectedGroupIds(prev =>
                                    e.target.checked ? [...prev, g.id] : prev.filter(id => id !== g.id)
                                  )} />
                                <div>
                                  <div style={{ fontWeight: 500 }}>🏷 {g.name}</div>
                                  <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                                    네이버 {g.naver_tags?.length || 0}개 · 인스타 {g.instagram_tags?.length || 0}개
                                  </div>
                                </div>
                              </label>
                            ))}

                            {/* 블로그 서명 */}
                            {p.blog_signatures?.map(sig => (
                              <label key={sig.id} style={{
                                display: 'flex', alignItems: 'center', gap: '10px',
                                padding: '8px 12px', borderRadius: '8px', cursor: 'pointer',
                                background: selectedSigId === sig.id ? 'var(--accent-dim)' : 'var(--bg-card)',
                                border: `1px solid ${selectedSigId === sig.id ? 'var(--accent)' : 'var(--border)'}`,
                                fontSize: '0.85rem',
                              }}>
                                <input type='radio' name='signature'
                                  checked={selectedSigId === sig.id}
                                  onChange={() => setSelectedSigId(prev => prev === sig.id ? '' : sig.id)} />
                                <span style={{ fontWeight: 500 }}>✍ {sig.name}</span>
                              </label>
                            ))}

                            {(!p.hashtag_groups?.length && !p.blog_signatures?.length) && (
                              <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', padding: '8px 12px' }}>
                                해시태그 그룹 또는 서명을 설정 페이지에서 추가해주세요
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )
      })()}
    </div>
  )
}
