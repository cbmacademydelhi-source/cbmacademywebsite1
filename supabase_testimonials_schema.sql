-- ==============================================================================
-- CBM ACADEMY - STUDENT VIDEO TESTIMONIALS SCHEMA (SUPABASE / POSTGRESQL)
-- ==============================================================================
-- Run this once in Supabase Dashboard -> SQL Editor -> Run.
-- Idempotent migration: creates `public.testimonials` if missing, or upgrades an
-- existing table to ensure all required columns, constraints, indexes, triggers,
-- RLS policies, and Realtime publication are in place.
-- ==============================================================================

-- 1. Ensure pgcrypto is available for gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. Ensure admin_users table and hardened is_cbm_admin() helper exist
CREATE TABLE IF NOT EXISTS public.admin_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT 'CBM Admin',
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin', 'admin', 'editor')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

-- Note: Only trust email match, server-controlled app_metadata.role, or public.admin_users
-- (never trust user-editable user_metadata.role).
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
      OR lower(coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '')) IN ('admin', 'super_admin')
      OR EXISTS (
        SELECT 1
        FROM public.admin_users au
        WHERE lower(au.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
      )
    );
$$;

-- 3. Create testimonials table if it does not exist
CREATE TABLE IF NOT EXISTS public.testimonials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_name TEXT NOT NULL,
  designation TEXT NOT NULL DEFAULT 'Student',
  video_url TEXT NOT NULL,
  thumbnail_url TEXT,
  display_order INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- 4. Safely add any missing columns if an older testimonials table already existed
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'student_name'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN student_name TEXT NOT NULL DEFAULT 'Student';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'designation'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN designation TEXT NOT NULL DEFAULT 'Student';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'video_url'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN video_url TEXT NOT NULL DEFAULT '';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'thumbnail_url'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN thumbnail_url TEXT;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'display_order'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN display_order INTEGER NOT NULL DEFAULT 1;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'is_active'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true;

    -- Backfill is_active from legacy is_published column if present
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'is_published'
    ) THEN
      UPDATE public.testimonials SET is_active = COALESCE(is_published, true);
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'created_at'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'testimonials' AND column_name = 'updated_at'
  ) THEN
    ALTER TABLE public.testimonials ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now());
  END IF;
END $$;

-- 5. Enforce ImageKit HTTPS video URL constraint (not valid on legacy rows only if needed, then validated)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'testimonials_video_url_imagekit_check'
      AND conrelid = 'public.testimonials'::regclass
  ) THEN
    ALTER TABLE public.testimonials
      ADD CONSTRAINT testimonials_video_url_imagekit_check
      CHECK (
        video_url ~* '^https://([a-z0-9-]+\.)*imagekit\.io/[^[:space:]]+\.(mp4|webm|mov|m4v|m3u8|ogg|ogv)(\?[^[:space:]]*)?$'
      ) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'testimonials_display_order_nonnegative_check'
      AND conrelid = 'public.testimonials'::regclass
  ) THEN
    ALTER TABLE public.testimonials
      ADD CONSTRAINT testimonials_display_order_nonnegative_check
      CHECK (display_order >= 0);
  END IF;
END $$;

-- 6. Automatically maintain updated_at timestamp on row updates
CREATE OR REPLACE FUNCTION public.set_testimonials_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := timezone('utc'::text, now());
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_testimonials_updated_at ON public.testimonials;
CREATE TRIGGER trg_testimonials_updated_at
BEFORE UPDATE ON public.testimonials
FOR EACH ROW
EXECUTE FUNCTION public.set_testimonials_updated_at();

-- 7. Performance indexes
CREATE INDEX IF NOT EXISTS idx_testimonials_active_order
  ON public.testimonials (is_active, display_order ASC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_testimonials_display_order
  ON public.testimonials (display_order ASC);

-- 8. Row Level Security (RLS)
-- Public users can ONLY read active testimonials.
-- Only authenticated CBM admins can read inactive rows or insert/update/delete.
ALTER TABLE public.testimonials ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can view active testimonials" ON public.testimonials;
DROP POLICY IF EXISTS "Public can view published testimonials" ON public.testimonials;
CREATE POLICY "Public can view active testimonials"
ON public.testimonials FOR SELECT
TO anon, authenticated
USING (is_active = true);

DROP POLICY IF EXISTS "Admins can view all testimonials" ON public.testimonials;
CREATE POLICY "Admins can view all testimonials"
ON public.testimonials FOR SELECT
TO authenticated
USING (public.is_cbm_admin());

DROP POLICY IF EXISTS "Admins can insert testimonials" ON public.testimonials;
CREATE POLICY "Admins can insert testimonials"
ON public.testimonials FOR INSERT
TO authenticated
WITH CHECK (public.is_cbm_admin());

DROP POLICY IF EXISTS "Admins can update testimonials" ON public.testimonials;
CREATE POLICY "Admins can update testimonials"
ON public.testimonials FOR UPDATE
TO authenticated
USING (public.is_cbm_admin())
WITH CHECK (public.is_cbm_admin());

DROP POLICY IF EXISTS "Admins can delete testimonials" ON public.testimonials;
CREATE POLICY "Admins can delete testimonials"
ON public.testimonials FOR DELETE
TO authenticated
USING (public.is_cbm_admin());

-- Remove any overly permissive legacy policy names if present
DROP POLICY IF EXISTS "Admins can manage testimonials" ON public.testimonials;

GRANT SELECT ON TABLE public.testimonials TO anon, authenticated;
GRANT ALL ON TABLE public.testimonials TO authenticated, service_role;

-- 9. Enable Supabase Realtime for live testimonial updates
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'testimonials'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.testimonials;
  END IF;
END $$;
