-- ============================================================================
-- ATUALIZACAO 06 — Unidades e salas (aluguel por hora)
--
-- Cada unidade tem a quantidade de salas que o cliente informar.
-- O agendamento pode reservar uma sala por 1h, 2h, 4h, 5h, 8h ou o dia
-- comercial inteiro. Fora do horário de atendimento a sala não abre.
--
-- Cole no SQL Editor do Supabase e clique em Run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.clinic_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_clinic_units_clinic ON public.clinic_units(clinic_id, sort_order);

CREATE TABLE IF NOT EXISTS public.clinic_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  unit_id UUID NOT NULL REFERENCES public.clinic_units(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_clinic_rooms_unit ON public.clinic_rooms(unit_id, sort_order);

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS room_id UUID REFERENCES public.clinic_rooms(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_room_date ON public.appointments(room_id, date);

ALTER TABLE public.clinic_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic owner manages units" ON public.clinic_units;
CREATE POLICY "Clinic owner manages units"
ON public.clinic_units FOR ALL TO authenticated
USING (public.user_belongs_to_clinic(clinic_id))
WITH CHECK (public.user_belongs_to_clinic(clinic_id));

DROP POLICY IF EXISTS "Clinic owner manages rooms" ON public.clinic_rooms;
CREATE POLICY "Clinic owner manages rooms"
ON public.clinic_rooms FOR ALL TO authenticated
USING (public.user_belongs_to_clinic(clinic_id))
WITH CHECK (public.user_belongs_to_clinic(clinic_id));

REVOKE ALL ON public.clinic_units FROM anon;
REVOKE ALL ON public.clinic_rooms FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_units TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_rooms TO authenticated;

NOTIFY pgrst, 'reload schema';
