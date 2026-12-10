-- ============================================================================
-- ATUALIZAÇÃO 12 — CPF do formulário entra no card do Kanban
--
-- A pergunta "Qual seu CPF?" ficava só nas respostas. O campo CPF do lead
-- continuava vazio. Pode rodar mais de uma vez.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.crm_lead_fill_from_answers()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_item JSONB;
  v_cpf TEXT;
BEGIN
  IF NEW.cpf IS NULL OR btrim(NEW.cpf) = '' THEN
    FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(NEW.answers, '[]'::jsonb)) LOOP
      IF COALESCE(v_item->>'label', '') ~* 'cpf' THEN
        v_cpf := regexp_replace(COALESCE(v_item->>'answer', ''), '\D', '', 'g');
        IF length(v_cpf) = 11 THEN
          NEW.cpf := v_cpf;
          EXIT;
        END IF;
      END IF;
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_crm_lead_fill_from_answers ON public.crm_leads;
CREATE TRIGGER trg_crm_lead_fill_from_answers
BEFORE INSERT OR UPDATE OF answers, cpf ON public.crm_leads
FOR EACH ROW EXECUTE FUNCTION public.crm_lead_fill_from_answers();

UPDATE public.crm_leads
SET answers = answers
WHERE (cpf IS NULL OR btrim(cpf) = '')
  AND answers <> '[]'::jsonb;
