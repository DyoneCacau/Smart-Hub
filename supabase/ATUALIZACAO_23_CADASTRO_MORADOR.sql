-- Formulário de morador: grava o card no Kanban e o cadastro, com vínculo e outra pessoa.
-- Pode ser executado de novo.

CREATE OR REPLACE FUNCTION public.condo_form_answer(p_answers JSONB, p_id TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(left(btrim(item->>'answer'), 300), '')
  FROM jsonb_array_elements(COALESCE(p_answers, '[]'::jsonb)) AS item
  WHERE item->>'question_id' = p_id
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.condo_form_answer(JSONB, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.condo_form_answer(JSONB, TEXT) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.condo_upsert_resident_from_form(
  p_clinic UUID,
  p_name TEXT,
  p_phone_key TEXT,
  p_email TEXT,
  p_answers JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_notes TEXT;
  v_old JSONB := '{}'::jsonb;
  v_body TEXT;
  v_split INT;
  v_extra TEXT;
  v_phone2 TEXT;
  v_cpf TEXT;
  v_birth TEXT;
  v_birth_date DATE;
  v_block TEXT;
  v_apartment TEXT;
  v_floor TEXT;
  v_address TEXT;
  v_occ_label TEXT;
  v_occ TEXT;
  v_rel TEXT;
  v_cname TEXT;
  v_cphone TEXT;
  v_payload JSONB;
BEGIN
  v_phone2 := public.condo_form_answer(p_answers, 'condo_phone2');
  v_cpf := public.condo_form_answer(p_answers, 'condo_cpf');
  v_birth := public.condo_form_answer(p_answers, 'condo_birth');
  v_block := public.condo_form_answer(p_answers, 'condo_block');
  v_apartment := public.condo_form_answer(p_answers, 'condo_apartment');
  v_floor := public.condo_form_answer(p_answers, 'condo_floor');
  v_address := public.condo_form_answer(p_answers, 'condo_address');
  v_occ_label := public.condo_form_answer(p_answers, 'condo_occupancy');
  v_rel := public.condo_form_answer(p_answers, 'condo_companion_relation');
  v_cname := public.condo_form_answer(p_answers, 'condo_companion_name');
  v_cphone := public.condo_form_answer(p_answers, 'condo_companion_phone');

  IF v_phone2 IS NOT NULL AND length(public.smart_hub_phone_key(v_phone2)) BETWEEN 10 AND 11 THEN
    v_phone2 := public.smart_hub_format_phone(public.smart_hub_phone_key(v_phone2));
  END IF;
  IF v_cphone IS NOT NULL AND length(public.smart_hub_phone_key(v_cphone)) BETWEEN 10 AND 11 THEN
    v_cphone := public.smart_hub_format_phone(public.smart_hub_phone_key(v_cphone));
  END IF;

  v_occ := CASE
    WHEN v_occ_label ILIKE 'inquilino%' THEN 'tenant'
    WHEN v_occ_label ILIKE 'propriet%' THEN 'owner'
    ELSE NULL
  END;

  IF v_birth ~ '^\d{4}-\d{2}-\d{2}$' THEN
    BEGIN
      v_birth_date := v_birth::date;
    EXCEPTION WHEN OTHERS THEN
      v_birth_date := NULL;
    END;
  END IF;

  SELECT p.id, p.clinical_notes INTO v_id, v_notes
  FROM public.patients p
  WHERE p.clinic_id = p_clinic
    AND public.smart_hub_phone_key(p.phone) = p_phone_key
  ORDER BY p.created_at
  LIMIT 1;

  IF v_id IS NULL AND length(regexp_replace(COALESCE(v_cpf, ''), '\D', '', 'g')) = 11 THEN
    SELECT p.id, p.clinical_notes INTO v_id, v_notes
    FROM public.patients p
    WHERE p.clinic_id = p_clinic
      AND regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') = regexp_replace(v_cpf, '\D', '', 'g')
    ORDER BY p.created_at
    LIMIT 1;
  END IF;

  IF v_notes LIKE 'CONDO1%' THEN
    v_body := substring(v_notes FROM 7);
    v_split := position(E'\n---\n' IN v_body);
    BEGIN
      IF v_split > 0 THEN
        v_old := left(v_body, v_split - 1)::jsonb;
        v_extra := NULLIF(btrim(substring(v_body FROM v_split + 5)), '');
      ELSE
        v_old := btrim(v_body)::jsonb;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      v_old := '{}'::jsonb;
    END;
  END IF;

  v_payload := jsonb_build_object(
    'phone2', COALESCE(v_phone2, NULLIF(v_old->>'phone2', '')),
    'block', COALESCE(v_block, NULLIF(v_old->>'block', '')),
    'apartment', COALESCE(v_apartment, NULLIF(v_old->>'apartment', '')),
    'floor', COALESCE(v_floor, NULLIF(v_old->>'floor', '')),
    'occupancy', COALESCE(v_occ, NULLIF(v_old->>'occupancy', '')),
    'companionRelation', CASE WHEN v_cname IS NOT NULL THEN v_rel ELSE NULLIF(v_old->>'companionRelation', '') END,
    'companionName', COALESCE(v_cname, NULLIF(v_old->>'companionName', '')),
    'companionPhone', CASE WHEN v_cname IS NOT NULL THEN v_cphone ELSE NULLIF(v_old->>'companionPhone', '') END,
    'condoFeeStatus', COALESCE(NULLIF(v_old->>'condoFeeStatus', ''), 'unknown'),
    'condoFeeDue', NULLIF(v_old->>'condoFeeDue', ''),
    'condoFeeAmount', CASE
      WHEN jsonb_typeof(v_old->'condoFeeAmount') = 'number' THEN v_old->'condoFeeAmount'
      ELSE 'null'::jsonb
    END
  );

  v_notes := 'CONDO1' || E'\n' || v_payload::text
    || CASE WHEN v_extra IS NOT NULL THEN E'\n---\n' || v_extra ELSE '' END;

  IF v_id IS NULL THEN
    INSERT INTO public.patients (
      clinic_id, name, phone, email, cpf, birth_date, address, clinical_notes, status
    ) VALUES (
      p_clinic,
      p_name,
      public.smart_hub_format_phone(p_phone_key),
      p_email,
      NULLIF(v_cpf, ''),
      v_birth_date,
      v_address,
      v_notes,
      'active'
    );
  ELSE
    UPDATE public.patients SET
      name = p_name,
      phone = public.smart_hub_format_phone(p_phone_key),
      email = COALESCE(p_email, email),
      cpf = COALESCE(NULLIF(v_cpf, ''), cpf),
      birth_date = COALESCE(v_birth_date, birth_date),
      address = COALESCE(v_address, address),
      clinical_notes = v_notes,
      updated_at = now()
    WHERE id = v_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.condo_upsert_resident_from_form(UUID, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.condo_upsert_resident_from_form(UUID, TEXT, TEXT, TEXT, JSONB) FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.smart_hub_form_submit(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs%ROWTYPE;
  v_form public.smart_hub_forms%ROWTYPE;
  v_name TEXT := left(NULLIF(btrim(p_payload->>'name'), ''), 120);
  v_phone_key TEXT := public.smart_hub_phone_key(p_payload->>'phone');
  v_email TEXT := left(NULLIF(btrim(p_payload->>'email'), ''), 254);
  v_input JSONB := CASE WHEN jsonb_typeof(p_payload->'answers') = 'object' THEN p_payload->'answers' ELSE '{}'::jsonb END;
  v_answers JSONB := '[]'::jsonb;
  v_lead_id UUID;
  v_cpf_key TEXT;
  v_created BOOLEAN := true;
  q JSONB;
  v_raw JSONB;
  v_value TEXT;
BEGIN
  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE lower(h.slug) = public.normalize_smart_hub_slug(p_payload->>'hub_slug')
    AND h.deleted_at IS NULL
    AND h.status = 'published';
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_unavailable');
  END IF;

  SELECT * INTO v_form
  FROM public.smart_hub_forms f
  WHERE f.clinic_id = v_hub.clinic_id
    AND f.is_active
    AND (f.slug = lower(p_payload->>'form') OR f.id::text = lower(p_payload->>'form'))
  LIMIT 1;
  IF v_form.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_unavailable');
  END IF;

  IF NULLIF(btrim(p_payload->>'hp'), '') IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'success_message', v_form.success_message);
  END IF;

  IF v_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_name');
  END IF;
  IF length(v_phone_key) NOT BETWEEN 10 AND 11 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_phone');
  END IF;
  IF v_form.ask_email AND v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_email');
  END IF;

  FOR q IN SELECT * FROM jsonb_array_elements(v_form.questions) LOOP
    v_raw := v_input->(q->>'id');
    v_value := NULL;

    IF q->>'type' = 'multiple_choice' THEN
      IF jsonb_typeof(v_raw) = 'array' THEN
        SELECT NULLIF(string_agg(x, ', '), '') INTO v_value FROM jsonb_array_elements_text(v_raw) x;
      END IF;
    ELSIF jsonb_typeof(v_raw) IN ('string', 'number') THEN
      v_value := NULLIF(btrim(v_raw #>> '{}'), '');
      IF v_value IS NOT NULL THEN
        IF q->>'type' = 'number' AND v_value !~ '^-?\d+([.,]\d+)?$' THEN
          RETURN jsonb_build_object('ok', false, 'code', 'invalid_answer', 'question_id', q->>'id');
        ELSIF q->>'type' = 'date' AND v_value !~ '^\d{4}-\d{2}-\d{2}$' THEN
          RETURN jsonb_build_object('ok', false, 'code', 'invalid_answer', 'question_id', q->>'id');
        END IF;
        v_value := left(v_value, CASE WHEN q->>'type' = 'long_text' THEN 2000 ELSE 300 END);
      END IF;
    END IF;

    IF v_value IS NULL AND COALESCE((q->>'required')::BOOLEAN, false) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'required_answer', 'question_id', q->>'id');
    END IF;
    IF v_value IS NOT NULL THEN
      v_answers := v_answers || jsonb_build_array(jsonb_build_object(
        'question_id', q->>'id',
        'label', q->>'label',
        'answer', v_value
      ));
    END IF;
  END LOOP;

  SELECT NULLIF(regexp_replace(COALESCE(item->>'answer', ''), '\D', '', 'g'), '')
  INTO v_cpf_key
  FROM jsonb_array_elements(v_answers) AS item
  WHERE item->>'question_id' = 'condo_cpf'
     OR lower(COALESCE(item->>'label', '')) LIKE '%cpf%'
  LIMIT 1;
  IF v_cpf_key IS NOT NULL AND length(v_cpf_key) <> 11 THEN
    v_cpf_key := NULL;
  END IF;

  IF (
    SELECT count(*) FROM public.crm_leads l
    WHERE l.clinic_id = v_hub.clinic_id
      AND l.form_id IS NOT NULL
      AND l.updated_at > now() - interval '10 minutes'
  ) >= 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited');
  END IF;

  SELECT l.id INTO v_lead_id
  FROM public.crm_leads l
  WHERE l.clinic_id = v_hub.clinic_id
    AND l.stage NOT IN ('won', 'lost')
    AND (
      l.phone_key = v_phone_key
      OR (
        v_cpf_key IS NOT NULL AND (
          regexp_replace(COALESCE(l.cpf, ''), '\D', '', 'g') = v_cpf_key
          OR EXISTS (
            SELECT 1
            FROM jsonb_array_elements(COALESCE(l.answers, '[]'::jsonb)) AS ans
            WHERE regexp_replace(COALESCE(ans->>'answer', ''), '\D', '', 'g') = v_cpf_key
              AND (
                ans->>'question_id' = 'condo_cpf'
                OR lower(COALESCE(ans->>'label', '')) LIKE '%cpf%'
              )
          )
        )
      )
    )
  ORDER BY l.updated_at DESC
  LIMIT 1;

  IF v_lead_id IS NOT NULL THEN
    v_created := false;
    UPDATE public.crm_leads SET
      name = v_name,
      phone = public.smart_hub_format_phone(v_phone_key),
      email = COALESCE(v_email, email),
      cpf = COALESCE(v_cpf_key, cpf),
      interest = v_form.title,
      form_id = v_form.id,
      form_title = v_form.title,
      answers = v_answers,
      hub_id = v_hub.id
    WHERE id = v_lead_id;
  ELSE
    INSERT INTO public.crm_leads (
      clinic_id, name, phone, email, cpf, stage, lead_source, interest, hub_id,
      form_id, form_title, answers, utm_source, utm_medium, utm_campaign
    ) VALUES (
      v_hub.clinic_id, v_name, public.smart_hub_format_phone(v_phone_key), v_email, v_cpf_key,
      v_form.initial_stage, 'smart_hub', v_form.title, v_hub.id,
      v_form.id, v_form.title, v_answers,
      left(p_payload->>'utm_source', 200),
      left(p_payload->>'utm_medium', 200),
      left(p_payload->>'utm_campaign', 200)
    )
    RETURNING id INTO v_lead_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.clinics c
    WHERE c.id = v_hub.clinic_id AND c.segment = 'condominio'
  ) THEN
    PERFORM public.condo_upsert_resident_from_form(v_hub.clinic_id, v_name, v_phone_key, v_email, v_answers);
  END IF;

  BEGIN
    INSERT INTO public.smart_hub_events (clinic_id, hub_id, event_type, event_name, payload)
    VALUES (
      v_hub.clinic_id, v_hub.id,
      CASE WHEN v_created THEN 'form_submitted' ELSE 'form_duplicate' END,
      v_form.title,
      jsonb_build_object('form_id', v_form.id, 'lead_id', v_lead_id)
    );
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'result', CASE WHEN v_created THEN 'created' ELSE 'updated' END,
    'success_message', v_form.success_message,
    'whatsapp_phone', CASE
      WHEN v_form.whatsapp_after_submit THEN NULLIF(regexp_replace(COALESCE(v_hub.whatsapp_number, ''), '\D', '', 'g'), '')
    END
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.smart_hub_form_submit(JSONB) TO anon, authenticated;

UPDATE public.smart_hub_forms f
SET
  questions = $questions$[
    {"id":"condo_name","label":"Nome completo","type":"short_text","required":true,"placeholder":"Maria da Silva"},
    {"id":"condo_phone","label":"Telefone / WhatsApp","type":"short_text","required":true,"placeholder":"(11) 99999-9999"},
    {"id":"condo_phone2","label":"Telefone 2","type":"short_text","required":false,"placeholder":"(11) 98888-8888"},
    {"id":"condo_cpf","label":"CPF (opcional)","type":"short_text","required":false,"placeholder":"000.000.000-00"},
    {"id":"condo_birth","label":"Data de nascimento","type":"date","required":false},
    {"id":"condo_block","label":"Bloco","type":"short_text","required":true,"placeholder":"Ex.: A, Torre 2"},
    {"id":"condo_apartment","label":"Apartamento","type":"short_text","required":true,"placeholder":"Ex.: 101"},
    {"id":"condo_floor","label":"Andar","type":"short_text","required":false,"placeholder":"Se precisar, ex.: 3"},
    {"id":"condo_address","label":"Endereço","type":"short_text","required":false,"placeholder":"Rua, número, bairro, cidade - UF"},
    {"id":"condo_occupancy","label":"Você é","type":"single_choice","required":true,"options":["Proprietário","Inquilino"]},
    {"id":"condo_companion_relation","label":"Parentesco da outra pessoa","type":"single_choice","required":false,"options":["Esposa","Esposo","Filho","Filha","Pai","Mãe","Outro"]},
    {"id":"condo_companion_name","label":"Nome da outra pessoa","type":"short_text","required":false,"placeholder":"Esposa, esposo, filho… deixe em branco se não houver"},
    {"id":"condo_companion_phone","label":"Telefone da outra pessoa","type":"short_text","required":false,"placeholder":"(11) 97777-7777"}
  ]$questions$::jsonb,
  ask_email = true,
  description = 'Preencha uma vez. Os dados entram no Kanban e no cadastro de moradores. A outra pessoa é opcional.',
  success_message = 'Cadastro recebido. O morador já entrou na lista do condomínio.'
FROM public.clinics c
WHERE f.clinic_id = c.id
  AND c.segment = 'condominio'
  AND (
    f.title ILIKE '%morador%'
    OR f.slug ILIKE '%morador%'
    OR NOT EXISTS (
      SELECT 1 FROM public.smart_hub_forms other
      WHERE other.clinic_id = f.clinic_id AND other.id <> f.id
    )
  );

NOTIFY pgrst, 'reload schema';
