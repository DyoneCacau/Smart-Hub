-- ============================================================================
-- ATUALIZAÇÃO 10 — Permissão para gravar unidades e salas
--
-- A tabela existia com RLS ligado e sem política, então a academia via a
-- lista vazia e o botão "Criar salas" voltava sem permissão.
-- Pode rodar mais de uma vez.
-- ============================================================================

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
REVOKE ALL ON public.clinic_units FROM authenticated;
REVOKE ALL ON public.clinic_rooms FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_units TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_rooms TO authenticated;

NOTIFY pgrst, 'reload schema';
