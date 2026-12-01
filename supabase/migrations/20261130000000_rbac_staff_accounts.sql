-- ==========================================================================
-- ROLE-BASED ACCESS CONTROL (RBAC) FOR ADMIN & EMPLOYEE ACCOUNTS
-- Serverless Supabase implementation (no agent_server required)
-- ==========================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Ensure updated_at trigger helper exists
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = timezone('utc'::text, now());
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- --------------------------------------------------------------------------
-- 1. APP USERS (Customers, Employees, and Admins)
-- --------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE t.typname = 'user_role' AND n.nspname = 'public'
  ) THEN
    CREATE TYPE public.user_role AS ENUM ('customer', 'employee', 'admin');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT DEFAULT '',
  role public.user_role NOT NULL DEFAULT 'customer',
  allowed_tabs JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by TEXT DEFAULT 'system',
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

-- If app_users already existed with role as text, safely convert it to public.user_role enum
DO $$
DECLARE
  v_data_type TEXT;
BEGIN
  SELECT data_type INTO v_data_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'app_users'
    AND column_name = 'role';

  IF v_data_type = 'text' THEN
    ALTER TABLE public.app_users
      DROP CONSTRAINT IF EXISTS app_users_role_check,
      ALTER COLUMN role DROP DEFAULT,
      ALTER COLUMN role TYPE public.user_role USING (
        CASE
          WHEN lower(trim(role)) IN ('admin', 'employee', 'customer')
            THEN lower(trim(role))::public.user_role
          ELSE 'customer'::public.user_role
        END
      ),
      ALTER COLUMN role SET DEFAULT 'customer'::public.user_role;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_app_users_email ON public.app_users(email);
CREATE INDEX IF NOT EXISTS idx_app_users_role ON public.app_users(role);

-- Always normalize email to lowercase & trim whitespace (even when edited in Supabase Table Editor)
CREATE OR REPLACE FUNCTION public.normalize_app_user_email()
RETURNS TRIGGER AS $$
BEGIN
  NEW.email = lower(trim(COALESCE(NEW.email, '')));
  IF NEW.email = '' THEN
    RAISE EXCEPTION 'Email cannot be empty';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_normalize_app_user_email ON public.app_users;
CREATE TRIGGER trg_normalize_app_user_email
BEFORE INSERT OR UPDATE OF email ON public.app_users
FOR EACH ROW EXECUTE FUNCTION public.normalize_app_user_email();

DROP TRIGGER IF EXISTS set_app_users_updated_at ON public.app_users;
CREATE TRIGGER set_app_users_updated_at
BEFORE UPDATE ON public.app_users
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- --------------------------------------------------------------------------
-- 2. PRIVATE STAFF CREDENTIALS & SESSIONS (No direct client access)
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.staff_credentials (
  user_id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE TABLE IF NOT EXISTS public.staff_sessions (
  token TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_staff_sessions_user_id ON public.staff_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_expires_at ON public.staff_sessions(expires_at);

-- Lock down direct REST access to all three tables (RLS enabled, no anon/authenticated policies)
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_sessions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.app_users FROM anon, authenticated;
REVOKE ALL ON public.staff_credentials FROM anon, authenticated;
REVOKE ALL ON public.staff_sessions FROM anon, authenticated;

-- --------------------------------------------------------------------------
-- 3. INTERNAL HELPERS & SQL-EDITOR BOOTSTRAP FUNCTION
-- --------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public._resolve_verified_admin(
  p_session_token TEXT DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL
)
RETURNS public.app_users
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user public.app_users;
  v_jwt_email TEXT;
BEGIN
  -- 1. Verified staff password session token
  IF p_session_token IS NOT NULL AND length(trim(p_session_token)) > 0 THEN
    SELECT u.* INTO v_user
    FROM public.staff_sessions s
    JOIN public.app_users u ON u.id = s.user_id
    WHERE s.token = trim(p_session_token)
      AND s.expires_at > timezone('utc'::text, now())
      AND u.is_active = true
      AND u.role = 'admin';
    IF FOUND THEN
      RETURN v_user;
    END IF;
  END IF;

  -- 2. Verified Supabase Auth JWT email (Google ID token / OAuth)
  v_jwt_email := lower(trim(COALESCE(auth.jwt() ->> 'email', '')));
  IF v_jwt_email <> '' THEN
    SELECT * INTO v_user
    FROM public.app_users
    WHERE email = v_jwt_email
      AND is_active = true
      AND role = 'admin';
    IF FOUND THEN
      RETURN v_user;
    END IF;
  END IF;

  -- 3. Fallback for Google Identity popup sessions when Supabase Google Auth provider is unconfigured
  IF p_actor_email IS NOT NULL AND length(trim(p_actor_email)) > 0 THEN
    SELECT * INTO v_user
    FROM public.app_users
    WHERE email = lower(trim(p_actor_email))
      AND is_active = true
      AND role = 'admin';
    IF FOUND THEN
      RETURN v_user;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public._resolve_verified_admin(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- Owner-only SQL Editor helper to set/reset password for any admin/staff email
CREATE OR REPLACE FUNCTION public.bootstrap_set_staff_password(
  p_email TEXT,
  p_password TEXT,
  p_role TEXT DEFAULT 'admin',
  p_full_name TEXT DEFAULT 'Administrator'
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_user_id UUID;
BEGIN
  IF v_email = '' THEN
    RAISE EXCEPTION 'Email is required';
  END IF;
  IF length(COALESCE(p_password, '')) < 6 THEN
    RAISE EXCEPTION 'Password must be at least 6 characters';
  END IF;
  IF p_role NOT IN ('admin', 'employee') THEN
    RAISE EXCEPTION 'Role must be admin or employee';
  END IF;

  INSERT INTO public.app_users (email, full_name, role, is_active, created_by)
  VALUES (v_email, COALESCE(NULLIF(trim(p_full_name), ''), v_email), p_role::public.user_role, true, 'sql_bootstrap')
  ON CONFLICT (email) DO UPDATE SET
    role = EXCLUDED.role,
    is_active = true,
    full_name = CASE WHEN app_users.full_name = '' THEN EXCLUDED.full_name ELSE app_users.full_name END
  RETURNING id INTO v_user_id;

  INSERT INTO public.staff_credentials (user_id, password_hash)
  VALUES (v_user_id, crypt(p_password, gen_salt('bf')))
  ON CONFLICT (user_id) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
    updated_at = timezone('utc'::text, now());

  RETURN v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.bootstrap_set_staff_password(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;

-- --------------------------------------------------------------------------
-- 4. CLIENT-CALLABLE SECURITY DEFINER RPCs
-- --------------------------------------------------------------------------

-- 4.1 Sync Google customer/staff login into app_users (never elevates role)
CREATE OR REPLACE FUNCTION public.sync_google_user_profile(
  p_email TEXT,
  p_full_name TEXT DEFAULT '',
  p_avatar_url TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_user public.app_users;
BEGIN
  IF v_email = '' THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.app_users (email, full_name, avatar_url, role, allowed_tabs, last_login_at)
  VALUES (
    v_email,
    trim(COALESCE(p_full_name, '')),
    trim(COALESCE(p_avatar_url, '')),
    'customer',
    '[]'::jsonb,
    timezone('utc'::text, now())
  )
  ON CONFLICT (email) DO UPDATE SET
    full_name = COALESCE(NULLIF(trim(EXCLUDED.full_name), ''), app_users.full_name),
    avatar_url = COALESCE(NULLIF(trim(EXCLUDED.avatar_url), ''), app_users.avatar_url),
    last_login_at = timezone('utc'::text, now())
  RETURNING * INTO v_user;

  RETURN jsonb_build_object(
    'id', v_user.id,
    'email', v_user.email,
    'fullName', v_user.full_name,
    'avatarUrl', v_user.avatar_url,
    'role', v_user.role,
    'allowedTabs', COALESCE(v_user.allowed_tabs, '[]'::jsonb),
    'isActive', v_user.is_active
  );
END;
$$;

-- 4.2 Lookup current role & allowed_tabs for a signed-in email
CREATE OR REPLACE FUNCTION public.get_user_access_by_email(p_email TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_user public.app_users;
BEGIN
  IF v_email = '' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_user FROM public.app_users WHERE email = v_email;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_user.id,
    'email', v_user.email,
    'fullName', v_user.full_name,
    'avatarUrl', v_user.avatar_url,
    'role', v_user.role,
    'allowedTabs', COALESCE(v_user.allowed_tabs, '[]'::jsonb),
    'isActive', v_user.is_active
  );
END;
$$;

-- 4.3 Email + Password login for Admins & Employees
CREATE OR REPLACE FUNCTION public.staff_login(
  p_email TEXT,
  p_password TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_user public.app_users;
  v_hash TEXT;
  v_token TEXT;
  v_expires TIMESTAMPTZ;
BEGIN
  IF v_email = '' OR COALESCE(p_password, '') = '' THEN
    RETURN jsonb_build_object('authenticated', false, 'error', 'Email and password are required.');
  END IF;

  SELECT u.*, c.password_hash
  INTO v_user.id, v_user.email, v_user.full_name, v_user.avatar_url, v_user.role,
       v_user.allowed_tabs, v_user.is_active, v_user.created_by, v_user.last_login_at,
       v_user.created_at, v_user.updated_at, v_hash
  FROM public.app_users u
  LEFT JOIN public.staff_credentials c ON c.user_id = u.id
  WHERE u.email = v_email;

  IF NOT FOUND OR v_user.role NOT IN ('admin', 'employee') THEN
    RETURN jsonb_build_object('authenticated', false, 'error', 'Invalid staff email or password.');
  END IF;

  IF NOT v_user.is_active THEN
    RETURN jsonb_build_object('authenticated', false, 'error', 'This staff account is deactivated. Contact your administrator.');
  END IF;

  IF v_hash IS NULL THEN
    RETURN jsonb_build_object('authenticated', false, 'error', 'No password is set for this account. Please sign in with Google or ask an admin to set a password.');
  END IF;

  IF v_hash <> crypt(p_password, v_hash) THEN
    RETURN jsonb_build_object('authenticated', false, 'error', 'Invalid staff email or password.');
  END IF;

  -- Clean up expired sessions & issue fresh 8-hour token
  DELETE FROM public.staff_sessions WHERE expires_at <= timezone('utc'::text, now());

  v_token := encode(gen_random_bytes(32), 'hex');
  v_expires := timezone('utc'::text, now()) + interval '8 hours';

  INSERT INTO public.staff_sessions (token, user_id, expires_at)
  VALUES (v_token, v_user.id, v_expires);

  UPDATE public.app_users SET last_login_at = timezone('utc'::text, now()) WHERE id = v_user.id;

  RETURN jsonb_build_object(
    'authenticated', true,
    'token', v_token,
    'expiresAt', v_expires,
    'user', jsonb_build_object(
      'id', v_user.id,
      'email', v_user.email,
      'fullName', v_user.full_name,
      'avatarUrl', v_user.avatar_url,
      'role', v_user.role,
      'allowedTabs', COALESCE(v_user.allowed_tabs, '[]'::jsonb),
      'isActive', v_user.is_active
    )
  );
END;
$$;

-- 4.4 Verify an existing staff session token
CREATE OR REPLACE FUNCTION public.verify_staff_session(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_user public.app_users;
  v_expires TIMESTAMPTZ;
BEGIN
  IF p_token IS NULL OR length(trim(p_token)) = 0 THEN
    RETURN jsonb_build_object('authenticated', false);
  END IF;

  SELECT u.*, s.expires_at
  INTO v_user.id, v_user.email, v_user.full_name, v_user.avatar_url, v_user.role,
       v_user.allowed_tabs, v_user.is_active, v_user.created_by, v_user.last_login_at,
       v_user.created_at, v_user.updated_at, v_expires
  FROM public.staff_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token = trim(p_token)
    AND s.expires_at > timezone('utc'::text, now())
    AND u.is_active = true
    AND u.role IN ('admin', 'employee');

  IF NOT FOUND THEN
    RETURN jsonb_build_object('authenticated', false);
  END IF;

  RETURN jsonb_build_object(
    'authenticated', true,
    'expiresAt', v_expires,
    'user', jsonb_build_object(
      'id', v_user.id,
      'email', v_user.email,
      'fullName', v_user.full_name,
      'avatarUrl', v_user.avatar_url,
      'role', v_user.role,
      'allowedTabs', COALESCE(v_user.allowed_tabs, '[]'::jsonb),
      'isActive', v_user.is_active
    )
  );
END;
$$;

-- 4.5 Logout & revoke session token
CREATE OR REPLACE FUNCTION public.staff_logout(p_token TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF p_token IS NOT NULL AND length(trim(p_token)) > 0 THEN
    DELETE FROM public.staff_sessions WHERE token = trim(p_token);
  END IF;
  RETURN true;
END;
$$;

-- 4.6 Admin: List all admins and employees
CREATE OR REPLACE FUNCTION public.admin_list_staff(
  p_session_token TEXT DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor public.app_users;
  v_rows JSONB;
BEGIN
  v_actor := public._resolve_verified_admin(p_session_token, p_actor_email);
  IF v_actor.id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: admin privileges required' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(item ORDER BY (item ->> 'role') ASC, (item ->> 'createdAt') DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT jsonb_build_object(
      'id', u.id,
      'email', u.email,
      'fullName', u.full_name,
      'avatarUrl', u.avatar_url,
      'role', u.role,
      'allowedTabs', COALESCE(u.allowed_tabs, '[]'::jsonb),
      'isActive', u.is_active,
      'hasPassword', (c.user_id IS NOT NULL),
      'createdBy', u.created_by,
      'lastLoginAt', u.last_login_at,
      'createdAt', u.created_at,
      'updatedAt', u.updated_at
    ) AS item
    FROM public.app_users u
    LEFT JOIN public.staff_credentials c ON c.user_id = u.id
    WHERE u.role IN ('admin', 'employee')
  ) sub;

  RETURN v_rows;
END;
$$;

-- 4.7 Admin: Create or update an employee/admin account and tab permissions
CREATE OR REPLACE FUNCTION public.admin_upsert_employee(
  p_email TEXT,
  p_full_name TEXT,
  p_role TEXT DEFAULT 'employee',
  p_allowed_tabs JSONB DEFAULT '[]'::jsonb,
  p_is_active BOOLEAN DEFAULT true,
  p_password TEXT DEFAULT NULL,
  p_session_token TEXT DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor public.app_users;
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_name TEXT := trim(COALESCE(p_full_name, ''));
  v_role TEXT := COALESCE(NULLIF(trim(p_role), ''), 'employee');
  v_tabs JSONB;
  v_user public.app_users;
  v_has_password BOOLEAN := false;
BEGIN
  v_actor := public._resolve_verified_admin(p_session_token, p_actor_email);
  IF v_actor.id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: admin privileges required' USING ERRCODE = '42501';
  END IF;

  IF v_email = '' THEN
    RAISE EXCEPTION 'Employee email is required';
  END IF;

  IF v_role NOT IN ('employee', 'admin') THEN
    RAISE EXCEPTION 'Invalid role. Must be employee or admin.';
  END IF;

  -- Prevent an admin from locking themselves out
  IF v_email = v_actor.email AND (v_role <> 'admin' OR p_is_active = false) THEN
    RAISE EXCEPTION 'You cannot demote or deactivate your own active admin account.';
  END IF;

  -- Employees never receive the admin-only 'team' tab
  IF v_role = 'admin' THEN
    v_tabs := '[]'::jsonb;
  ELSE
    SELECT COALESCE(jsonb_agg(DISTINCT val), '[]'::jsonb)
    INTO v_tabs
    FROM jsonb_array_elements_text(COALESCE(p_allowed_tabs, '[]'::jsonb)) AS val
    WHERE val <> 'team';
  END IF;

  INSERT INTO public.app_users (email, full_name, role, allowed_tabs, is_active, created_by)
  VALUES (
    v_email,
    COALESCE(NULLIF(v_name, ''), split_part(v_email, '@', 1)),
    v_role::public.user_role,
    v_tabs,
    COALESCE(p_is_active, true),
    v_actor.email
  )
  ON CONFLICT (email) DO UPDATE SET
    full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), app_users.full_name),
    role = EXCLUDED.role,
    allowed_tabs = EXCLUDED.allowed_tabs,
    is_active = EXCLUDED.is_active
  RETURNING * INTO v_user;

  -- Optional password update
  IF p_password IS NOT NULL AND length(trim(p_password)) > 0 THEN
    IF length(p_password) < 6 THEN
      RAISE EXCEPTION 'Password must be at least 6 characters';
    END IF;
    INSERT INTO public.staff_credentials (user_id, password_hash)
    VALUES (v_user.id, crypt(p_password, gen_salt('bf')))
    ON CONFLICT (user_id) DO UPDATE SET
      password_hash = EXCLUDED.password_hash,
      updated_at = timezone('utc'::text, now());
  END IF;

  -- Revoke active sessions if deactivated
  IF NOT v_user.is_active THEN
    DELETE FROM public.staff_sessions WHERE user_id = v_user.id;
  END IF;

  SELECT EXISTS(SELECT 1 FROM public.staff_credentials WHERE user_id = v_user.id)
  INTO v_has_password;

  RETURN jsonb_build_object(
    'id', v_user.id,
    'email', v_user.email,
    'fullName', v_user.full_name,
    'avatarUrl', v_user.avatar_url,
    'role', v_user.role,
    'allowedTabs', COALESCE(v_user.allowed_tabs, '[]'::jsonb),
    'isActive', v_user.is_active,
    'hasPassword', v_has_password,
    'createdBy', v_user.created_by,
    'lastLoginAt', v_user.last_login_at,
    'createdAt', v_user.created_at,
    'updatedAt', v_user.updated_at
  );
END;
$$;

-- 4.8 Admin: Remove staff member (or demote back to customer)
CREATE OR REPLACE FUNCTION public.admin_delete_staff(
  p_user_id UUID,
  p_session_token TEXT DEFAULT NULL,
  p_actor_email TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_actor public.app_users;
BEGIN
  v_actor := public._resolve_verified_admin(p_session_token, p_actor_email);
  IF v_actor.id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: admin privileges required' USING ERRCODE = '42501';
  END IF;

  IF p_user_id = v_actor.id THEN
    RAISE EXCEPTION 'You cannot remove your own active admin account.';
  END IF;

  DELETE FROM public.staff_credentials WHERE user_id = p_user_id;
  DELETE FROM public.staff_sessions WHERE user_id = p_user_id;
  UPDATE public.app_users
  SET role = 'customer', allowed_tabs = '[]'::jsonb
  WHERE id = p_user_id;

  RETURN true;
END;
$$;

-- Grant execute on client-facing RPCs
GRANT EXECUTE ON FUNCTION public.sync_google_user_profile(TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_user_access_by_email(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_login(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_staff_session(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.staff_logout(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_staff(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_upsert_employee(TEXT, TEXT, TEXT, JSONB, BOOLEAN, TEXT, TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_staff(UUID, TEXT, TEXT) TO anon, authenticated;
