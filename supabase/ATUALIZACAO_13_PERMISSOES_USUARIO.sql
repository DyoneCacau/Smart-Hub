-- Pessoas da equipe e o que cada uma pode fazer em cada aba.
-- Rode no SQL Editor do Supabase. Pode ser executado de novo.

CREATE TABLE IF NOT EXISTS public.clinic_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_clinic_members_user ON public.clinic_members(user_id);

CREATE TABLE IF NOT EXISTS public.clinic_user_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  feature TEXT NOT NULL,
  can_view BOOLEAN NOT NULL DEFAULT false,
  can_create BOOLEAN NOT NULL DEFAULT false,
  can_edit BOOLEAN NOT NULL DEFAULT false,
  can_delete BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, user_id, feature)
);

ALTER TABLE public.clinic_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_user_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Member reads own membership" ON public.clinic_members;
CREATE POLICY "Member reads own membership"
ON public.clinic_members FOR SELECT
USING (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.user_belongs_to_clinic(_clinic_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (
    (
      EXISTS (SELECT 1 FROM public.clinics WHERE id = _clinic_id AND owner_id = auth.uid())
      OR EXISTS (
        SELECT 1 FROM public.clinic_members
        WHERE clinic_id = _clinic_id AND user_id = auth.uid()
      )
    )
    AND (public.clinic_has_access(_clinic_id) OR public.is_superadmin(auth.uid()))
  ) OR COALESCE(_clinic_id = public.admin_viewing_clinic(), false);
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
  v_clinic UUID;
BEGIN
  v_viewing := public.admin_viewing_clinic();
  IF v_viewing IS NOT NULL THEN
    RETURN v_viewing;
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

  SELECT id INTO v_clinic FROM public.clinics WHERE owner_id = v_uid;
  RETURN v_clinic;
END;
$$;

CREATE OR REPLACE FUNCTION public.ensure_my_clinic()
RETURNS public.clinics
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clinic public.clinics;
  v_id UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  PERFORM public.provision_user_account(v_uid);
  v_id := public.resolve_work_clinic();
  SELECT * INTO v_clinic FROM public.clinics WHERE id = v_id;
  RETURN v_clinic;
END;
$$;

CREATE OR REPLACE FUNCTION public.my_access_status()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clinic_id UUID;
  v_info JSONB;
  v_settings public.platform_settings%ROWTYPE;
  v_invoice TEXT;
  v_viewing UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings LIMIT 1;

  IF public.is_superadmin(v_uid) THEN
    v_viewing := public.admin_viewing_clinic();
    RETURN jsonb_build_object(
      'has_access', true,
      'reason', 'superadmin',
      'viewing_clinic_id', v_viewing,
      'viewing_clinic_name', (SELECT name FROM public.clinics WHERE id = v_viewing)
    );
  END IF;

  v_clinic_id := public.resolve_work_clinic();
  IF v_clinic_id IS NULL THEN
    RETURN jsonb_build_object('has_access', true, 'reason', 'no_clinic');
  END IF;

  v_info := public.clinic_access_info(v_clinic_id);

  SELECT invoice_url INTO v_invoice
  FROM public.clinic_payments
  WHERE clinic_id = v_clinic_id AND status IN ('pending', 'overdue') AND invoice_url IS NOT NULL
  ORDER BY due_date NULLS LAST
  LIMIT 1;

  RETURN v_info || jsonb_build_object(
    'invoice_url', v_invoice,
    'support_whatsapp', v_settings.support_whatsapp,
    'support_email', v_settings.support_email
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_clinic_owner()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
  v_owner UUID;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  v_clinic := public.resolve_work_clinic();
  IF v_clinic IS NULL THEN
    RAISE EXCEPTION 'Clínica não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  SELECT owner_id INTO v_owner FROM public.clinics WHERE id = v_clinic;
  IF v_owner IS DISTINCT FROM auth.uid() AND NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'Só o administrador da conta pode alterar os acessos.' USING ERRCODE = '42501';
  END IF;

  RETURN v_clinic;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_clinic_access()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
BEGIN
  v_clinic := public.assert_clinic_owner();

  RETURN jsonb_build_object(
    'users',
    COALESCE((
      SELECT jsonb_agg(person ORDER BY person->>'is_owner' DESC, person->>'name')
      FROM (
        SELECT jsonb_build_object(
          'user_id', u.user_id,
          'name', COALESCE(NULLIF(pr.name, ''), split_part(COALESCE(au.email, ''), '@', 1)),
          'email', COALESCE(NULLIF(pr.email, ''), au.email, ''),
          'is_owner', u.is_owner,
          'configured', EXISTS (
            SELECT 1 FROM public.clinic_user_permissions p
            WHERE p.clinic_id = v_clinic AND p.user_id = u.user_id
          ),
          'permissions', COALESCE((
            SELECT jsonb_object_agg(
              p.feature,
              jsonb_build_object(
                'can_view', p.can_view,
                'can_create', p.can_create,
                'can_edit', p.can_edit,
                'can_delete', p.can_delete
              )
            )
            FROM public.clinic_user_permissions p
            WHERE p.clinic_id = v_clinic AND p.user_id = u.user_id
          ), '{}'::jsonb)
        ) AS person
        FROM (
          SELECT c.owner_id AS user_id, true AS is_owner
          FROM public.clinics c
          WHERE c.id = v_clinic
          UNION
          SELECT m.user_id, false
          FROM public.clinic_members m
          JOIN public.clinics c ON c.id = m.clinic_id
          WHERE m.clinic_id = v_clinic AND m.user_id <> c.owner_id
        ) u
        LEFT JOIN public.profiles pr ON pr.user_id = u.user_id
        LEFT JOIN auth.users au ON au.id = u.user_id
      ) listed
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.add_clinic_member(p_email TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
  v_user UUID;
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
BEGIN
  v_clinic := public.assert_clinic_owner();
  IF v_email = '' OR position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'Informe um e-mail válido.';
  END IF;

  SELECT id INTO v_user FROM auth.users WHERE lower(email) = v_email;
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Este e-mail ainda não tem conta. A pessoa precisa se cadastrar e entrar uma vez.';
  END IF;

  IF public.is_superadmin(v_user) THEN
    RAISE EXCEPTION 'Este e-mail não pode ser adicionado à equipe.';
  END IF;

  IF EXISTS (SELECT 1 FROM public.clinics WHERE id = v_clinic AND owner_id = v_user) THEN
    RAISE EXCEPTION 'Este e-mail é o administrador da conta.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.owner_id = v_user
      AND c.id <> v_clinic
      AND (
        coalesce(trim(c.name), '') <> ''
        OR EXISTS (SELECT 1 FROM public.patients p WHERE p.clinic_id = c.id)
        OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.clinic_id = c.id)
      )
  ) THEN
    RAISE EXCEPTION 'Este e-mail já é administrador de outra conta.';
  END IF;

  INSERT INTO public.clinic_members (clinic_id, user_id)
  VALUES (v_clinic, v_user)
  ON CONFLICT (clinic_id, user_id) DO NOTHING;

  INSERT INTO public.clinic_user_permissions (clinic_id, user_id, feature, can_view, can_create, can_edit, can_delete)
  SELECT v_clinic, v_user, feature, true, false, false, false
  FROM unnest(ARRAY['agenda', 'pacientes', 'profissionais', 'procedimentos', 'crm', 'smart_hub']) AS feature
  ON CONFLICT (clinic_id, user_id, feature) DO NOTHING;

  RETURN jsonb_build_object('user_id', v_user);
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_clinic_member(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
BEGIN
  v_clinic := public.assert_clinic_owner();
  IF EXISTS (SELECT 1 FROM public.clinics WHERE id = v_clinic AND owner_id = p_user_id) THEN
    RAISE EXCEPTION 'O administrador da conta não pode ser removido.';
  END IF;
  DELETE FROM public.clinic_user_permissions WHERE clinic_id = v_clinic AND user_id = p_user_id;
  DELETE FROM public.clinic_members WHERE clinic_id = v_clinic AND user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_user_tab_permissions(p_user_id UUID, p_permissions JSONB)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
  v_row JSONB;
BEGIN
  v_clinic := public.assert_clinic_owner();
  IF EXISTS (SELECT 1 FROM public.clinics WHERE id = v_clinic AND owner_id = p_user_id) THEN
    RAISE EXCEPTION 'O administrador da conta permanece com acesso total.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clinic_members WHERE clinic_id = v_clinic AND user_id = p_user_id) THEN
    RAISE EXCEPTION 'Essa pessoa não faz parte da equipe.';
  END IF;

  DELETE FROM public.clinic_user_permissions WHERE clinic_id = v_clinic AND user_id = p_user_id;

  FOR v_row IN SELECT value FROM jsonb_array_elements(COALESCE(p_permissions, '[]'::jsonb))
  LOOP
    INSERT INTO public.clinic_user_permissions (
      clinic_id, user_id, feature, can_view, can_create, can_edit, can_delete
    ) VALUES (
      v_clinic,
      p_user_id,
      v_row->>'feature',
      COALESCE((v_row->>'can_view')::boolean, false),
      COALESCE((v_row->>'can_create')::boolean, false),
      COALESCE((v_row->>'can_edit')::boolean, false),
      COALESCE((v_row->>'can_delete')::boolean, false)
    );
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.my_tab_permissions()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clinic UUID;
  v_owner UUID;
  v_features TEXT[] := ARRAY[
    'agenda', 'pacientes', 'profissionais', 'procedimentos', 'crm',
    'smart_hub', 'whatsapp', 'pagamento', 'configuracoes', 'integracoes'
  ];
BEGIN
  IF v_uid IS NULL OR public.is_superadmin(v_uid) THEN
    RETURN NULL;
  END IF;

  v_clinic := public.resolve_work_clinic();
  IF v_clinic IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT owner_id INTO v_owner FROM public.clinics WHERE id = v_clinic;
  IF v_owner = v_uid THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.clinic_user_permissions
    WHERE clinic_id = v_clinic AND user_id = v_uid
  ) THEN
    RETURN NULL;
  END IF;

  RETURN (
    SELECT jsonb_object_agg(
      feature,
      jsonb_build_object(
        'can_view', COALESCE(p.can_view, false),
        'can_create', COALESCE(p.can_create, false),
        'can_edit', COALESCE(p.can_edit, false),
        'can_delete', COALESCE(p.can_delete, false)
      )
    )
    FROM unnest(v_features) AS feature
    LEFT JOIN public.clinic_user_permissions p
      ON p.feature = feature AND p.clinic_id = v_clinic AND p.user_id = v_uid
  );
END;
$$;

DROP POLICY IF EXISTS "Members view clinic" ON public.clinics;
CREATE POLICY "Members view clinic"
ON public.clinics FOR SELECT
USING (
  EXISTS (
    SELECT 1 FROM public.clinic_members m
    WHERE m.clinic_id = clinics.id AND m.user_id = auth.uid()
  )
);

REVOKE ALL ON FUNCTION public.resolve_work_clinic() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.assert_clinic_owner() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_work_clinic() TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_clinic_access() TO authenticated;
GRANT EXECUTE ON FUNCTION public.add_clinic_member(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_clinic_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_user_tab_permissions(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_tab_permissions() TO authenticated;

NOTIFY pgrst, 'reload schema';
