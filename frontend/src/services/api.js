import { supabase } from './supabase'

const API_URL = import.meta.env.VITE_API_URL

async function getAuthHeader() {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) throw new Error('로그인이 필요합니다.')
  return { Authorization: `Bearer ${session.access_token}` }
}

// ── 크레딧 부족 전용 에러 클래스 ──────────────────────────
export class InsufficientCreditsError extends Error {
  constructor(balance, required) {
    super(`크레딧이 부족합니다. (필요: ${required}, 잔여: ${balance})`)
    this.name = 'InsufficientCreditsError'
    this.balance = balance
    this.required = required
  }
}

// ── 에러 파싱 헬퍼 ────────────────────────────────────────
async function handleError(res) {
  const body = await res.json().catch(() => ({ error: '알 수 없는 오류' }))
  if (res.status === 402) throw new InsufficientCreditsError(body.balance, body.required)
  throw new Error(body.error || `HTTP ${res.status}`)
}

// 음성 파일 → 텍스트
export async function transcribeAudio(file) {
  const headers = await getAuthHeader()
  const formData = new FormData()
  formData.append('audio', file)
  const res = await fetch(`${API_URL}/api/transcribe`, { method: 'POST', headers, body: formData })
  if (!res.ok) await handleError(res)
  return res.json()
}

// 텍스트 → 블로그 생성 (SSE 스트리밍)
export async function generateBlog(transcript, options, { onProgress, onBlogChunk } = {}) {
  const headers = await getAuthHeader()

  const res = await fetch(`${API_URL}/api/generate/blog`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript, ...options }),
  })

  if (!res.ok) await handleError(res)

  // SSE 스트림 파싱
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result = null

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })

    // '\n\n'으로 이벤트 단위 분리
    const parts = buffer.split('\n\n')
    buffer = parts.pop()

    for (const part of parts) {
      const lines = part.split('\n')
      let eventName = 'message'
      let dataStr = ''

      for (const line of lines) {
        if (line.startsWith('event: ')) eventName = line.slice(7).trim()
        else if (line.startsWith('data: ')) dataStr += line.slice(6)
      }

      if (!dataStr) continue
      let data
      try { data = JSON.parse(dataStr) } catch { continue }

      if (eventName === 'progress' && onProgress) onProgress(data)
      else if (eventName === 'blog_chunk' && onBlogChunk) onBlogChunk(data.text)
      else if (eventName === 'sse_done') result = data
      else if (eventName === 'error') throw new Error(data.error || '서버 오류')
    }
  }

  if (!result) throw new Error('응답이 완료되지 않았습니다.')
  return result
}

// 생성 이력 조회
export async function getGenerations() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/generations`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// 이력 상세 조회
export async function getGeneration(id) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/generations/${id}`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 커스텀 스타일 ────────────────────────────────────

export async function getStyles() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/generate/styles`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function analyzeStyle(exampleText) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/generate/style`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ exampleText }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function deleteStyle(id) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/generate/style/${id}`, { method: 'DELETE', headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 프로필 ───────────────────────────────────────────

export async function getProfiles() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function createProfile(name) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function updateProfile(id, name) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/${id}`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function deleteProfile(id) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/${id}`, { method: 'DELETE', headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 해시태그 그룹 ────────────────────────────────────

export async function createHashtagGroup(profileId, { name, naverTags, instagramTags }) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/${profileId}/hashtag-groups`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, naverTags, instagramTags }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function updateHashtagGroup(groupId, { name, naverTags, instagramTags }) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/hashtag-groups/${groupId}`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, naverTags, instagramTags }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function deleteHashtagGroup(groupId) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/hashtag-groups/${groupId}`, { method: 'DELETE', headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 블로그 서명 ──────────────────────────────────────

export async function createSignature(profileId, { name, htmlContent }) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/${profileId}/signatures`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, htmlContent }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function updateSignature(sigId, { name, htmlContent }) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/signatures/${sigId}`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, htmlContent }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function deleteSignature(sigId) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/profiles/signatures/${sigId}`, { method: 'DELETE', headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 카드뉴스 이미지 생성 (ImageGen) ─────────────────

export async function generateCardImage({ prompt, count, size, quality, scene, korText, refImageFile, whiteBg }) {
  const headers = await getAuthHeader()
  const formData = new FormData()
  formData.append('prompt', prompt)
  formData.append('count', count)
  formData.append('size', size)
  formData.append('quality', quality)
  if (scene)        formData.append('scene', scene)
  if (korText)      formData.append('korText', korText)
  if (refImageFile) formData.append('refImage', refImageFile)
  formData.append('whiteBg', whiteBg ? 'true' : 'false')
  const res = await fetch(`${API_URL}/api/imagegen/generate`, { method: 'POST', headers, body: formData })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function getStyleImage() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/imagegen/style-image`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function uploadStyleImage(file) {
  const headers = await getAuthHeader()
  const formData = new FormData()
  formData.append('styleImage', file)
  const res = await fetch(`${API_URL}/api/imagegen/style-image`, { method: 'POST', headers, body: formData })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function generateCardHashtags(scene, korText) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/imagegen/hashtags`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ scene, korText }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function getImageGenHistory() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/imagegen/history`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function deleteImageGenHistory(id) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/imagegen/history/${id}`, { method: 'DELETE', headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// 전체 이미지 라이브러리
export async function getAllImages() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/generations/images/all`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 플랜 + 크레딧 통합 조회 ─────────────────────────

export async function getMyPlan() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/credits/plan`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 크레딧 ───────────────────────────────────────────

export async function getCredits() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/credits`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 관리자 ───────────────────────────────────────────

export async function adminGetUsers() {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/admin/users`, { headers })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function adminGrantCredits(userId, amount) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/admin/grant-credits`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId, amount }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function adminUpdateUser(userId, values) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/admin/users/${userId}`, {
    method: 'PATCH',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export async function deductCredits(amount, reason) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/credits/deduct`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount, reason }),
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 사이트 발행 (sugarzero, 이후 아침나라 Q&A) ──────────────

async function publishFetch(path, options = {}) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/publish${path}`, {
    ...options,
    headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export function getPublishConfig(target) {
  return publishFetch(`/${target}/config`)
}

export function listPublishedPosts(target, kind) {
  return publishFetch(`/${target}/${kind}`)
}

export function getPublishedPost(target, kind, slug) {
  return publishFetch(`/${target}/${kind}/${encodeURIComponent(slug)}`)
}

export function publishPost(target, kind, payload) {
  return publishFetch(`/${target}/${kind}`, { method: 'POST', body: JSON.stringify(payload) })
}

export function getDeployStatus(target, sha) {
  return publishFetch(`/${target}/status/${sha}`)
}

export function suggestSlugAndTags(title, body) {
  return publishFetch('/suggest', { method: 'POST', body: JSON.stringify({ title, body }) })
}

// 이미지 올리기: 원본은 Supabase, 사이트용 webp는 저장소에 커밋. 돌려받은 ref를 머리말·본문에 쓴다.
export async function uploadPublishImage(target, kind, slug, file) {
  const headers = await getAuthHeader()
  const formData = new FormData()
  formData.append('slug', slug)
  formData.append('image', file)
  const res = await fetch(`${API_URL}/api/publish/${target}/${kind}/image`, { method: 'POST', headers, body: formData })
  if (!res.ok) await handleError(res)
  return res.json()
}

// ─── 소재 창고 (1단계) ───────────────────────────────────────

async function materialsFetch(path, options = {}) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/materials${path}`, {
    ...options,
    headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: '알 수 없는 오류' }))
    throw new Error(body.error || `HTTP ${res.status}`)
  }
  return res.json()
}

export function listMaterials({ status, kind } = {}) {
  const q = new URLSearchParams()
  if (status) q.set('status', status)
  if (kind) q.set('kind', kind)
  const qs = q.toString()
  return materialsFetch(qs ? `?${qs}` : '')
}

export function createMaterial(payload) {
  return materialsFetch('', { method: 'POST', body: JSON.stringify(payload) })
}

export function updateMaterial(id, patch) {
  return materialsFetch(`/${id}`, { method: 'PATCH', body: JSON.stringify(patch) })
}

export function deleteMaterial(id) {
  return materialsFetch(`/${id}`, { method: 'DELETE' })
}

export function getAiUsage() {
  return materialsFetch('/usage')
}

export function recommendMaterials(topic, kind) {
  return materialsFetch('/recommend', { method: 'POST', body: JSON.stringify({ topic, kind }) })
}

export function searchEbePosts(q, page = 1) {
  const qs = new URLSearchParams({ q: q || '', page: String(page) })
  return materialsFetch(`/ebe/posts?${qs.toString()}`)
}

export function saveEbeBundle({ title, topic, note, postIds }) {
  return materialsFetch('/ebe-bundle', { method: 'POST', body: JSON.stringify({ title, topic, note, postIds }) })
}

export function makeCardImage(id) {
  return materialsFetch(`/${id}/card-image`, { method: 'POST' })
}

// 소재를 글감 텍스트로 (새 포스트 화면에서 불러올 때)
export function materialToText(m) {
  const parts = [`[소재] ${m.title}`]
  if (m.topic) parts.push(`[주제] ${m.topic}`)
  if (m.note) parts.push(`[메모] ${m.note}`)
  if (m.scene) parts.push(`[장면] ${m.scene}`)
  ;(m.ebe_refs || []).forEach((r, i) => {
    parts.push(`\n[에베 코지 블로그 ${i + 1}] ${r.title_ko || r.title_ja || ''} (${r.published_at || ''})\n${r.excerpt_ko || ''}`)
  })
  return parts.join('\n')
}

// ─── 작업실: 한 편 글 (2단계) ────────────────────────────────

async function piecesFetch(path, options = {}) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/pieces${path}`, {
    ...options,
    headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: '알 수 없는 오류' }))
    throw new Error(body.error || `HTTP ${res.status}`)
  }
  return res.json()
}

export function listPieces() { return piecesFetch('') }
export function createPiece({ materialId, title } = {}) {
  return piecesFetch('', { method: 'POST', body: JSON.stringify({ materialId, title }) })
}
export function getPiece(id) { return piecesFetch(`/${id}`) }
export function updatePiece(id, patch) { return piecesFetch(`/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }) }
export function deletePiece(id) { return piecesFetch(`/${id}`, { method: 'DELETE' }) }
export function generatePieceDraft(id) { return piecesFetch(`/${id}/draft`, { method: 'POST' }) }
export function generatePieceBlog(id) { return piecesFetch(`/${id}/blog`, { method: 'POST' }) }
export function generatePieceThread(id, direction) {
  return piecesFetch(`/${id}/thread`, { method: 'POST', body: JSON.stringify({ direction }) })
}
// 쇼츠 대본은 서버가 뒤에서 만든다: 시작만 하고, 진행은 getPieceShortStatus로 묻는다
export function generatePieceShort(id, { fresh = false } = {}) {
  return piecesFetch(`/${id}/short`, { method: 'POST', body: JSON.stringify({ fresh }) })
}
export function getPieceShortStatus(id) { return piecesFetch(`/${id}/short/status`) }
// 그림 콘티(스토리보드): 장면 순서대로 그림·말·카드. 그림은 한 장씩 만들고, 다 되면 Claude가 위치를 맞춘다
export function getShortStoryboard(id) { return piecesFetch(`/${id}/short/storyboard`) }
export function makeStoryboardAsset(id, file) { return piecesFetch(`/${id}/short/storyboard/asset`, { method: 'POST', body: JSON.stringify({ file }) }) }
export function placeStoryboard(id) { return piecesFetch(`/${id}/short/storyboard/place`, { method: 'POST' }) }

// ── 3단계 맥 렌더 연결 ──────────────────────────────────────
async function renderFetch(path, options = {}) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/render-jobs${path}`, {
    ...options,
    headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

export const listRenderJobs = (pieceId) => renderFetch(`?pieceId=${encodeURIComponent(pieceId)}`)
export const sendToRender = (pieceId) => renderFetch('', { method: 'POST', body: JSON.stringify({ pieceId }) })
export const cancelRenderJob = (id) => renderFetch(`/${id}/cancel`, { method: 'POST' })
export const retryRenderJob = (id) => renderFetch(`/${id}/retry`, { method: 'POST' })
export const listRenderWorkers = () => renderFetch('/workers')
export const listRenderAssets = (jobId) => renderFetch(`/${jobId}/assets`)
export const forgetRenderAsset = (cacheKey) => renderFetch('/assets/forget', { method: 'POST', body: JSON.stringify({ cacheKey }) })

// ── 글 점검 (AI 티 거르기 · 첫 줄 점수 · 잘 된 글 고르기) ──────
async function styleFetch(path, options = {}) {
  const headers = await getAuthHeader()
  const res = await fetch(`${API_URL}/api/style${path}`, {
    ...options,
    headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
  })
  if (!res.ok) await handleError(res)
  return res.json()
}

const postStyle = (path, body) => styleFetch(path, { method: 'POST', body: JSON.stringify(body) })
export const checkStyle = (text, kind) => postStyle('/check', { text, kind })
export const rewriteStyle = (text, kind) => postStyle('/rewrite', { text, kind })
export const scoreHooks = (hooks) => postStyle('/hooks/score', { hooks })
export const generateHooks = (text, kind) => postStyle('/hooks/generate', { text, kind })
export const rankOutliers = (table) => postStyle('/outliers', { table })
export const listHookFormulas = () => styleFetch('/formulas')
