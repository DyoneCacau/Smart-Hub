-- Um mesmo e-mail pode ter mais de uma conta, cada uma com o seu segmento.
-- Rode no SQL Editor do projeto. Pode ser executado de novo.

ALTER TABLE public.clinics DROP CONSTRAINT IF EXISTS clinics_owner_id_key;
CREATE INDEX IF NOT EXISTS idx_clinics_owner ON public.clinics (owner_id);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS active_clinic_id UUID REFERENCES public.clinics(id) ON DELETE SET NULL;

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

  IF NOT EXISTS (SELECT 1 FROM public.clinics WHERE owner_id = _user_id) THEN
    INSERT INTO public.clinics (owner_id) VALUES (_user_id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_work_clinic()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_viewing UUID;
  v_active UUID;
  v_clinic UUID;
BEGIN
  v_viewing := public.admin_viewing_clinic();
  IF v_viewing IS NOT NULL THEN
    RETURN v_viewing;
  END IF;

  SELECT active_clinic_id INTO v_active
  FROM public.profiles
  WHERE user_id = v_uid;

  IF v_active IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.clinics WHERE id = v_active AND owner_id = v_uid)
    OR EXISTS (SELECT 1 FROM public.clinic_members WHERE clinic_id = v_active AND user_id = v_uid)
  ) THEN
    RETURN v_active;
  END IF;

  SELECT m.clinic_id INTO v_clinic
  FROM public.clinic_members m
  JOIN public.clinics c ON c.id = m.clinic_id
  WHERE m.user_id = v_uid AND c.owner_id <> v_uid
  ORDER BY m.created_at
  LIMIT 1;

  IF v_clinic IS NOT NULL THEN
    RETURN v_clinic;
  END IF;

  SELECT id INTO v_clinic
  FROM public.clinics
  WHERE owner_id = v_uid
  ORDER BY created_at
  LIMIT 1;

  RETURN v_clinic;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_my_accounts()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object('id', c.id, 'name', c.name, 'segment', c.segment)
      ORDER BY c.created_at
    )
    FROM public.clinics c
    WHERE c.is_active
      AND (
        c.owner_id = v_uid
        OR EXISTS (
          SELECT 1 FROM public.clinic_members m
          WHERE m.clinic_id = c.id AND m.user_id = v_uid
        )
      )
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.select_my_account(p_clinic_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.id = p_clinic_id
      AND c.is_active
      AND (
        c.owner_id = v_uid
        OR EXISTS (
          SELECT 1 FROM public.clinic_members m
          WHERE m.clinic_id = c.id AND m.user_id = v_uid
        )
      )
  ) THEN
    RAISE EXCEPTION 'Conta não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.profiles
  SET active_clinic_id = p_clinic_id
  WHERE user_id = v_uid;

  RETURN jsonb_build_object('clinic_id', p_clinic_id);
END;
$$;

REVOKE ALL ON FUNCTION public.list_my_accounts() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.select_my_account(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_my_accounts() TO authenticated;
GRANT EXECUTE ON FUNCTION public.select_my_account(UUID) TO authenticated;
