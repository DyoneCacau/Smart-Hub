-- Equipe (funções e usuários) e isenção de funcionário em R$ 0,00 com pagamento registrado.
-- Rode no SQL Editor do projeto do Smart Hub. Pode ser executado de novo.

CREATE TABLE IF NOT EXISTS public.clinic_job_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, name)
);

CREATE TABLE IF NOT EXISTS public.clinic_member_jobs (
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES public.clinic_job_roles(id) ON DELETE RESTRICT,
  PRIMARY KEY (clinic_id, user_id)
);

ALTER TABLE public.clinic_job_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_member_jobs ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.provision_user_account(_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_skip TEXT;
BEGIN
  SELECT COALESCE(u.raw_user_meta_data->>'skip_auto_clinic', '') INTO v_skip
  FROM auth.users u
  WHERE u.id = _user_id;

  INSERT INTO public.profiles (user_id, name, email)
  SELECT
    u.id,
    COALESCE(NULLIF(trim(u.raw_user_meta_data->>'name'), ''), split_part(COALESCE(u.email, ''), '@', 1)),
    COALESCE(u.email, '')
  FROM auth.users u
  WHERE u.id = _user_id
  ON CONFLICT (user_id) DO NOTHING;

  IF v_skip = 'true' THEN
    RETURN;
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (_user_id, 'admin')
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.clinics (owner_id)
  VALUES (_user_id)
  ON CONFLICT (owner_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_clinic_team()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
BEGIN
  v_clinic := public.assert_clinic_owner();

  INSERT INTO public.clinic_job_roles (clinic_id, name)
  SELECT v_clinic, role_name
  FROM unnest(ARRAY['Recepcionista', 'Gerente', 'Professor', 'Estagiário']) AS role_name
  WHERE NOT EXISTS (SELECT 1 FROM public.clinic_job_roles WHERE clinic_id = v_clinic)
  ON CONFLICT (clinic_id, name) DO NOTHING;

  RETURN jsonb_build_object(
    'roles', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) ORDER BY r.name)
      FROM public.clinic_job_roles r
      WHERE r.clinic_id = v_clinic
    ), '[]'::jsonb),
    'users', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'user_id', listed.user_id,
        'name', listed.name,
        'email', listed.email,
        'role_name', listed.role_name,
        'is_owner', listed.is_owner
      ) ORDER BY listed.is_owner DESC, listed.name)
      FROM (
        SELECT c.owner_id AS user_id, COALESCE(pr.name, '') AS name, COALESCE(pr.email, au.email, '') AS email,
               'Administrador' AS role_name, true AS is_owner
        FROM public.clinics c
        LEFT JOIN public.profiles pr ON pr.user_id = c.owner_id
        LEFT JOIN auth.users au ON au.id = c.owner_id
        WHERE c.id = v_clinic
        UNION ALL
        SELECT m.user_id, COALESCE(pr.name, ''), COALESCE(pr.email, au.email, ''),
               COALESCE(r.name, ''), false
        FROM public.clinic_members m
        LEFT JOIN public.profiles pr ON pr.user_id = m.user_id
        LEFT JOIN auth.users au ON au.id = m.user_id
        LEFT JOIN public.clinic_member_jobs j ON j.clinic_id = m.clinic_id AND j.user_id = m.user_id
        LEFT JOIN public.clinic_job_roles r ON r.id = j.role_id
        WHERE m.clinic_id = v_clinic
      ) listed
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_clinic_job_role(p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
  v_name TEXT := trim(COALESCE(p_name, ''));
  v_id UUID;
BEGIN
  v_clinic := public.assert_clinic_owner();
  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'Informe o nome da função.';
  END IF;
  IF lower(v_name) IN ('admin', 'administrador', 'superadmin') THEN
    RAISE EXCEPTION 'O administrador com acesso total é criado pelo superadmin.';
  END IF;
  INSERT INTO public.clinic_job_roles (clinic_id, name)
  VALUES (v_clinic, v_name)
  ON CONFLICT (clinic_id, name) DO UPDATE SET name = EXCLUDED.name
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_clinic_login(p_name TEXT, p_email TEXT, p_password TEXT, p_role_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions, auth
AS $$
DECLARE
  v_clinic UUID;
  v_name TEXT := trim(COALESCE(p_name, ''));
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_role_name TEXT;
  v_id UUID := gen_random_uuid();
BEGIN
  v_clinic := public.assert_clinic_owner();
  IF v_name = '' OR position(' ' IN v_name) = 0 THEN
    RAISE EXCEPTION 'Informe nome e sobrenome.';
  END IF;
  IF position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'Informe um e-mail válido.';
  END IF;
  IF length(COALESCE(p_password, '')) < 6 THEN
    RAISE EXCEPTION 'A senha precisa ter pelo menos 6 caracteres.';
  END IF;

  SELECT name INTO v_role_name
  FROM public.clinic_job_roles
  WHERE id = p_role_id AND clinic_id = v_clinic;
  IF v_role_name IS NULL THEN
    RAISE EXCEPTION 'Escolha uma função desta conta.';
  END IF;
  IF lower(v_role_name) IN ('admin', 'administrador', 'superadmin') THEN
    RAISE EXCEPTION 'O administrador com acesso total é criado pelo superadmin.';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = v_email) THEN
    RAISE EXCEPTION 'Este e-mail já tem acesso. Use outro e-mail.';
  END IF;

  INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, email_change, email_change_token_new, recovery_token
  ) VALUES (
    '00000000-0000-0000-0000-000000000000',
    v_id,
    'authenticated',
    'authenticated',
    v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('name', v_name, 'skip_auto_clinic', 'true'),
    now(),
    now(),
    '',
    '',
    '',
    ''
  );

  INSERT INTO auth.identities (
    id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at
  ) VALUES (
    gen_random_uuid(),
    v_id,
    jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true),
    'email',
    v_id::text,
    now(),
    now(),
    now()
  );

  INSERT INTO public.clinic_members (clinic_id, user_id)
  VALUES (v_clinic, v_id)
  ON CONFLICT (clinic_id, user_id) DO NOTHING;

  INSERT INTO public.clinic_member_jobs (clinic_id, user_id, role_id)
  VALUES (v_clinic, v_id, p_role_id)
  ON CONFLICT (clinic_id, user_id) DO UPDATE SET role_id = EXCLUDED.role_id;

  UPDATE public.profiles SET name = v_name, email = v_email WHERE user_id = v_id;

  RETURN jsonb_build_object('user_id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_staff_quote(p_slug TEXT, p_code TEXT, p_amount NUMERIC)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs%ROWTYPE;
  v_code TEXT := upper(regexp_replace(COALESCE(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  v_digits TEXT := regexp_replace(v_code, '\D', '', 'g');
  v_amount NUMERIC := GREATEST(COALESCE(p_amount, 0), 0);
  v_name TEXT;
BEGIN
  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE lower(h.slug) = public.normalize_smart_hub_slug(p_slug)
    AND h.deleted_at IS NULL
    AND h.status = 'published';

  IF v_hub.id IS NULL OR length(v_code) < 3 THEN
    RETURN jsonb_build_object('matched', false, 'amount', v_amount, 'name', '');
  END IF;

  SELECT p.name INTO v_name
  FROM public.professionals p
  WHERE p.clinic_id = v_hub.clinic_id
    AND p.is_active
    AND COALESCE(p.staff_role, 'external') = 'employee'
    AND (
      (length(v_digits) = 11 AND regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') = v_digits)
      OR upper(regexp_replace(COALESCE(p.employee_code, ''), '[^0-9A-Za-z]', '', 'g')) = v_code
      OR upper(regexp_replace(COALESCE(p.registration, ''), '[^0-9A-Za-z]', '', 'g')) = v_code
    )
  ORDER BY p.created_at
  LIMIT 1;

  IF v_name IS NULL OR COALESCE(v_hub.visual_config->>'booking_staff_enabled', '') <> 'true' THEN
    RETURN jsonb_build_object('matched', false, 'amount', v_amount, 'name', '');
  END IF;

  RETURN jsonb_build_object('matched', true, 'amount', 0, 'name', v_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_staff_room_exemption()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT := upper(regexp_replace(COALESCE(substring(NEW.notes FROM 'STAFF:([0-9A-Za-z]+)'), ''), '[^0-9A-Za-z]', '', 'g'));
  v_digits TEXT;
BEGIN
  IF v_code = '' THEN
    RETURN NEW;
  END IF;
  v_digits := regexp_replace(v_code, '\D', '', 'g');
  IF EXISTS (
    SELECT 1
    FROM public.professionals p
    JOIN public.smart_hubs h ON h.clinic_id = p.clinic_id
    WHERE p.clinic_id = NEW.clinic_id
      AND p.is_active
      AND COALESCE(p.staff_role, 'external') = 'employee'
      AND COALESCE(h.visual_config->>'booking_staff_enabled', '') = 'true'
      AND h.deleted_at IS NULL
      AND (
        (length(v_digits) = 11 AND regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') = v_digits)
        OR upper(regexp_replace(COALESCE(p.employee_code, ''), '[^0-9A-Za-z]', '', 'g')) = v_code
        OR upper(regexp_replace(COALESCE(p.registration, ''), '[^0-9A-Za-z]', '', 'g')) = v_code
      )
  ) THEN
    NEW.procedure_price := 0;
    NEW.payment_status := 'paid';
  END IF;
  NEW.notes := NULLIF(trim(regexp_replace(COALESCE(NEW.notes, ''), 'STAFF:[0-9A-Za-z]+', '', 'g')), '');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS appointments_staff_exemption ON public.appointments;
CREATE TRIGGER appointments_staff_exemption
  BEFORE INSERT ON public.appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.apply_staff_room_exemption();

REVOKE ALL ON FUNCTION public.list_clinic_team() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_clinic_job_role(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_clinic_login(TEXT, TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_clinic_team() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_clinic_job_role(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_clinic_login(TEXT, TEXT, TEXT, UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT, NUMERIC) TO anon, authenticated;
