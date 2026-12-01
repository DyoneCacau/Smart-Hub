-- ============================================================================
-- ATUALIZAÇÃO 03 — Superadmin: clientes, teste grátis, cobrança e bloqueio
--
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).
-- Depende das atualizações 01 e 02.
--
-- Para tornar uma conta superadmin (crie a conta pelo app antes):
--   rode supabase/TORNAR_SUPERADMIN.sql
--   ou:
--   INSERT INTO public.user_roles (user_id, role)
--   SELECT id, 'superadmin' FROM auth.users WHERE email = 'dyonecacau@gmail.com'
--   ON CONFLICT (user_id, role) DO NOTHING;
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Configuração da plataforma (linha única)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  trial_days INT NOT NULL DEFAULT 14 CHECK (trial_days BETWEEN 1 AND 90),
  overdue_grace_days INT NOT NULL DEFAULT 5 CHECK (overdue_grace_days BETWEEN 0 AND 30),
  default_monthly_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (default_monthly_price >= 0),
  support_whatsapp TEXT,
  support_email TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO public.platform_settings (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Assinatura de cada clínica
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.clinic_subscriptions (
  clinic_id UUID PRIMARY KEY REFERENCES public.clinics(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'trial'
    CHECK (status IN ('trial', 'active', 'overdue', 'cancelled')),
  trial_ends_at DATE,
  monthly_price NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
  next_due_date DATE,
  billing_method TEXT NOT NULL DEFAULT 'manual' CHECK (billing_method IN ('manual', 'asaas')),
  asaas_customer_id TEXT,
  asaas_subscription_id TEXT UNIQUE,
  cpf_cnpj TEXT,
  notes TEXT,
  blocked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinic_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  due_date DATE,
  paid_at DATE,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'paid', 'overdue', 'refunded', 'cancelled')),
  method TEXT NOT NULL DEFAULT 'manual' CHECK (method IN ('manual', 'asaas')),
  billing_type TEXT,
  asaas_payment_id TEXT UNIQUE,
  invoice_url TEXT,
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_clinic_payments_clinic ON public.clinic_payments(clinic_id, created_at DESC);

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_settings', 'clinic_subscriptions', 'clinic_payments']
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I;
       CREATE TRIGGER trg_%s_updated_at
       BEFORE UPDATE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();',
      t, t, t, t
    );
  END LOOP;
END $$;

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clinic_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Superadmins manage platform settings" ON public.platform_settings;
CREATE POLICY "Superadmins manage platform settings"
ON public.platform_settings FOR ALL
USING (public.is_superadmin(auth.uid()))
WITH CHECK (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Superadmins manage subscriptions" ON public.clinic_subscriptions;
CREATE POLICY "Superadmins manage subscriptions"
ON public.clinic_subscriptions FOR ALL
USING (public.is_superadmin(auth.uid()))
WITH CHECK (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Owner views own subscription" ON public.clinic_subscriptions;
CREATE POLICY "Owner views own subscription"
ON public.clinic_subscriptions FOR SELECT
USING (EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_id AND c.owner_id = auth.uid()));

DROP POLICY IF EXISTS "Superadmins manage payments" ON public.clinic_payments;
CREATE POLICY "Superadmins manage payments"
ON public.clinic_payments FOR ALL
USING (public.is_superadmin(auth.uid()))
WITH CHECK (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Owner views own payments" ON public.clinic_payments;
CREATE POLICY "Owner views own payments"
ON public.clinic_payments FOR SELECT
USING (EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_id AND c.owner_id = auth.uid()));

REVOKE ALL ON public.platform_settings, public.clinic_subscriptions, public.clinic_payments FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.platform_settings, public.clinic_subscriptions, public.clinic_payments TO authenticated;

-- ---------------------------------------------------------------------------
-- Teste grátis automático para toda clínica nova (e as já existentes)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.start_clinic_trial()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.clinic_subscriptions (clinic_id, status, trial_ends_at, monthly_price)
  SELECT NEW.id, 'trial', CURRENT_DATE + p.trial_days, p.default_monthly_price
  FROM public.platform_settings p
  ON CONFLICT (clinic_id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clinics_start_trial ON public.clinics;
CREATE TRIGGER trg_clinics_start_trial
  AFTER INSERT ON public.clinics
  FOR EACH ROW EXECUTE FUNCTION public.start_clinic_trial();

INSERT INTO public.clinic_subscriptions (clinic_id, status, trial_ends_at, monthly_price)
SELECT c.id, 'trial', CURRENT_DATE + p.trial_days, p.default_monthly_price
FROM public.clinics c
CROSS JOIN public.platform_settings p
ON CONFLICT (clinic_id) DO NOTHING;

-- O dono da clínica não pode se desbloquear (a política de UPDATE de clinics é do dono).
CREATE OR REPLACE FUNCTION public.protect_clinic_is_active()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.is_active IS DISTINCT FROM OLD.is_active
     AND auth.uid() IS NOT NULL
     AND NOT public.is_superadmin(auth.uid()) THEN
    NEW.is_active := OLD.is_active;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clinics_protect_is_active ON public.clinics;
CREATE TRIGGER trg_clinics_protect_is_active
  BEFORE UPDATE OF is_active ON public.clinics
  FOR EACH ROW EXECUTE FUNCTION public.protect_clinic_is_active();

-- ---------------------------------------------------------------------------
-- Regra de acesso
--   trial      → até trial_ends_at
--   active     → até next_due_date + carência (sem pagamento novo vira atraso)
--   overdue    → até next_due_date + carência
--   cancelled  → sem acesso
--   clinics.is_active = false → bloqueada pelo superadmin
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.clinic_access_info(_clinic_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic public.clinics%ROWTYPE;
  v_sub public.clinic_subscriptions%ROWTYPE;
  v_grace INT;
  v_today DATE;
  v_grace_until DATE;
  v_reason TEXT;
  v_access BOOLEAN;
BEGIN
  SELECT * INTO v_clinic FROM public.clinics WHERE id = _clinic_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('has_access', false, 'reason', 'not_found');
  END IF;

  SELECT * INTO v_sub FROM public.clinic_subscriptions WHERE clinic_id = _clinic_id;
  SELECT COALESCE(MAX(overdue_grace_days), 5) INTO v_grace FROM public.platform_settings;
  v_today := (now() AT TIME ZONE COALESCE(v_clinic.timezone, 'America/Sao_Paulo'))::DATE;
  v_grace_until := v_sub.next_due_date + v_grace;

  IF NOT v_clinic.is_active THEN
    v_reason := 'blocked';
  ELSIF v_sub.clinic_id IS NULL THEN
    v_reason := 'no_subscription';
  ELSIF v_sub.status = 'cancelled' THEN
    v_reason := 'cancelled';
  ELSIF v_sub.status = 'trial' THEN
    v_reason := CASE WHEN v_sub.trial_ends_at >= v_today THEN 'trial' ELSE 'trial_expired' END;
  ELSIF v_sub.status = 'active' AND (v_sub.next_due_date IS NULL OR v_sub.next_due_date >= v_today) THEN
    v_reason := 'active';
  ELSE
    -- overdue, ou active com vencimento passado
    v_reason := CASE
      WHEN v_sub.next_due_date IS NULL OR v_grace_until >= v_today THEN 'overdue_grace'
      ELSE 'overdue'
    END;
  END IF;

  v_access := v_reason IN ('trial', 'active', 'overdue_grace');

  RETURN jsonb_build_object(
    'has_access', v_access,
    'reason', v_reason,
    'status', v_sub.status,
    'trial_ends_at', v_sub.trial_ends_at,
    'next_due_date', v_sub.next_due_date,
    'grace_until', v_grace_until,
    'days_left', CASE
      WHEN v_reason = 'trial' THEN v_sub.trial_ends_at - v_today
      WHEN v_reason = 'overdue_grace' THEN v_grace_until - v_today
      WHEN v_reason = 'active' THEN v_sub.next_due_date - v_today
    END,
    'blocked_reason', CASE WHEN NOT v_clinic.is_active THEN v_sub.blocked_reason END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.clinic_has_access(_clinic_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((public.clinic_access_info(_clinic_id)->>'has_access')::BOOLEAN, false);
$$;

-- RLS de todos os dados da clínica passa por aqui: sem acesso, não lê nem grava.
CREATE OR REPLACE FUNCTION public.user_belongs_to_clinic(_clinic_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.clinics WHERE id = _clinic_id AND owner_id = auth.uid()
  ) AND public.clinic_has_access(_clinic_id);
$$;

-- Situação do usuário logado (tela de bloqueio e avisos do painel).
CREATE OR REPLACE FUNCTION public.my_access_status()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clinic_id UUID;
  v_info JSONB;
  v_settings public.platform_settings%ROWTYPE;
  v_invoice TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings LIMIT 1;

  IF public.is_superadmin(v_uid) THEN
    RETURN jsonb_build_object('has_access', true, 'reason', 'superadmin');
  END IF;

  SELECT id INTO v_clinic_id FROM public.clinics WHERE owner_id = v_uid;
  IF v_clinic_id IS NULL THEN
    RETURN jsonb_build_object('has_access', true, 'reason', 'no_clinic');
  END IF;

  v_info := public.clinic_access_info(v_clinic_id);

  SELECT invoice_url INTO v_invoice
  FROM public.clinic_payments
  WHERE clinic_id = v_clinic_id AND status IN ('pending', 'overdue') AND invoice_url IS NOT NULL
  ORDER BY due_date NULLS LAST
  LIMIT 1;

  RETURN v_info || jsonb_build_object(
    'invoice_url', v_invoice,
    'support_whatsapp', v_settings.support_whatsapp,
    'support_email', v_settings.support_email
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Página pública e agendamento: só para clínicas com acesso
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.smart_hub_booking_target(p_slug TEXT, p_require_published BOOLEAN)
RETURNS public.smart_hubs
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
BEGIN
  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE h.slug = public.normalize_smart_hub_slug(p_slug)
    AND h.deleted_at IS NULL
    AND public.clinic_has_access(h.clinic_id)
    AND (
      h.status = 'published'
      OR (NOT p_require_published AND public.user_belongs_to_clinic(h.clinic_id))
    );
  RETURN v_hub;
END;
$$;

-- Página pública some quando a clínica está sem acesso.
CREATE OR REPLACE FUNCTION public.get_public_smart_hub(p_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  normalized TEXT;
  hub_row public.smart_hubs%ROWTYPE;
  result JSONB;
BEGIN
  normalized := public.normalize_smart_hub_slug(p_slug);
  IF normalized IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT * INTO hub_row
  FROM public.smart_hubs h
  WHERE h.slug = normalized
    AND h.deleted_at IS NULL
    AND h.status = 'published'
    AND public.clinic_has_access(h.clinic_id);

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'hub', jsonb_build_object(
      'id', hub_row.id,
      'slug', hub_row.slug,
      'title', hub_row.title,
      'subtitle', hub_row.subtitle,
      'description', hub_row.description,
      'logo_url', hub_row.logo_url,
      'banner_url', hub_row.banner_url,
      'background_url', hub_row.background_url,
      'profile_url', hub_row.profile_url,
      'theme', hub_row.theme,
      'primary_color', hub_row.primary_color,
      'secondary_color', hub_row.secondary_color,
      'font_family', hub_row.font_family,
      'seo_title', hub_row.seo_title,
      'seo_description', hub_row.seo_description,
      'favicon_url', hub_row.favicon_url,
      'status', hub_row.status,
      'whatsapp_number', hub_row.whatsapp_number,
      'contact_phone', hub_row.contact_phone,
      'contact_email', hub_row.contact_email,
      'contact_address', hub_row.contact_address,
      'map_embed_url', hub_row.map_embed_url,
      'layout_blocks', COALESCE(to_jsonb(hub_row.layout_blocks), '[]'::jsonb),
      'style_preset', hub_row.style_preset,
      'visual_config', COALESCE(hub_row.visual_config, '{}'::jsonb),
      'capture_config', public.smart_hub_public_capture_config(hub_row.capture_config),
      'public_booking_enabled', COALESCE(hub_row.public_booking_enabled, false),
      'updated_at', hub_row.updated_at
    ),
    'theme', (
      SELECT jsonb_build_object(
        'id', t.id,
        'hub_id', t.hub_id,
        'theme_name', t.theme_name,
        'primary_color', t.primary_color,
        'secondary_color', t.secondary_color,
        'accent_color', t.accent_color,
        'background_color', t.background_color,
        'text_color', t.text_color,
        'button_radius', t.button_radius,
        'font_family', t.font_family,
        'config_json', COALESCE(t.config_json, '{}'::jsonb),
        'status', t.status
      )
      FROM public.smart_hub_theme t
      WHERE t.hub_id = hub_row.id AND t.deleted_at IS NULL
      LIMIT 1
    ),
    'buttons', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'hub_id', b.hub_id,
          'title', b.title,
          'subtitle', b.subtitle,
          'icon', b.icon,
          'type', b.type,
          'url', b.url,
          'image', b.image,
          'image_alt', b.image_alt,
          'visual_variant', b.visual_variant,
          'image_position', b.image_position,
          'whatsapp_message', b.whatsapp_message,
          'click_action', b.click_action,
          'capture_config', public.smart_hub_public_button_capture_config(b.capture_config),
          'background_color', b.background_color,
          'text_color', b.text_color,
          'visible', b.visible,
          'order_index', b.order_index,
          'track_click', b.track_click,
          'status', b.status
        )
        ORDER BY b.order_index ASC, b.created_at ASC
      )
      FROM public.smart_hub_buttons b
      WHERE b.hub_id = hub_row.id
        AND b.deleted_at IS NULL
        AND b.visible = true
        AND b.status = 'active'
    ), '[]'::jsonb),
    'page', (
      SELECT jsonb_build_object(
        'id', p.id,
        'hub_id', p.hub_id,
        'title', p.title,
        'slug', p.slug,
        'layout_json', COALESCE(p.layout_json, '{}'::jsonb),
        'is_home', p.is_home,
        'status', p.status
      )
      FROM public.smart_hub_pages p
      WHERE p.hub_id = hub_row.id
        AND p.deleted_at IS NULL
        AND p.is_home = true
      ORDER BY p.created_at ASC
      LIMIT 1
    ),
    'assets', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'hub_id', a.hub_id,
          'file_name', a.file_name,
          'file_type', a.file_type,
          'public_url', a.public_url,
          'asset_kind', a.asset_kind,
          'status', a.status
        )
        ORDER BY a.created_at DESC
      )
      FROM public.smart_hub_assets a
      WHERE a.hub_id = hub_row.id
        AND a.deleted_at IS NULL
        AND a.status = 'active'
    ), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_smart_hub(TEXT) TO anon, authenticated;

-- WhatsApp automático: clínica sem acesso não dispara mensagens.
CREATE OR REPLACE FUNCTION public.whatsapp_dispatch(p_appointment_id UUID, p_kind TEXT)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.clinic_whatsapp_settings%ROWTYPE;
  v_clinic_id UUID;
  v_url TEXT;
BEGIN
  SELECT clinic_id INTO v_clinic_id FROM public.appointments WHERE id = p_appointment_id;
  IF v_clinic_id IS NULL OR NOT public.clinic_has_access(v_clinic_id) THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_settings
  FROM public.clinic_whatsapp_settings
  WHERE clinic_id = v_clinic_id AND is_active;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_url := public.whatsapp_webhook_url(v_settings, p_kind);
  IF v_url IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN public.whatsapp_post(
    v_clinic_id,
    p_appointment_id,
    p_kind,
    v_url,
    public.whatsapp_appointment_payload(p_appointment_id, p_kind)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Superadmin: lista de clientes, edição e pagamento manual
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_superadmin()
RETURNS VOID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'Acesso restrito ao superadmin.' USING ERRCODE = '42501';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_clients()
RETURNS TABLE (
  clinic_id UUID,
  clinic_name TEXT,
  segment TEXT,
  is_active BOOLEAN,
  created_at TIMESTAMPTZ,
  owner_id UUID,
  owner_name TEXT,
  owner_email TEXT,
  owner_phone TEXT,
  last_sign_in_at TIMESTAMPTZ,
  status TEXT,
  trial_ends_at DATE,
  monthly_price NUMERIC,
  next_due_date DATE,
  billing_method TEXT,
  asaas_subscription_id TEXT,
  cpf_cnpj TEXT,
  notes TEXT,
  blocked_reason TEXT,
  access JSONB,
  appointments_total BIGINT,
  appointments_30d BIGINT,
  patients_total BIGINT,
  professionals_total BIGINT,
  hub_slug TEXT,
  hub_published BOOLEAN,
  last_payment_at DATE
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_superadmin();

  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.segment,
    c.is_active,
    c.created_at,
    c.owner_id,
    pr.name,
    u.email::TEXT,
    pr.phone,
    u.last_sign_in_at,
    s.status,
    s.trial_ends_at,
    s.monthly_price,
    s.next_due_date,
    s.billing_method,
    s.asaas_subscription_id,
    s.cpf_cnpj,
    s.notes,
    s.blocked_reason,
    public.clinic_access_info(c.id),
    (SELECT count(*) FROM public.appointments a WHERE a.clinic_id = c.id),
    (SELECT count(*) FROM public.appointments a
      WHERE a.clinic_id = c.id AND a.created_at > now() - INTERVAL '30 days'),
    (SELECT count(*) FROM public.patients p WHERE p.clinic_id = c.id),
    (SELECT count(*) FROM public.professionals p WHERE p.clinic_id = c.id),
    h.slug,
    COALESCE(h.status = 'published', false),
    (SELECT max(cp.paid_at) FROM public.clinic_payments cp
      WHERE cp.clinic_id = c.id AND cp.status = 'paid')
  FROM public.clinics c
  LEFT JOIN auth.users u ON u.id = c.owner_id
  LEFT JOIN public.profiles pr ON pr.user_id = c.owner_id
  LEFT JOIN public.clinic_subscriptions s ON s.clinic_id = c.id
  LEFT JOIN LATERAL (
    SELECT sh.slug, sh.status
    FROM public.smart_hubs sh
    WHERE sh.clinic_id = c.id AND sh.deleted_at IS NULL
    ORDER BY (sh.status = 'published') DESC, sh.created_at
    LIMIT 1
  ) h ON true
  WHERE NOT public.is_superadmin(c.owner_id)
  ORDER BY c.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_client(p_clinic_id UUID, p_patch JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_superadmin();

  IF NOT EXISTS (SELECT 1 FROM public.clinics WHERE id = p_clinic_id) THEN
    RAISE EXCEPTION 'Clínica não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF p_patch ? 'clinic_name' OR p_patch ? 'is_active' THEN
    UPDATE public.clinics
    SET name = CASE WHEN p_patch ? 'clinic_name' THEN btrim(p_patch->>'clinic_name') ELSE name END,
        is_active = CASE WHEN p_patch ? 'is_active' THEN (p_patch->>'is_active')::BOOLEAN ELSE is_active END
    WHERE id = p_clinic_id;
  END IF;

  INSERT INTO public.clinic_subscriptions (clinic_id) VALUES (p_clinic_id)
  ON CONFLICT (clinic_id) DO NOTHING;

  UPDATE public.clinic_subscriptions
  SET status = CASE WHEN p_patch ? 'status' THEN p_patch->>'status' ELSE status END,
      trial_ends_at = CASE WHEN p_patch ? 'trial_ends_at' THEN NULLIF(p_patch->>'trial_ends_at', '')::DATE ELSE trial_ends_at END,
      monthly_price = CASE WHEN p_patch ? 'monthly_price' THEN (p_patch->>'monthly_price')::NUMERIC ELSE monthly_price END,
      next_due_date = CASE WHEN p_patch ? 'next_due_date' THEN NULLIF(p_patch->>'next_due_date', '')::DATE ELSE next_due_date END,
      cpf_cnpj = CASE WHEN p_patch ? 'cpf_cnpj' THEN NULLIF(regexp_replace(p_patch->>'cpf_cnpj', '\D', '', 'g'), '') ELSE cpf_cnpj END,
      notes = CASE WHEN p_patch ? 'notes' THEN NULLIF(btrim(p_patch->>'notes'), '') ELSE notes END,
      blocked_reason = CASE WHEN p_patch ? 'blocked_reason' THEN NULLIF(btrim(p_patch->>'blocked_reason'), '') ELSE blocked_reason END
  WHERE clinic_id = p_clinic_id;

  RETURN public.clinic_access_info(p_clinic_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_register_payment(
  p_clinic_id UUID,
  p_amount NUMERIC,
  p_paid_at DATE,
  p_due_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub public.clinic_subscriptions%ROWTYPE;
  v_base DATE;
BEGIN
  PERFORM public.assert_superadmin();

  IF p_amount IS NULL OR p_amount < 0 OR p_paid_at IS NULL THEN
    RAISE EXCEPTION 'Informe valor e data do pagamento.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.clinic_subscriptions (clinic_id) VALUES (p_clinic_id)
  ON CONFLICT (clinic_id) DO NOTHING;
  SELECT * INTO v_sub FROM public.clinic_subscriptions WHERE clinic_id = p_clinic_id FOR UPDATE;

  INSERT INTO public.clinic_payments (clinic_id, amount, due_date, paid_at, status, method, notes, created_by)
  VALUES (p_clinic_id, p_amount, COALESCE(p_due_date, v_sub.next_due_date, p_paid_at), p_paid_at,
          'paid', 'manual', NULLIF(btrim(p_notes), ''), auth.uid());

  -- O pagamento cobre um mês a partir do vencimento pago.
  v_base := COALESCE(p_due_date, v_sub.next_due_date, p_paid_at);
  UPDATE public.clinic_subscriptions
  SET status = 'active',
      next_due_date = GREATEST(COALESCE(next_due_date, v_base), (v_base + INTERVAL '1 month')::DATE)
  WHERE clinic_id = p_clinic_id;

  RETURN public.clinic_access_info(p_clinic_id);
END;
$$;

-- ---------------------------------------------------------------------------
-- Asaas: aplica um evento/estado de cobrança (chamado pelas Edge Functions)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.asaas_apply_payment(p_event TEXT, p_payment JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_status TEXT;
  v_asaas_status TEXT := upper(COALESCE(p_payment->>'status', ''));
  v_due DATE := NULLIF(p_payment->>'dueDate', '')::DATE;
  v_paid DATE := COALESCE(NULLIF(p_payment->>'clientPaymentDate', ''), NULLIF(p_payment->>'paymentDate', ''))::DATE;
BEGIN
  IF COALESCE(p_payment->>'id', '') = '' THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing_payment_id');
  END IF;

  SELECT clinic_id INTO v_clinic_id
  FROM public.clinic_subscriptions
  WHERE asaas_subscription_id = p_payment->>'subscription'
     OR (asaas_customer_id IS NOT NULL AND asaas_customer_id = p_payment->>'customer')
  ORDER BY (asaas_subscription_id = p_payment->>'subscription') DESC NULLS LAST
  LIMIT 1;

  IF v_clinic_id IS NULL AND (p_payment->>'externalReference') ~* '^[0-9a-f-]{36}$' THEN
    SELECT id INTO v_clinic_id FROM public.clinics WHERE id = (p_payment->>'externalReference')::UUID;
  END IF;

  IF v_clinic_id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'clinic_not_found');
  END IF;

  v_status := CASE
    WHEN upper(COALESCE(p_event, '')) = 'PAYMENT_DELETED' THEN 'cancelled'
    WHEN v_asaas_status IN ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') THEN 'paid'
    WHEN v_asaas_status = 'OVERDUE' THEN 'overdue'
    WHEN v_asaas_status IN ('REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED') THEN 'refunded'
    ELSE 'pending'
  END;

  INSERT INTO public.clinic_payments (
    clinic_id, amount, due_date, paid_at, status, method, billing_type, asaas_payment_id, invoice_url
  ) VALUES (
    v_clinic_id,
    COALESCE(NULLIF(p_payment->>'value', '')::NUMERIC, 0),
    v_due,
    CASE WHEN v_status = 'paid' THEN COALESCE(v_paid, CURRENT_DATE) END,
    v_status,
    'asaas',
    p_payment->>'billingType',
    p_payment->>'id',
    p_payment->>'invoiceUrl'
  )
  ON CONFLICT (asaas_payment_id) DO UPDATE
  SET amount = EXCLUDED.amount,
      due_date = EXCLUDED.due_date,
      paid_at = COALESCE(EXCLUDED.paid_at, public.clinic_payments.paid_at),
      status = EXCLUDED.status,
      billing_type = EXCLUDED.billing_type,
      invoice_url = COALESCE(EXCLUDED.invoice_url, public.clinic_payments.invoice_url);

  IF v_status = 'paid' THEN
    UPDATE public.clinic_subscriptions
    SET status = 'active',
        next_due_date = GREATEST(
          COALESCE(next_due_date, v_due),
          (COALESCE(v_due, CURRENT_DATE) + INTERVAL '1 month')::DATE
        )
    WHERE clinic_id = v_clinic_id AND status <> 'cancelled';
  ELSIF v_status = 'overdue' THEN
    UPDATE public.clinic_subscriptions
    SET status = 'overdue',
        next_due_date = LEAST(COALESCE(next_due_date, v_due), v_due)
    WHERE clinic_id = v_clinic_id AND status <> 'cancelled';
  ELSIF v_status = 'pending' THEN
    UPDATE public.clinic_subscriptions
    SET next_due_date = COALESCE(next_due_date, v_due)
    WHERE clinic_id = v_clinic_id;
  END IF;

  RETURN jsonb_build_object('ok', true, 'clinic_id', v_clinic_id, 'status', v_status);
END;
$$;

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.start_clinic_trial() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_clinic_is_active() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.clinic_access_info(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.asaas_apply_payment(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assert_superadmin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_access_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_list_clients() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_update_client(UUID, JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_register_payment(UUID, NUMERIC, DATE, DATE, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.clinic_has_access(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_superadmin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_access_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_clients() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_client(UUID, JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_register_payment(UUID, NUMERIC, DATE, DATE, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.asaas_apply_payment(TEXT, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';
