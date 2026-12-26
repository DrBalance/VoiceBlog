-- ================================================================
-- 렌더용 그림 (2026-12-26)
-- Supabase SQL Editor에서 한 번 실행합니다. 여러 번 실행해도 안전합니다.
-- 3단계(20261223_render_jobs.sql)를 먼저 실행해야 합니다.
--
-- 맥 작업기가 렌더 전에 대본의 required_assets 그림을 서버에 요청하면,
-- 서버가 OpenAI 이미지 API로 만들어 renders 버킷(비공개)의 assets/ 아래에 두고 여기에 적습니다.
-- 같은 그림(같은 프롬프트·크기·참고 그림, 또는 keep 그림은 같은 이름)은 다시 만들지 않습니다.
-- ================================================================

CREATE TABLE IF NOT EXISTS public.render_assets (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  cache_key     TEXT NOT NULL,                 -- h:<내용 해시> 또는 keep:<파일 이름>
  file          TEXT NOT NULL,                 -- 대본에 적힌 파일 이름
  prompt        TEXT NOT NULL,
  size          TEXT NOT NULL,
  transparent   BOOLEAN NOT NULL DEFAULT FALSE,
  keep          BOOLEAN NOT NULL DEFAULT FALSE, -- 고정 모델처럼 영상마다 다시 쓰는 그림
  ref_key       TEXT,                          -- 참고로 쓴 그림의 cache_key
  model         TEXT,
  storage_path  TEXT NOT NULL,                 -- renders 버킷 안 경로
  bytes         BIGINT,
  cost_usd      NUMERIC,
  job_id        UUID REFERENCES public.render_jobs ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, cache_key)
);

CREATE INDEX IF NOT EXISTS render_assets_ref_idx ON public.render_assets (user_id, ref_key);

ALTER TABLE public.render_assets ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.render_assets TO service_role;

DROP POLICY IF EXISTS "render_assets_self" ON public.render_assets;
CREATE POLICY "render_assets_self" ON public.render_assets
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
