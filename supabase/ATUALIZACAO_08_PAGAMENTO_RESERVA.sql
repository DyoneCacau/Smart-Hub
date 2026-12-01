-- ============================================================================
-- ATUALIZACAO 08 — Pagamento da reserva
--
-- A reserva continua pendente. A academia dá baixa, deixa fiado ou cobra no mês.
--
-- Cole no SQL Editor do Supabase e clique em Run.
-- ============================================================================

DO $$
DECLARE
  nome TEXT;
BEGIN
  FOR nome IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = 'public'
      AND rel.relname = 'appointments'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%payment_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.appointments DROP CONSTRAINT %I', nome);
  END LOOP;
END $$;

ALTER TABLE public.appointments
  ADD CONSTRAINT appointments_payment_status_check
  CHECK (payment_status IN ('pending', 'paid', 'partial', 'refunded', 'fiado', 'monthly'));
