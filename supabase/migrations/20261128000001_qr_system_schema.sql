-- =============================================================================
-- دعوتي QR (Dawati QR) — Wedding & Party QR Invitation & Check-In Schema
-- Idempotent migration: safe to run multiple times in Supabase SQL Editor.
-- =============================================================================

-- Note: gen_random_uuid() is built into PostgreSQL 13+ (pg_catalog).

-- -----------------------------------------------------------------------------
-- 1. Core Tables
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type text NOT NULL CHECK (event_type IN ('wedding', 'party')),
  groom_name text NOT NULL DEFAULT '',
  bride_name text NOT NULL DEFAULT '',
  event_title text NOT NULL DEFAULT '',
  hall_name text NOT NULL,
  event_date text NOT NULL DEFAULT '',
  event_time text NOT NULL DEFAULT '',
  welcome_note text NOT NULL DEFAULT '',
  design jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.guests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  guest_name text NOT NULL,
  seat_location text NOT NULL DEFAULT '',
  table_number text NOT NULL DEFAULT '',
  seat_number text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'ضيف',
  phone text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  code text NOT NULL UNIQUE,
  signature text NOT NULL,
  checked_in boolean NOT NULL DEFAULT false,
  checked_in_at timestamptz,
  scan_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scan_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  guest_id uuid NOT NULL REFERENCES public.guests(id) ON DELETE CASCADE,
  timestamp timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CHECK (
    outcome IN ('verified_entry', 'already_checked_in', 'invalid_signature', 'undo_checkin')
  ),
  note text NOT NULL DEFAULT ''
);

-- -----------------------------------------------------------------------------
-- 2. Indexes for Fast Gate Scanning & Dashboard Queries
-- -----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_guests_event_id
  ON public.guests (event_id);

CREATE INDEX IF NOT EXISTS idx_guests_code_lower
  ON public.guests (lower(code));

CREATE INDEX IF NOT EXISTS idx_scan_logs_event_timestamp
  ON public.scan_logs (event_id, timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_scan_logs_guest_timestamp
  ON public.scan_logs (guest_id, timestamp DESC);

-- -----------------------------------------------------------------------------
-- 3. Atomic Check-In & Audit RPC Functions
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.atomic_checkin_guest(
  p_guest_id uuid,
  p_note text DEFAULT 'تم تأكيد الدخول عند البوابة'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := now();
  v_guest public.guests%ROWTYPE;
  v_effective_note text := COALESCE(NULLIF(trim(p_note), ''), 'تم تأكيد الدخول عند البوابة');
BEGIN
  -- Atomic conditional transition: checked_in false -> true prevents concurrent double entry
  UPDATE public.guests
  SET
    checked_in = true,
    checked_in_at = v_now,
    scan_count = scan_count + 1,
    updated_at = v_now
  WHERE id = p_guest_id
    AND checked_in = false
  RETURNING * INTO v_guest;

  IF FOUND THEN
    INSERT INTO public.scan_logs (id, event_id, guest_id, timestamp, outcome, note)
    VALUES (gen_random_uuid(), v_guest.event_id, v_guest.id, v_now, 'verified_entry', v_effective_note);

    RETURN jsonb_build_object(
      'found', true,
      'checked_in_now', true,
      'guest', to_jsonb(v_guest),
      'previous_checked_in_at', NULL
    );
  END IF;

  -- Guest was already checked in (or does not exist): increment scan_count & log duplicate attempt
  UPDATE public.guests
  SET
    scan_count = scan_count + 1,
    updated_at = v_now
  WHERE id = p_guest_id
  RETURNING * INTO v_guest;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'found', false,
      'checked_in_now', false,
      'guest', NULL,
      'previous_checked_in_at', NULL
    );
  END IF;

  INSERT INTO public.scan_logs (id, event_id, guest_id, timestamp, outcome, note)
  VALUES (
    gen_random_uuid(),
    v_guest.event_id,
    v_guest.id,
    v_now,
    'already_checked_in',
    'محاولة دخول مكررة — تم تسجيل الدخول مسبقاً'
  );

  RETURN jsonb_build_object(
    'found', true,
    'checked_in_now', false,
    'guest', to_jsonb(v_guest),
    'previous_checked_in_at', v_guest.checked_in_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_guest_scan_attempt(
  p_guest_id uuid,
  p_outcome text,
  p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := now();
  v_guest public.guests%ROWTYPE;
BEGIN
  UPDATE public.guests
  SET
    scan_count = scan_count + 1,
    updated_at = v_now
  WHERE id = p_guest_id
  RETURNING * INTO v_guest;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.scan_logs (id, event_id, guest_id, timestamp, outcome, note)
  VALUES (
    gen_random_uuid(),
    v_guest.event_id,
    v_guest.id,
    v_now,
    p_outcome,
    COALESCE(p_note, '')
  );

  RETURN to_jsonb(v_guest);
END;
$$;

CREATE OR REPLACE FUNCTION public.undo_guest_checkin(
  p_guest_id uuid,
  p_note text DEFAULT 'تم إلغاء تسجيل الدخول من لوحة التحكم'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := now();
  v_guest public.guests%ROWTYPE;
  v_effective_note text := COALESCE(NULLIF(trim(p_note), ''), 'تم إلغاء تسجيل الدخول من لوحة التحكم');
BEGIN
  UPDATE public.guests
  SET
    checked_in = false,
    checked_in_at = NULL,
    updated_at = v_now
  WHERE id = p_guest_id
  RETURNING * INTO v_guest;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.scan_logs (id, event_id, guest_id, timestamp, outcome, note)
  VALUES (
    gen_random_uuid(),
    v_guest.event_id,
    v_guest.id,
    v_now,
    'undo_checkin',
    v_effective_note
  );

  RETURN to_jsonb(v_guest);
END;
$$;

-- -----------------------------------------------------------------------------
-- 4. Row Level Security (RLS) Policies & Grants
-- -----------------------------------------------------------------------------
-- Note: This organizer dashboard runs without mandatory login by default, so
-- policies currently allow `anon` and `authenticated` access.
-- When adding organizer accounts later, add an `owner_id uuid references auth.users(id)`
-- column to `public.events` and replace USING (true) / WITH CHECK (true) with
-- `USING (auth.uid() = owner_id)` and `WITH CHECK (auth.uid() = owner_id)`
-- (and keep a narrower read-only policy for public `/pass/[code]` lookups).

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scan_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dawati_events_all_access" ON public.events;
CREATE POLICY "dawati_events_all_access"
  ON public.events
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "dawati_guests_all_access" ON public.guests;
CREATE POLICY "dawati_guests_all_access"
  ON public.guests
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "dawati_scan_logs_all_access" ON public.scan_logs;
CREATE POLICY "dawati_scan_logs_all_access"
  ON public.scan_logs
  FOR ALL
  TO anon, authenticated
  USING (true)
  WITH CHECK (true);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.events, public.guests, public.scan_logs TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atomic_checkin_guest(uuid, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_guest_scan_attempt(uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.undo_guest_checkin(uuid, text) TO anon, authenticated;

-- Prompt PostgREST to refresh its schema cache immediately
NOTIFY pgrst, 'reload schema';
