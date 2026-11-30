-- ==============================================================================
-- CBM ACADEMY - BLOG MANAGEMENT SYSTEM SCHEMA (SUPABASE / POSTGRESQL)
-- ==============================================================================
-- Safe, additive migration:
-- - Does NOT modify, drop, or reset any existing tables or records.
-- - Reuses the existing `site-media` Storage bucket (`blogs/` folder) and
--   existing Supabase Admin authentication (`public.is_cbm_admin()`).
-- - Enables Supabase Realtime for automatic multi-device sync.
-- ==============================================================================

-- 1. Ensure admin helper function exists (matches existing schema conventions)
CREATE TABLE IF NOT EXISTS public.admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT 'CBM Admin',
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin', 'admin', 'editor')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_cbm_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT
    auth.role() = 'authenticated'
    AND (
      lower(coalesce(auth.jwt() ->> 'email', '')) = 'office@cbmacademy.in'
      OR lower(coalesce(auth.jwt() -> 'user_metadata' ->> 'role', auth.jwt() -> 'app_metadata' ->> 'role', '')) IN ('admin', 'super_admin')
      OR EXISTS (
        SELECT 1
        FROM public.admin_users au
        WHERE lower(au.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
    );
$$;

-- 2. Create `public.blogs` table (additive only)
CREATE TABLE IF NOT EXISTS public.blogs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  excerpt TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  category TEXT NOT NULL DEFAULT 'Digital Marketing',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  author TEXT NOT NULL DEFAULT 'CBM Academy Faculty',
  author_role TEXT NOT NULL DEFAULT 'Digital Marketing Mentor',
  read_time TEXT NOT NULL DEFAULT '5 min read',
  seo_title TEXT,
  meta_description TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'pending', 'approved', 'rejected')),
  rejection_reason TEXT,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- Additive column safety if an older `public.blogs` table already exists
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS tags JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS author_role TEXT NOT NULL DEFAULT 'Digital Marketing Mentor';
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS seo_title TEXT;
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS meta_description TEXT;
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
ALTER TABLE public.blogs ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());

-- 3. Performance & SEO Lookup Indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_blogs_slug_unique ON public.blogs (lower(slug));
CREATE INDEX IF NOT EXISTS idx_blogs_status ON public.blogs (status);
CREATE INDEX IF NOT EXISTS idx_blogs_category ON public.blogs (category);
CREATE INDEX IF NOT EXISTS idx_blogs_published_at ON public.blogs (published_at DESC);

-- 4. Row Level Security (RLS)
ALTER TABLE public.blogs ENABLE ROW LEVEL SECURITY;

-- Public visitors can ONLY read published (or legacy approved) blog articles
DROP POLICY IF EXISTS "Public can view published blogs" ON public.blogs;
CREATE POLICY "Public can view published blogs"
ON public.blogs FOR SELECT
TO anon, authenticated
USING (status IN ('published', 'approved'));

-- Authenticated admins have full read/write access (including drafts)
DROP POLICY IF EXISTS "Admins can manage all blogs" ON public.blogs;
CREATE POLICY "Admins can manage all blogs"
ON public.blogs FOR ALL
TO authenticated
USING (public.is_cbm_admin())
WITH CHECK (public.is_cbm_admin());

-- 5. Explicit Role Grants
REVOKE ALL ON TABLE public.blogs FROM PUBLIC;
GRANT SELECT ON TABLE public.blogs TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON TABLE public.blogs TO authenticated;
GRANT ALL ON TABLE public.blogs TO service_role;

-- 6. Enable Supabase Realtime for instant cross-device blog synchronization
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'blogs'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.blogs;
  END IF;
END $$;
