-- ==========================================================================
-- CONVERT app_users.role FROM text TO PostgreSQL ENUM (public.user_role)
-- Enables a native dropdown ('customer', 'employee', 'admin') in Supabase Table Editor
-- ==========================================================================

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

-- Update RPCs that cast TEXT role parameters into public.user_role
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
  VALUES (
    v_email,
    COALESCE(NULLIF(trim(p_full_name), ''), v_email),
    p_role::public.user_role,
    true,
    'sql_bootstrap'
  )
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

  IF v_email = v_actor.email AND (v_role <> 'admin' OR p_is_active = false) THEN
    RAISE EXCEPTION 'You cannot demote or deactivate your own active admin account.';
  END IF;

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

GRANT EXECUTE ON FUNCTION public.admin_upsert_employee(TEXT, TEXT, TEXT, JSONB, BOOLEAN, TEXT, TEXT, TEXT) TO anon, authenticated;
