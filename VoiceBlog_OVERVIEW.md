# VoiceBlog 프로젝트 개요

## 서비스 개요
음성 파일 또는 텍스트를 입력하면 Claude AI가 네이버 블로그 포스트를 자동 작성해주는 SaaS.
이미지 생성(gpt-image-1), 해시태그 자동 생성, 네이버/티스토리 붙여넣기 최적화 포함.

## 기술 스택
| 구분 | 기술 |
|------|------|
| 프론트엔드 | React + Vite (Railway 배포) |
| 백엔드 | Node.js + Express (Railway 배포) |
| 인증/DB | Supabase (Auth + PostgreSQL + Storage) |
| AI | Anthropic Claude API (글 생성, 스타일 분석, 해시태그) |
| 이미지 생성 | OpenAI gpt-image-1 |
| 스톡 이미지 | Unsplash API |
| STT | OpenAI Whisper |

---

## 프로젝트 구조

```
VoiceBlog/
├── backend/                        # Node.js Express 서버
│   ├── index.js                    # 서버 진입점, 라우터 등록
│   ├── Procfile                    # Railway 실행 설정
│   ├── .env.example                # 환경변수 샘플
│   ├── schema.sql                  # Supabase DB 스키마
│   ├── middleware/
│   │   └── auth.js                 # Supabase JWT 인증 미들웨어
│   ├── routes/
│   │   ├── transcribe.js           # POST /api/transcribe — 음성→텍스트 (Whisper)
│   │   ├── generate.js             # POST /api/generate/blog — 블로그 생성
│   │   │                           # POST /api/generate/style — 커스텀 스타일 분석
│   │   │                           # GET  /api/generate/styles — 스타일 목록
│   │   │                           # DELETE /api/generate/style/:id
│   │   ├── images.js               # POST /api/generate/images — 이미지 생성
│   │   ├── generations.js          # GET /api/generations — 이력 목록
│   │   │                           # GET /api/generations/:id — 이력 상세
│   │   │                           # GET /api/generations/images/all — 이미지 라이브러리
│   │   └── profiles.js             # CRUD /api/profiles — 프로필 관리
│   │                               # CRUD /api/profiles/:id/hashtag-groups
│   │                               # CRUD /api/profiles/:id/signatures
│   └── services/
│       ├── claude.js               # Claude API 호출
│       │                           #   generateBlogPost() — 블로그 생성
│       │                           #   generateHashtags() — 해시태그 생성
│       │                           #   analyzeStyle() — 스타일 분석
│       ├── dalle.js                # OpenAI gpt-image-1 이미지 생성
│       ├── whisper.js              # OpenAI Whisper STT
│       └── unsplash.js             # Unsplash 스톡 이미지 검색
│
└── frontend/                       # React + Vite
    ├── index.html
    ├── vite.config.js
    ├── Dockerfile                  # Railway 프론트 배포용
    ├── .env.example
    └── src/
        ├── main.jsx                # React 진입점
        ├── index.css               # 전역 CSS (다크 테마, CSS 변수)
        ├── App.jsx                 # 라우터 설정, 네비게이션
        ├── pages/
        │   ├── Login.jsx           # 로그인/회원가입 페이지
        │   ├── Home.jsx            # 메인 페이지 (4단계 플로우)
        │   ├── History.jsx         # 생성 이력 + 상세 모달
        │   └── Settings.jsx        # 글쓰기 스타일 + 프로필 관리
        ├── components/
        │   ├── AudioInput.jsx      # 음성 녹음/파일 업로드
        │   ├── OptionPanel.jsx     # 생성 옵션 선택 UI
        │   └── BlogPreview.jsx     # 결과 미리보기 + 붙여넣기/다운로드
        ├── services/
        │   ├── supabase.js         # Supabase 클라이언트 초기화
        │   └── api.js              # 백엔드 API 호출 함수 모음
        └── utils/
            └── markdownToNaver.js  # 마크다운 → 네이버/티스토리 HTML 변환
```

---

## 주요 사용자 플로우

```
[Step 0] 음성 입력 또는 텍스트 직접 입력
    ↓
[Step 1] 옵션 설정
    - 글 길이 (짧게/보통/길게/아주 길게)
    - 웹 검색 보충 토글
    - 이미지 수량 + 스타일 (AI생성/스톡)
    - 이전 이미지 재사용 체크박스
    - 톤앤매너 (기본 4개 + 커스텀 스타일)
    - 예상 크레딧 안내
    ↓
[Step 2] 생성 중 (프로그레스바)
    - 블로그 글 생성 (Claude)
    - 이미지 생성 (gpt-image-1 or Unsplash)
    ↓
[Step 3] 결과 확인
    - 미리보기 / 이미지 / Markdown 원문 탭
    - 프로필 선택 → 해시태그 그룹 / 서명 선택
    - AI 생성 해시태그 + 프로필 해시태그 병합
    - 네이버 순차 붙여넣기 / 티스토리 붙여넣기
    - ZIP 다운로드 / 이미지 라이브러리
    - 옵션 재설정 (이전 글 참고 재생성)
```

---

## Supabase DB 테이블

| 테이블 | 설명 |
|--------|------|
| `auth.users` | Supabase 기본 인증 테이블 |
| `user_plans` | 플랜 정보 (현재: generations_used, generations_limit) |
| `generations` | 생성 이력 (transcript, tone, markdown, image_count 등) |
| `user_styles` | 커스텀 글쓰기 스타일 (name, description, system_prompt) |
| `profiles` | 클라이언트 프로필 (name) |
| `hashtag_groups` | 프로필별 해시태그 그룹 (naver_tags[], instagram_tags[]) |
| `blog_signatures` | 프로필별 블로그 서명 (html_content) |

**Supabase Storage:**
- `blog-images/` 버킷 — 생성된 이미지 저장
- 경로: `generations/{user_id}/{generation_id}/{filename}`

---

## 환경변수

**백엔드 (.env)**
```
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
UNSPLASH_ACCESS_KEY=
FRONTEND_URL=
PORT=3000
```

**프론트엔드 (.env)**
```
VITE_API_URL=
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

---

## 배포 구성
- **백엔드:** Railway (Node.js, Procfile로 실행)
- **프론트엔드:** Railway (Dockerfile로 빌드 후 nginx 서빙)
- **DB/Auth/Storage:** Supabase (별도 프로젝트)
- **GitHub:** Public 레포 (`.env`는 `.gitignore` 처리)

---

## 소재 창고 (1단계, 2026-12)

통합 콘텐츠 도구의 출발점. 소재를 모아 두고, 글쓰기에서 미사용 소재로 불러온다. 원장 계정 전용.

- 화면: `frontend/src/pages/Materials.jsx` (`/materials`, 상단 메뉴 "소재 창고")
  - 소재 추천: 주제 → 글 소재 / 인스타 증상 장면 8개 추천, 골라서 저장
  - 에베 블로그: ebe-blog-db 검색, 여러 편을 골라 하나의 소재로 묶어 저장 (원문 앞부분 1,500자까지 함께 저장)
  - 저장한 소재: 미사용·사용함, 메모 고치기, 인스타 소재는 카드뉴스 2장 (1장 장면 그림은 카드이미지 화면의 캐릭터 기준 이미지로 생성)
  - 새 포스트 화면: "미사용 소재 불러오기" → 블로그 생성이 끝나면 사용함으로 바뀜
- 서버: `backend/routes/materials.js` (`/api/materials`), `services/aiBudget.js`(한 달 상한), `services/ebeClient.js`
- DB: `backend/migrations/20261220_materials.sql` (`materials`, `ai_usage`)
- 환경 변수: `EBE_API_URL`, `AI_MONTHLY_CAP_USD`, `MATERIALS_LIGHT_MODEL`(기본 claude-haiku-5-5), `AI_IMAGE_COST_USD`

## 작업실 (2단계, 2026-12)

한 편 글을 한 화면에서 끝까지 잇는 곳. 소유자 전용, 경로 `/studio`.

- 흐름: 소재 → 원고(녹음 받아쓰기·요약 메모를 붙임) → 블로그 → 스레드 → 쇼츠 대본. 텍스트에서 마쳐도 된다.
- DB: `backend/migrations/20261222_pieces.sql`의 `pieces` 테이블 (소재 1건이 글 묶음 1건으로 이어짐, `stage`는 앞으로만 진행).
- API: `/api/pieces` 목록·생성·수정·삭제, `POST /:id/draft`(가벼운 모델), `/:id/blog`(강한 모델 + `backend/skills/naver-health-blog` 규칙과 주제 시트), `/:id/thread`(가벼운 모델, 500자), `/:id/short`(강한 모델, dr-balance-video v0.2 YAML).
- 모델: `MATERIALS_LIGHT_MODEL`(기본 claude-haiku-5-5), `STUDIO_STRONG_MODEL`(기본 claude-opus-5-5). 모든 호출은 `ai_usage`에 기록되고 `AI_MONTHLY_CAP_USD`를 넘으면 402.
- 쇼츠 대본은 저장할 때마다 다시 검사해 렌더러가 못 그리는 장면, 이미지 목록 누락, 혈자리 장면(검증 필요), 길이 30~60초 밖 등을 `short_warnings`로 보여 준다.
- YAML 내려받기는 그대로 두었다(맥 작업기 없이 손으로 렌더할 때).

## 맥 렌더 연결 (3단계, 2026-12)

작업실의 쇼츠 대본을 맥에서 렌더해 완성 영상을 작업실로 돌려받는다. 맥은 서버에 묻기만 하고, 맥으로 들어오는 접속은 없다.

- DB: `backend/migrations/20261223_render_jobs.sql` — `render_jobs`(대기열), `render_workers`(맥별 마지막 연락), `claim_render_job()`(행을 잠그고 한 건 가져가기, 15분 소식 없는 작업은 대기열로, 세 번째면 실패), 비공개 `renders` 버킷.
- 작업실 API `/api/render-jobs` (소유자): 보내기(`POST {pieceId}`, 보낸 순간 대본을 복사), 목록(완성 영상은 1시간 링크), 멈추기, 같은 대본으로 다시, 맥 연결 상태.
- 맥 API `/api/render-worker` (맥 토큰): `claim`, `jobs/:id/progress`(멈춤 요청이면 `stop: true`), `upload-url`(저장소로 바로 올리는 주소), `complete`, `fail`.
- 맥 토큰: `RENDER_WORKER_TOKENS=studio:<토큰>,macbook:<토큰>` (각 24자 이상). 이름 studio·macbook은 작업실에 "집 Mac Studio", "한의원 MacBook Pro"로 보인다.
- 맥 쪽 작업기는 dr-balance-video의 `pipeline/tools/render-worker.js`.
- Supabase 무료 요금제는 파일 한 개 50MB까지라, 그보다 큰 영상은 올리기에서 멈춘다.

### 쇼츠 대본: 연출안 → 대본 (2026-12-27)

카메라·강조·소리(2026-12-28): 연출안 장면표에 카메라·강조·소리 칸과 음악 지도가 들어가고, 대본 YAML은 장면마다 `camera`·`focus`·`marks`(image_full), `text_in`(text_punch), `transition`, `sfx`, `music: off`, 최상위 `music: auto`를 쓴다. 이름은 `pieces.js`의 `MOTION`(dr-balance-video `templates/common/motion.js`의 메뉴와 같음)에 있는 것만 쓰고 `checkShortYaml`이 확인한다. 작업실 버튼은 "쇼츠 대본 다시 만들기"이며, 지금 대본을 지우기 전에 확인을 묻는다.

`POST /api/pieces/:id/short`는 Claude를 두 번 부른다. ① `backend/skills/story-director/SKILL.md`(감독 지시문, dr-balance-video `pipeline/skills/story-director`를 한 번 호출용으로 줄인 것)로 연출안(한 문장, 질문, 짊어질 물건, 느낌 지도, 장면, 뺀 것, 원장님 확인할 것)을 쓰고 ② 그 연출안대로 v0.2 YAML을 쓴다. 연출안은 YAML 맨 위에 `#` 주석으로 붙어 작업실 대본 칸에서 함께 보이고, 파이프라인은 무시한다. 사용량 기록은 `studio_short_plan`, `studio_short`. 감독 스킬 원본을 고치면 이 줄인 판도 맞춰 고친다.

영상 그림은 실사 사진 느낌이 기본이다. `renderAssets.finalPrompt`가 일러스트·도해를 직접 청하지 않은 프롬프트에 실사 지시문을 붙이고, 캐시 열쇠도 최종 프롬프트로 만든다(지시문이 바뀌면 새 그림). 카드뉴스(`ImageGen.jsx`의 웹툰풍 지시문, `routes/imageGen.js`의 기준 그림 첨부)는 그대로이며 영상 그림에는 쓰이지 않는다.

### 렌더용 그림 (2026-12-26)

맥이 렌더 전에 대본의 `required_assets` 그림을 서버에 요청하면, 서버가 OpenAI 이미지 API로 만들어 준다. 맥에는 OpenAI 키가 없어도 된다.

- DB: `backend/migrations/20261226_render_assets.sql` — `render_assets`(사용자별 `cache_key`로 한 번 만든 그림을 다시 씀). 파일은 비공개 `renders` 버킷의 `assets/<user>/`.
- 서비스: `backend/services/renderAssets.js` — 그림 목록 정리(`file`, `prompt`, 선택 `transparent`·`size`·`ref`·`keep`), 같은 그림 가리기(내용 해시, `keep`은 이름), `ref`는 앞 그림을 참고 이미지로 넣어 같은 사람으로 맞춤, 비용 기록과 한 달 상한(`aiBudget`).
- 맥 API: `GET jobs/:id/assets`(목록과 서버에 있는지), `POST jobs/:id/assets/ensure {file}`(있으면 그대로, 없으면 만들고 2시간 내려받기 주소). 진행 표시는 "그림 준비 n/m".
- 작업실 API: `GET /api/render-jobs/:id/assets`(미리보기 1시간 주소), `POST /api/render-jobs/assets/forget {cacheKey}`(지우면 다음 렌더 때 새로 만듦, 이 그림을 참고한 그림도 함께).
- 화면: 렌더 목록의 "영상 그림 보기"에서 그림 확인, "다시 만들기".
- 환경 변수: `RENDER_ASSET_MODEL`(비우면 `IMAGEGEN_MODEL`), `RENDER_ASSET_QUALITY`(기본 medium), `RENDER_ASSET_COST_USD`(어림 비용, 비우면 `AI_IMAGE_COST_USD`).
- 맥 쪽 코드: `docs/mac-worker/render-assets-client.js`와 설명 `docs/mac-worker/README.md` — dr-balance-video `pipeline/tools/`에 복사해 쓴다.

### 그림 보고 위치 맞추기 (2026-12-27)

- 맥이 그림을 다 받은 뒤 `POST /api/render-worker/jobs/:id/place`를 한 번 부른다. `services/placeMarks.js`가 장면 그림을 영상 화면과 같게(9:16 가운데 꽉 채움) 자르고 0.1 눈금을 그려, 장면별 내레이션·강조 표시와 함께 Claude(강한 모델, 그림 입력)에 보내고, 돌려받은 좌표로 `focus`·`marks[].at`·`to`만 고친다.
- 고친 대본은 `render_jobs.yaml`에 저장하고 맨 위에 `# 그림 보고 위치 맞춤` 줄을 단다(다시 하기 때 또 부르지 않음). 실패해도 렌더는 원래 대본으로 계속한다. 사용 금액은 `render_place`로 기록.
- v0.2 대본의 image_full 장면만, 서버에 저장된 그림만 다룬다.
- 쇼츠 대본 지시문(2026-12-27 저녁 추가): Vox식 종이 콜라주 `collage`(한 판에 컷아웃·쪽지·펜 화살표, 카메라 판 이동), 전환 `zoom`(판 속으로 뚫고 들어가 기전 그림으로), 효과음 paper·tape·pen·slide. 검사기가 콜라주 그림의 required_assets 등록·투명 여부를 확인.
- 쇼츠 대본 지시문: 장면 8~12개·2~5초, 자막 핵심 단어 `key`, 기전 그림 장면 `diagram`(부위 이름으로 흐름·막힘·부음), 짧은 박자(`beats`, 3초 넘는 그림 장면은 렌더러가 자동으로 나눔).

### 콘티 단계·그림 콘티·렌더 후 점검 (2026-12-28)

- 쇼츠 대본은 Claude 세 번: ① 연출안(story-director) ② 콘티(같은 스킬 + `CONTI_RULES`: 1.5~3초 숏 표, 화면·크기·카메라·강조·소리·말·느낌) ③ 대본(`SHORT_SYSTEM`, 숏 하나 = 장면 하나). 연출안과 콘티는 대본 맨 위 `#` 주석으로 남는다.
- 여는 장면·말 빠르기(2026-12-29): 곤란한 장면(문제를 겪는 사람이 보이는 장면, `symptom:` 표시와 그림)이 15초 안에 있어야 하고, 말은 공백 빼고 초당 7자 이상(끝 화면 빼고, 잘 되는 쇼츠는 9자 안팎). 대본 검사(`checkShortYaml`)가 둘 중 하나라도 걸리면 경고하고, 대본 만들기는 4단계 "고쳐 쓰기"(`studio_short_fix`)를 한 번 돌린다. 고쳐 쓰기가 실패하면 고치기 전 대본을 경고와 함께 저장.
- 세 번 부르느라 몇 분 걸려서 서버가 뒤에서 만든다: `POST /api/pieces/:id/short`는 시작만 하고 202로 상태를 돌려주며, 화면은 `GET …/short/status`로 4초마다 단계(1/3 연출안, 2/3 콘티, 3/3 대본)를 묻는다. 실패하면 몇 번째 단계에서 왜 멈췄는지 버튼 바로 아래와 서버 로그(`[short] piece=…`)에 남고, 앞에서 쓴 연출안·콘티는 3시간 동안 서버 메모리에 남겨 다시 누르면 이어 쓴다(`{ fresh: true }`면 처음부터). 상태는 메모리에만 있어 서버가 다시 켜지면 사라진다.
- 룩 고정 `look: map`: 영상 전체가 크림색 판 하나(`collage`, `board: map`, `style: plain`). 화면 전환은 프레지(카메라가 카드 사이를 날아다님, `overview`로 전체 지도), 화면 구성은 종이 콜라주(카드 `frames`, 오려 낸 그림 `items`, 쪽지, 펜 화살표). 검사기가 어두운 글자 카드·꽉 찬 그림 장면 남용, 카드 아이콘 이름을 본다.
- 그림 콘티: `GET /api/pieces/:id/short/storyboard`(장면 순서대로 그림·말·카드), `POST …/storyboard/asset`(그림 한 장 만들기, 렌더와 같은 캐시), `POST …/storyboard/place`(그림 보고 위치 맞추기, 대본에 저장). 작업실 "그림 콘티"에서 미리 만들고, 마음에 안 드는 그림은 "그림 다시 만들기".
- 렌더 후 점검: 맥이 `POST /api/render-worker/jobs/:id/review`로 1초 화면표(JPEG)·숫자 점검·장면 시각·대본을 보낸다. `services/frameReview.js`가 점검표로 보고, 고칠 곳이 있으면 배치·카메라 칸만 고친 대본(1회차만)을 돌려주고 맥이 한 번 다시 렌더한다. 사용 금액 `render_review`. 맥 경로만 본문 6MB까지 받는다(`index.js`).

## 글 점검 (2026-12)

AI가 쓴 것처럼 읽히는 곳을 찾고, 첫 줄(훅)을 점수 매기고, 평소보다 잘 된 글을 골라 첫 줄 틀을 배운다. 공개 저장소 instagram-agent-skill(MIT)의 ig-human · ig-reel · ig-viral 방식을 한국어 한의원 글에 맞게 새로 만들었다(코드는 가져오지 않음).

- 규칙과 단어 목록: `backend/skills/korean-human-style/` — `SKILL.md`, `ai-tells.json`(상투어·문장 모양·고칠 글자), `hooks.json`(첫 줄 틀 16가지, 의료광고로 뺀 틀 10가지).
- 계산: `backend/services/koreanStyle.js` — API 호출 없이 글만 보고 계산. 다섯 가지 점검(문장 길이 변화, 구체성, 상투어, 기계 글자 흔적, 말투), 첫 줄 다섯 가지(길이, 구체성, 텐션, 앞머리, 독자 부르기), 계정 중앙값 대비 배수.
- API `/api/style` (소유자): `check`, `rewrite`(가벼운 모델), `hooks/score`, `hooks/generate`(가벼운 모델), `outliers`, `formulas`.
- 화면: 상단 메뉴 "글 점검"(`/style`), 작업실 블로그·스레드 단계 아래 점검 칸과 "첫 줄 3개 만들기".
- 작업실이 원고·블로그·스레드 샘플을 만들 때 고쳐 쓰기 규칙을 프롬프트에 넣고, 결과의 보이지 않는 글자·긴 줄표·둥근 따옴표를 지운다.
- 새 표나 환경 변수는 없다. 잘 된 글 표는 브라우저(localStorage)에만 남는다.
