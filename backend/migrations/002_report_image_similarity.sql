CREATE TABLE IF NOT EXISTS public.report_image_similarity (
    image_url text PRIMARY KEY,
    report_id text UNIQUE REFERENCES public.reports(id) ON DELETE CASCADE,
    perceptual_hash text NOT NULL,
    image_embedding text,
    embedding_model text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS report_image_similarity_report_id_idx
    ON public.report_image_similarity (report_id);

ALTER TABLE public.report_image_similarity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.report_image_similarity FROM anon, authenticated;

ALTER TABLE public.report_image_similarity
    ADD COLUMN IF NOT EXISTS image_embedding text,
    ADD COLUMN IF NOT EXISTS embedding_model text;
