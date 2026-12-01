-- ============================================================================
-- ATUALIZAÇÃO 05 — KANBAN DE LEADS + FORMULÁRIOS PERSONALIZADOS
-- ============================================================================
-- Como executar: Supabase > SQL Editor > New query > cole TODO este arquivo > Run.
-- Pode rodar mais de uma vez sem problema.
--
-- O que faz:
-- 1. Kanban de leads (crm_leads), no mesmo formato do HealthCare.
-- 2. Formulários (smart_hub_forms): o dono da clínica escolhe as perguntas.
-- 3. Página pública do formulário + envio: cada resposta vira um card no Kanban.
-- 4. O formulário padrão do Smart Hub (smart_hub_leads) também passa a cair no Kanban.
-- 5. Botões podem apontar para um formulário (capture_config.form_id).
-- 6. Lead novo no Kanban → Suri manda WhatsApp (mesmo fluxo, evento new_lead).
-- 7. Link de recebimento de leads (Meta Lead Ads via Zapier/Make/n8n/Pluga).
--
-- Requer as atualizações 02 (WhatsApp/Suri) e 03 (superadmin) já executadas.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Kanban de leads
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.crm_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cpf TEXT,
  phone TEXT,
  email TEXT,
  stage TEXT NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contact', 'scheduled', 'won', 'lost')),
  lead_source TEXT
    CHECK (lead_source IS NULL OR lead_source IN (
      'instagram', 'whatsapp', 'facebook', 'referral', 'paid_traffic', 'other', 'smart_hub'
    )),
  referral_name TEXT,
  interest TEXT,
  estimated_value NUMERIC(12,2) CHECK (estimated_value IS NULL OR estimated_value >= 0),
  next_follow_up DATE,
  notes TEXT,
  allergies TEXT[] NOT NULL DEFAULT '{}',
  owner_user_id UUID,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  lost_reason TEXT,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.crm_leads
  ADD COLUMN IF NOT EXISTS integration_id UUID,
  ADD COLUMN IF NOT EXISTS external_lead_id TEXT,
  ADD COLUMN IF NOT EXISTS hub_id UUID REFERENCES public.smart_hubs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS form_id UUID,
  ADD COLUMN IF NOT EXISTS form_title TEXT,
  -- Respostas do formulário: [{question_id, label, answer}], com o texto da pergunta
  -- copiado no envio (editar o formulário depois não muda o que o cliente respondeu).
  ADD COLUMN IF NOT EXISTS answers JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS phone_key TEXT,
  ADD COLUMN IF NOT EXISTS utm_source TEXT,
  ADD COLUMN IF NOT EXISTS utm_medium TEXT,
  ADD COLUMN IF NOT EXISTS utm_campaign TEXT;

CREATE INDEX IF NOT EXISTS idx_crm_leads_clinic_stage ON public.crm_leads (clinic_id, stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_crm_leads_clinic_phone ON public.crm_leads (clinic_id, phone_key);
CREATE INDEX IF NOT EXISTS idx_crm_leads_patient ON public.crm_leads (patient_id);

CREATE OR REPLACE FUNCTION public.crm_leads_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.phone_key := NULLIF(public.smart_hub_phone_key(NEW.phone), '');
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_crm_leads_before_write ON public.crm_leads;
CREATE TRIGGER trg_crm_leads_before_write
  BEFORE INSERT OR UPDATE ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.crm_leads_before_write();

ALTER TABLE public.crm_leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic owner manages crm leads" ON public.crm_leads;
CREATE POLICY "Clinic owner manages crm leads"
ON public.crm_leads FOR ALL TO authenticated
USING (public.user_belongs_to_clinic(clinic_id))
WITH CHECK (public.user_belongs_to_clinic(clinic_id));

-- ---------------------------------------------------------------------------
-- 2. Formulários personalizados
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.smart_hub_forms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  description TEXT,
  -- [{id, label, type, required, options[], placeholder}]
  questions JSONB NOT NULL DEFAULT '[]'::jsonb,
  ask_email BOOLEAN NOT NULL DEFAULT false,
  submit_label TEXT NOT NULL DEFAULT 'Enviar',
  success_message TEXT NOT NULL DEFAULT 'Recebemos suas respostas! Em breve entraremos em contato.',
  whatsapp_after_submit BOOLEAN NOT NULL DEFAULT false,
  initial_stage TEXT NOT NULL DEFAULT 'new'
    CHECK (initial_stage IN ('new', 'contact', 'scheduled', 'won', 'lost')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (clinic_id, slug)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'crm_leads_form_id_fkey'
  ) THEN
    ALTER TABLE public.crm_leads
      ADD CONSTRAINT crm_leads_form_id_fkey
      FOREIGN KEY (form_id) REFERENCES public.smart_hub_forms(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Normaliza o slug e barra perguntas malformadas antes de gravar.
CREATE OR REPLACE FUNCTION public.smart_hub_forms_before_write()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  q JSONB;
BEGIN
  NEW.title := left(btrim(NEW.title), 120);
  IF NEW.title = '' THEN
    RAISE EXCEPTION 'Informe o nome do formulário.' USING ERRCODE = '22023';
  END IF;
  NEW.slug := COALESCE(
    public.normalize_smart_hub_slug(translate(lower(NULLIF(NEW.slug, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')),
    public.normalize_smart_hub_slug(translate(lower(NEW.title), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc')),
    'formulario'
  );
  NEW.slug := left(NEW.slug, 60);

  IF jsonb_typeof(NEW.questions) <> 'array' THEN
    RAISE EXCEPTION 'Perguntas inválidas.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(NEW.questions) > 30 THEN
    RAISE EXCEPTION 'Use no máximo 30 perguntas por formulário.' USING ERRCODE = '22023';
  END IF;
  FOR q IN SELECT * FROM jsonb_array_elements(NEW.questions) LOOP
    IF jsonb_typeof(q) <> 'object'
       OR NULLIF(btrim(q->>'id'), '') IS NULL
       OR NULLIF(btrim(q->>'label'), '') IS NULL
       OR COALESCE(q->>'type', '') NOT IN (
         'short_text', 'long_text', 'single_choice', 'multiple_choice', 'number', 'date'
       ) THEN
      RAISE EXCEPTION 'Pergunta inválida: confira o texto e o tipo de cada pergunta.' USING ERRCODE = '22023';
    END IF;
    IF q->>'type' IN ('single_choice', 'multiple_choice')
       AND (jsonb_typeof(q->'options') <> 'array' OR jsonb_array_length(q->'options') = 0) THEN
      RAISE EXCEPTION 'A pergunta "%" precisa de pelo menos uma opção.', q->>'label' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_smart_hub_forms_before_write ON public.smart_hub_forms;
CREATE TRIGGER trg_smart_hub_forms_before_write
  BEFORE INSERT OR UPDATE ON public.smart_hub_forms
  FOR EACH ROW EXECUTE FUNCTION public.smart_hub_forms_before_write();

ALTER TABLE public.smart_hub_forms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic owner manages forms" ON public.smart_hub_forms;
CREATE POLICY "Clinic owner manages forms"
ON public.smart_hub_forms FOR ALL TO authenticated
USING (public.user_belongs_to_clinic(clinic_id))
WITH CHECK (public.user_belongs_to_clinic(clinic_id));

REVOKE ALL ON public.crm_leads, public.smart_hub_forms FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_leads, public.smart_hub_forms TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Formulário público
-- ---------------------------------------------------------------------------

-- Hub publicado (ou o próprio dono vendo a prévia) + formulário ativo da mesma clínica.
CREATE OR REPLACE FUNCTION public.get_public_smart_hub_form(p_hub_slug TEXT, p_form TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs%ROWTYPE;
  v_form public.smart_hub_forms%ROWTYPE;
  v_is_owner BOOLEAN;
BEGIN
  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE h.slug = public.normalize_smart_hub_slug(p_hub_slug)
    AND h.deleted_at IS NULL;
  IF v_hub.id IS NULL THEN
    RETURN NULL;
  END IF;

  v_is_owner := public.user_belongs_to_clinic(v_hub.clinic_id);
  IF NOT v_is_owner AND (v_hub.status <> 'published' OR NOT public.clinic_has_access(v_hub.clinic_id)) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_form
  FROM public.smart_hub_forms f
  WHERE f.clinic_id = v_hub.clinic_id
    AND (f.slug = lower(p_form) OR f.id::text = lower(p_form))
    AND (f.is_active OR v_is_owner)
  LIMIT 1;
  IF v_form.id IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'preview', v_hub.status <> 'published' OR NOT v_form.is_active,
    'hub', jsonb_build_object(
      'slug', v_hub.slug,
      'title', v_hub.title,
      'logo_url', v_hub.logo_url,
      'profile_url', v_hub.profile_url,
      'primary_color', v_hub.primary_color,
      'secondary_color', v_hub.secondary_color
    ),
    'form', jsonb_build_object(
      'id', v_form.id,
      'slug', v_form.slug,
      'title', v_form.title,
      'description', v_form.description,
      'questions', v_form.questions,
      'ask_email', v_form.ask_email,
      'submit_label', v_form.submit_label,
      'success_message', v_form.success_message
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_form_submit(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs%ROWTYPE;
  v_form public.smart_hub_forms%ROWTYPE;
  v_name TEXT := left(NULLIF(btrim(p_payload->>'name'), ''), 120);
  v_phone_key TEXT := public.smart_hub_phone_key(p_payload->>'phone');
  v_email TEXT := left(NULLIF(btrim(p_payload->>'email'), ''), 254);
  v_input JSONB := CASE WHEN jsonb_typeof(p_payload->'answers') = 'object' THEN p_payload->'answers' ELSE '{}'::jsonb END;
  v_answers JSONB := '[]'::jsonb;
  v_lead_id UUID;
  v_created BOOLEAN := true;
  q JSONB;
  v_raw JSONB;
  v_value TEXT;
  v_item TEXT;
BEGIN
  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE h.slug = public.normalize_smart_hub_slug(p_payload->>'hub_slug')
    AND h.deleted_at IS NULL
    AND h.status = 'published';
  IF v_hub.id IS NULL OR NOT public.clinic_has_access(v_hub.clinic_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_unavailable');
  END IF;

  SELECT * INTO v_form
  FROM public.smart_hub_forms f
  WHERE f.clinic_id = v_hub.clinic_id
    AND f.is_active
    AND (f.slug = lower(p_payload->>'form') OR f.id::text = lower(p_payload->>'form'))
  LIMIT 1;
  IF v_form.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_unavailable');
  END IF;

  -- Honeypot preenchido: responde sucesso sem gravar (bot).
  IF NULLIF(btrim(p_payload->>'website'), '') IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true, 'success_message', v_form.success_message);
  END IF;

  IF v_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_name');
  END IF;
  IF length(v_phone_key) NOT BETWEEN 10 AND 11 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_phone');
  END IF;
  IF v_form.ask_email AND v_email IS NOT NULL AND v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_email');
  END IF;

  FOR q IN SELECT * FROM jsonb_array_elements(v_form.questions) LOOP
    v_raw := v_input->(q->>'id');
    v_value := NULL;

    IF q->>'type' = 'multiple_choice' THEN
      IF jsonb_typeof(v_raw) = 'array' THEN
        FOR v_item IN SELECT jsonb_array_elements_text(v_raw) LOOP
          IF NOT (q->'options') ? v_item THEN
            RETURN jsonb_build_object('ok', false, 'code', 'invalid_answer', 'question_id', q->>'id');
          END IF;
        END LOOP;
        SELECT NULLIF(string_agg(x, ', '), '') INTO v_value FROM jsonb_array_elements_text(v_raw) x;
      END IF;
    ELSIF jsonb_typeof(v_raw) IN ('string', 'number') THEN
      v_value := NULLIF(btrim(v_raw #>> '{}'), '');
      IF v_value IS NOT NULL THEN
        IF q->>'type' = 'single_choice' AND NOT (q->'options') ? v_value THEN
          RETURN jsonb_build_object('ok', false, 'code', 'invalid_answer', 'question_id', q->>'id');
        ELSIF q->>'type' = 'number' AND v_value !~ '^-?\d+([.,]\d+)?$' THEN
          RETURN jsonb_build_object('ok', false, 'code', 'invalid_answer', 'question_id', q->>'id');
        ELSIF q->>'type' = 'date' AND v_value !~ '^\d{4}-\d{2}-\d{2}$' THEN
          RETURN jsonb_build_object('ok', false, 'code', 'invalid_answer', 'question_id', q->>'id');
        END IF;
        v_value := left(v_value, CASE WHEN q->>'type' = 'long_text' THEN 2000 ELSE 300 END);
      END IF;
    END IF;

    IF v_value IS NULL AND COALESCE((q->>'required')::BOOLEAN, false) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'required_answer', 'question_id', q->>'id');
    END IF;
    IF v_value IS NOT NULL THEN
      v_answers := v_answers || jsonb_build_array(jsonb_build_object(
        'question_id', q->>'id',
        'label', q->>'label',
        'answer', v_value
      ));
    END IF;
  END LOOP;

  IF (
    SELECT count(*) FROM public.crm_leads l
    WHERE l.clinic_id = v_hub.clinic_id
      AND l.form_id IS NOT NULL
      AND l.updated_at > now() - interval '10 minutes'
  ) >= 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited');
  END IF;

  -- Mesma pessoa com card ainda em aberto: atualiza o card em vez de duplicar.
  SELECT l.id INTO v_lead_id
  FROM public.crm_leads l
  WHERE l.clinic_id = v_hub.clinic_id
    AND l.phone_key = v_phone_key
    AND l.stage NOT IN ('won', 'lost')
  ORDER BY l.updated_at DESC
  LIMIT 1;

  IF v_lead_id IS NOT NULL THEN
    v_created := false;
    UPDATE public.crm_leads SET
      name = v_name,
      phone = public.smart_hub_format_phone(v_phone_key),
      email = COALESCE(v_email, email),
      interest = v_form.title,
      form_id = v_form.id,
      form_title = v_form.title,
      answers = v_answers,
      hub_id = v_hub.id
    WHERE id = v_lead_id;
  ELSE
    INSERT INTO public.crm_leads (
      clinic_id, name, phone, email, stage, lead_source, interest, hub_id,
      form_id, form_title, answers, utm_source, utm_medium, utm_campaign
    ) VALUES (
      v_hub.clinic_id, v_name, public.smart_hub_format_phone(v_phone_key), v_email,
      v_form.initial_stage, 'smart_hub', v_form.title, v_hub.id,
      v_form.id, v_form.title, v_answers,
      left(p_payload->>'utm_source', 200),
      left(p_payload->>'utm_medium', 200),
      left(p_payload->>'utm_campaign', 200)
    )
    RETURNING id INTO v_lead_id;
  END IF;

  INSERT INTO public.smart_hub_events (clinic_id, hub_id, event_type, event_name, payload)
  VALUES (
    v_hub.clinic_id, v_hub.id,
    CASE WHEN v_created THEN 'form_submitted' ELSE 'form_duplicate' END,
    v_form.title,
    jsonb_build_object('form_id', v_form.id, 'lead_id', v_lead_id)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'result', CASE WHEN v_created THEN 'created' ELSE 'updated' END,
    'success_message', v_form.success_message,
    'whatsapp_phone', CASE
      WHEN v_form.whatsapp_after_submit THEN NULLIF(regexp_replace(COALESCE(v_hub.whatsapp_number, ''), '\D', '', 'g'), '')
    END
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Formulário padrão do Smart Hub também alimenta o Kanban
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.smart_hub_leads_to_kanban()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_answers JSONB := '[]'::jsonb;
  v_lead_id UUID;
BEGIN
  IF NEW.is_test THEN
    RETURN NEW;
  END IF;
  IF NEW.message IS NOT NULL THEN
    v_answers := v_answers || jsonb_build_array(jsonb_build_object('question_id', 'message', 'label', 'Mensagem', 'answer', NEW.message));
  END IF;
  IF NEW.preferred_date IS NOT NULL THEN
    v_answers := v_answers || jsonb_build_array(jsonb_build_object('question_id', 'preferred_date', 'label', 'Data preferida', 'answer', NEW.preferred_date));
  END IF;
  IF NEW.preferred_time IS NOT NULL THEN
    v_answers := v_answers || jsonb_build_array(jsonb_build_object('question_id', 'preferred_time', 'label', 'Melhor horário', 'answer', NEW.preferred_time));
  END IF;

  SELECT l.id INTO v_lead_id
  FROM public.crm_leads l
  WHERE l.clinic_id = NEW.clinic_id
    AND l.phone_key = NEW.phone_key
    AND l.stage NOT IN ('won', 'lost')
  ORDER BY l.updated_at DESC
  LIMIT 1;

  IF v_lead_id IS NOT NULL THEN
    UPDATE public.crm_leads SET
      name = NEW.name,
      email = COALESCE(NEW.email, email),
      interest = COALESCE(NEW.interest, interest),
      answers = CASE WHEN v_answers = '[]'::jsonb THEN answers ELSE v_answers END
    WHERE id = v_lead_id;
  ELSE
    INSERT INTO public.crm_leads (
      clinic_id, name, phone, email, stage, lead_source, interest, hub_id,
      form_title, answers, utm_source, utm_medium, utm_campaign
    ) VALUES (
      NEW.clinic_id, NEW.name, NEW.phone, NEW.email, NEW.stage, 'smart_hub', NEW.interest, NEW.hub_id,
      'Formulário do Smart Hub', v_answers, NEW.utm_source, NEW.utm_medium, NEW.utm_campaign
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_smart_hub_leads_to_kanban ON public.smart_hub_leads;
CREATE TRIGGER trg_smart_hub_leads_to_kanban
  AFTER INSERT ON public.smart_hub_leads
  FOR EACH ROW EXECUTE FUNCTION public.smart_hub_leads_to_kanban();

-- ---------------------------------------------------------------------------
-- 5. Botão → formulário: form_id passa pela whitelist da página pública
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.smart_hub_public_button_capture_config(p_cfg jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN '{}'::jsonb
    ELSE jsonb_strip_nulls(jsonb_build_object(
      'use_hub_form', p_cfg->'use_hub_form',
      'use_hub_defaults', p_cfg->'use_hub_defaults',
      'interest', p_cfg->'interest',
      'redirect_whatsapp_after_submit', p_cfg->'redirect_whatsapp_after_submit',
      'redirect_url', p_cfg->'redirect_url',
      'whatsapp_phone', p_cfg->'whatsapp_phone',
      'whatsapp_message', p_cfg->'whatsapp_message',
      'include_hub_name', p_cfg->'include_hub_name',
      'include_service_name', p_cfg->'include_service_name',
      'open_in_new_tab', p_cfg->'open_in_new_tab',
      'email_subject', p_cfg->'email_subject',
      'form_id', p_cfg->'form_id'
    ))
  END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Lead novo → WhatsApp pela Suri (evento new_lead no mesmo webhook)
-- ---------------------------------------------------------------------------

ALTER TABLE public.clinic_whatsapp_settings
  ADD COLUMN IF NOT EXISTS new_lead_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.whatsapp_notifications
  DROP CONSTRAINT IF EXISTS whatsapp_notifications_kind_check;
ALTER TABLE public.whatsapp_notifications
  ADD CONSTRAINT whatsapp_notifications_kind_check
  CHECK (kind IN ('booking', 'day_before', 'same_day', 'test', 'new_lead'));

-- Todas as mensagens usam o mesmo fluxo da Suri; o lead novo reaproveita o link.
CREATE OR REPLACE FUNCTION public.whatsapp_webhook_url(
  p_settings public.clinic_whatsapp_settings,
  p_kind TEXT,
  p_ignore_toggles BOOLEAN DEFAULT false
)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT NULLIF(btrim(CASE p_kind
    WHEN 'booking' THEN CASE WHEN p_ignore_toggles OR p_settings.booking_enabled THEN p_settings.booking_webhook_url END
    WHEN 'day_before' THEN CASE WHEN p_ignore_toggles OR p_settings.day_before_enabled THEN p_settings.day_before_webhook_url END
    WHEN 'same_day' THEN CASE WHEN p_ignore_toggles OR p_settings.same_day_enabled THEN p_settings.same_day_webhook_url END
    WHEN 'new_lead' THEN CASE WHEN p_ignore_toggles OR p_settings.new_lead_enabled THEN COALESCE(
      NULLIF(btrim(p_settings.booking_webhook_url), ''),
      NULLIF(btrim(p_settings.day_before_webhook_url), ''),
      p_settings.same_day_webhook_url
    ) END
  END), '');
$$;

CREATE OR REPLACE FUNCTION public.whatsapp_lead_payload(p_lead public.crm_leads, p_test BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'evento', 'new_lead',
    'teste', p_test,
    'telefone', '55' || COALESCE(p_lead.phone_key, public.smart_hub_phone_key(p_lead.phone)),
    'nome', p_lead.name,
    'primeiro_nome', split_part(btrim(p_lead.name), ' ', 1),
    'email', COALESCE(p_lead.email, ''),
    'clinica', COALESCE((SELECT c.name FROM public.clinics c WHERE c.id = p_lead.clinic_id), ''),
    'formulario', COALESCE(p_lead.form_title, ''),
    'interesse', COALESCE(p_lead.interest, ''),
    'origem', CASE p_lead.lead_source
      WHEN 'smart_hub' THEN 'Smart Hub' WHEN 'facebook' THEN 'Facebook' WHEN 'instagram' THEN 'Instagram'
      WHEN 'whatsapp' THEN 'WhatsApp' WHEN 'referral' THEN 'Indicação' WHEN 'paid_traffic' THEN 'Tráfego pago'
      ELSE 'Outros' END,
    'respostas', COALESCE((
      SELECT string_agg((a->>'label') || ': ' || (a->>'answer'), E'\n')
      FROM jsonb_array_elements(p_lead.answers) a
    ), ''),
    'lead_id', p_lead.id::TEXT
  );
$$;

-- Só leads que chegam sozinhos (formulário, Meta): card criado à mão no Kanban não dispara.
CREATE OR REPLACE FUNCTION public.whatsapp_on_new_lead()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.clinic_whatsapp_settings%ROWTYPE;
  v_url TEXT;
BEGIN
  IF NEW.created_by IS NOT NULL OR NEW.stage IN ('won', 'lost') OR NOT public.clinic_has_access(NEW.clinic_id) THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_settings
  FROM public.clinic_whatsapp_settings
  WHERE clinic_id = NEW.clinic_id AND is_active;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  v_url := public.whatsapp_webhook_url(v_settings, 'new_lead');
  IF v_url IS NOT NULL THEN
    PERFORM public.whatsapp_post(NEW.clinic_id, NULL, 'new_lead', v_url, public.whatsapp_lead_payload(NEW));
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Falha no envio nunca pode impedir o lead de entrar no Kanban.
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_whatsapp_on_new_lead ON public.crm_leads;
CREATE TRIGGER trg_whatsapp_on_new_lead
  AFTER INSERT ON public.crm_leads
  FOR EACH ROW EXECUTE FUNCTION public.whatsapp_on_new_lead();

CREATE OR REPLACE FUNCTION public.whatsapp_send_test(p_clinic_id UUID, p_kind TEXT, p_phone TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.clinic_whatsapp_settings%ROWTYPE;
  v_url TEXT;
  v_phone TEXT := public.smart_hub_phone_key(p_phone);
  v_clinic_name TEXT;
  v_tomorrow DATE;
  v_id UUID;
  v_payload JSONB;
  v_lead public.crm_leads%ROWTYPE;
BEGIN
  IF NOT public.user_belongs_to_clinic(p_clinic_id) THEN
    RAISE EXCEPTION 'Sem acesso a esta clínica.' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('booking', 'day_before', 'same_day', 'new_lead') THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Tipo de mensagem inválido.');
  END IF;
  IF length(v_phone) NOT BETWEEN 10 AND 11 THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Informe um telefone com DDD.');
  END IF;

  SELECT * INTO v_settings FROM public.clinic_whatsapp_settings WHERE clinic_id = p_clinic_id;
  v_url := CASE WHEN FOUND THEN public.whatsapp_webhook_url(v_settings, p_kind, true) END;
  IF v_url IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Salve o link do webhook da Suri antes de testar.');
  END IF;

  IF (SELECT count(*) FROM public.whatsapp_notifications
      WHERE clinic_id = p_clinic_id AND kind = 'test'
        AND created_at > now() - INTERVAL '1 hour') >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Limite de 10 testes por hora atingido.');
  END IF;

  SELECT c.name, (now() AT TIME ZONE c.timezone)::DATE + 1
  INTO v_clinic_name, v_tomorrow
  FROM public.clinics c WHERE c.id = p_clinic_id;

  IF p_kind = 'new_lead' THEN
    v_lead.id := '00000000-0000-0000-0000-000000000000';
    v_lead.clinic_id := p_clinic_id;
    v_lead.name := 'Lead Teste';
    v_lead.phone_key := v_phone;
    v_lead.email := 'lead.teste@exemplo.com';
    v_lead.lead_source := 'smart_hub';
    v_lead.form_title := 'Formulário de teste';
    v_lead.interest := 'Avaliação';
    v_lead.answers := '[{"question_id":"q1","label":"Qual procedimento?","answer":"Avaliação"}]'::jsonb;
    v_payload := public.whatsapp_lead_payload(v_lead, true);
  ELSE
    v_payload := jsonb_build_object(
      'evento', p_kind,
      'teste', true,
      'telefone', '55' || v_phone,
      'nome', 'Paciente Teste',
      'primeiro_nome', 'Paciente',
      'data', to_char(v_tomorrow, 'DD/MM/YYYY'),
      'dia_semana', (ARRAY['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
                           'quinta-feira', 'sexta-feira', 'sábado'])[EXTRACT(DOW FROM v_tomorrow)::INT + 1],
      'horario', '09:00',
      'horario_fim', '09:30',
      'procedimento', 'Consulta',
      'profissional', 'Profissional de teste',
      'clinica', COALESCE(v_clinic_name, ''),
      'status', 'pending',
      'token', '00000000-0000-0000-0000-000000000000'
    );
  END IF;

  v_id := public.whatsapp_post(p_clinic_id, NULL, 'test', v_url, v_payload);

  RETURN jsonb_build_object('ok', v_id IS NOT NULL, 'id', v_id,
    'mensagem', CASE WHEN v_id IS NULL THEN 'Não foi possível enviar o teste.' ELSE 'Teste enviado para a Suri.' END);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Link de recebimento de leads (Meta Lead Ads via Zapier/Make/n8n/Pluga)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.crm_lead_inbox (
  clinic_id UUID PRIMARY KEY REFERENCES public.clinics(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  last_received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.crm_lead_inbox ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Clinic owner views lead inbox" ON public.crm_lead_inbox;
CREATE POLICY "Clinic owner views lead inbox"
ON public.crm_lead_inbox FOR SELECT TO authenticated
USING (public.user_belongs_to_clinic(clinic_id));
REVOKE ALL ON public.crm_lead_inbox FROM anon, authenticated;
GRANT SELECT ON public.crm_lead_inbox TO authenticated;

-- Devolve o token do link (cria na primeira vez; p_rotate = true gera outro e invalida o antigo).
CREATE OR REPLACE FUNCTION public.crm_lead_inbox_token(p_clinic_id UUID, p_rotate BOOLEAN DEFAULT false)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.crm_lead_inbox%ROWTYPE;
  v_new TEXT := replace(gen_random_uuid()::TEXT, '-', '') || replace(gen_random_uuid()::TEXT, '-', '');
BEGIN
  IF NOT public.user_belongs_to_clinic(p_clinic_id) THEN
    RAISE EXCEPTION 'Sem acesso a esta clínica.' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.crm_lead_inbox (clinic_id, token)
  VALUES (p_clinic_id, v_new)
  ON CONFLICT (clinic_id) DO UPDATE
    SET token = CASE WHEN p_rotate THEN v_new ELSE public.crm_lead_inbox.token END
  RETURNING * INTO v_row;
  RETURN jsonb_build_object('token', v_row.token, 'last_received_at', v_row.last_received_at);
END;
$$;

-- Recebe um lead de fora (chamado pela Edge Function leads-webhook com service_role).
-- Aceita JSON plano (nome, telefone, email, …) ou o formato da Meta (field_data).
CREATE OR REPLACE FUNCTION public.crm_ingest_lead(p_token TEXT, p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_data JSONB := '{}'::jsonb;
  v_field JSONB;
  v_key TEXT;
  v_value JSONB;
  v_text TEXT;
  v_norm TEXT;
  v_name TEXT;
  v_first TEXT;
  v_last TEXT;
  v_phone TEXT;
  v_email TEXT;
  v_form TEXT;
  v_source TEXT;
  v_platform TEXT;
  v_answers JSONB := '[]'::jsonb;
  v_phone_key TEXT;
  v_lead_id UUID;
  v_created BOOLEAN := true;
BEGIN
  SELECT clinic_id INTO v_clinic_id
  FROM public.crm_lead_inbox
  WHERE token = NULLIF(btrim(p_token), '');
  IF v_clinic_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_token');
  END IF;
  IF NOT public.clinic_has_access(v_clinic_id) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'clinic_unavailable');
  END IF;
  IF jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END IF;

  -- Achata o formato da Meta: field_data = [{name, values: [...]}]
  FOR v_key, v_value IN SELECT * FROM jsonb_each(p_payload) LOOP
    IF v_key = 'field_data' AND jsonb_typeof(v_value) = 'array' THEN
      FOR v_field IN SELECT * FROM jsonb_array_elements(v_value) LOOP
        IF NULLIF(v_field->>'name', '') IS NOT NULL THEN
          v_data := v_data || jsonb_build_object(v_field->>'name', COALESCE(v_field->'values', v_field->'value'));
        END IF;
      END LOOP;
    ELSE
      v_data := v_data || jsonb_build_object(v_key, v_value);
    END IF;
  END LOOP;

  FOR v_key, v_value IN SELECT * FROM jsonb_each(v_data) LOOP
    v_text := CASE jsonb_typeof(v_value)
      WHEN 'array' THEN (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v_value) x)
      WHEN 'object' THEN NULL
      WHEN 'null' THEN NULL
      ELSE v_value #>> '{}'
    END;
    v_text := NULLIF(btrim(v_text), '');
    CONTINUE WHEN v_text IS NULL;
    v_norm := lower(regexp_replace(v_key, '[^a-zA-Z0-9]+', '_', 'g'));

    IF v_norm IN ('nome', 'name', 'full_name', 'nome_completo', 'fullname') THEN
      v_name := COALESCE(v_name, v_text);
    ELSIF v_norm IN ('first_name', 'primeiro_nome') THEN
      v_first := v_text;
    ELSIF v_norm IN ('last_name', 'sobrenome') THEN
      v_last := v_text;
    ELSIF v_norm IN ('telefone', 'phone', 'phone_number', 'whatsapp', 'celular', 'fone', 'mobile', 'telefone_celular') THEN
      v_phone := COALESCE(v_phone, v_text);
    ELSIF v_norm IN ('email', 'e_mail') THEN
      v_email := COALESCE(v_email, v_text);
    ELSIF v_norm IN ('formulario', 'form_name', 'form', 'nome_formulario') THEN
      v_form := v_text;
    ELSIF v_norm IN ('origem', 'source', 'lead_source') THEN
      v_source := lower(v_text);
    ELSIF v_norm = 'platform' THEN
      v_platform := lower(v_text);
    ELSIF v_norm IN ('id', 'leadgen_id', 'form_id', 'ad_id', 'adgroup_id', 'adset_id', 'campaign_id', 'page_id',
                     'created_time', 'is_organic', 'token', 'ad_name', 'adset_name', 'campaign_name') THEN
      NULL;
    ELSIF jsonb_array_length(v_answers) < 30 THEN
      v_answers := v_answers || jsonb_build_array(jsonb_build_object(
        'question_id', left(v_norm, 60),
        'label', left(upper(left(btrim(regexp_replace(v_key, '[_-]+', ' ', 'g')), 1))
                      || substr(btrim(regexp_replace(v_key, '[_-]+', ' ', 'g')), 2), 120),
        'answer', left(v_text, 500)
      ));
    END IF;
  END LOOP;

  v_name := left(COALESCE(v_name, NULLIF(btrim(concat_ws(' ', v_first, v_last)), ''), 'Lead sem nome'), 120);
  v_phone_key := public.smart_hub_phone_key(v_phone);
  IF length(v_phone_key) NOT BETWEEN 10 AND 11 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_phone');
  END IF;
  v_email := left(v_email, 254);
  v_source := CASE
    WHEN v_source IN ('instagram', 'facebook', 'whatsapp', 'referral', 'paid_traffic', 'other', 'smart_hub') THEN v_source
    WHEN v_platform IN ('ig', 'instagram') THEN 'instagram'
    ELSE 'facebook'
  END;
  v_form := left(v_form, 120);

  IF (
    SELECT count(*) FROM public.crm_leads l
    WHERE l.clinic_id = v_clinic_id AND l.created_at > now() - interval '10 minutes'
  ) >= 200 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited');
  END IF;

  SELECT l.id INTO v_lead_id
  FROM public.crm_leads l
  WHERE l.clinic_id = v_clinic_id
    AND l.phone_key = v_phone_key
    AND l.stage NOT IN ('won', 'lost')
  ORDER BY l.updated_at DESC
  LIMIT 1;

  IF v_lead_id IS NOT NULL THEN
    v_created := false;
    UPDATE public.crm_leads SET
      name = v_name,
      email = COALESCE(v_email, email),
      form_title = COALESCE(v_form, form_title),
      answers = CASE WHEN v_answers = '[]'::jsonb THEN answers ELSE v_answers END
    WHERE id = v_lead_id;
  ELSE
    INSERT INTO public.crm_leads (clinic_id, name, phone, email, stage, lead_source, interest, form_title, answers)
    VALUES (
      v_clinic_id, v_name, public.smart_hub_format_phone(v_phone_key), v_email, 'new', v_source,
      v_form, COALESCE(v_form, 'Formulário Meta'), v_answers
    )
    RETURNING id INTO v_lead_id;
  END IF;

  UPDATE public.crm_lead_inbox SET last_received_at = now() WHERE clinic_id = v_clinic_id;

  RETURN jsonb_build_object(
    'ok', true,
    'result', CASE WHEN v_created THEN 'created' ELSE 'updated' END,
    'lead_id', v_lead_id
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.whatsapp_lead_payload(public.crm_leads, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_on_new_lead() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_send_test(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.whatsapp_send_test(UUID, TEXT, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_lead_inbox_token(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_lead_inbox_token(UUID, BOOLEAN) TO authenticated;
REVOKE ALL ON FUNCTION public.crm_ingest_lead(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_ingest_lead(TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.get_public_smart_hub_form(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.smart_hub_form_submit(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.smart_hub_leads_to_kanban() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_smart_hub_form(TEXT, TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_form_submit(JSONB) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
