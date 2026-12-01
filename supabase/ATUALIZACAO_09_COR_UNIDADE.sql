-- ============================================================================
-- ATUALIZACAO 09 — Cor da unidade
--
-- Cada endereço da academia pode ter uma cor. A agenda usa essa cor para
-- separar as unidades.
--
-- Cole no SQL Editor do Supabase e clique em Run.
-- ============================================================================

ALTER TABLE public.clinic_units
  ADD COLUMN IF NOT EXISTS color TEXT;

NOTIFY pgrst, 'reload schema';
