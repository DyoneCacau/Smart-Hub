-- ============================================================================
-- ATUALIZAÇÃO 11 — Salas da página pública seguem as unidades cadastradas
--
-- A página /hub/ironct lia uma cópia antiga (só Unidade 1). Potira e Mondubim
-- tinham sido gravadas na clínica do superadmin. Este script leva essas duas
-- unidades para a IronCT e, daqui pra frente, atualiza a cópia pública sempre
-- que uma sala ou unidade mudar.
-- Pode rodar mais de uma vez.
-- ============================================================================

DO $$
DECLARE
  v_from UUID := '96fb305f-6e65-4847-bfd7-70c06be9fa7f';
  v_to UUID := '83fb34ae-b441-40db-892d-c5d60ae3d581';
  v_placeholder UUID := '8291b490-c9ec-4eb3-9ce6-743684dc7cd1';
BEGIN
  UPDATE public.clinic_units
  SET clinic_id = v_to,
      color = CASE name WHEN 'Potira' THEN '#0F766E' WHEN 'Mondubim' THEN '#2563EB' ELSE color END,
      sort_order = CASE name WHEN 'Potira' THEN 0 WHEN 'Mondubim' THEN 1 ELSE sort_order END
  WHERE clinic_id = v_from AND name IN ('Potira', 'Mondubim');

  UPDATE public.clinic_rooms r
  SET clinic_id = v_to
  FROM public.clinic_units u
  WHERE r.unit_id = u.id
    AND u.clinic_id = v_to
    AND u.name IN ('Potira', 'Mondubim');

  IF NOT EXISTS (SELECT 1 FROM public.appointments WHERE room_id = v_placeholder) THEN
    DELETE FROM public.clinic_rooms WHERE id = v_placeholder;
    DELETE FROM public.clinic_units u
    WHERE u.clinic_id = v_to
      AND u.name = 'Unidade 1'
      AND NOT EXISTS (SELECT 1 FROM public.clinic_rooms r WHERE r.unit_id = u.id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.sync_hub_booking_rooms(p_clinic_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rooms JSONB;
BEGIN
  IF p_clinic_id IS NULL THEN
    RETURN;
  END IF;

  SELECT COALESCE(jsonb_agg(item ORDER BY sort_order, room_order), '[]'::jsonb)
  INTO v_rooms
  FROM (
    SELECT u.sort_order, r.sort_order AS room_order, jsonb_strip_nulls(jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'unit_name', u.name,
      'unit_color', COALESCE(
        NULLIF(u.color, ''),
        (ARRAY['#0F766E', '#2563EB', '#D97706', '#7C3AED', '#DB2777', '#0891B2'])[1 + (abs(u.sort_order) % 6)]
      ),
      'hour_price', (
        SELECT (elem->>'hour_price')::numeric
        FROM public.smart_hubs h2
        CROSS JOIN LATERAL jsonb_array_elements(COALESCE(h2.visual_config->'booking_rooms', '[]'::jsonb)) elem
        WHERE h2.clinic_id = p_clinic_id
          AND h2.deleted_at IS NULL
          AND elem->>'id' = r.id::text
          AND NULLIF(elem->>'hour_price', '') IS NOT NULL
        LIMIT 1
      )
    )) AS item
    FROM public.clinic_rooms r
    JOIN public.clinic_units u ON u.id = r.unit_id
    WHERE r.clinic_id = p_clinic_id AND r.is_active
    ORDER BY u.sort_order, r.sort_order
  ) listed;

  UPDATE public.smart_hubs
  SET visual_config = jsonb_set(COALESCE(visual_config, '{}'::jsonb), '{booking_rooms}', v_rooms, true)
  WHERE clinic_id = p_clinic_id
    AND deleted_at IS NULL
    AND COALESCE(visual_config->>'booking_pick', '') = 'room';
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_hub_booking_rooms()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic UUID;
BEGIN
  v_clinic := COALESCE(NEW.clinic_id, OLD.clinic_id);
  PERFORM public.sync_hub_booking_rooms(v_clinic);
  IF TG_OP = 'UPDATE' AND NEW.clinic_id IS DISTINCT FROM OLD.clinic_id THEN
    PERFORM public.sync_hub_booking_rooms(OLD.clinic_id);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS sync_hub_rooms_from_units ON public.clinic_units;
CREATE TRIGGER sync_hub_rooms_from_units
AFTER INSERT OR UPDATE OR DELETE ON public.clinic_units
FOR EACH ROW EXECUTE FUNCTION public.trg_sync_hub_booking_rooms();

DROP TRIGGER IF EXISTS sync_hub_rooms_from_rooms ON public.clinic_rooms;
CREATE TRIGGER sync_hub_rooms_from_rooms
AFTER INSERT OR UPDATE OR DELETE ON public.clinic_rooms
FOR EACH ROW EXECUTE FUNCTION public.trg_sync_hub_booking_rooms();

REVOKE ALL ON FUNCTION public.sync_hub_booking_rooms(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_hub_booking_rooms(UUID) TO authenticated;

SELECT public.sync_hub_booking_rooms(id) FROM public.clinics;

NOTIFY pgrst, 'reload schema';
