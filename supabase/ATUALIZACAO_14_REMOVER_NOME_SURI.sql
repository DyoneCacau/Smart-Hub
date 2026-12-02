-- Troca os textos das funções que ainda citam a marca antiga.
-- O identificador interno do provedor permanece, para não quebrar o que já está salvo.
-- Pode ser executado de novo.

DO $$
DECLARE
  r record;
  def text;
BEGIN
  FOR r IN
    SELECT p.oid
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.prokind = 'f'
  LOOP
    BEGIN
      def := pg_get_functiondef(r.oid);
    EXCEPTION
      WHEN OTHERS THEN
        CONTINUE;
    END;

    IF def NOT LIKE '%Suri%' THEN
      CONTINUE;
    END IF;

    def := replace(def, 'A Suri não respondeu a tempo.', 'O WhatsApp não respondeu a tempo.');
    def := replace(def, 'Sem resposta da Suri.', 'Sem resposta do WhatsApp.');
    def := replace(def, 'Teste enviado para a Suri.', 'Teste enviado para o WhatsApp.');
    def := replace(def, 'Salve o link do webhook da Suri antes de testar.', 'Salve o link do webhook antes de testar.');
    def := replace(def, 'Suri', 'WhatsApp');

    BEGIN
      EXECUTE def;
    EXCEPTION
      WHEN OTHERS THEN
        RAISE NOTICE 'Função ignorada: %', SQLERRM;
    END;
  END LOOP;
END $$;
