-- ============================================================================
-- ATUALIZAÇÃO 04 — Superadmin abre o painel de um cliente (com registro)
--
-- Rode no SQL Editor do Supabase depois da ATUALIZAÇÃO 03 (pode rodar mais de uma vez).
--
-- O superadmin inicia uma sessão de acesso a uma clínica; enquanto ela durar
-- (no máximo 8 horas), o app dele mostra e edita os dados dessa clínica.
-- Cada entrada e saída fica em superadmin_access_log.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.superadmin_sessions (
  admin_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.superadmin_access_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  admin_email TEXT,
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_superadmin_access_log_clinic
  ON public.superadmin_access_log(clinic_id, started_at DESC);

ALTER TABLE public.superadmin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.superadmin_access_log ENABLE ROW LEVEL SECURITY;

-- Sessões só mudam pelas funções abaixo.
REVOKE ALL ON public.superadmin_sessions FROM anon, authenticated;

DROP POLICY IF EXISTS "Superadmins view access log" ON public.superadmin_access_log;
CREATE POLICY "Superadmins view access log"
ON public.superadmin_access_log FOR SELECT
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Owner views accesses to own clinic" ON public.superadmin_access_log;
CREATE POLICY "Owner views accesses to own clinic"
ON public.superadmin_access_log FOR SELECT
USING (EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_id AND c.owner_id = auth.uid()));

REVOKE ALL ON public.superadmin_access_log FROM anon;
GRANT SELECT ON public.superadmin_access_log TO authenticated;

-- Clínica que o superadmin logado está acessando agora (NULL se nenhuma).
CREATE OR REPLACE FUNCTION public.admin_viewing_clinic()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.clinic_id
  FROM public.superadmin_sessions s
  WHERE s.admin_id = auth.uid()
    AND s.started_at > now() - INTERVAL '8 hours'
    AND public.is_superadmin(auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.user_belongs_to_clinic(_clinic_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (
    EXISTS (SELECT 1 FROM public.clinics WHERE id = _clinic_id AND owner_id = auth.uid())
    AND (public.clinic_has_access(_clinic_id) OR public.is_superadmin(auth.uid()))
  ) OR COALESCE(_clinic_id = public.admin_viewing_clinic(), false);
$$;

DROP POLICY IF EXISTS "Superadmin views accessed clinic" ON public.clinics;
CREATE POLICY "Superadmin views accessed clinic"
ON public.clinics FOR SELECT
USING (id = public.admin_viewing_clinic());

DROP POLICY IF EXISTS "Superadmin updates accessed clinic" ON public.clinics;
CREATE POLICY "Superadmin updates accessed clinic"
ON public.clinics FOR UPDATE
USING (id = public.admin_viewing_clinic())
WITH CHECK (id = public.admin_viewing_clinic());

-- O app inteiro pergunta "qual é a minha clínica" por aqui.
CREATE OR REPLACE FUNCTION public.ensure_my_clinic()
RETURNS public.clinics
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_viewing UUID;
  v_clinic public.clinics;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  v_viewing := public.admin_viewing_clinic();
  IF v_viewing IS NOT NULL THEN
    SELECT * INTO v_clinic FROM public.clinics WHERE id = v_viewing;
    RETURN v_clinic;
  END IF;

  PERFORM public.provision_user_account(v_uid);

  SELECT * INTO v_clinic FROM public.clinics WHERE owner_id = v_uid;
  RETURN v_clinic;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_view_clinic(p_clinic_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT;
BEGIN
  PERFORM public.assert_superadmin();

  SELECT name INTO v_name FROM public.clinics WHERE id = p_clinic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Clínica não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.superadmin_access_log
  SET ended_at = now()
  WHERE admin_id = v_uid AND ended_at IS NULL;

  INSERT INTO public.superadmin_sessions (admin_id, clinic_id, started_at)
  VALUES (v_uid, p_clinic_id, now())
  ON CONFLICT (admin_id) DO UPDATE SET clinic_id = EXCLUDED.clinic_id, started_at = EXCLUDED.started_at;

  INSERT INTO public.superadmin_access_log (admin_id, admin_email, clinic_id)
  SELECT v_uid, u.email, p_clinic_id FROM auth.users u WHERE u.id = v_uid;

  RETURN jsonb_build_object('clinic_id', p_clinic_id, 'clinic_name', v_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_stop_view()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_superadmin();
  DELETE FROM public.superadmin_sessions WHERE admin_id = auth.uid();
  UPDATE public.superadmin_access_log
  SET ended_at = now()
  WHERE admin_id = auth.uid() AND ended_at IS NULL;
END;
$$;

-- Situação do usuário logado; para o superadmin, inclui a clínica que ele está acessando.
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

  SELECT id INTO v_clinic_id FROM public.clinics WHERE owner_id = v_uid;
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

REVOKE ALL ON FUNCTION public.admin_viewing_clinic() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_view_clinic(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_stop_view() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_viewing_clinic() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_view_clinic(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_stop_view() TO authenticated;

NOTIFY pgrst, 'reload schema';
