-- Isenção de funcionário na reserva de sala.
-- A academia cadastra CPF ou matrícula. A lista não aparece na página pública.
-- Rode este arquivo inteiro no SQL Editor do projeto do Smart Hub. Pode ser executado de novo.

CREATE TABLE IF NOT EXISTS public.smart_hub_staff_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('cpf', 'matricula')),
  code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (hub_id, code)
);

ALTER TABLE public.smart_hub_staff_passes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic manages staff passes" ON public.smart_hub_staff_passes;
CREATE POLICY "Clinic manages staff passes"
ON public.smart_hub_staff_passes
FOR ALL
TO authenticated
USING (public.user_belongs_to_clinic(clinic_id))
WITH CHECK (public.user_belongs_to_clinic(clinic_id));

REVOKE ALL ON public.smart_hub_staff_passes FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.smart_hub_staff_passes TO authenticated;

CREATE OR REPLACE FUNCTION public.smart_hub_staff_quote(p_slug TEXT, p_code TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs%ROWTYPE;
  v_code TEXT := upper(regexp_replace(COALESCE(p_code, ''), '[^0-9A-Za-z]', '', 'g'));
  v_fee NUMERIC;
BEGIN
  IF v_code ~ '^[0-9]+$' THEN
    v_code := regexp_replace(v_code, '\D', '', 'g');
  END IF;

  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE lower(h.slug) = public.normalize_smart_hub_slug(p_slug)
    AND h.deleted_at IS NULL
    AND h.status = 'published';

  IF v_hub.id IS NULL OR COALESCE(v_hub.visual_config->>'booking_staff_enabled', '') <> 'true' THEN
    RETURN jsonb_build_object('matched', false);
  END IF;
  IF length(v_code) < 3 THEN
    RETURN jsonb_build_object('matched', false);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.smart_hub_staff_passes p
    WHERE p.hub_id = v_hub.id AND p.code = v_code
  ) THEN
    RETURN jsonb_build_object('matched', false);
  END IF;

  v_fee := COALESCE((v_hub.visual_config->>'booking_staff_fee')::NUMERIC, 0);
  IF v_fee < 0 THEN
    v_fee := 0;
  END IF;

  RETURN jsonb_build_object('matched', true, 'fee', v_fee);
END;
$$;

REVOKE ALL ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_hub_staff_quote(TEXT, TEXT) TO anon, authenticated;
