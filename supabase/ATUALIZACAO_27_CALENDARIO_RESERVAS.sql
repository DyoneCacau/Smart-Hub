-- No link público do condomínio, a opção do admin passa a mostrar
-- data, horário e o nome do morador que reservou. Sem telefone.
-- Pode ser executado de novo.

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
  v_show BOOLEAN;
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

  v_show := COALESCE(v_hub.visual_config->>'show_booked_slots', '') IN ('true', 't', '1');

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
          'label', sh.shift_label,
          'taken', booked.patient_name IS NOT NULL,
          'resident', CASE WHEN v_show THEN NULLIF(btrim(booked.patient_name), '') END,
          'unit', CASE
            WHEN v_show THEN NULLIF(btrim(concat_ws(', ',
              CASE
                WHEN btrim(substring(booked.notes FROM 'Bloco:[[:space:]]*([^\r\n]+)')) <> ''
                THEN 'Bloco ' || btrim(substring(booked.notes FROM 'Bloco:[[:space:]]*([^\r\n]+)'))
              END,
              CASE
                WHEN btrim(substring(booked.notes FROM 'Apartamento:[[:space:]]*([^\r\n]+)')) <> ''
                THEN 'Apto ' || btrim(substring(booked.notes FROM 'Apartamento:[[:space:]]*([^\r\n]+)'))
              END
            )), '')
          END
        ) ORDER BY g.day, sh.shift_start)
        FROM generate_series(p_from_date, p_to_date, interval '1 day') AS g(day)
        CROSS JOIN public.condo_booking_shifts(v_hours) sh
        LEFT JOIN LATERAL (
          SELECT a.patient_name, a.notes
          FROM public.appointments a
          WHERE a.clinic_id = v_hub.clinic_id
            AND a.date = g.day::date
            AND a.start_time = sh.shift_start
            AND a.status NOT IN ('cancelled', 'no_show')
          ORDER BY a.created_at NULLS LAST
          LIMIT 1
        ) booked ON true
        WHERE g.day::date BETWEEN v_today AND v_today + 30
          AND EXTRACT(DOW FROM g.day)::int = ANY (v_days)
          AND NOT (g.day::date = v_today AND sh.shift_end <= v_now)
          AND (v_show OR booked.patient_name IS NULL)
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
      SELECT jsonb_agg(item ORDER BY item->>'date', item->>'start_time')
      FROM (
        SELECT jsonb_build_object(
          'date', s.slot_date,
          'start_time', to_char(s.slot_start, 'HH24:MI'),
          'end_time', to_char(s.slot_end, 'HH24:MI'),
          'taken', false
        ) AS item
        FROM public.smart_hub_available_slots(
          v_hub.clinic_id, v_prof.id, p_from_date, p_to_date, v_proc.duration_minutes
        ) s
        UNION ALL
        SELECT jsonb_build_object(
          'date', a.date,
          'start_time', to_char(a.start_time, 'HH24:MI'),
          'end_time', to_char(a.end_time, 'HH24:MI'),
          'taken', true
        )
        FROM public.appointments a
        WHERE v_show
          AND a.clinic_id = v_hub.clinic_id
          AND a.professional_id = v_prof.id
          AND a.date BETWEEN p_from_date AND p_to_date
          AND a.status NOT IN ('cancelled', 'no_show')
      ) listed
    ), '[]'::jsonb)
  );
END;
$$;

NOTIFY pgrst, 'reload schema';
