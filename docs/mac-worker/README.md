# 맥 렌더 작업기: 렌더용 그림 받아오기

서버(보이스블로그)가 대본의 `required_assets` 그림을 OpenAI로 만들어 주고, 한 번 만든 그림은 다시 씁니다. 맥에는 OpenAI 키가 없어도 됩니다.

## dr-balance-video에 넣는 법

1. `render-assets-client.js`를 `pipeline/tools/`에 복사합니다.
2. `render-worker.js`에서 작업을 가져온(claim) 뒤, 대본을 프로젝트 폴더에 쓰고 렌더를 시작하기 **전에** 한 줄을 넣습니다.

```js
const { fetchRenderAssets } = require('./render-assets-client');

// claim 뒤, 렌더 전
await progress(job.id, { step: '그림 준비' });
await fetchRenderAssets({
  server: process.env.VOICEBLOG_API_URL,
  token: process.env.RENDER_WORKER_TOKEN,
  jobId: job.id,
  destDir: path.join(projectDir, 'assets'),
  log: appendLog,
});
```

`VOICEBLOG_API_URL`, `RENDER_WORKER_TOKEN`, `progress`, `appendLog`, `projectDir`는 지금 작업기에서 쓰는 이름에 맞춰 바꿉니다.

3. 지금 맥에서 그림을 직접 만드는 단계(gen-images)가 있다면, 이 함수가 받은 파일이 `assets/`에 먼저 들어가므로 같은 이름은 건너뛰게 두면 됩니다.

## 동작

- 그림마다 서버에 묻고, 서버에 있으면 바로 받습니다. 없으면 서버가 만들어 주는데 한 장에 수십 초가 걸립니다(최대 3분 기다림).
- `assets/`에 같은 이름 파일이 이미 있으면 건드리지 않습니다. 원장님이 직접 넣은 그림이 우선입니다.
- 작업실 진행 표시에 "그림 준비 3/6"이 보입니다.
- 이번 달 AI 상한에 닿으면 그림을 만들지 않고 렌더를 실패로 알립니다.
- 마음에 안 드는 그림은 작업실의 "영상 그림 보기 → 다시 만들기"로 지우고 렌더를 다시 보내면 새로 만듭니다.
