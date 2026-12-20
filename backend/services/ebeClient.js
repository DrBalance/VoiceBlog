// services/ebeClient.js
// 에베 블로그 DB 백엔드(ebe-blog-db, Railway)를 서버에서 대신 부른다.
// 주소는 EBE_API_URL 환경 변수. 브라우저는 이 서버만 부른다.
const fetch = require('node-fetch');

function baseUrl() {
  const url = (process.env.EBE_API_URL || '').trim().replace(/\/$/, '');
  if (!url) {
    const err = new Error('에베 블로그 DB 주소(EBE_API_URL)가 설정되지 않았습니다.');
    err.status = 503;
    throw err;
  }
  return url;
}

async function getJson(path) {
  const res = await fetch(`${baseUrl()}${path}`, { timeout: 20000 });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error || `에베 블로그 DB 오류 (${res.status})`);
    err.status = res.status === 404 ? 404 : 502;
    throw err;
  }
  return body;
}

async function searchPosts({ q = '', page = 1, limit = 20 } = {}) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (q) params.set('q', q);
  return getJson(`/posts?${params.toString()}`);
}

async function getPost(id) {
  return getJson(`/posts/${encodeURIComponent(id)}`);
}

module.exports = { searchPosts, getPost };
