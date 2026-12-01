-- ============================================================================
-- ATUALIZACAO 07 — Reserva pública de sala
--
-- O visitante escolhe a sala e um ou mais horários (15:00, 16:00 e 17:00
-- viram um bloco até 18:00). O nome informado vira o profissional do
-- agendamento, então não precisa existir um profissional cadastrado antes.
--
-- Cole no SQL Editor do Supabase e clique em Run.
-- Rode também ATUALIZACAO_06_SALAS.sql se as tabelas de sala ainda não existirem.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.clinic_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinic_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  unit_id UUID NOT NULL REFERENCES public.clinic_units(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS room_id UUID REFERENCES public.clinic_rooms(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.smart_hub_room_availability(
  p_slug TEXT,
  p_room_id UUID,
  p_from_date DATE,
  p_to_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
BEGIN
  v_hub := public.smart_hub_booking_target(p_slug, false);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false)
     OR COALESCE(v_hub.visual_config->>'booking_pick', '') <> 'room' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;
  IF p_from_date IS NULL OR p_to_date IS NULL OR p_to_date < p_from_date OR p_to_date - p_from_date > 31 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_date_range');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.clinic_rooms r
    WHERE r.id = p_room_id AND r.clinic_id = v_hub.clinic_id AND r.is_active
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'room_not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'slots', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'date', s.slot_date,
          'start_time', to_char(s.slot_start, 'HH24:MI'),
          'end_time', to_char(s.slot_end, 'HH24:MI')
        )
        ORDER BY s.slot_date, s.slot_start
      )
      FROM public.smart_hub_available_slots(v_hub.clinic_id, NULL, p_from_date, p_to_date, 60) s
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.appointments a
        WHERE a.room_id = p_room_id
          AND a.date = s.slot_date
          AND a.status NOT IN ('cancelled', 'no_show')
          AND a.start_time < s.slot_end
          AND s.slot_start < a.end_time
      )
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_room_reserve(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_key TEXT := NULLIF(trim(p_payload->>'idempotency_key'), '');
  v_name TEXT := NULLIF(trim(p_payload->'patient'->>'name'), '');
  v_phone_key TEXT := public.smart_hub_phone_key(p_payload->'patient'->>'phone');
  v_email TEXT := NULLIF(trim(p_payload->'patient'->>'email'), '');
  v_cpf TEXT := NULLIF(regexp_replace(COALESCE(p_payload->'patient'->>'cpf', ''), '\D', '', 'g'), '');
  v_cpf_fmt TEXT;
  v_birth DATE;
  v_insurance TEXT := left(NULLIF(trim(p_payload->'patient'->>'insurance'), ''), 120);
  v_notes TEXT := NULLIF(trim(p_payload->>'notes'), '');
  v_profession TEXT := NULLIF(lower(trim(p_payload->>'profession')), '');
  v_crn TEXT := left(NULLIF(trim(p_payload->>'crn'), ''), 40);
  v_cref TEXT := left(NULLIF(trim(p_payload->>'cref'), ''), 40);
  v_specialty TEXT := '';
  v_council TEXT;
  v_registration TEXT;
  v_procedure_id UUID;
  v_room_id UUID;
  v_date DATE;
  v_times TIME[];
  v_proc public.procedures;
  v_room public.clinic_rooms;
  v_prof_id UUID;
  v_patient_id UUID;
  v_patient_name TEXT;
  v_patient_phone TEXT;
  v_existing public.appointments;
  v_i INT;
  v_block_start TIME;
  v_prev TIME;
  v_block_end TIME;
  v_first_id UUID;
  v_row_id UUID;
  v_block_n INT := 0;
  v_price NUMERIC(12, 2);
  v_minutes INT;
  v_starts TIME[] := '{}';
  v_ends TIME[] := '{}';
BEGIN
  IF v_profession = 'nutricao' THEN
    v_cref := NULL;
    v_specialty := 'Nutrição';
  ELSIF v_profession = 'personal' THEN
    v_crn := NULL;
    v_specialty := 'Personal';
  ELSE
    v_profession := NULL;
  END IF;

  v_council := CASE
    WHEN v_profession = 'nutricao' THEN 'CRN'
    WHEN v_profession = 'personal' THEN 'CREF'
    WHEN v_crn IS NOT NULL AND v_cref IS NOT NULL THEN 'CRN/CREF'
    WHEN v_crn IS NOT NULL THEN 'CRN'
    WHEN v_cref IS NOT NULL THEN 'CREF'
    ELSE NULL
  END;
  v_registration := NULLIF(concat_ws(' / ',
    CASE WHEN v_crn IS NOT NULL THEN 'CRN ' || v_crn END,
    CASE WHEN v_cref IS NOT NULL THEN 'CREF ' || v_cref END
  ), '');

  v_hub := public.smart_hub_booking_target(p_payload->>'slug', true);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false)
     OR COALESCE(v_hub.visual_config->>'booking_pick', '') <> 'room' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;
  IF p_payload->'privacy_accepted' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'privacy_required');
  END IF;
  IF v_key IS NULL OR length(v_key) > 80
     OR v_name IS NULL OR length(v_name) > 120
     OR length(v_phone_key) NOT BETWEEN 10 AND 11
     OR (v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
     OR (v_cpf IS NOT NULL AND length(v_cpf) <> 11)
     OR length(COALESCE(v_notes, '')) > 1000
     OR jsonb_typeof(p_payload->'start_times') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END IF;

  BEGIN
    v_procedure_id := (p_payload->>'procedure_id')::UUID;
    v_room_id := (p_payload->>'room_id')::UUID;
    v_date := (p_payload->>'date')::DATE;
    v_birth := NULLIF(p_payload->'patient'->>'birth_date', '')::DATE;
    SELECT array_agg(DISTINCT t.hora ORDER BY t.hora)
    INTO v_times
    FROM (
      SELECT (e.value)::TIME AS hora
      FROM jsonb_array_elements_text(p_payload->'start_times') AS e(value)
    ) t;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END;

  IF v_procedure_id IS NULL OR v_room_id IS NULL OR v_date IS NULL
     OR v_times IS NULL OR array_length(v_times, 1) IS NULL
     OR array_length(v_times, 1) < 1 OR array_length(v_times, 1) > 16
     OR (v_birth IS NOT NULL AND (v_birth > CURRENT_DATE OR v_birth < DATE '1900-01-01')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END IF;
  IF v_cpf IS NOT NULL THEN
    v_cpf_fmt := substr(v_cpf, 1, 3) || '.' || substr(v_cpf, 4, 3) || '.' || substr(v_cpf, 7, 3) || '-' || substr(v_cpf, 10, 2);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_hub.clinic_id::TEXT || ':room:' || v_room_id::TEXT, 0));

  SELECT * INTO v_existing
  FROM public.appointments
  WHERE clinic_id = v_hub.clinic_id AND booking_idempotency_key = v_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'success', true,
      'appointment_id', v_existing.id,
      'status', v_existing.status,
      'patient_id', v_existing.patient_id,
      'duplicate_patient', true
    );
  END IF;

  SELECT * INTO v_proc
  FROM public.procedures
  WHERE id = v_procedure_id AND clinic_id = v_hub.clinic_id AND is_active
    AND duration_minutes BETWEEN 5 AND 720;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'procedure_not_found');
  END IF;

  SELECT * INTO v_room
  FROM public.clinic_rooms
  WHERE id = v_room_id AND clinic_id = v_hub.clinic_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'room_not_found');
  END IF;

  FOR v_i IN 1..array_length(v_times, 1) LOOP
    IF EXTRACT(MINUTE FROM v_times[v_i]) <> 0 OR EXTRACT(SECOND FROM v_times[v_i]) <> 0 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'outside_work_schedule');
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM public.smart_hub_available_slots(v_hub.clinic_id, NULL, v_date, v_date, 60) s
      WHERE s.slot_start = v_times[v_i]
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'outside_work_schedule');
    END IF;
  END LOOP;

  v_block_start := v_times[1];
  v_prev := v_times[1];
  FOR v_i IN 1..array_length(v_times, 1) LOOP
    IF v_i < array_length(v_times, 1) AND v_times[v_i + 1] = v_prev + interval '1 hour' THEN
      v_prev := v_times[v_i + 1];
      CONTINUE;
    END IF;
    v_block_end := v_prev + interval '1 hour';
    v_starts := v_starts || v_block_start;
    v_ends := v_ends || v_block_end;
    IF v_i < array_length(v_times, 1) THEN
      v_block_start := v_times[v_i + 1];
      v_prev := v_times[v_i + 1];
    END IF;
  END LOOP;

  FOR v_i IN 1..array_length(v_starts, 1) LOOP
    IF EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.room_id = v_room.id
        AND a.date = v_date
        AND a.status NOT IN ('cancelled', 'no_show')
        AND a.start_time < v_ends[v_i]
        AND v_starts[v_i] < a.end_time
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'room_taken');
    END IF;
  END LOOP;

  SELECT p.id INTO v_prof_id
  FROM public.professionals p
  WHERE p.clinic_id = v_hub.clinic_id
    AND p.is_active
    AND lower(p.name) = lower(v_name)
  ORDER BY p.created_at
  LIMIT 1;
  IF v_prof_id IS NOT NULL THEN
    FOR v_i IN 1..array_length(v_starts, 1) LOOP
      IF EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.professional_id = v_prof_id
          AND a.date = v_date
          AND a.status NOT IN ('cancelled', 'no_show')
          AND a.start_time < v_ends[v_i]
          AND v_starts[v_i] < a.end_time
      ) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'room_taken');
      END IF;
    END LOOP;
  ELSE
    INSERT INTO public.professionals (clinic_id, name, specialty, council, registration, phone, is_active)
    VALUES (
      v_hub.clinic_id, v_name, v_specialty, v_council, v_registration,
      public.smart_hub_format_phone(v_phone_key), true
    )
    RETURNING id INTO v_prof_id;
  END IF;
  IF v_specialty <> '' OR v_council IS NOT NULL THEN
    UPDATE public.professionals
    SET specialty = CASE WHEN v_specialty <> '' THEN v_specialty ELSE specialty END,
        council = COALESCE(v_council, council),
        registration = CASE WHEN v_specialty <> '' THEN v_registration ELSE COALESCE(v_registration, registration) END,
        phone = public.smart_hub_format_phone(v_phone_key)
    WHERE id = v_prof_id;
  END IF;

  IF v_cpf IS NOT NULL THEN
    SELECT p.id, p.name, p.phone INTO v_patient_id, v_patient_name, v_patient_phone
    FROM public.patients p
    WHERE p.clinic_id = v_hub.clinic_id
      AND regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') = v_cpf
    ORDER BY (p.status = 'active') DESC, p.created_at
    LIMIT 1;
  END IF;
  IF v_patient_id IS NULL THEN
    SELECT p.id, p.name, p.phone INTO v_patient_id, v_patient_name, v_patient_phone
    FROM public.patients p
    WHERE p.clinic_id = v_hub.clinic_id
      AND public.smart_hub_phone_key(p.phone) = v_phone_key
    ORDER BY (p.status = 'active') DESC, p.created_at
    LIMIT 1;
  END IF;
  IF v_patient_id IS NOT NULL THEN
    UPDATE public.patients SET
      cpf = COALESCE(NULLIF(cpf, ''), v_cpf_fmt),
      birth_date = COALESCE(birth_date, v_birth),
      email = COALESCE(NULLIF(email, ''), v_email),
      insurance = COALESCE(NULLIF(insurance, ''), v_insurance),
      phone = CASE WHEN COALESCE(phone, '') = '' THEN public.smart_hub_format_phone(v_phone_key) ELSE phone END
    WHERE id = v_patient_id
    RETURNING phone INTO v_patient_phone;
  ELSE
    INSERT INTO public.patients (clinic_id, name, phone, email, cpf, birth_date, insurance)
    VALUES (
      v_hub.clinic_id, v_name, public.smart_hub_format_phone(v_phone_key), v_email,
      v_cpf_fmt, v_birth, v_insurance
    )
    RETURNING id, name, phone INTO v_patient_id, v_patient_name, v_patient_phone;
  END IF;

  FOR v_i IN 1..array_length(v_starts, 1) LOOP
    v_minutes := EXTRACT(EPOCH FROM (v_ends[v_i] - v_starts[v_i]))::INT / 60;
    v_price := round((v_proc.default_price * v_minutes / GREATEST(v_proc.duration_minutes, 1))::numeric, 2);
    v_block_n := v_block_n + 1;

    INSERT INTO public.appointments (
      clinic_id, date, start_time, end_time, patient_name, patient_phone, patient_id,
      professional_id, room_id, procedure_name, procedure_id, procedure_price, status, payment_status,
      notes, booking_idempotency_key
    ) VALUES (
      v_hub.clinic_id, v_date, v_starts[v_i], v_ends[v_i], v_patient_name, v_patient_phone, v_patient_id,
      v_prof_id, v_room.id, v_proc.name, v_proc.id, v_price, 'confirmed', 'pending',
      concat_ws(E'\n', v_notes, v_registration, 'Reserva de sala Smart Hub (' || v_hub.slug || ') · ' || v_room.name),
      CASE WHEN v_block_n = 1 THEN v_key ELSE v_key || '-' || v_block_n::TEXT END
    )
    RETURNING id INTO v_row_id;
    IF v_first_id IS NULL THEN
      v_first_id := v_row_id;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'success', true,
    'appointment_id', v_first_id,
    'patient_id', v_patient_id,
    'status', 'confirmed'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.smart_hub_room_availability(TEXT, UUID, DATE, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.smart_hub_room_reserve(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_hub_room_availability(TEXT, UUID, DATE, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_room_reserve(JSONB) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
