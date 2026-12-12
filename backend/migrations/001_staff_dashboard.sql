-- Rerunnable Supabase schema and RLS migration for the staff dashboard.
-- Existing rows are retained; incompatible enum/data types fail with an
-- explicit error rather than being silently discarded.

DO $$
BEGIN
    IF to_regtype('public.profile_role') IS NULL THEN
        CREATE TYPE public.profile_role AS ENUM ('citizen', 'staff', 'admin');
    ELSIF (
        SELECT typtype <> 'e'
        FROM pg_type
        WHERE oid = to_regtype('public.profile_role')
    ) THEN
        RAISE EXCEPTION 'public.profile_role exists but is not an enum';
    END IF;

    IF to_regtype('public.department') IS NULL THEN
        CREATE TYPE public.department AS ENUM ('GBA', 'BSWML', 'BESCOM', 'BWSSB', 'SWD');
    ELSIF (
        SELECT typtype <> 'e'
        FROM pg_type
        WHERE oid = to_regtype('public.department')
    ) THEN
        RAISE EXCEPTION 'public.department exists but is not an enum';
    END IF;

    IF EXISTS (
        SELECT required.label
        FROM (VALUES ('citizen'), ('staff'), ('admin')) AS required(label)
        WHERE NOT EXISTS (
            SELECT 1
            FROM pg_enum
            WHERE enumtypid = to_regtype('public.profile_role')
              AND enumlabel = required.label
        )
    ) THEN
        RAISE EXCEPTION 'public.profile_role must contain citizen, staff, and admin';
    END IF;

    IF EXISTS (
        SELECT required.label
        FROM (VALUES ('GBA'), ('BSWML'), ('BESCOM'), ('BWSSB'), ('SWD')) AS required(label)
        WHERE NOT EXISTS (
            SELECT 1
            FROM pg_enum
            WHERE enumtypid = to_regtype('public.department')
              AND enumlabel = required.label
        )
    ) THEN
        RAISE EXCEPTION 'public.department must contain GBA, BSWML, BESCOM, BWSSB, and SWD';
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.profiles (
    id uuid PRIMARY KEY,
    email text NOT NULL,
    display_name text NOT NULL,
    role public.profile_role NOT NULL DEFAULT 'citizen',
    department public.department,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS email text,
    ADD COLUMN IF NOT EXISTS display_name text,
    ADD COLUMN IF NOT EXISTS role public.profile_role,
    ADD COLUMN IF NOT EXISTS department public.department,
    ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

DO $$
DECLARE
    id_type text;
    role_type text;
    role_schema text;
    department_type text;
    department_schema text;
BEGIN
    SELECT udt_name INTO id_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'id';
    IF id_type IS DISTINCT FROM 'uuid' THEN
        RAISE EXCEPTION 'public.profiles.id must be uuid; no rows were changed';
    END IF;

    SELECT udt_name, udt_schema INTO role_type, role_schema
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'role';
    IF role_type IS DISTINCT FROM 'profile_role' OR role_schema IS DISTINCT FROM 'public' THEN
        IF EXISTS (
            SELECT 1 FROM public.profiles
            WHERE role::text NOT IN ('citizen', 'staff', 'admin')
        ) THEN
            RAISE EXCEPTION 'public.profiles.role has values outside citizen/staff/admin';
        END IF;
        ALTER TABLE public.profiles ALTER COLUMN role DROP DEFAULT;
        ALTER TABLE public.profiles
            ALTER COLUMN role TYPE public.profile_role
            USING role::text::public.profile_role;
    END IF;

    SELECT udt_name, udt_schema INTO department_type, department_schema
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'department';
    IF department_type IS DISTINCT FROM 'department'
       OR department_schema IS DISTINCT FROM 'public' THEN
        IF EXISTS (
            SELECT 1 FROM public.profiles
            WHERE department IS NOT NULL
              AND department::text NOT IN ('GBA', 'BSWML', 'BESCOM', 'BWSSB', 'SWD')
        ) THEN
            RAISE EXCEPTION 'public.profiles.department has an unsupported value';
        END IF;
        ALTER TABLE public.profiles ALTER COLUMN department DROP DEFAULT;
        ALTER TABLE public.profiles
            ALTER COLUMN department TYPE public.department
            USING department::text::public.department;
    END IF;
END;
$$;

UPDATE public.profiles AS profile
SET email = COALESCE(auth_user.email, 'unknown+' || profile.id::text || '@invalid.local')
FROM auth.users AS auth_user
WHERE profile.id = auth_user.id AND profile.email IS NULL;

UPDATE public.profiles
SET email = 'unknown+' || id::text || '@invalid.local'
WHERE email IS NULL;

UPDATE public.profiles AS profile
SET display_name = COALESCE(
    NULLIF(auth_user.raw_user_meta_data ->> 'display_name', ''),
    profile.email
)
FROM auth.users AS auth_user
WHERE profile.id = auth_user.id AND profile.display_name IS NULL;

UPDATE public.profiles
SET display_name = email
WHERE display_name IS NULL;

UPDATE public.profiles
SET role = 'citizen'
WHERE role IS NULL;

ALTER TABLE public.profiles
    ALTER COLUMN email SET NOT NULL,
    ALTER COLUMN display_name SET NOT NULL,
    ALTER COLUMN role SET DEFAULT 'citizen',
    ALTER COLUMN role SET NOT NULL,
    ALTER COLUMN created_at SET DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS profiles_id_staff_dashboard_uidx
    ON public.profiles (id);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint AS constraint_row
        JOIN pg_attribute AS profile_id
          ON profile_id.attrelid = constraint_row.conrelid
         AND profile_id.attname = 'id'
        WHERE constraint_row.conrelid = 'public.profiles'::regclass
          AND constraint_row.confrelid = 'auth.users'::regclass
          AND constraint_row.contype = 'f'
          AND constraint_row.conkey = ARRAY[profile_id.attnum]::smallint[]
    ) THEN
        ALTER TABLE public.profiles
            ADD CONSTRAINT profiles_auth_user_fkey
            FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE NOT VALID;
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_profile_for_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (id, email, display_name, role)
    VALUES (
        NEW.id,
        COALESCE(NEW.email, 'unknown+' || NEW.id::text || '@invalid.local'),
        COALESCE(
            NULLIF(NEW.raw_user_meta_data ->> 'display_name', ''),
            NEW.email,
            'Citizen'
        ),
        'citizen'
    )
    ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_profile ON auth.users;
CREATE TRIGGER on_auth_user_created_profile
AFTER INSERT OR UPDATE OF email ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.create_profile_for_auth_user();

INSERT INTO public.profiles (id, email, display_name, role)
SELECT id,
       COALESCE(email, 'unknown+' || id::text || '@invalid.local'),
       COALESCE(NULLIF(raw_user_meta_data ->> 'display_name', ''), email, 'Citizen'),
       'citizen'
FROM auth.users
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.user_preferences (
    user_id text PRIMARY KEY,
    district text NOT NULL,
    area text NOT NULL,
    latitude double precision NOT NULL,
    longitude double precision NOT NULL,
    language text NOT NULL,
    is_online boolean NOT NULL DEFAULT true
);

-- Keep any legacy preferences, but remove their obsolete custom-users FK so
-- Supabase Auth UUIDs can be stored without deleting legacy rows.
DO $$
DECLARE
    constraint_name text;
BEGIN
    IF to_regclass('public.user_preferences') IS NOT NULL
       AND to_regclass('public.users') IS NOT NULL THEN
        FOR constraint_name IN
            SELECT constraint_row.conname
            FROM pg_constraint AS constraint_row
            WHERE constraint_row.conrelid = 'public.user_preferences'::regclass
              AND constraint_row.contype = 'f'
              AND constraint_row.confrelid = 'public.users'::regclass
        LOOP
            EXECUTE format(
                'ALTER TABLE public.user_preferences DROP CONSTRAINT %I',
                constraint_name
            );
        END LOOP;
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.reports (
    id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    created_at timestamptz NOT NULL DEFAULT now(),
    payload text NOT NULL DEFAULT '{}',
    user_id uuid,
    title text,
    description text,
    image_url text,
    district text,
    ward text,
    street text,
    latitude double precision,
    longitude double precision,
    ai_tag text,
    ai_confidence integer,
    status text NOT NULL DEFAULT 'pending',
    severity integer,
    type text,
    priority text,
    upvote_count integer NOT NULL DEFAULT 0,
    assigned_to uuid,
    resolved_at timestamptz,
    resolution_note text,
    resolution_image_url text
);

CREATE OR REPLACE FUNCTION public.try_parse_jsonb(value text)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
    RETURN value::jsonb;
EXCEPTION WHEN others THEN
    RETURN '{}'::jsonb;
END;
$$;
REVOKE ALL ON FUNCTION public.try_parse_jsonb(text) FROM PUBLIC;

ALTER TABLE public.reports
    ADD COLUMN IF NOT EXISTS id text DEFAULT gen_random_uuid()::text,
    ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
    ADD COLUMN IF NOT EXISTS payload text DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS user_id uuid,
    ADD COLUMN IF NOT EXISTS title text,
    ADD COLUMN IF NOT EXISTS description text,
    ADD COLUMN IF NOT EXISTS image_url text,
    ADD COLUMN IF NOT EXISTS district text,
    ADD COLUMN IF NOT EXISTS ward text,
    ADD COLUMN IF NOT EXISTS street text,
    ADD COLUMN IF NOT EXISTS latitude double precision,
    ADD COLUMN IF NOT EXISTS longitude double precision,
    ADD COLUMN IF NOT EXISTS ai_tag text,
    ADD COLUMN IF NOT EXISTS ai_confidence integer,
    ADD COLUMN IF NOT EXISTS status text,
    ADD COLUMN IF NOT EXISTS severity integer,
    ADD COLUMN IF NOT EXISTS type text,
    ADD COLUMN IF NOT EXISTS priority text,
    ADD COLUMN IF NOT EXISTS upvote_count integer DEFAULT 0,
    ADD COLUMN IF NOT EXISTS assigned_to uuid,
    ADD COLUMN IF NOT EXISTS resolved_at timestamptz,
    ADD COLUMN IF NOT EXISTS resolution_note text,
    ADD COLUMN IF NOT EXISTS resolution_image_url text;

DO $$
DECLARE
    status_type text;
    id_type text;
    created_at_type text;
    payload_type text;
BEGIN
    SELECT data_type INTO status_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reports' AND column_name = 'status';
    IF status_type = 'USER-DEFINED' THEN
        ALTER TABLE public.reports ALTER COLUMN status DROP DEFAULT;
        ALTER TABLE public.reports
            ALTER COLUMN status TYPE text USING status::text;
    END IF;

    UPDATE public.reports AS report
    SET title = COALESCE(report.title, public.try_parse_jsonb(report.payload::text) ->> 'title'),
        description = COALESCE(report.description, public.try_parse_jsonb(report.payload::text) ->> 'description'),
        image_url = COALESCE(report.image_url, public.try_parse_jsonb(report.payload::text) ->> 'imageUrl'),
        district = COALESCE(report.district, public.try_parse_jsonb(report.payload::text) ->> 'district'),
        ward = COALESCE(report.ward, public.try_parse_jsonb(report.payload::text) ->> 'ward'),
        street = COALESCE(report.street, public.try_parse_jsonb(report.payload::text) ->> 'street'),
        latitude = COALESCE(
            report.latitude,
            (public.try_parse_jsonb(report.payload::text) #>> '{coordinates,lat}')::double precision
        ),
        longitude = COALESCE(
            report.longitude,
            (public.try_parse_jsonb(report.payload::text) #>> '{coordinates,lng}')::double precision
        ),
        ai_tag = COALESCE(report.ai_tag, public.try_parse_jsonb(report.payload::text) ->> 'aiTag'),
        ai_confidence = COALESCE(
            report.ai_confidence,
            NULLIF(public.try_parse_jsonb(report.payload::text) ->> 'aiConfidence', '')::integer
        ),
        status = CASE
            WHEN report.status IS NULL OR report.status = 'submitted' THEN
                CASE public.try_parse_jsonb(report.payload::text) ->> 'status'
                    WHEN 'submitted' THEN 'in_progress'
                    ELSE COALESCE(public.try_parse_jsonb(report.payload::text) ->> 'status', 'pending')
                END
            ELSE report.status
        END,
        severity = COALESCE(
            report.severity,
            NULLIF(public.try_parse_jsonb(report.payload::text) ->> 'severity', '')::integer
        ),
        type = COALESCE(report.type, public.try_parse_jsonb(report.payload::text) ->> 'type'),
        priority = COALESCE(report.priority, public.try_parse_jsonb(report.payload::text) ->> 'priority'),
        upvote_count = GREATEST(
            COALESCE(report.upvote_count, 0),
            COALESCE(NULLIF(public.try_parse_jsonb(report.payload::text) ->> 'upvotes', '')::integer, 0)
        );

    UPDATE public.reports
    SET status = 'pending'
    WHERE status IS NULL;

    ALTER TABLE public.reports
        ALTER COLUMN status SET DEFAULT 'pending',
        ALTER COLUMN status SET NOT NULL,
        ALTER COLUMN upvote_count SET DEFAULT 0;

    SELECT data_type INTO id_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reports' AND column_name = 'id';
    IF id_type = 'text' OR id_type = 'character varying' THEN
        ALTER TABLE public.reports ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
    ELSIF id_type = 'uuid' THEN
        ALTER TABLE public.reports ALTER COLUMN id SET DEFAULT gen_random_uuid();
    END IF;

    SELECT data_type INTO created_at_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reports' AND column_name = 'created_at';
    IF created_at_type = 'text' OR created_at_type = 'character varying' THEN
        ALTER TABLE public.reports ALTER COLUMN created_at SET DEFAULT now()::text;
    ELSE
        ALTER TABLE public.reports ALTER COLUMN created_at SET DEFAULT now();
    END IF;

    SELECT data_type INTO payload_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'reports' AND column_name = 'payload';
    IF payload_type = 'text' OR payload_type = 'character varying' THEN
        ALTER TABLE public.reports ALTER COLUMN payload SET DEFAULT '{}';
    ELSIF payload_type = 'jsonb' THEN
        ALTER TABLE public.reports ALTER COLUMN payload SET DEFAULT '{}'::jsonb;
    END IF;
END;
$$;

-- Re-run the backfill after defining the safe JSON parser. It only fills null
-- normalized columns and leaves the original payload untouched.
UPDATE public.reports AS report
SET title = COALESCE(report.title, public.try_parse_jsonb(report.payload::text) ->> 'title'),
    type = COALESCE(report.type, public.try_parse_jsonb(report.payload::text) ->> 'type'),
    ward = COALESCE(report.ward, public.try_parse_jsonb(report.payload::text) ->> 'ward'),
    priority = COALESCE(report.priority, public.try_parse_jsonb(report.payload::text) ->> 'priority'),
    status = CASE
        WHEN report.status = 'submitted' THEN 'in_progress'
        ELSE report.status
    END;

CREATE INDEX IF NOT EXISTS reports_created_at_staff_dashboard_idx
    ON public.reports (created_at DESC);
CREATE INDEX IF NOT EXISTS reports_status_staff_dashboard_idx
    ON public.reports (status);
CREATE INDEX IF NOT EXISTS reports_assigned_to_staff_dashboard_idx
    ON public.reports (assigned_to);

CREATE TABLE IF NOT EXISTS public.comments (
    id text PRIMARY KEY,
    report_id text NOT NULL,
    user_id uuid,
    author text NOT NULL,
    text text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.comments
    ADD COLUMN IF NOT EXISTS id text DEFAULT gen_random_uuid()::text,
    ADD COLUMN IF NOT EXISTS report_id text,
    ADD COLUMN IF NOT EXISTS user_id uuid,
    ADD COLUMN IF NOT EXISTS author text,
    ADD COLUMN IF NOT EXISTS text text,
    ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

DO $$
DECLARE
    id_type text;
BEGIN
    SELECT data_type INTO id_type
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'comments' AND column_name = 'id';
    IF id_type = 'text' OR id_type = 'character varying' THEN
        ALTER TABLE public.comments ALTER COLUMN id SET DEFAULT gen_random_uuid()::text;
    ELSIF id_type = 'uuid' THEN
        ALTER TABLE public.comments ALTER COLUMN id SET DEFAULT gen_random_uuid();
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS public.upvotes (
    report_id text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (report_id, user_id)
);

ALTER TABLE public.upvotes
    ADD COLUMN IF NOT EXISTS report_id text,
    ADD COLUMN IF NOT EXISTS user_id uuid,
    ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

CREATE TABLE IF NOT EXISTS public.report_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    report_id text NOT NULL,
    actor_id uuid NOT NULL,
    action text NOT NULL,
    old_status text,
    new_status text,
    note text,
    created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.report_events
    ADD COLUMN IF NOT EXISTS id uuid DEFAULT gen_random_uuid(),
    ADD COLUMN IF NOT EXISTS report_id text,
    ADD COLUMN IF NOT EXISTS actor_id uuid,
    ADD COLUMN IF NOT EXISTS action text,
    ADD COLUMN IF NOT EXISTS old_status text,
    ADD COLUMN IF NOT EXISTS new_status text,
    ADD COLUMN IF NOT EXISTS note text,
    ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS comments_report_created_staff_dashboard_idx
    ON public.comments (report_id, created_at);
CREATE INDEX IF NOT EXISTS report_events_report_created_staff_dashboard_idx
    ON public.report_events (report_id, created_at);

CREATE OR REPLACE FUNCTION public.current_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT role::text
    FROM public.profiles
    WHERE id::text = auth.uid()::text
$$;

CREATE OR REPLACE FUNCTION public.current_department()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT department::text
    FROM public.profiles
    WHERE id::text = auth.uid()::text
$$;

CREATE OR REPLACE FUNCTION public.report_matches_current_department(report_type text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT CASE lower(COALESCE(report_type, ''))
        WHEN 'garbage' THEN public.current_department() = 'BSWML'
        WHEN 'streetlight' THEN public.current_department() = 'BESCOM'
        WHEN 'water' THEN public.current_department() = 'BWSSB'
        WHEN 'drainage' THEN public.current_department() = 'SWD'
        ELSE public.current_department() = 'GBA'
    END
$$;

REVOKE ALL ON FUNCTION public.current_role() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.current_department() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.report_matches_current_department(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_department() TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_matches_current_department(text) TO authenticated;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upvotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_events ENABLE ROW LEVEL SECURITY;

-- Remove old policies on these tables so permissive policies from an earlier
-- setup cannot accidentally broaden access.
DO $$
DECLARE
    existing_policy record;
BEGIN
    FOR existing_policy IN
        SELECT schemaname, tablename, policyname
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename IN ('profiles', 'reports', 'comments', 'upvotes', 'report_events')
    LOOP
        EXECUTE format(
            'DROP POLICY IF EXISTS %I ON %I.%I',
            existing_policy.policyname,
            existing_policy.schemaname,
            existing_policy.tablename
        );
    END LOOP;
END;
$$;

DROP POLICY IF EXISTS profiles_read_self ON public.profiles;
CREATE POLICY profiles_read_self ON public.profiles
FOR SELECT TO authenticated
USING (id::text = auth.uid()::text);

DROP POLICY IF EXISTS profiles_update_self ON public.profiles;
CREATE POLICY profiles_update_self ON public.profiles
FOR UPDATE TO authenticated
USING (id::text = auth.uid()::text)
WITH CHECK (id::text = auth.uid()::text);

DROP POLICY IF EXISTS reports_read_authenticated ON public.reports;
CREATE POLICY reports_read_authenticated ON public.reports
FOR SELECT TO authenticated
USING (
    public.current_role() IN ('citizen', 'admin')
    OR (
        public.current_role() = 'staff'
        AND public.report_matches_current_department(type)
    )
);

DROP POLICY IF EXISTS reports_insert_citizen ON public.reports;
CREATE POLICY reports_insert_citizen ON public.reports
FOR INSERT TO authenticated
WITH CHECK (
    user_id::text = auth.uid()::text
    AND public.current_role() = 'citizen'
);

DROP POLICY IF EXISTS reports_update_staff_or_admin ON public.reports;
CREATE POLICY reports_update_staff_or_admin ON public.reports
FOR UPDATE TO authenticated
USING (
    public.current_role() = 'admin'
    OR (
        public.current_role() = 'staff'
        AND public.report_matches_current_department(type)
    )
)
WITH CHECK (
    public.current_role() = 'admin'
    OR (
        public.current_role() = 'staff'
        AND public.report_matches_current_department(type)
    )
);

DROP POLICY IF EXISTS comments_read_authenticated ON public.comments;
CREATE POLICY comments_read_authenticated ON public.comments
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS comments_insert_self ON public.comments;
CREATE POLICY comments_insert_self ON public.comments
FOR INSERT TO authenticated
WITH CHECK (user_id::text = auth.uid()::text);

DROP POLICY IF EXISTS comments_delete_self ON public.comments;
CREATE POLICY comments_delete_self ON public.comments
FOR DELETE TO authenticated
USING (user_id::text = auth.uid()::text);

DROP POLICY IF EXISTS upvotes_read_authenticated ON public.upvotes;
CREATE POLICY upvotes_read_authenticated ON public.upvotes
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS upvotes_insert_self ON public.upvotes;
CREATE POLICY upvotes_insert_self ON public.upvotes
FOR INSERT TO authenticated
WITH CHECK (user_id::text = auth.uid()::text);

DROP POLICY IF EXISTS upvotes_delete_self ON public.upvotes;
CREATE POLICY upvotes_delete_self ON public.upvotes
FOR DELETE TO authenticated
USING (user_id::text = auth.uid()::text);

DROP POLICY IF EXISTS report_events_read_staff_or_admin ON public.report_events;
CREATE POLICY report_events_read_staff_or_admin ON public.report_events
FOR SELECT TO authenticated
USING (
    public.current_role() = 'admin'
    OR (
        public.current_role() = 'staff'
        AND EXISTS (
            SELECT 1
            FROM public.reports AS report
            WHERE report.id::text = report_events.report_id::text
              AND public.report_matches_current_department(report.type)
        )
    )
);

REVOKE ALL ON public.profiles, public.reports, public.comments,
    public.upvotes, public.report_events FROM PUBLIC, anon, authenticated;

-- Table-level revokes do not clear older column-level grants. Clear those too
-- before applying the narrow grants below.
DO $$
DECLARE
    target_table text;
    column_list text;
BEGIN
    FOREACH target_table IN ARRAY ARRAY[
        'profiles', 'reports', 'comments', 'upvotes', 'report_events'
    ] LOOP
        SELECT string_agg(format('%I', attribute.attname), ', ')
        INTO column_list
        FROM pg_attribute AS attribute
        WHERE attribute.attrelid = format('public.%I', target_table)::regclass
          AND attribute.attnum > 0
          AND NOT attribute.attisdropped;

        EXECUTE format(
            'REVOKE ALL (%s) ON TABLE public.%I FROM PUBLIC, anon, authenticated',
            column_list,
            target_table
        );
    END LOOP;
END;
$$;

GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (display_name) ON public.profiles TO authenticated;

GRANT SELECT ON public.reports TO authenticated;
GRANT INSERT (user_id, title, description, image_url, district, ward, street,
              latitude, longitude, ai_tag, ai_confidence, severity, type, priority)
ON public.reports TO authenticated;
GRANT UPDATE (status, assigned_to, resolved_at, resolution_note, resolution_image_url)
ON public.reports TO authenticated;

GRANT SELECT, INSERT, DELETE ON public.comments TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.upvotes TO authenticated;
GRANT SELECT ON public.report_events TO authenticated;

-- Apply RLS to every ordinary or partitioned table currently in public. Tables
-- other than the five above intentionally have no client policies (default deny).
DO $$
DECLARE
    public_table record;
BEGIN
    FOR public_table IN
        SELECT schemaname, tablename
        FROM pg_tables
        WHERE schemaname = 'public'
    LOOP
        EXECUTE format(
            'ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY',
            public_table.schemaname,
            public_table.tablename
        );
    END LOOP;
END;
$$;

-- Lock legacy custom-auth tables if present. The backend/service connection
-- continues to own access; anon/authenticated clients cannot read credentials.
DO $$
DECLARE
    legacy_table text;
BEGIN
    FOREACH legacy_table IN ARRAY ARRAY[
        'users',
        'sessions',
        'email_verification_tokens',
        'user_preferences',
        'report_upvotes'
    ] LOOP
        IF to_regclass(format('public.%I', legacy_table)) IS NOT NULL THEN
            EXECUTE format(
                'REVOKE ALL ON TABLE public.%I FROM anon, authenticated',
                legacy_table
            );
        END IF;
    END LOOP;
END;
$$;
