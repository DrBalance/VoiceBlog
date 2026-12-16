// services/githubPublisher.js
// ─────────────────────────────────────────────────────────────
// 공통 GitHub 발행 모듈
// sugarzero 글쓰기 탭과 (4단계) 홈페이지 Q&A 탭이 함께 쓴다.
// 대상 저장소와 글 종류만 바꿔 넘기면 마크다운 파일 하나를 커밋한다.
//
// 토큰은 서버 환경 변수에만 둔다. 브라우저로 내려보내지 않는다.
//   GITHUB_PUBLISH_TOKEN            : 기본 토큰 (대상 저장소만 쓸 수 있는 fine-grained 토큰)
//   GITHUB_PUBLISH_TOKEN_SUGARZERO  : sugarzero 전용 토큰 (있으면 우선)
//   GITHUB_PUBLISH_TOKEN_MORNINGNARA: 아침나라 전용 토큰 (있으면 우선)
// ─────────────────────────────────────────────────────────────

const fetchImpl = global.fetch || require('node-fetch');

const GITHUB_API = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, '');

const TARGETS = {
  sugarzero: {
    label: 'sugarzero.co.kr',
    repo: process.env.SUGARZERO_REPO || 'DrBalance/sugarzero',
    branch: process.env.SUGARZERO_BRANCH || 'main',
    tokenEnv: 'GITHUB_PUBLISH_TOKEN_SUGARZERO',
    siteUrl: (process.env.SUGARZERO_SITE_URL || 'https://sugarzero.co.kr').replace(/\/$/, ''),
    categoriesPath: 'src/data/categories.json',
    kinds: {
      // 이미지는 글 폴더 안 images/<주소>/ 에 둔다. 마크다운에서는 ./images/<주소>/<파일> 로 연결
      post: { dir: 'src/content/posts', urlPath: '/posts/', titleKey: 'title', imageDir: 'images' },
    },
    enabled: true,
  },
  // 4단계에서 켠다 (Q&A 글 묶음이 아침나라 저장소에 생긴 뒤)
  morningnara: {
    label: 'morningnara.com',
    repo: process.env.MORNINGNARA_REPO || 'DrBalance/clinic',
    branch: process.env.MORNINGNARA_BRANCH || 'main',
    tokenEnv: 'GITHUB_PUBLISH_TOKEN_MORNINGNARA',
    siteUrl: (process.env.MORNINGNARA_SITE_URL || 'https://morningnara.com').replace(/\/$/, ''),
    categoriesPath: null,
    kinds: {
      qna: { dir: 'src/content/qna', urlPath: '/qna/', titleKey: 'question' },
    },
    enabled: process.env.MORNINGNARA_PUBLISH_ENABLED === 'true',
  },
};

// 머리말 키 순서 (파일을 사람이 열어 봐도 읽기 쉽게)
const FRONTMATTER_ORDER = [
  'title', 'question', 'description', 'date', 'updated', 'category', 'tags',
  'sources', 'related', 'series', 'order', 'product_link', 'image', 'draft',
];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

class PublishError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// ── 대상·토큰 ────────────────────────────────────────────

function getTarget(targetKey, kindKey) {
  const target = TARGETS[targetKey];
  if (!target) throw new PublishError(`알 수 없는 발행 대상입니다: ${targetKey}`, 404);
  if (!target.enabled) throw new PublishError(`${target.label} 발행은 아직 켜져 있지 않습니다.`, 400);
  let kind = null;
  if (kindKey) {
    kind = target.kinds[kindKey];
    if (!kind) throw new PublishError(`${target.label}에는 '${kindKey}' 글 종류가 없습니다.`, 400);
  }
  return { target, kind };
}

function getToken(target, override) {
  const token = override || process.env[target.tokenEnv] || process.env.GITHUB_PUBLISH_TOKEN;
  if (!token) {
    throw new PublishError(
      `GitHub 토큰이 없습니다. 서버 환경 변수 ${target.tokenEnv} 또는 GITHUB_PUBLISH_TOKEN을 설정해 주세요.`,
      500,
    );
  }
  return token;
}

// ── GitHub REST 호출 ─────────────────────────────────────

async function gh(token, method, path, body) {
  const res = await fetchImpl(`${GITHUB_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'VoiceBlog-Publisher',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 404) return null;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = { message: text }; }
  if (!res.ok) {
    const msg = data?.message || `HTTP ${res.status}`;
    throw new PublishError(`GitHub 오류: ${msg}`, res.status === 409 || res.status === 422 ? 409 : 502);
  }
  return data;
}

function encodePath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

async function getFile(target, token, path) {
  const data = await gh(
    token, 'GET',
    `/repos/${target.repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(target.branch)}`,
  );
  if (!data || Array.isArray(data)) return null;
  return { sha: data.sha, content: Buffer.from(data.content || '', 'base64').toString('utf8') };
}

async function putFile(target, token, path, contentBuffer, message, sha) {
  return gh(token, 'PUT', `/repos/${target.repo}/contents/${encodePath(path)}`, {
    message,
    content: contentBuffer.toString('base64'),
    branch: target.branch,
    ...(sha ? { sha } : {}),
  });
}

// ── 머리말 ───────────────────────────────────────────────
// 값은 JSON 표기로 쓴다. JSON 문자열·배열·숫자·불리언은 그대로 올바른 YAML이다.

function serializeFrontmatter(fm) {
  const keys = [
    ...FRONTMATTER_ORDER.filter((k) => k in fm),
    ...Object.keys(fm).filter((k) => !FRONTMATTER_ORDER.includes(k)).sort(),
  ];
  const lines = [];
  for (const key of keys) {
    const value = fm[key];
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    lines.push(`${key}: ${JSON.stringify(value)}`);
  }
  return `---\n${lines.join('\n')}\n---\n`;
}

function parseScalar(raw) {
  const v = raw.trim();
  if (v === '') return '';
  try { return JSON.parse(v); } catch (_) { /* 손으로 고친 파일 */ }
  if (v === 'true' || v === 'false') return v === 'true';
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith('[') && v.endsWith(']')) {
    return v.slice(1, -1).split(',').map((s) => parseScalar(s)).filter((s) => s !== '');
  }
  if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) {
    return v.slice(1, -1);
  }
  return v;
}

function parseMarkdown(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { frontmatter: {}, body: text };
  const frontmatter = {};
  let listKey = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) {
      frontmatter[listKey].push(parseScalar(item[1]));
      continue;
    }
    const kv = line.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (!kv) continue;
    if (kv[2].trim() === '') {
      frontmatter[kv[1]] = [];
      listKey = kv[1];
    } else {
      frontmatter[kv[1]] = parseScalar(kv[2]);
      listKey = null;
    }
  }
  return { frontmatter, body: m[2].replace(/^\n/, '') };
}

// ── 날짜 (한국 시간) ─────────────────────────────────────

function todayKST() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

// ── 공개 함수 ────────────────────────────────────────────

function listTargets() {
  return Object.entries(TARGETS).map(([key, t]) => ({
    key, label: t.label, repo: t.repo, branch: t.branch, siteUrl: t.siteUrl,
    kinds: Object.keys(t.kinds), enabled: t.enabled,
  }));
}

async function getConfig(targetKey, opts = {}) {
  const { target } = getTarget(targetKey);
  const token = getToken(target, opts.token);
  let categories = [];
  if (target.categoriesPath) {
    const file = await getFile(target, token, target.categoriesPath);
    if (file) {
      try { categories = JSON.parse(file.content); } catch (_) { categories = []; }
    }
  }
  return {
    target: targetKey, label: target.label, repo: target.repo, branch: target.branch,
    siteUrl: target.siteUrl, kinds: Object.keys(target.kinds), categories,
  };
}

async function listPosts(targetKey, kindKey, opts = {}) {
  const { target, kind } = getTarget(targetKey, kindKey);
  const token = getToken(target, opts.token);
  const dir = await gh(
    token, 'GET',
    `/repos/${target.repo}/contents/${encodePath(kind.dir)}?ref=${encodeURIComponent(target.branch)}`,
  );
  if (!dir || !Array.isArray(dir)) return [];
  const files = dir.filter((f) => f.type === 'file' && /\.mdx?$/.test(f.name));

  // 머리말을 읽기 위해 파일을 4개씩 나눠 불러온다
  const posts = [];
  for (let i = 0; i < files.length; i += 4) {
    const batch = await Promise.all(files.slice(i, i + 4).map(async (f) => {
      const file = await getFile(target, token, f.path);
      const { frontmatter } = parseMarkdown(file?.content || '');
      const slug = f.name.replace(/\.mdx?$/, '');
      return {
        slug,
        path: f.path,
        title: frontmatter[kind.titleKey] || slug,
        date: frontmatter.date || null,
        updated: frontmatter.updated || null,
        category: frontmatter.category || null,
        draft: frontmatter.draft === true,
        url: `${target.siteUrl}${kind.urlPath}${slug}/`,
      };
    }));
    posts.push(...batch);
  }
  posts.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  return posts;
}

async function getPost(targetKey, kindKey, slug, opts = {}) {
  const { target, kind } = getTarget(targetKey, kindKey);
  if (!SLUG_RE.test(slug)) throw new PublishError('주소 형식이 올바르지 않습니다.', 400);
  const token = getToken(target, opts.token);
  const path = `${kind.dir}/${slug}.md`;
  const file = await getFile(target, token, path);
  if (!file) throw new PublishError('글을 찾을 수 없습니다.', 404);
  const { frontmatter, body } = parseMarkdown(file.content);
  return { slug, path, sha: file.sha, frontmatter, body, url: `${target.siteUrl}${kind.urlPath}${slug}/` };
}

/**
 * 글 하나를 커밋한다.
 * @param {object} input
 *   slug        영문 주소. 한 번 정하면 바꾸지 않는다.
 *   isNew       true면 새 글 (같은 주소가 있으면 거절), false면 기존 글 수정
 *   frontmatter 머리말 값 (title/question, category, tags, sources, draft ...)
 *   body        마크다운 본문
 */
async function publishPost(targetKey, kindKey, input, opts = {}) {
  const { target, kind } = getTarget(targetKey, kindKey);
  const token = getToken(target, opts.token);
  const { slug, isNew = true, body = '' } = input;
  const fm = { ...(input.frontmatter || {}) };

  if (!slug || !SLUG_RE.test(slug) || slug.length > 80) {
    throw new PublishError('주소는 영문 소문자, 숫자, 하이픈(-)만 쓸 수 있습니다. (80자 이내)', 400);
  }
  const titleValue = String(fm[kind.titleKey] || '').trim();
  if (!titleValue) throw new PublishError(kind.titleKey === 'question' ? '질문을 입력해 주세요.' : '제목을 입력해 주세요.', 400);
  if (!String(body).trim()) throw new PublishError('본문을 입력해 주세요.', 400);
  fm[kind.titleKey] = titleValue;

  const path = `${kind.dir}/${slug}.md`;
  const existing = await getFile(target, token, path);

  if (isNew && existing) {
    throw new PublishError(`같은 주소(${slug})의 글이 이미 있습니다. 다른 주소를 써 주세요.`, 409);
  }
  if (!isNew && !existing) {
    throw new PublishError('수정할 글을 찾을 수 없습니다.', 404);
  }

  // 날짜: 처음 발행일은 유지하고, 수정일은 오늘로
  const prev = existing ? parseMarkdown(existing.content).frontmatter : {};
  fm.date = fm.date || prev.date || todayKST();
  fm.updated = fm.updated || todayKST();
  fm.draft = fm.draft === true;
  if (Array.isArray(fm.tags)) fm.tags = fm.tags.map((t) => String(t).trim()).filter(Boolean);
  if (Array.isArray(fm.sources)) {
    fm.sources = fm.sources.filter((s) => s && (typeof s === 'string' ? s.trim() : s.title));
  }

  const markdown = `${serializeFrontmatter(fm)}\n${String(body).replace(/\r\n/g, '\n').trim()}\n`;

  if (existing && existing.content === markdown) {
    return { unchanged: true, slug, path, url: `${target.siteUrl}${kind.urlPath}${slug}/` };
  }

  const verb = isNew ? '글 발행' : (fm.draft && !prev.draft ? '글 비공개' : '글 수정');
  const result = await putFile(
    target, token, path, Buffer.from(markdown, 'utf8'),
    `${verb}: ${titleValue}`, existing?.sha,
  );

  return {
    unchanged: false,
    slug,
    path,
    commitSha: result.commit.sha,
    commitUrl: result.commit.html_url,
    fileSha: result.content.sha,
    url: `${target.siteUrl}${kind.urlPath}${slug}/`,
    draft: fm.draft,
  };
}

/**
 * 이미지 하나를 글 옆 이미지 폴더에 커밋한다 (이미 webp로 줄인 것).
 * 반환하는 ref는 마크다운 머리말 image나 본문 ![](...)에 그대로 쓴다.
 */
async function uploadImage(targetKey, kindKey, { slug, buffer, ext = 'webp' }, opts = {}) {
  const { target, kind } = getTarget(targetKey, kindKey);
  if (!kind.imageDir) throw new PublishError('이 글 종류는 이미지를 받지 않습니다.', 400);
  if (!slug || !SLUG_RE.test(slug)) throw new PublishError('이미지를 올리기 전에 영문 주소를 먼저 정해 주세요.', 400);
  const token = getToken(target, opts.token);
  const name = `${Date.now().toString(36)}.${ext}`;
  const rel = `${kind.imageDir}/${slug}/${name}`;
  const path = `${kind.dir}/${rel}`;
  const result = await putFile(target, token, path, buffer, `이미지 추가: ${slug}/${name}`);
  return { ref: `./${rel}`, path, commitSha: result.commit.sha };
}

// 커밋 뒤 GitHub Actions 배포 상태
async function getDeployStatus(targetKey, commitSha, opts = {}) {
  const { target } = getTarget(targetKey);
  if (!/^[0-9a-f]{7,40}$/i.test(commitSha)) throw new PublishError('커밋 값이 올바르지 않습니다.', 400);
  const token = getToken(target, opts.token);
  const data = await gh(
    token, 'GET',
    `/repos/${target.repo}/actions/runs?head_sha=${commitSha}&per_page=5`,
  );
  const run = data?.workflow_runs?.[0];
  if (!run) return { status: 'waiting', conclusion: null, runUrl: null };
  return { status: run.status, conclusion: run.conclusion, runUrl: run.html_url };
}

module.exports = {
  TARGETS,
  PublishError,
  listTargets,
  getConfig,
  listPosts,
  getPost,
  publishPost,
  uploadImage,
  getDeployStatus,
  // 테스트용
  serializeFrontmatter,
  parseMarkdown,
  SLUG_RE,
};
