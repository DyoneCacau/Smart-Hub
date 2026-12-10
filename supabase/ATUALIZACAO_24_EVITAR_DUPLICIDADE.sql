-- Impede dois cards em aberto com o mesmo CPF ou telefone,
-- e dois horários ativos do mesmo cliente no mesmo dia e início.
-- Pode ser executado de novo.

CREATE OR REPLACE FUNCTION public.prevent_duplicate_open_lead()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone TEXT := public.smart_hub_phone_key(NEW.phone);
  v_cpf TEXT := NULLIF(regexp_replace(COALESCE(NEW.cpf, ''), '\D', '', 'g'), '');
BEGIN
  IF v_cpf IS NOT NULL AND length(v_cpf) <> 11 THEN
    v_cpf := NULL;
  END IF;
  IF NEW.stage IN ('won', 'lost') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.crm_leads l
    WHERE l.clinic_id = NEW.clinic_id
      AND l.id IS DISTINCT FROM NEW.id
      AND l.stage NOT IN ('won', 'lost')
      AND (
        (
          length(v_phone) BETWEEN 10 AND 11
          AND (l.phone_key = v_phone OR public.smart_hub_phone_key(l.phone) = v_phone)
        )
        OR (
          v_cpf IS NOT NULL
          AND regexp_replace(COALESCE(l.cpf, ''), '\D', '', 'g') = v_cpf
        )
      )
  ) THEN
    RAISE EXCEPTION 'Já existe um card em aberto com este CPF ou telefone.'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_duplicate_open_lead ON public.crm_leads;
CREATE TRIGGER trg_prevent_duplicate_open_lead
BEFORE INSERT OR UPDATE OF phone, cpf, stage ON public.crm_leads
FOR EACH ROW EXECUTE FUNCTION public.prevent_duplicate_open_lead();

CREATE OR REPLACE FUNCTION public.prevent_duplicate_appointment_slot()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_phone TEXT := public.smart_hub_phone_key(NEW.patient_phone);
BEGIN
  IF NEW.status IN ('cancelled', 'no_show') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.appointments a
    WHERE a.clinic_id = NEW.clinic_id
      AND a.id IS DISTINCT FROM NEW.id
      AND a.date = NEW.date
      AND a.start_time = NEW.start_time
      AND a.status NOT IN ('cancelled', 'no_show')
      AND (
        (NEW.patient_id IS NOT NULL AND a.patient_id = NEW.patient_id)
        OR (
          length(v_phone) BETWEEN 10 AND 11
          AND public.smart_hub_phone_key(a.patient_phone) = v_phone
        )
      )
  ) THEN
    RAISE EXCEPTION 'Este cliente já tem um horário neste dia e neste início.'
      USING ERRCODE = '23505';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_duplicate_appointment_slot ON public.appointments;
CREATE TRIGGER trg_prevent_duplicate_appointment_slot
BEFORE INSERT OR UPDATE OF date, start_time, patient_id, patient_phone, status
ON public.appointments
FOR EACH ROW EXECUTE FUNCTION public.prevent_duplicate_appointment_slot();

NOTIFY pgrst, 'reload schema';
