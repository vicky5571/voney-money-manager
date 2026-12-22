-- Migration 0015: User-customizable brand color theme preference
-- Additive, nullable, zero-backfill column protected by existing public.users RLS policies (auth.uid() = id).

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS theme_config JSONB DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_theme_config_object_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_theme_config_object_check
      CHECK (
        theme_config IS NULL
        OR (
          jsonb_typeof(theme_config) = 'object'
          AND octet_length(theme_config::text) <= 512
        )
      );
  END IF;
END
$$;
