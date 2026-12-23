-- ================================================================
-- 3단계 맥 렌더 연결 (2026-12-23)
-- Supabase SQL Editor에서 한 번 실행합니다. 여러 번 실행해도 안전합니다.
-- 2단계(20261222_pieces.sql)를 먼저 실행해야 합니다.
--
-- 작업실이 쇼츠 대본을 render_jobs에 넣고, 맥(집 Mac Studio, 한의원 MacBook Pro 등)이
-- 서버에 물어 한 건씩 가져갑니다. claim_render_job()이 행을 잠그고 가져가므로
-- 두 대가 동시에 물어도 한 작업은 한 대만 맡습니다.
-- ================================================================

CREATE TABLE IF NOT EXISTS public.render_jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  piece_id      UUID REFERENCES public.pieces ON DELETE SET NULL,
  slug          TEXT NOT NULL,                 -- 대본 meta.id (맥 쪽 projects/<slug>)
  yaml          TEXT NOT NULL,                 -- 보낸 순간의 대본 (뒤에 고쳐도 이 작업은 그대로)
  status        TEXT NOT NULL DEFAULT 'queued'
                CHECK (status IN ('queued', 'rendering', 'done', 'failed', 'cancelled')),
  worker_name   TEXT,                          -- 맡은 맥 이름
  step          TEXT,                          -- 맥이 알려 준 지금 단계 (이미지, 음성, 검사, 렌더, 올리기)
  log_tail      TEXT,                          -- 맥 출력의 끝부분
  error         TEXT,
  attempts      INT NOT NULL DEFAULT 0,
  video_path    TEXT,                          -- renders 버킷 안 경로
  video_bytes   BIGINT,
  video_seconds NUMERIC,
  claimed_at    TIMESTAMPTZ,
  heartbeat_at  TIMESTAMPTZ,
  finished_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS render_jobs_queue_idx ON public.render_jobs (status, created_at);
CREATE INDEX IF NOT EXISTS render_jobs_piece_idx ON public.render_jobs (piece_id, created_at DESC);

ALTER TABLE public.render_jobs ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.render_jobs TO service_role;

DROP POLICY IF EXISTS "render_jobs_self" ON public.render_jobs;
CREATE POLICY "render_jobs_self" ON public.render_jobs
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- 맥별 마지막 연락 시각 (작업실에 "집 맥 2분 전 확인"으로 보여 줌)
CREATE TABLE IF NOT EXISTS public.render_workers (
  name          TEXT PRIMARY KEY,
  last_seen_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  current_job   UUID,
  version       TEXT
);
ALTER TABLE public.render_workers ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.render_workers TO service_role;

-- 한 건 가져가기: 오래 소식 없는 작업은 먼저 대기열로 돌리고(3번째부터는 실패 처리),
-- 가장 오래된 대기 작업 하나를 잠가서 이 맥에 맡긴다.
CREATE OR REPLACE FUNCTION public.claim_render_job(p_worker TEXT, p_stale_minutes INT DEFAULT 15)
RETURNS SETOF public.render_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.render_jobs
     SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'queued' END,
         error = CASE WHEN attempts >= 3
                      THEN worker_name || ' 맥에서 소식이 끊겨 세 번째에 멈췄습니다.'
                      ELSE worker_name || ' 맥에서 소식이 끊겨 다시 대기열로 돌렸습니다.' END,
         worker_name = CASE WHEN attempts >= 3 THEN worker_name ELSE NULL END,
         finished_at = CASE WHEN attempts >= 3 THEN NOW() ELSE NULL END,
         updated_at = NOW()
   WHERE status = 'rendering'
     AND heartbeat_at < NOW() - make_interval(mins => p_stale_minutes);

  RETURN QUERY
  UPDATE public.render_jobs j
     SET status = 'rendering',
         worker_name = p_worker,
         step = '가져감',
         attempts = j.attempts + 1,
         claimed_at = NOW(),
         heartbeat_at = NOW(),
         updated_at = NOW()
   WHERE j.id = (
     SELECT id FROM public.render_jobs
      WHERE status = 'queued'
      ORDER BY created_at
      FOR UPDATE SKIP LOCKED
      LIMIT 1
   )
  RETURNING j.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_render_job(TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_render_job(TEXT, INT) TO service_role;

-- 완성 영상 보관 (비공개, 작업실에서 1시간짜리 링크로 열어 봄)
INSERT INTO storage.buckets (id, name, public)
VALUES ('renders', 'renders', false)
ON CONFLICT (id) DO NOTHING;
