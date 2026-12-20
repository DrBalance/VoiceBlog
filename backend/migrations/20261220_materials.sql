-- ================================================================
-- 1단계 소재 창고 (2026-12-20)
-- Supabase SQL Editor에서 한 번 실행합니다. 여러 번 실행해도 안전합니다.
-- ================================================================

-- 소재: 추천받거나 에베 블로그에서 묶거나 직접 적은 글감
CREATE TABLE IF NOT EXISTS public.materials (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  title       TEXT NOT NULL,                       -- 소재 이름 (예: 프라이팬을 들 때 손목이 아파요)
  kind        TEXT NOT NULL DEFAULT 'writing'
              CHECK (kind IN ('writing', 'insta')), -- 글 소재 / 인스타 증상 장면
  topic       TEXT,                                -- 주제 (예: 두드러기)
  source      TEXT NOT NULL DEFAULT 'manual'
              CHECK (source IN ('recommend', 'ebe', 'manual')),
  note        TEXT,                                -- 이 소재의 각도, 추천 이유, 원장 메모
  scene       TEXT,                                -- 인스타용: 그림에 담을 장면 설명
  ebe_refs    JSONB NOT NULL DEFAULT '[]'::jsonb,  -- 묶은 에베 글: [{id,title_ko,title_ja,url,published_at,excerpt_ko,comment_count}]
  card        JSONB,                               -- 카드뉴스: {scene_image_url, acupoint, comment}
  status      TEXT NOT NULL DEFAULT 'unused'
              CHECK (status IN ('unused', 'used')),
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS materials_user_status_idx ON public.materials (user_id, status, created_at DESC);

-- AI 사용 기록: 달마다 쓴 금액을 더해 상한을 지킵니다
CREATE TABLE IF NOT EXISTS public.ai_usage (
  id             BIGSERIAL PRIMARY KEY,
  user_id        UUID REFERENCES auth.users ON DELETE SET NULL,
  feature        TEXT NOT NULL,           -- materials_recommend, materials_card_image ...
  model          TEXT NOT NULL,
  input_tokens   INT NOT NULL DEFAULT 0,
  output_tokens  INT NOT NULL DEFAULT 0,
  cost_usd       NUMERIC(10, 5) NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ai_usage_created_idx ON public.ai_usage (created_at);

-- 서버는 service_role 키로 접근합니다. 브라우저에서 직접 읽을 때도 본인 것만 보이게 합니다.
ALTER TABLE public.materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage  ENABLE ROW LEVEL SECURITY;

GRANT ALL ON public.materials TO service_role;
GRANT ALL ON public.ai_usage  TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.ai_usage_id_seq TO service_role;

DROP POLICY IF EXISTS "materials_self" ON public.materials;
CREATE POLICY "materials_self" ON public.materials
  FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "ai_usage_self_read" ON public.ai_usage;
CREATE POLICY "ai_usage_self_read" ON public.ai_usage
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
