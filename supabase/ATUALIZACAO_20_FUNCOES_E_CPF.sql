-- Funções com edição e exclusão, e o CPF do funcionário passa a valer na reserva.
-- Rode no SQL Editor do projeto do Smart Hub. Pode ser executado de novo.

CREATE OR REPLACE FUNCTION public.update_clinic_job_role(p_id UUID, p_name TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
  v_name TEXT := trim(COALESCE(p_name, ''));
  v_old TEXT;
BEGIN
  v_clinic := public.assert_clinic_owner();
  IF length(v_name) < 2 THEN
    RAISE EXCEPTION 'Informe o nome da função.';
  END IF;
  IF lower(v_name) IN ('admin', 'administrador', 'superadmin') THEN
    RAISE EXCEPTION 'O administrador com acesso total é criado pelo superadmin.';
  END IF;

  SELECT name INTO v_old
  FROM public.clinic_job_roles
  WHERE id = p_id AND clinic_id = v_clinic;
  IF v_old IS NULL THEN
    RAISE EXCEPTION 'Função não encontrada.';
  END IF;

  UPDATE public.clinic_job_roles SET name = v_name WHERE id = p_id AND clinic_id = v_clinic;
  UPDATE public.professionals
  SET specialty = v_name
  WHERE clinic_id = v_clinic AND specialty = v_old AND staff_role = 'employee';
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_clinic_job_role(p_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
BEGIN
  v_clinic := public.assert_clinic_owner();
  IF NOT EXISTS (SELECT 1 FROM public.clinic_job_roles WHERE id = p_id AND clinic_id = v_clinic) THEN
    RAISE EXCEPTION 'Função não encontrada.';
  END IF;
  DELETE FROM public.clinic_member_jobs WHERE clinic_id = v_clinic AND role_id = p_id;
  DELETE FROM public.clinic_job_roles WHERE id = p_id AND clinic_id = v_clinic;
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

  IF v_name IS NULL THEN
    RETURN jsonb_build_object('matched', false, 'amount', v_amount, 'name', '');
  END IF;

  RETURN jsonb_build_object('matched', true, 'amount', 0, 'name', v_name);
END;
$$;

REVOKE ALL ON FUNCTION public.update_clinic_job_role(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_clinic_job_role(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_clinic_job_role(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_clinic_job_role(UUID) TO authenticated;
REVOKE ALL ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT, NUMERIC) TO anon, authenticated;
