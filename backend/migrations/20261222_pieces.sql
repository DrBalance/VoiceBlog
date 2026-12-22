-- ================================================================
-- 2단계 작업실: 한 편 글 (2026-12-22)
-- Supabase SQL Editor에서 한 번 실행합니다. 여러 번 실행해도 안전합니다.
-- 1단계(20261220_materials.sql)를 먼저 실행해야 합니다.
-- ================================================================

CREATE TABLE IF NOT EXISTS public.pieces (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES auth.users ON DELETE CASCADE,
  material_id           UUID REFERENCES public.materials ON DELETE SET NULL,
  title                 TEXT NOT NULL,
  topic                 TEXT,
  source_text           TEXT,            -- 고른 소재의 내용(에베 글 발췌 포함)
  recording_transcript  TEXT,            -- 붙인 녹음을 글자로 옮긴 것
  memo                  TEXT,            -- 붙인 요약 메모
  draft                 TEXT,            -- 원고
  blog_markdown         TEXT,
  thread_sample         TEXT,
  thread_final          TEXT,
  short_yaml            TEXT,            -- 쇼츠 대본 (영상 파이프라인 v0.2 YAML)
  short_warnings        JSONB NOT NULL DEFAULT '[]'::jsonb,
  stage                 TEXT NOT NULL DEFAULT 'material'
                        CHECK (stage IN ('material', 'draft', 'blog', 'thread', 'short', 'done')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS pieces_user_updated_idx ON public.pieces (user_id, updated_at DESC);

ALTER TABLE public.pieces ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.pieces TO service_role;

DROP POLICY IF EXISTS "pieces_self" ON public.pieces;
CREATE POLICY "pieces_self" ON public.pieces
  FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
