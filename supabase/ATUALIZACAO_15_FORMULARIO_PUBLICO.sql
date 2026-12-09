-- O formulario publicado cria o card no CRM.
-- Rode este arquivo inteiro no SQL Editor do Supabase. Pode ser executado de novo.
CREATE OR REPLACE FUNCTION public.get_public_smart_hub_form(p_hub_slug TEXT, p_form TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs%ROWTYPE;
  v_form public.smart_hub_forms%ROWTYPE;
  v_is_owner BOOLEAN;
BEGIN
  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE lower(h.slug) = public.normalize_smart_hub_slug(p_hub_slug)
    AND h.deleted_at IS NULL;
  IF v_hub.id IS NULL THEN
    RETURN NULL;
  END IF;

  v_is_owner := public.user_belongs_to_clinic(v_hub.clinic_id);
  IF NOT v_is_owner AND v_hub.status <> 'published' THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_form
  FROM public.smart_hub_forms f
  WHERE f.clinic_id = v_hub.clinic_id
    AND (f.slug = lower(p_form) OR f.id::text = lower(p_form))
    AND (f.is_active OR v_is_owner)
  LIMIT 1;
  IF v_form.id IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'preview', v_hub.status <> 'published' OR NOT v_form.is_active,
    'hub', jsonb_build_object(
      'slug', v_hub.slug,
      'title', v_hub.title,
      'logo_url', v_hub.logo_url,
      'profile_url', v_hub.profile_url,
      'primary_color', v_hub.primary_color,
      'secondary_color', v_hub.secondary_color
    ),
    'form', jsonb_build_object(
      'id', v_form.id,
      'slug', v_form.slug,
      'title', v_form.title,
      'description', v_form.description,
      'questions', v_form.questions,
      'ask_email', v_form.ask_email,
      'submit_label', v_form.submit_label,
      'success_message', v_form.success_message
    )
  );
END;
$$;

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

  -- Campo invisível hp preenchido: responde sucesso sem gravar (bot).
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

  IF (
    SELECT count(*) FROM public.crm_leads l
    WHERE l.clinic_id = v_hub.clinic_id
      AND l.form_id IS NOT NULL
      AND l.updated_at > now() - interval '10 minutes'
  ) >= 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited');
  END IF;

  -- Mesma pessoa com card ainda em aberto: atualiza o card em vez de duplicar.
  SELECT l.id INTO v_lead_id
  FROM public.crm_leads l
  WHERE l.clinic_id = v_hub.clinic_id
    AND l.phone_key = v_phone_key
    AND l.stage NOT IN ('won', 'lost')
  ORDER BY l.updated_at DESC
  LIMIT 1;

  IF v_lead_id IS NOT NULL THEN
    v_created := false;
    UPDATE public.crm_leads SET
      name = v_name,
      phone = public.smart_hub_format_phone(v_phone_key),
      email = COALESCE(v_email, email),
      interest = v_form.title,
      form_id = v_form.id,
      form_title = v_form.title,
      answers = v_answers,
      hub_id = v_hub.id
    WHERE id = v_lead_id;
  ELSE
    INSERT INTO public.crm_leads (
      clinic_id, name, phone, email, stage, lead_source, interest, hub_id,
      form_id, form_title, answers, utm_source, utm_medium, utm_campaign
    ) VALUES (
      v_hub.clinic_id, v_name, public.smart_hub_format_phone(v_phone_key), v_email,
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


GRANT EXECUTE ON FUNCTION public.get_public_smart_hub_form(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_form_submit(JSONB) TO anon, authenticated;
