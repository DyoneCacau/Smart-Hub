-- Lista os moradores no preenchimento da reserva pública e cadastra quem ainda não está na lista.
-- Pode ser executado de novo.

CREATE OR REPLACE FUNCTION public.condo_note_field(p_notes TEXT, p_key TEXT)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_body TEXT;
  v_split INT;
  v_json JSONB;
BEGIN
  IF p_notes IS NULL OR p_notes NOT LIKE 'CONDO1%' THEN
    RETURN NULL;
  END IF;
  v_body := substring(p_notes FROM 7);
  v_split := position(E'\n---\n' IN v_body);
  BEGIN
    IF v_split > 0 THEN
      v_json := left(v_body, v_split - 1)::jsonb;
    ELSE
      v_json := btrim(v_body)::jsonb;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
  END;
  RETURN NULLIF(btrim(v_json->>p_key), '');
END;
$$;

REVOKE ALL ON FUNCTION public.condo_note_field(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.smart_hub_condo_residents(p_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_segment TEXT;
BEGIN
  v_hub := public.smart_hub_booking_target(p_slug, false);
  IF v_hub.id IS NULL OR NOT COALESCE(v_hub.public_booking_enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;

  SELECT c.segment INTO v_segment FROM public.clinics c WHERE c.id = v_hub.clinic_id;
  IF v_segment IS DISTINCT FROM 'condominio' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'residents', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id,
        'name', p.name,
        'phone', p.phone,
        'block', public.condo_note_field(p.clinical_notes, 'block'),
        'apartment', public.condo_note_field(p.clinical_notes, 'apartment')
      ) ORDER BY p.name)
      FROM public.patients p
      WHERE p.clinic_id = v_hub.clinic_id
        AND p.status = 'active'
        AND btrim(p.name) <> ''
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_condo_register_resident(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_segment TEXT;
  v_name TEXT := left(NULLIF(btrim(p_payload->>'name'), ''), 120);
  v_phone_key TEXT := public.smart_hub_phone_key(p_payload->>'phone');
  v_email TEXT := left(NULLIF(btrim(p_payload->>'email'), ''), 254);
  v_block TEXT := left(NULLIF(btrim(p_payload->>'block'), ''), 40);
  v_apartment TEXT := left(NULLIF(btrim(p_payload->>'apartment'), ''), 40);
  v_occupancy TEXT := NULLIF(btrim(p_payload->>'occupancy'), '');
  v_answers JSONB;
  v_patient public.patients%ROWTYPE;
BEGIN
  v_hub := public.smart_hub_booking_target(p_payload->>'slug', false);
  IF v_hub.id IS NULL OR NOT COALESCE(v_hub.public_booking_enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;

  SELECT c.segment INTO v_segment FROM public.clinics c WHERE c.id = v_hub.clinic_id;
  IF v_segment IS DISTINCT FROM 'condominio' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;

  IF v_name IS NULL OR position(' ' IN v_name) = 0 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'resident_invalid', 'message', 'Informe o nome completo.');
  END IF;
  IF v_phone_key IS NULL OR length(v_phone_key) < 10 OR length(v_phone_key) > 11 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'resident_invalid', 'message', 'Informe um telefone válido com DDD.');
  END IF;
  IF v_block IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'resident_invalid', 'message', 'Informe o bloco.');
  END IF;
  IF v_apartment IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'resident_invalid', 'message', 'Informe o apartamento.');
  END IF;
  IF v_occupancy IS NULL OR v_occupancy NOT IN ('Proprietário', 'Inquilino') THEN
    RETURN jsonb_build_object('ok', false, 'code', 'resident_invalid', 'message', 'Informe se é proprietário ou inquilino.');
  END IF;

  v_answers := jsonb_build_array(
    jsonb_build_object('question_id', 'condo_phone2', 'answer', left(btrim(COALESCE(p_payload->>'phone2', '')), 40)),
    jsonb_build_object('question_id', 'condo_cpf', 'answer', left(btrim(COALESCE(p_payload->>'cpf', '')), 20)),
    jsonb_build_object('question_id', 'condo_birth', 'answer', left(btrim(COALESCE(p_payload->>'birth_date', '')), 10)),
    jsonb_build_object('question_id', 'condo_block', 'answer', v_block),
    jsonb_build_object('question_id', 'condo_apartment', 'answer', v_apartment),
    jsonb_build_object('question_id', 'condo_floor', 'answer', left(btrim(COALESCE(p_payload->>'floor', '')), 20)),
    jsonb_build_object('question_id', 'condo_address', 'answer', left(btrim(COALESCE(p_payload->>'address', '')), 200)),
    jsonb_build_object('question_id', 'condo_occupancy', 'answer', v_occupancy),
    jsonb_build_object('question_id', 'condo_companion_relation', 'answer', left(btrim(COALESCE(p_payload->>'companion_relation', '')), 40)),
    jsonb_build_object('question_id', 'condo_companion_name', 'answer', left(btrim(COALESCE(p_payload->>'companion_name', '')), 120)),
    jsonb_build_object('question_id', 'condo_companion_phone', 'answer', left(btrim(COALESCE(p_payload->>'companion_phone', '')), 40))
  );

  PERFORM public.condo_upsert_resident_from_form(v_hub.clinic_id, v_name, v_phone_key, v_email, v_answers);

  SELECT * INTO v_patient
  FROM public.patients p
  WHERE p.clinic_id = v_hub.clinic_id
    AND public.smart_hub_phone_key(p.phone) = v_phone_key
  ORDER BY p.created_at
  LIMIT 1;

  IF v_patient.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'resident_invalid', 'message', 'Não foi possível salvar o cadastro.');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'resident', jsonb_build_object(
      'id', v_patient.id,
      'name', v_patient.name,
      'phone', v_patient.phone,
      'block', public.condo_note_field(v_patient.clinical_notes, 'block'),
      'apartment', public.condo_note_field(v_patient.clinical_notes, 'apartment')
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.smart_hub_condo_residents(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.smart_hub_condo_register_resident(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_hub_condo_residents(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_condo_register_resident(JSONB) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
