-- Funcionário fica em Profissionais. A reserva confere CPF ou matrícula nessa tabela.
-- Rode no SQL Editor do projeto do Smart Hub. Pode ser executado de novo.

ALTER TABLE public.professionals
  ADD COLUMN IF NOT EXISTS birth_date DATE,
  ADD COLUMN IF NOT EXISTS cpf TEXT,
  ADD COLUMN IF NOT EXISTS employee_code TEXT,
  ADD COLUMN IF NOT EXISTS unit_id UUID REFERENCES public.clinic_units(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS staff_role TEXT NOT NULL DEFAULT 'external';

ALTER TABLE public.professionals DROP CONSTRAINT IF EXISTS professionals_staff_role_check;
ALTER TABLE public.professionals
  ADD CONSTRAINT professionals_staff_role_check CHECK (staff_role IN ('employee', 'external'));

DROP FUNCTION IF EXISTS public.smart_hub_staff_quote(TEXT, TEXT);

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
  v_mode TEXT;
  v_discount NUMERIC;
  v_amount NUMERIC := GREATEST(COALESCE(p_amount, 0), 0);
BEGIN
  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE lower(h.slug) = public.normalize_smart_hub_slug(p_slug)
    AND h.deleted_at IS NULL
    AND h.status = 'published';

  IF v_hub.id IS NULL
     OR COALESCE(v_hub.visual_config->>'booking_staff_enabled', '') <> 'true'
     OR length(v_code) < 3 THEN
    RETURN jsonb_build_object('matched', false, 'amount', v_amount);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.professionals p
    WHERE p.clinic_id = v_hub.clinic_id
      AND p.is_active
      AND COALESCE(p.staff_role, 'external') = 'employee'
      AND (
        (length(v_digits) = 11 AND regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') = v_digits)
        OR upper(regexp_replace(COALESCE(p.employee_code, ''), '[^0-9A-Za-z]', '', 'g')) = v_code
        OR upper(regexp_replace(COALESCE(p.registration, ''), '[^0-9A-Za-z]', '', 'g')) = v_code
      )
  ) THEN
    RETURN jsonb_build_object('matched', false, 'amount', v_amount);
  END IF;

  v_mode := COALESCE(v_hub.visual_config->>'booking_staff_mode', 'free');
  v_discount := GREATEST(COALESCE((v_hub.visual_config->>'booking_staff_discount')::NUMERIC, 0), 0);

  IF v_mode = 'percent' THEN
    v_amount := round(v_amount * (1 - LEAST(v_discount, 100) / 100), 2);
  ELSIF v_mode = 'amount' THEN
    v_amount := GREATEST(round(v_amount - v_discount, 2), 0);
  ELSE
    v_amount := 0;
  END IF;

  RETURN jsonb_build_object('matched', true, 'amount', v_amount);
END;
$$;

REVOKE ALL ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT, NUMERIC) TO anon, authenticated;
