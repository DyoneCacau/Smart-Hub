-- Reserva pública do condomínio: data e turno, sem profissional.
-- O visitante marca deck, churrasqueira e piscina e informa quantas pessoas.

CREATE OR REPLACE FUNCTION public.condo_booking_shifts(p_hours JSONB)
RETURNS TABLE (shift_id TEXT, shift_label TEXT, shift_start TIME, shift_end TIME)
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    COALESCE(NULLIF(elem->>'id', ''), chr(64 + ord::int)),
    COALESCE(NULLIF(elem->>'label', ''), 'Turno ' || COALESCE(NULLIF(elem->>'id', ''), chr(64 + ord::int))),
    (elem->>'start')::time,
    (elem->>'end')::time
  FROM jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(p_hours->'shifts') = 'array' AND jsonb_array_length(p_hours->'shifts') > 0
        THEN p_hours->'shifts'
      ELSE '[{"id":"A","label":"Turno A","start":"08:00","end":"14:00"},{"id":"B","label":"Turno B","start":"16:00","end":"22:00"}]'::jsonb
    END
  ) WITH ORDINALITY AS t(elem, ord)
  WHERE COALESCE(elem->>'start', '') ~ '^\d{2}:\d{2}'
    AND COALESCE(elem->>'end', '') ~ '^\d{2}:\d{2}'
    AND (elem->>'end')::time > (elem->>'start')::time;
$$;

CREATE OR REPLACE FUNCTION public.condo_booking_days(p_hours JSONB)
RETURNS INT[]
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
  -- Sem turnos salvos, a clínica ainda traz segunda a sexta. O deck abre de segunda a sábado.
  IF p_hours IS NULL
     OR jsonb_typeof(p_hours->'shifts') IS DISTINCT FROM 'array'
     OR jsonb_array_length(COALESCE(p_hours->'shifts', '[]'::jsonb)) = 0 THEN
    IF p_hours IS NULL
       OR p_hours->'days' = '[1,2,3,4,5]'::jsonb
       OR jsonb_typeof(p_hours->'days') IS DISTINCT FROM 'array' THEN
      RETURN ARRAY[1, 2, 3, 4, 5, 6];
    END IF;
  END IF;
  IF jsonb_typeof(p_hours->'days') = 'array' AND jsonb_array_length(p_hours->'days') > 0 THEN
    RETURN ARRAY(SELECT (jsonb_array_elements_text(p_hours->'days'))::int);
  END IF;
  RETURN ARRAY[1, 2, 3, 4, 5, 6];
END;
$$;

CREATE OR REPLACE FUNCTION public.condo_space_areas(p_description TEXT)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_line TEXT;
  v_json JSONB;
BEGIN
  IF p_description IS NULL OR p_description NOT LIKE 'AREA1%' THEN
    RETURN '{"deck":true,"grill":true,"pool":true}'::jsonb;
  END IF;
  v_line := split_part(substr(p_description, 7), E'\n', 1);
  BEGIN
    v_json := v_line::jsonb;
  EXCEPTION WHEN others THEN
    RETURN '{"deck":true,"grill":true,"pool":true}'::jsonb;
  END;
  RETURN jsonb_build_object(
    'deck', COALESCE(v_json->>'deck', 'false') = 'true',
    'grill', COALESCE(v_json->>'grill', 'false') = 'true',
    'pool', COALESCE(v_json->>'pool', 'false') = 'true'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_booking_catalog(p_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_has_days BOOLEAN;
  v_professionals JSONB;
  v_segment TEXT;
  v_hours JSONB;
BEGIN
  v_hub := public.smart_hub_booking_target(p_slug, false);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;

  SELECT c.segment, public.clinic_business_hours(c.business_hours)
  INTO v_segment, v_hours
  FROM public.clinics c
  WHERE c.id = v_hub.clinic_id;

  IF v_segment = 'condominio' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'booking_enabled', true,
      'booking_mode', 'condo',
      'shifts', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', s.shift_id,
          'label', s.shift_label,
          'start', to_char(s.shift_start, 'HH24:MI'),
          'end', to_char(s.shift_end, 'HH24:MI')
        ) ORDER BY s.shift_start)
        FROM public.condo_booking_shifts(v_hours) s
      ), '[]'::jsonb),
      'procedures', COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pr.id,
            'name', pr.name,
            'duration_minutes', pr.duration_minutes,
            'areas', public.condo_space_areas(pr.description),
            'professionals', '[]'::jsonb
          )
          ORDER BY pr.name
        )
        FROM public.procedures pr
        WHERE pr.clinic_id = v_hub.clinic_id
          AND pr.is_active
          AND pr.duration_minutes BETWEEN 5 AND 720
      ), '[]'::jsonb)
    );
  END IF;

  SELECT jsonb_array_length(COALESCE(v_hours->'days', '[]'::jsonb)) > 0
  INTO v_has_days;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name), '[]'::jsonb)
  INTO v_professionals
  FROM public.professionals p
  WHERE p.clinic_id = v_hub.clinic_id
    AND p.is_active
    AND COALESCE(v_has_days, false);

  RETURN jsonb_build_object(
    'ok', true,
    'booking_enabled', true,
    'procedures', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', pr.id,
          'name', pr.name,
          'duration_minutes', pr.duration_minutes,
          'professionals', v_professionals
        )
        ORDER BY pr.name
      )
      FROM public.procedures pr
      WHERE pr.clinic_id = v_hub.clinic_id
        AND pr.is_active
        AND pr.duration_minutes BETWEEN 5 AND 720
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_booking_availability(
  p_slug TEXT,
  p_procedure_id UUID,
  p_professional_id UUID,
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
  v_proc public.procedures;
  v_prof public.professionals;
  v_tz TEXT;
  v_segment TEXT;
  v_hours JSONB;
  v_days INT[];
  v_today DATE;
  v_now TIME;
BEGIN
  v_hub := public.smart_hub_booking_target(p_slug, false);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;
  IF p_from_date IS NULL OR p_to_date IS NULL OR p_to_date < p_from_date OR p_to_date - p_from_date > 31 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_date_range');
  END IF;

  SELECT c.segment, COALESCE(NULLIF(c.timezone, ''), 'America/Sao_Paulo'), public.clinic_business_hours(c.business_hours)
  INTO v_segment, v_tz, v_hours
  FROM public.clinics c
  WHERE c.id = v_hub.clinic_id;

  SELECT * INTO v_proc
  FROM public.procedures
  WHERE id = p_procedure_id
    AND clinic_id = v_hub.clinic_id
    AND is_active
    AND duration_minutes BETWEEN 5 AND 720;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'procedure_not_found');
  END IF;

  IF v_segment = 'condominio' THEN
    v_days := public.condo_booking_days(v_hours);
    v_today := (now() AT TIME ZONE v_tz)::date;
    v_now := (now() AT TIME ZONE v_tz)::time;
    RETURN jsonb_build_object(
      'ok', true,
      'booking_enabled', true,
      'booking_mode', 'condo',
      'procedure', jsonb_build_object(
        'id', v_proc.id,
        'name', v_proc.name,
        'duration_minutes', v_proc.duration_minutes
      ),
      'timezone', v_tz,
      'slots', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'date', g.day::date,
          'start_time', to_char(sh.shift_start, 'HH24:MI'),
          'end_time', to_char(sh.shift_end, 'HH24:MI'),
          'label', sh.shift_label
        ) ORDER BY g.day, sh.shift_start)
        FROM generate_series(p_from_date, p_to_date, interval '1 day') AS g(day)
        CROSS JOIN public.condo_booking_shifts(v_hours) sh
        WHERE g.day::date BETWEEN v_today AND v_today + 30
          AND EXTRACT(DOW FROM g.day)::int = ANY (v_days)
          AND NOT (g.day::date = v_today AND sh.shift_end <= v_now)
          AND NOT EXISTS (
            SELECT 1
            FROM public.appointments a
            WHERE a.clinic_id = v_hub.clinic_id
              AND a.date = g.day::date
              AND a.start_time = sh.shift_start
              AND a.status NOT IN ('cancelled', 'no_show')
          )
      ), '[]'::jsonb)
    );
  END IF;

  SELECT * INTO v_prof
  FROM public.professionals
  WHERE id = p_professional_id AND clinic_id = v_hub.clinic_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'professional_not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'booking_enabled', true,
    'procedure', jsonb_build_object(
      'id', v_proc.id,
      'name', v_proc.name,
      'duration_minutes', v_proc.duration_minutes
    ),
    'professional', jsonb_build_object('id', v_prof.id, 'name', v_prof.name),
    'timezone', v_tz,
    'slots', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'date', s.slot_date,
          'start_time', to_char(s.slot_start, 'HH24:MI'),
          'end_time', to_char(s.slot_end, 'HH24:MI')
        )
        ORDER BY s.slot_date, s.slot_start
      )
      FROM public.smart_hub_available_slots(
        v_hub.clinic_id, v_prof.id, p_from_date, p_to_date, v_proc.duration_minutes
      ) s
    ), '[]'::jsonb)
  );
END;
$$;
