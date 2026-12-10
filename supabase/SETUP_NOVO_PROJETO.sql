-- ============================================================================
-- SMART HUB — SETUP COMPLETO PARA UM PROJETO SUPABASE NOVO
-- ============================================================================
-- Como usar: Supabase Dashboard > SQL Editor > New query > cole o arquivo
-- inteiro > Run. Pode ser executado de novo sem perder dados.
--
-- Cada usuário cadastrado ganha automaticamente a própria clínica; todos os
-- dados (profissionais, procedimentos, pacientes, agenda e Smart Hub) ficam
-- isolados por clínica via RLS.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Clínica, perfil e papéis
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.clinics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  segment TEXT,
  business_hours JSONB,
  timezone TEXT NOT NULL DEFAULT 'America/Sao_Paulo',
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL
    CHECK (role IN ('admin', 'receptionist', 'seller', 'professional', 'superadmin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_superadmin(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = 'superadmin'
  );
$$;

CREATE OR REPLACE FUNCTION public.user_belongs_to_clinic(_clinic_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.clinics WHERE id = _clinic_id AND owner_id = auth.uid()
  );
$$;

-- Este app não tem planos: todo usuário autenticado tem todos os módulos.
CREATE OR REPLACE FUNCTION public.user_has_feature(_user_id UUID, _feature TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT _user_id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.provision_user_account(_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, name, email)
  SELECT
    u.id,
    COALESCE(NULLIF(trim(u.raw_user_meta_data->>'name'), ''), split_part(COALESCE(u.email, ''), '@', 1)),
    COALESCE(u.email, '')
  FROM auth.users u
  WHERE u.id = _user_id
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (_user_id, 'admin')
  ON CONFLICT (user_id, role) DO NOTHING;

  INSERT INTO public.clinics (owner_id)
  VALUES (_user_id)
  ON CONFLICT (owner_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.provision_user_account(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Garante perfil + clínica do usuário logado (contas criadas antes deste script).
CREATE OR REPLACE FUNCTION public.ensure_my_clinic()
RETURNS public.clinics
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clinic public.clinics;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  PERFORM public.provision_user_account(v_uid);

  SELECT * INTO v_clinic FROM public.clinics WHERE owner_id = v_uid;
  RETURN v_clinic;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Cadastros e agenda
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.professionals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  specialty TEXT NOT NULL DEFAULT '',
  council TEXT,
  registration TEXT,
  email TEXT,
  phone TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  hire_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_professionals_clinic ON public.professionals(clinic_id);

CREATE TABLE IF NOT EXISTS public.procedures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  description TEXT,
  default_price NUMERIC(12, 2) NOT NULL DEFAULT 0,
  duration_minutes INT NOT NULL DEFAULT 30 CHECK (duration_minutes > 0),
  billing_unit TEXT NOT NULL DEFAULT 'appointment'
    CHECK (billing_unit IN ('appointment', 'session', 'unit', 'ml', 'arch')),
  default_commission NUMERIC(12, 2),
  preparation TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_procedures_clinic ON public.procedures(clinic_id);

CREATE TABLE IF NOT EXISTS public.patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cpf TEXT,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT,
  birth_date DATE,
  address TEXT,
  insurance TEXT,
  clinical_notes TEXT,
  allergies TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  -- Data de cadastro (o app exibe só o dia).
  created_at DATE NOT NULL DEFAULT CURRENT_DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_patients_clinic ON public.patients(clinic_id);

CREATE TABLE IF NOT EXISTS public.appointments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  patient_name TEXT NOT NULL,
  patient_phone TEXT,
  patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
  professional_id UUID NOT NULL REFERENCES public.professionals(id) ON DELETE RESTRICT,
  procedure_name TEXT NOT NULL DEFAULT '',
  procedure_id UUID REFERENCES public.procedures(id) ON DELETE SET NULL,
  procedure_price NUMERIC(12, 2),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'return', 'completed', 'cancelled', 'no_show')),
  payment_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (payment_status IN ('pending', 'paid', 'partial', 'refunded')),
  notes TEXT,
  booking_idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_time > start_time),
  UNIQUE (clinic_id, booking_idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_appointments_clinic_date ON public.appointments(clinic_id, date);
CREATE INDEX IF NOT EXISTS idx_appointments_professional_date
  ON public.appointments(professional_id, date);

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['clinics', 'profiles', 'professionals', 'procedures', 'patients', 'appointments']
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

-- ---------------------------------------------------------------------------
-- 3. RLS da base
-- ---------------------------------------------------------------------------

ALTER TABLE public.clinics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.professionals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.procedures ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner views clinic" ON public.clinics;
CREATE POLICY "Owner views clinic"
ON public.clinics FOR SELECT
USING (owner_id = auth.uid());

DROP POLICY IF EXISTS "Owner updates clinic" ON public.clinics;
CREATE POLICY "Owner updates clinic"
ON public.clinics FOR UPDATE
USING (owner_id = auth.uid())
WITH CHECK (owner_id = auth.uid());

DROP POLICY IF EXISTS "User views own profile" ON public.profiles;
CREATE POLICY "User views own profile"
ON public.profiles FOR SELECT
USING (user_id = auth.uid());

DROP POLICY IF EXISTS "User updates own profile" ON public.profiles;
CREATE POLICY "User updates own profile"
ON public.profiles FOR UPDATE
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "User views own roles" ON public.user_roles;
CREATE POLICY "User views own roles"
ON public.user_roles FOR SELECT
USING (user_id = auth.uid());

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['professionals', 'procedures', 'patients', 'appointments']
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS "Clinic owner manages %s" ON public.%I;
       CREATE POLICY "Clinic owner manages %s"
       ON public.%I FOR ALL
       USING (public.user_belongs_to_clinic(clinic_id))
       WITH CHECK (public.user_belongs_to_clinic(clinic_id));',
      t, t, t, t
    );
  END LOOP;
END $$;

-- ============================================================================
-- Origem: supabase/migrations/20260728120000_smart_hub.sql
-- ============================================================================

-- ============================================================================
-- HEALTHCARE SMART HUB — Fase 1 (arquitetura)
-- ============================================================================
-- INSTRUÇÕES:
-- 1. Execute este script no SQL Editor do Supabase (Dashboard > SQL Editor > New query)
--    OU via: supabase db push
-- 2. Após aplicar, habilite a feature "smart_hub" no plano da clínica
--    (SuperAdmin > Planos > editar plano > marcar Smart Hub)
-- 3. O isolamento multi-tenant usa clinic_id (padrão do projeto = tenant)
-- 4. Soft delete via deleted_at; filtros da aplicação devem usar deleted_at IS NULL
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.smart_hubs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  subtitle TEXT,
  description TEXT,
  logo_url TEXT,
  banner_url TEXT,
  background_url TEXT,
  theme TEXT NOT NULL DEFAULT 'default',
  primary_color TEXT NOT NULL DEFAULT '#0F766E',
  secondary_color TEXT NOT NULL DEFAULT '#134E4A',
  font_family TEXT NOT NULL DEFAULT 'Inter',
  seo_title TEXT,
  seo_description TEXT,
  favicon_url TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'offline', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  UNIQUE (slug),
  UNIQUE (clinic_id) -- 1 hub por clínica na Fase 1
);

CREATE INDEX IF NOT EXISTS idx_smart_hubs_clinic ON public.smart_hubs(clinic_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hubs_slug ON public.smart_hubs(slug) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hubs_status ON public.smart_hubs(status) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.smart_hub_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Página principal',
  slug TEXT NOT NULL DEFAULT 'home',
  layout_json JSONB NOT NULL DEFAULT '{"version":1,"blocks":[]}'::jsonb,
  is_home BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  UNIQUE (hub_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_pages_hub ON public.smart_hub_pages(hub_id) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hub_pages_clinic ON public.smart_hub_pages(clinic_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.smart_hub_buttons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  subtitle TEXT,
  icon TEXT,
  type TEXT NOT NULL DEFAULT 'link'
    CHECK (type IN ('link', 'whatsapp', 'phone', 'email', 'map', 'video', 'form', 'internal', 'social')),
  url TEXT,
  image TEXT,
  background_color TEXT,
  text_color TEXT,
  visible BOOLEAN NOT NULL DEFAULT true,
  order_index INT NOT NULL DEFAULT 0,
  track_click BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_buttons_hub_order
  ON public.smart_hub_buttons(hub_id, order_index)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hub_buttons_clinic
  ON public.smart_hub_buttons(clinic_id)
  WHERE deleted_at IS NULL;

-- Templates globais do sistema (sem clinic_id)
CREATE TABLE IF NOT EXISTS public.smart_hub_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT,
  thumbnail TEXT,
  json_layout JSONB NOT NULL DEFAULT '{"version":1,"blocks":[]}'::jsonb,
  is_default BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_templates_default
  ON public.smart_hub_templates(is_default)
  WHERE deleted_at IS NULL AND status = 'active';

CREATE TABLE IF NOT EXISTS public.smart_hub_theme (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE UNIQUE,
  theme_name TEXT NOT NULL DEFAULT 'default',
  primary_color TEXT NOT NULL DEFAULT '#0F766E',
  secondary_color TEXT NOT NULL DEFAULT '#134E4A',
  accent_color TEXT,
  background_color TEXT,
  text_color TEXT,
  button_radius TEXT NOT NULL DEFAULT 'lg',
  font_family TEXT NOT NULL DEFAULT 'Inter',
  custom_css TEXT,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_theme_clinic
  ON public.smart_hub_theme(clinic_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.smart_hub_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_type TEXT,
  storage_path TEXT NOT NULL,
  public_url TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_assets_hub
  ON public.smart_hub_assets(hub_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hub_assets_clinic
  ON public.smart_hub_assets(clinic_id)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.smart_hub_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  is_verified BOOLEAN NOT NULL DEFAULT false,
  verification_token TEXT,
  ssl_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (ssl_status IN ('pending', 'active', 'error')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'inactive', 'error')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ,
  UNIQUE (domain)
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_domains_hub
  ON public.smart_hub_domains(hub_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hub_domains_clinic
  ON public.smart_hub_domains(clinic_id)
  WHERE deleted_at IS NULL;

-- Analytics (estrutura preparada; UI/agregações na Fase seguinte)
CREATE TABLE IF NOT EXISTS public.smart_hub_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  visitor_id TEXT,
  session_id TEXT,
  referrer TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  device_type TEXT,
  browser TEXT,
  os TEXT,
  country TEXT,
  city TEXT,
  ip_hash TEXT,
  user_agent TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_visits_hub_created
  ON public.smart_hub_visits(hub_id, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hub_visits_clinic
  ON public.smart_hub_visits(clinic_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.smart_hub_clicks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  button_id UUID REFERENCES public.smart_hub_buttons(id) ON DELETE SET NULL,
  visit_id UUID REFERENCES public.smart_hub_visits(id) ON DELETE SET NULL,
  target_url TEXT,
  device_type TEXT,
  referrer TEXT,
  utm_campaign TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_clicks_hub_created
  ON public.smart_hub_clicks(hub_id, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_smart_hub_clicks_button
  ON public.smart_hub_clicks(button_id, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.smart_hub_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  event_name TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  visit_id UUID REFERENCES public.smart_hub_visits(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_smart_hub_events_hub_type
  ON public.smart_hub_events(hub_id, event_type, created_at DESC)
  WHERE deleted_at IS NULL;

-- ---------------------------------------------------------------------------
-- Trigger updated_at
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.set_smart_hub_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'smart_hubs',
    'smart_hub_pages',
    'smart_hub_buttons',
    'smart_hub_templates',
    'smart_hub_theme',
    'smart_hub_assets',
    'smart_hub_domains',
    'smart_hub_visits',
    'smart_hub_clicks',
    'smart_hub_events'
  ]
  LOOP
    EXECUTE format(
      'DROP TRIGGER IF EXISTS trg_%s_updated_at ON public.%I;
       CREATE TRIGGER trg_%s_updated_at
       BEFORE UPDATE ON public.%I
       FOR EACH ROW EXECUTE FUNCTION public.set_smart_hub_updated_at();',
      t, t, t, t
    );
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Slug helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.normalize_smart_hub_slug(p_slug TEXT)
RETURNS TEXT AS $$
DECLARE
  s TEXT;
BEGIN
  s := lower(trim(both from coalesce(p_slug, '')));
  s := regexp_replace(s, '[^a-z0-9-]+', '-', 'g');
  s := regexp_replace(s, '-+', '-', 'g');
  s := trim(both '-' from s);
  IF s = '' THEN
    RETURN NULL;
  END IF;
  RETURN s;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

CREATE OR REPLACE FUNCTION public.is_smart_hub_slug_available(
  p_slug TEXT,
  p_exclude_hub_id UUID DEFAULT NULL
)
RETURNS BOOLEAN AS $$
DECLARE
  normalized TEXT;
BEGIN
  normalized := public.normalize_smart_hub_slug(p_slug);
  IF normalized IS NULL THEN
    RETURN false;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1
    FROM public.smart_hubs h
    WHERE h.slug = normalized
      AND h.deleted_at IS NULL
      AND (p_exclude_hub_id IS NULL OR h.id <> p_exclude_hub_id)
  );
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- ---------------------------------------------------------------------------
-- Leitura pública (página publicada por slug)
-- ---------------------------------------------------------------------------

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
    AND h.status = 'published';

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'hub', to_jsonb(hub_row),
    'theme', (
      SELECT to_jsonb(t)
      FROM public.smart_hub_theme t
      WHERE t.hub_id = hub_row.id AND t.deleted_at IS NULL
      LIMIT 1
    ),
    'buttons', COALESCE((
      SELECT jsonb_agg(to_jsonb(b) ORDER BY b.order_index ASC, b.created_at ASC)
      FROM public.smart_hub_buttons b
      WHERE b.hub_id = hub_row.id
        AND b.deleted_at IS NULL
        AND b.visible = true
        AND b.status = 'active'
    ), '[]'::jsonb),
    'page', (
      SELECT to_jsonb(p)
      FROM public.smart_hub_pages p
      WHERE p.hub_id = hub_row.id
        AND p.deleted_at IS NULL
        AND p.is_home = true
      ORDER BY p.created_at ASC
      LIMIT 1
    ),
    'assets', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC)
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
GRANT EXECUTE ON FUNCTION public.is_smart_hub_slug_available(TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.normalize_smart_hub_slug(TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Tracking público (anon pode inserir eventos em hubs publicados)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.track_smart_hub_visit(
  p_hub_id UUID,
  p_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_id UUID;
BEGIN
  SELECT clinic_id INTO v_clinic_id
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL AND status = 'published';

  IF v_clinic_id IS NULL THEN
    RAISE EXCEPTION 'Hub não encontrado ou offline';
  END IF;

  INSERT INTO public.smart_hub_visits (
    clinic_id, hub_id, visitor_id, session_id, referrer,
    utm_source, utm_medium, utm_campaign, device_type, browser, os,
    country, city, ip_hash, user_agent
  ) VALUES (
    v_clinic_id,
    p_hub_id,
    p_payload->>'visitor_id',
    p_payload->>'session_id',
    p_payload->>'referrer',
    p_payload->>'utm_source',
    p_payload->>'utm_medium',
    p_payload->>'utm_campaign',
    p_payload->>'device_type',
    p_payload->>'browser',
    p_payload->>'os',
    p_payload->>'country',
    p_payload->>'city',
    p_payload->>'ip_hash',
    p_payload->>'user_agent'
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.track_smart_hub_click(
  p_hub_id UUID,
  p_button_id UUID DEFAULT NULL,
  p_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_id UUID;
BEGIN
  SELECT clinic_id INTO v_clinic_id
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL AND status = 'published';

  IF v_clinic_id IS NULL THEN
    RAISE EXCEPTION 'Hub não encontrado ou offline';
  END IF;

  INSERT INTO public.smart_hub_clicks (
    clinic_id, hub_id, button_id, visit_id, target_url, device_type, referrer, utm_campaign
  ) VALUES (
    v_clinic_id,
    p_hub_id,
    p_button_id,
    NULLIF(p_payload->>'visit_id', '')::UUID,
    p_payload->>'target_url',
    p_payload->>'device_type',
    p_payload->>'referrer',
    p_payload->>'utm_campaign'
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.track_smart_hub_visit(UUID, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.track_smart_hub_click(UUID, UUID, JSONB) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

ALTER TABLE public.smart_hubs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_buttons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_theme ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_domains ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_clicks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.smart_hub_events ENABLE ROW LEVEL SECURITY;

-- smart_hubs
DROP POLICY IF EXISTS "Clinic members view smart hubs" ON public.smart_hubs;
CREATE POLICY "Clinic members view smart hubs"
ON public.smart_hubs FOR SELECT
USING (
  deleted_at IS NULL
  AND public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Clinic members manage smart hubs" ON public.smart_hubs;
CREATE POLICY "Clinic members manage smart hubs"
ON public.smart_hubs FOR ALL
USING (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
)
WITH CHECK (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage all smart hubs" ON public.smart_hubs;
CREATE POLICY "Superadmins manage all smart hubs"
ON public.smart_hubs FOR ALL
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Public can view published smart hubs" ON public.smart_hubs;
CREATE POLICY "Public can view published smart hubs"
ON public.smart_hubs FOR SELECT
USING (deleted_at IS NULL AND status = 'published');

-- smart_hub_pages
DROP POLICY IF EXISTS "Clinic members manage hub pages" ON public.smart_hub_pages;
CREATE POLICY "Clinic members manage hub pages"
ON public.smart_hub_pages FOR ALL
USING (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
)
WITH CHECK (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage all hub pages" ON public.smart_hub_pages;
CREATE POLICY "Superadmins manage all hub pages"
ON public.smart_hub_pages FOR ALL
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Public view published hub pages" ON public.smart_hub_pages;
CREATE POLICY "Public view published hub pages"
ON public.smart_hub_pages FOR SELECT
USING (
  deleted_at IS NULL
  AND status = 'published'
  AND EXISTS (
    SELECT 1 FROM public.smart_hubs h
    WHERE h.id = hub_id AND h.deleted_at IS NULL AND h.status = 'published'
  )
);

-- smart_hub_buttons
DROP POLICY IF EXISTS "Clinic members manage hub buttons" ON public.smart_hub_buttons;
CREATE POLICY "Clinic members manage hub buttons"
ON public.smart_hub_buttons FOR ALL
USING (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
)
WITH CHECK (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage all hub buttons" ON public.smart_hub_buttons;
CREATE POLICY "Superadmins manage all hub buttons"
ON public.smart_hub_buttons FOR ALL
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Public view visible hub buttons" ON public.smart_hub_buttons;
CREATE POLICY "Public view visible hub buttons"
ON public.smart_hub_buttons FOR SELECT
USING (
  deleted_at IS NULL
  AND visible = true
  AND status = 'active'
  AND EXISTS (
    SELECT 1 FROM public.smart_hubs h
    WHERE h.id = hub_id AND h.deleted_at IS NULL AND h.status = 'published'
  )
);

-- smart_hub_templates (globais: leitura autenticada; escrita superadmin)
DROP POLICY IF EXISTS "Authenticated view hub templates" ON public.smart_hub_templates;
CREATE POLICY "Authenticated view hub templates"
ON public.smart_hub_templates FOR SELECT
USING (deleted_at IS NULL AND status = 'active' AND auth.uid() IS NOT NULL);

DROP POLICY IF EXISTS "Superadmins manage hub templates" ON public.smart_hub_templates;
CREATE POLICY "Superadmins manage hub templates"
ON public.smart_hub_templates FOR ALL
USING (public.is_superadmin(auth.uid()));

-- smart_hub_theme
DROP POLICY IF EXISTS "Clinic members manage hub theme" ON public.smart_hub_theme;
CREATE POLICY "Clinic members manage hub theme"
ON public.smart_hub_theme FOR ALL
USING (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
)
WITH CHECK (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage all hub themes" ON public.smart_hub_theme;
CREATE POLICY "Superadmins manage all hub themes"
ON public.smart_hub_theme FOR ALL
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Public view published hub theme" ON public.smart_hub_theme;
CREATE POLICY "Public view published hub theme"
ON public.smart_hub_theme FOR SELECT
USING (
  deleted_at IS NULL
  AND EXISTS (
    SELECT 1 FROM public.smart_hubs h
    WHERE h.id = hub_id AND h.deleted_at IS NULL AND h.status = 'published'
  )
);

-- smart_hub_assets
DROP POLICY IF EXISTS "Clinic members manage hub assets" ON public.smart_hub_assets;
CREATE POLICY "Clinic members manage hub assets"
ON public.smart_hub_assets FOR ALL
USING (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
)
WITH CHECK (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage all hub assets" ON public.smart_hub_assets;
CREATE POLICY "Superadmins manage all hub assets"
ON public.smart_hub_assets FOR ALL
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Public view published hub assets" ON public.smart_hub_assets;
CREATE POLICY "Public view published hub assets"
ON public.smart_hub_assets FOR SELECT
USING (
  deleted_at IS NULL
  AND status = 'active'
  AND EXISTS (
    SELECT 1 FROM public.smart_hubs h
    WHERE h.id = hub_id AND h.deleted_at IS NULL AND h.status = 'published'
  )
);

-- smart_hub_domains
DROP POLICY IF EXISTS "Clinic members manage hub domains" ON public.smart_hub_domains;
CREATE POLICY "Clinic members manage hub domains"
ON public.smart_hub_domains FOR ALL
USING (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
)
WITH CHECK (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage all hub domains" ON public.smart_hub_domains;
CREATE POLICY "Superadmins manage all hub domains"
ON public.smart_hub_domains FOR ALL
USING (public.is_superadmin(auth.uid()));

-- analytics tables — leitura membros; escrita via funções SECURITY DEFINER (público)
DROP POLICY IF EXISTS "Clinic members view hub visits" ON public.smart_hub_visits;
CREATE POLICY "Clinic members view hub visits"
ON public.smart_hub_visits FOR SELECT
USING (
  deleted_at IS NULL
  AND public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage hub visits" ON public.smart_hub_visits;
CREATE POLICY "Superadmins manage hub visits"
ON public.smart_hub_visits FOR ALL
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Clinic members view hub clicks" ON public.smart_hub_clicks;
CREATE POLICY "Clinic members view hub clicks"
ON public.smart_hub_clicks FOR SELECT
USING (
  deleted_at IS NULL
  AND public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage hub clicks" ON public.smart_hub_clicks;
CREATE POLICY "Superadmins manage hub clicks"
ON public.smart_hub_clicks FOR ALL
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Clinic members view hub events" ON public.smart_hub_events;
CREATE POLICY "Clinic members view hub events"
ON public.smart_hub_events FOR SELECT
USING (
  deleted_at IS NULL
  AND public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Clinic members manage hub events" ON public.smart_hub_events;
CREATE POLICY "Clinic members manage hub events"
ON public.smart_hub_events FOR ALL
USING (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
)
WITH CHECK (
  public.user_belongs_to_clinic(clinic_id)
  AND public.user_has_feature(auth.uid(), 'smart_hub')
);

DROP POLICY IF EXISTS "Superadmins manage hub events" ON public.smart_hub_events;
CREATE POLICY "Superadmins manage hub events"
ON public.smart_hub_events FOR ALL
USING (public.is_superadmin(auth.uid()));

-- ---------------------------------------------------------------------------
-- Storage: reutiliza bucket clinic-documents (path smart-hub/{clinic_id}/...)
-- ---------------------------------------------------------------------------

-- Templates padrão (seed)
INSERT INTO public.smart_hub_templates (name, description, thumbnail, json_layout, is_default, status)
SELECT
  'Clássico',
  'Layout limpo com logo, descrição e botões empilhados.',
  NULL,
  '{"version":1,"blocks":["header","logo","description","buttons","footer"]}'::jsonb,
  true,
  'active'
WHERE NOT EXISTS (
  SELECT 1 FROM public.smart_hub_templates WHERE name = 'Clássico' AND deleted_at IS NULL
);

INSERT INTO public.smart_hub_templates (name, description, thumbnail, json_layout, is_default, status)
SELECT
  'Banner + Grid',
  'Banner no topo com grid de botões e links sociais.',
  NULL,
  '{"version":1,"blocks":["banner","logo","header","grid","social","footer"]}'::jsonb,
  false,
  'active'
WHERE NOT EXISTS (
  SELECT 1 FROM public.smart_hub_templates WHERE name = 'Banner + Grid' AND deleted_at IS NULL
);

INSERT INTO public.smart_hub_templates (name, description, thumbnail, json_layout, is_default, status)
SELECT
  'WhatsApp First',
  'Foco em conversão via WhatsApp com contato e mapa.',
  NULL,
  '{"version":1,"blocks":["logo","header","whatsapp","contact","map","buttons","footer"]}'::jsonb,
  false,
  'active'
WHERE NOT EXISTS (
  SELECT 1 FROM public.smart_hub_templates WHERE name = 'WhatsApp First' AND deleted_at IS NULL
);

-- ============================================================================
-- Origem: supabase/migrations/20260728220000_smart_hub_fase2.sql
-- ============================================================================

-- ============================================================================
-- HEALTHCARE SMART HUB — Fase 2 (publicação, prévia, validação e pausa)
-- ============================================================================
-- INSTRUÇÕES:
-- 1. Pré-requisito: migration 20260728120000_smart_hub.sql já aplicada
-- 2. Execute este script no SQL Editor do Supabase (Dashboard > SQL Editor > New query)
--    OU via: supabase db push
-- 3. Não altera RLS de isolamento por clinic_id; apenas adiciona campos e RPCs
--    de validação/publicação/pausa com verificação de membership + feature
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Campos incrementais em smart_hubs
-- ---------------------------------------------------------------------------

ALTER TABLE public.smart_hubs
  ADD COLUMN IF NOT EXISTS template_id UUID REFERENCES public.smart_hub_templates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_validated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS validation_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS whatsapp_number TEXT,
  ADD COLUMN IF NOT EXISTS contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS contact_email TEXT,
  ADD COLUMN IF NOT EXISTS contact_address TEXT,
  ADD COLUMN IF NOT EXISTS map_embed_url TEXT,
  ADD COLUMN IF NOT EXISTS layout_blocks JSONB NOT NULL DEFAULT '["header","logo","description","buttons","footer"]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_smart_hubs_template
  ON public.smart_hubs(template_id)
  WHERE deleted_at IS NULL AND template_id IS NOT NULL;

COMMENT ON COLUMN public.smart_hubs.template_id IS 'Template aplicado ao hub (Fase 2)';
COMMENT ON COLUMN public.smart_hubs.published_at IS 'Última publicação bem-sucedida';
COMMENT ON COLUMN public.smart_hubs.paused_at IS 'Última pausa (status offline)';
COMMENT ON COLUMN public.smart_hubs.validation_errors IS 'Resultado da última validação pré-publicação';
COMMENT ON COLUMN public.smart_hubs.layout_blocks IS 'Ordem dos blocos da página pública';

-- ---------------------------------------------------------------------------
-- Validação pré-publicação
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.validate_smart_hub_for_publish(p_hub_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
  errors JSONB := '[]'::jsonb;
  warnings JSONB := '[]'::jsonb;
  visible_buttons INT := 0;
  slug_ok BOOLEAN;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'errors', jsonb_build_array(jsonb_build_object('code', 'hub_not_found', 'message', 'Hub não encontrado.')),
      'warnings', '[]'::jsonb
    );
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  IF coalesce(trim(hub_row.title), '') = '' THEN
    errors := errors || jsonb_build_array(
      jsonb_build_object('code', 'title_required', 'message', 'Informe o título do hub.')
    );
  END IF;

  IF coalesce(trim(hub_row.slug), '') = '' THEN
    errors := errors || jsonb_build_array(
      jsonb_build_object('code', 'slug_required', 'message', 'Informe o slug da URL pública.')
    );
  ELSE
    slug_ok := public.is_smart_hub_slug_available(hub_row.slug, hub_row.id);
    IF NOT slug_ok THEN
      errors := errors || jsonb_build_array(
        jsonb_build_object('code', 'slug_unavailable', 'message', 'Slug indisponível ou inválido.')
      );
    END IF;
  END IF;

  SELECT count(*)::INT INTO visible_buttons
  FROM public.smart_hub_buttons b
  WHERE b.hub_id = hub_row.id
    AND b.deleted_at IS NULL
    AND b.visible = true
    AND b.status = 'active';

  IF visible_buttons = 0 AND coalesce(trim(hub_row.whatsapp_number), '') = '' THEN
    errors := errors || jsonb_build_array(
      jsonb_build_object(
        'code', 'conversion_required',
        'message', 'Cadastre ao menos um botão visível ou um WhatsApp para publicar.'
      )
    );
  END IF;

  IF coalesce(trim(hub_row.seo_title), '') = '' THEN
    warnings := warnings || jsonb_build_array(
      jsonb_build_object('code', 'seo_title_missing', 'message', 'SEO title recomendado para melhor indexação.')
    );
  END IF;

  IF coalesce(trim(hub_row.logo_url), '') = '' THEN
    warnings := warnings || jsonb_build_array(
      jsonb_build_object('code', 'logo_missing', 'message', 'Logo recomendado para reforçar a identidade da clínica.')
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', jsonb_array_length(errors) = 0,
    'errors', errors,
    'warnings', warnings,
    'visible_buttons', visible_buttons
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.validate_smart_hub_for_publish(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- Publicar / Pausar
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.publish_smart_hub(p_hub_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
  validation JSONB;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hub não encontrado';
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  validation := public.validate_smart_hub_for_publish(p_hub_id);

  UPDATE public.smart_hubs
  SET
    validation_errors = coalesce(validation->'errors', '[]'::jsonb),
    last_validated_at = now(),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_hub_id;

  IF NOT coalesce((validation->>'ok')::boolean, false) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status', hub_row.status,
      'validation', validation
    );
  END IF;

  UPDATE public.smart_hubs
  SET
    status = 'published',
    published_at = now(),
    paused_at = NULL,
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_hub_id;

  UPDATE public.smart_hub_pages
  SET
    status = 'published',
    updated_by = auth.uid(),
    updated_at = now()
  WHERE hub_id = p_hub_id
    AND deleted_at IS NULL
    AND is_home = true;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'published',
    'validation', validation
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.pause_smart_hub(p_hub_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hub não encontrado';
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  IF hub_row.status <> 'published' AND hub_row.status <> 'offline' THEN
    RAISE EXCEPTION 'Somente hubs publicados podem ser pausados';
  END IF;

  UPDATE public.smart_hubs
  SET
    status = 'offline',
    paused_at = now(),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_hub_id;

  RETURN jsonb_build_object('ok', true, 'status', 'offline');
END;
$$;

CREATE OR REPLACE FUNCTION public.unpublish_smart_hub_to_draft(p_hub_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hub não encontrado';
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  UPDATE public.smart_hubs
  SET
    status = 'draft',
    paused_at = CASE WHEN hub_row.status = 'published' THEN now() ELSE hub_row.paused_at END,
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_hub_id;

  UPDATE public.smart_hub_pages
  SET
    status = 'draft',
    updated_by = auth.uid(),
    updated_at = now()
  WHERE hub_id = p_hub_id
    AND deleted_at IS NULL
    AND is_home = true;

  RETURN jsonb_build_object('ok', true, 'status', 'draft');
END;
$$;

GRANT EXECUTE ON FUNCTION public.publish_smart_hub(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pause_smart_hub(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unpublish_smart_hub_to_draft(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- Prévia autenticada (rascunho/offline inclusos) — isolamento por clinic_id
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_preview_smart_hub(p_hub_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
  result JSONB;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs h
  WHERE h.id = p_hub_id
    AND h.deleted_at IS NULL;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  SELECT jsonb_build_object(
    'hub', to_jsonb(hub_row),
    'theme', (
      SELECT to_jsonb(t)
      FROM public.smart_hub_theme t
      WHERE t.hub_id = hub_row.id AND t.deleted_at IS NULL
      LIMIT 1
    ),
    'buttons', COALESCE((
      SELECT jsonb_agg(to_jsonb(b) ORDER BY b.order_index ASC, b.created_at ASC)
      FROM public.smart_hub_buttons b
      WHERE b.hub_id = hub_row.id
        AND b.deleted_at IS NULL
        AND b.visible = true
        AND b.status = 'active'
    ), '[]'::jsonb),
    'page', (
      SELECT to_jsonb(p)
      FROM public.smart_hub_pages p
      WHERE p.hub_id = hub_row.id
        AND p.deleted_at IS NULL
        AND p.is_home = true
      ORDER BY p.created_at ASC
      LIMIT 1
    ),
    'assets', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC)
      FROM public.smart_hub_assets a
      WHERE a.hub_id = hub_row.id
        AND a.deleted_at IS NULL
        AND a.status = 'active'
    ), '[]'::jsonb),
    'preview', true
  ) INTO result;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_preview_smart_hub(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- Aplicar template (atualiza layout_blocks + template_id no hub da clínica)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.apply_smart_hub_template(p_hub_id UUID, p_template_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
  tpl public.smart_hub_templates%ROWTYPE;
  blocks JSONB;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Hub não encontrado';
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  SELECT * INTO tpl
  FROM public.smart_hub_templates
  WHERE id = p_template_id AND deleted_at IS NULL AND status = 'active';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Template não encontrado';
  END IF;

  blocks := coalesce(tpl.json_layout->'blocks', '["header","logo","description","buttons","footer"]'::jsonb);

  UPDATE public.smart_hubs
  SET
    template_id = tpl.id,
    layout_blocks = blocks,
    theme = coalesce(nullif(trim(hub_row.theme), ''), 'default'),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_hub_id;

  UPDATE public.smart_hub_pages
  SET
    layout_json = jsonb_build_object('version', 1, 'blocks', blocks, 'template_id', tpl.id),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE hub_id = p_hub_id
    AND deleted_at IS NULL
    AND is_home = true;

  RETURN jsonb_build_object(
    'ok', true,
    'template_id', tpl.id,
    'layout_blocks', blocks
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.apply_smart_hub_template(UUID, UUID) TO authenticated;

-- ============================================================================
-- Origem: supabase/migrations/20260729120000_smart_hub_fix_preview_validate.sql
-- ============================================================================

-- ============================================================================
-- HEALTHCARE SMART HUB — hotfix Prévia + Validação
-- ============================================================================
-- INSTRUÇÕES:
-- 1. Pré-requisito: PRODUCAO_29 / 20260728220000_smart_hub_fase2.sql já aplicada
-- 2. Execute no SQL Editor do Supabase
-- 3. Corrige validate_smart_hub_for_publish (persiste resultado + exige template)
--    e reforça get_preview_smart_hub (botões draft/visíveis/ativos)
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Validação: persiste last_validated_at + validation_errors; exige template
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.validate_smart_hub_for_publish(p_hub_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
  errors JSONB := '[]'::jsonb;
  warnings JSONB := '[]'::jsonb;
  visible_buttons INT := 0;
  slug_ok BOOLEAN;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'errors', jsonb_build_array(jsonb_build_object('code', 'hub_not_found', 'message', 'Hub não encontrado.')),
      'warnings', '[]'::jsonb,
      'visible_buttons', 0
    );
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  IF coalesce(trim(hub_row.title), '') = '' THEN
    errors := errors || jsonb_build_array(
      jsonb_build_object('code', 'title_required', 'message', 'Informe o nome público do hub.')
    );
  END IF;

  IF coalesce(trim(hub_row.slug), '') = '' THEN
    errors := errors || jsonb_build_array(
      jsonb_build_object('code', 'slug_required', 'message', 'Informe um slug válido.')
    );
  ELSE
    slug_ok := public.is_smart_hub_slug_available(hub_row.slug, hub_row.id);
    IF NOT slug_ok THEN
      errors := errors || jsonb_build_array(
        jsonb_build_object('code', 'slug_unavailable', 'message', 'Slug indisponível ou inválido.')
      );
    END IF;
  END IF;

  IF hub_row.template_id IS NULL THEN
    errors := errors || jsonb_build_array(
      jsonb_build_object('code', 'template_required', 'message', 'Escolha e aplique um template.')
    );
  END IF;

  SELECT count(*)::INT INTO visible_buttons
  FROM public.smart_hub_buttons b
  WHERE b.hub_id = hub_row.id
    AND b.clinic_id = hub_row.clinic_id
    AND b.deleted_at IS NULL
    AND b.visible = true
    AND b.status = 'active';

  IF visible_buttons = 0 AND coalesce(trim(hub_row.whatsapp_number), '') = '' THEN
    errors := errors || jsonb_build_array(
      jsonb_build_object(
        'code', 'conversion_required',
        'message', 'Adicione pelo menos um botão visível (ou informe um WhatsApp nas configurações).'
      )
    );
  END IF;

  IF coalesce(trim(hub_row.seo_title), '') = '' THEN
    warnings := warnings || jsonb_build_array(
      jsonb_build_object('code', 'seo_title_missing', 'message', 'SEO title recomendado para melhor indexação.')
    );
  END IF;

  IF coalesce(trim(hub_row.logo_url), '') = '' THEN
    warnings := warnings || jsonb_build_array(
      jsonb_build_object('code', 'logo_missing', 'message', 'Logo recomendado para reforçar a identidade da clínica.')
    );
  END IF;

  -- Persiste resultado da validação (necessário para o fluxo visual)
  UPDATE public.smart_hubs
  SET
    validation_errors = errors,
    last_validated_at = now(),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = p_hub_id;

  RETURN jsonb_build_object(
    'ok', jsonb_array_length(errors) = 0,
    'errors', errors,
    'warnings', warnings,
    'visible_buttons', visible_buttons
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.validate_smart_hub_for_publish(UUID) TO authenticated;

-- ---------------------------------------------------------------------------
-- Prévia: garante botões do hub (draft incluso), clinic_id e ordenação
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_preview_smart_hub(p_hub_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  hub_row public.smart_hubs%ROWTYPE;
  result JSONB;
BEGIN
  SELECT * INTO hub_row
  FROM public.smart_hubs h
  WHERE h.id = p_hub_id
    AND h.deleted_at IS NULL;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF NOT (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(hub_row.clinic_id)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  ) THEN
    RAISE EXCEPTION 'Acesso negado';
  END IF;

  SELECT jsonb_build_object(
    'hub', to_jsonb(hub_row),
    'theme', (
      SELECT to_jsonb(t)
      FROM public.smart_hub_theme t
      WHERE t.hub_id = hub_row.id
        AND t.clinic_id = hub_row.clinic_id
        AND t.deleted_at IS NULL
      LIMIT 1
    ),
    'buttons', COALESCE((
      SELECT jsonb_agg(to_jsonb(b) ORDER BY b.order_index ASC, b.created_at ASC)
      FROM public.smart_hub_buttons b
      WHERE b.hub_id = hub_row.id
        AND b.clinic_id = hub_row.clinic_id
        AND b.deleted_at IS NULL
        AND b.visible = true
        AND b.status = 'active'
    ), '[]'::jsonb),
    'page', (
      SELECT to_jsonb(p)
      FROM public.smart_hub_pages p
      WHERE p.hub_id = hub_row.id
        AND p.clinic_id = hub_row.clinic_id
        AND p.deleted_at IS NULL
        AND p.is_home = true
      ORDER BY p.created_at ASC
      LIMIT 1
    ),
    'assets', COALESCE((
      SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at DESC)
      FROM public.smart_hub_assets a
      WHERE a.hub_id = hub_row.id
        AND a.clinic_id = hub_row.clinic_id
        AND a.deleted_at IS NULL
        AND a.status = 'active'
    ), '[]'::jsonb),
    'preview', true
  ) INTO result;

  RETURN result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_preview_smart_hub(UUID) TO authenticated;

-- ============================================================================
-- Origem: supabase/migrations/20260729140000_smart_hub_visual_assets.sql
-- ============================================================================

-- ============================================================================
-- HEALTHCARE SMART HUB — Fase 2.1 (identidade visual + assets)
-- ============================================================================
-- INSTRUÇÕES:
-- 1. Pré-requisitos: Fase 1 + Fase 2 + PRODUCAO_30 já aplicadas
-- 2. Execute no SQL Editor do Supabase (Dashboard > SQL Editor > New query)
-- 3. Cria bucket smart-hub-assets, campos visuais e policies multi-tenant
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Campos visuais em smart_hubs
-- ---------------------------------------------------------------------------

ALTER TABLE public.smart_hubs
  ADD COLUMN IF NOT EXISTS profile_url TEXT,
  ADD COLUMN IF NOT EXISTS style_preset TEXT NOT NULL DEFAULT 'clean',
  ADD COLUMN IF NOT EXISTS visual_config JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.smart_hubs.profile_url IS 'Foto de perfil / avatar do hub';
COMMENT ON COLUMN public.smart_hubs.style_preset IS 'Preset visual: clean|elegant|colorful|minimal|premium|whatsapp';
COMMENT ON COLUMN public.smart_hubs.visual_config IS 'Config visual (cores extras, gradiente, overlay, tipografia, etc.)';

-- ---------------------------------------------------------------------------
-- Campos visuais em smart_hub_buttons
-- ---------------------------------------------------------------------------

ALTER TABLE public.smart_hub_buttons
  ADD COLUMN IF NOT EXISTS image_alt TEXT,
  ADD COLUMN IF NOT EXISTS visual_variant TEXT NOT NULL DEFAULT 'simple',
  ADD COLUMN IF NOT EXISTS image_position TEXT NOT NULL DEFAULT 'left',
  ADD COLUMN IF NOT EXISTS whatsapp_message TEXT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'smart_hub_buttons_visual_variant_check'
  ) THEN
    ALTER TABLE public.smart_hub_buttons
      ADD CONSTRAINT smart_hub_buttons_visual_variant_check
      CHECK (visual_variant IN (
        'simple', 'icon_card', 'image_card', 'horizontal_card',
        'featured_card', 'list_item', 'grid'
      ));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'smart_hub_buttons_image_position_check'
  ) THEN
    ALTER TABLE public.smart_hub_buttons
      ADD CONSTRAINT smart_hub_buttons_image_position_check
      CHECK (image_position IN ('left', 'top', 'right', 'background'));
  END IF;
END $$;

-- Ampliar tipos de botão (mantém os existentes)
ALTER TABLE public.smart_hub_buttons DROP CONSTRAINT IF EXISTS smart_hub_buttons_type_check;
ALTER TABLE public.smart_hub_buttons
  ADD CONSTRAINT smart_hub_buttons_type_check
  CHECK (type IN (
    'link', 'whatsapp', 'phone', 'email', 'map', 'video', 'form', 'internal', 'social',
    'instagram', 'facebook', 'tiktok', 'youtube', 'site', 'appointment', 'procedure', 'info'
  ));

-- ---------------------------------------------------------------------------
-- Bucket smart-hub-assets (público para página /hub/:slug)
-- ---------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'smart-hub-assets',
  'smart-hub-assets',
  true,
  6291456, -- 6 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp']::text[]
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- path: {clinic_id}/{hub_id}/{kind}/...

DROP POLICY IF EXISTS "Smart hub assets public read" ON storage.objects;
CREATE POLICY "Smart hub assets public read"
ON storage.objects FOR SELECT
USING (bucket_id = 'smart-hub-assets');

DROP POLICY IF EXISTS "Smart hub assets clinic insert" ON storage.objects;
CREATE POLICY "Smart hub assets clinic insert"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'smart-hub-assets'
  AND (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(((storage.foldername(name))[1])::uuid)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  )
);

DROP POLICY IF EXISTS "Smart hub assets clinic update" ON storage.objects;
CREATE POLICY "Smart hub assets clinic update"
ON storage.objects FOR UPDATE
TO authenticated
USING (
  bucket_id = 'smart-hub-assets'
  AND (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(((storage.foldername(name))[1])::uuid)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  )
)
WITH CHECK (
  bucket_id = 'smart-hub-assets'
  AND (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(((storage.foldername(name))[1])::uuid)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  )
);

DROP POLICY IF EXISTS "Smart hub assets clinic delete" ON storage.objects;
CREATE POLICY "Smart hub assets clinic delete"
ON storage.objects FOR DELETE
TO authenticated
USING (
  bucket_id = 'smart-hub-assets'
  AND (
    public.is_superadmin(auth.uid())
    OR (
      public.user_belongs_to_clinic(((storage.foldername(name))[1])::uuid)
      AND public.user_has_feature(auth.uid(), 'smart_hub')
    )
  )
);

-- ---------------------------------------------------------------------------
-- Asset kind em smart_hub_assets (opcional)
-- ---------------------------------------------------------------------------

ALTER TABLE public.smart_hub_assets
  ADD COLUMN IF NOT EXISTS asset_kind TEXT NOT NULL DEFAULT 'other';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'smart_hub_assets_kind_check'
  ) THEN
    ALTER TABLE public.smart_hub_assets
      ADD CONSTRAINT smart_hub_assets_kind_check
      CHECK (asset_kind IN ('logo', 'banner', 'profile', 'button', 'background', 'other'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Atualizar seeds de templates (prévias descritivas em json_layout)
-- ---------------------------------------------------------------------------

UPDATE public.smart_hub_templates
SET json_layout = jsonb_build_object(
  'version', 1,
  'blocks', ARRAY['logo','header','description','buttons','contact','social','footer'],
  'preview', jsonb_build_object(
    'banner', false,
    'profile', true,
    'whatsapp_featured', false,
    'grid', false,
    'style', 'classic'
  )
),
updated_at = now()
WHERE name = 'Clássico' AND deleted_at IS NULL;

UPDATE public.smart_hub_templates
SET json_layout = jsonb_build_object(
  'version', 1,
  'blocks', ARRAY['banner','logo','header','grid','social','contact','footer'],
  'preview', jsonb_build_object(
    'banner', true,
    'profile', true,
    'whatsapp_featured', false,
    'grid', true,
    'style', 'banner_grid'
  )
),
updated_at = now()
WHERE name = 'Banner + Grid' AND deleted_at IS NULL;

UPDATE public.smart_hub_templates
SET json_layout = jsonb_build_object(
  'version', 1,
  'blocks', ARRAY['banner','logo','header','whatsapp','contact','buttons','social','map','footer'],
  'preview', jsonb_build_object(
    'banner', true,
    'profile', true,
    'whatsapp_featured', true,
    'grid', false,
    'style', 'whatsapp_first',
    'floating_whatsapp', true
  )
),
updated_at = now()
WHERE name = 'WhatsApp First' AND deleted_at IS NULL;


-- ---------------------------------------------------------------------------
-- Metadata de cliques (título amigável, tipo, variante, posição)
-- ---------------------------------------------------------------------------

ALTER TABLE public.smart_hub_clicks
  ADD COLUMN IF NOT EXISTS metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.smart_hub_clicks.metadata IS 'Metadados não sensíveis do clique (título, tipo, variante, posição, template)';

CREATE OR REPLACE FUNCTION public.track_smart_hub_click(
  p_hub_id UUID,
  p_button_id UUID DEFAULT NULL,
  p_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clinic_id UUID;
  v_id UUID;
  v_meta JSONB;
BEGIN
  SELECT clinic_id INTO v_clinic_id
  FROM public.smart_hubs
  WHERE id = p_hub_id AND deleted_at IS NULL AND status = 'published';

  IF v_clinic_id IS NULL THEN
    RAISE EXCEPTION 'Hub não encontrado ou offline';
  END IF;

  v_meta := jsonb_strip_nulls(jsonb_build_object(
    'button_title', p_payload->>'button_title',
    'button_type', p_payload->>'button_type',
    'visual_variant', p_payload->>'visual_variant',
    'order_index', p_payload->'order_index',
    'template_id', p_payload->>'template_id',
    'style_preset', p_payload->>'style_preset'
  ));

  INSERT INTO public.smart_hub_clicks (
    clinic_id, hub_id, button_id, visit_id, target_url, device_type, referrer, utm_campaign, metadata
  ) VALUES (
    v_clinic_id,
    p_hub_id,
    p_button_id,
    NULLIF(p_payload->>'visit_id', '')::UUID,
    p_payload->>'target_url',
    p_payload->>'device_type',
    p_payload->>'referrer',
    p_payload->>'utm_campaign',
    COALESCE(v_meta, '{}'::jsonb)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.track_smart_hub_click(UUID, UUID, JSONB) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Smart Hub: captação de contatos e agendamento online
-- ---------------------------------------------------------------------------

ALTER TABLE public.smart_hubs
  ADD COLUMN IF NOT EXISTS capture_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS public_booking_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.smart_hub_buttons
  ADD COLUMN IF NOT EXISTS click_action TEXT NOT NULL DEFAULT 'auto',
  ADD COLUMN IF NOT EXISTS capture_config JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS public.smart_hub_leads (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  hub_id UUID NOT NULL REFERENCES public.smart_hubs(id) ON DELETE CASCADE,
  button_id UUID REFERENCES public.smart_hub_buttons(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  phone_key TEXT NOT NULL,
  email TEXT,
  interest TEXT,
  message TEXT,
  preferred_date TEXT,
  preferred_time TEXT,
  stage TEXT NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contact', 'scheduled', 'won', 'lost')),
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  referrer TEXT,
  landing_url TEXT,
  privacy_accepted_at TIMESTAMPTZ,
  is_test BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_smart_hub_leads_hub_phone ON public.smart_hub_leads(hub_id, phone_key);
CREATE INDEX IF NOT EXISTS idx_smart_hub_leads_clinic_created
  ON public.smart_hub_leads(clinic_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_smart_hub_leads_updated_at ON public.smart_hub_leads;
CREATE TRIGGER trg_smart_hub_leads_updated_at
  BEFORE UPDATE ON public.smart_hub_leads
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.smart_hub_leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic owner manages smart hub leads" ON public.smart_hub_leads;
CREATE POLICY "Clinic owner manages smart hub leads"
ON public.smart_hub_leads FOR ALL
USING (public.user_belongs_to_clinic(clinic_id))
WITH CHECK (public.user_belongs_to_clinic(clinic_id));

-- ============================================================================
-- Origem: supabase/migrations/20260805180000_smart_hub_templates_banner.sql
-- ============================================================================

-- Smart Hub: banner em todos os templates (Clássico + WhatsApp First).
-- Idempotente; não altera schema. Ver PRODUCAO_37_SMART_HUB_TEMPLATES_BANNER.sql.

UPDATE public.smart_hub_templates
SET json_layout = jsonb_build_object(
  'version', 1,
  'blocks', ARRAY['banner','logo','header','description','buttons','contact','social','footer'],
  'preview', jsonb_build_object(
    'banner', true,
    'profile', true,
    'whatsapp_featured', false,
    'grid', false,
    'style', 'classic'
  )
),
updated_at = now()
WHERE name = 'Clássico' AND deleted_at IS NULL;

UPDATE public.smart_hub_templates
SET json_layout = jsonb_build_object(
  'version', 1,
  'blocks', ARRAY['banner','logo','header','grid','social','contact','footer'],
  'preview', jsonb_build_object(
    'banner', true,
    'profile', true,
    'whatsapp_featured', false,
    'grid', true,
    'style', 'banner_grid'
  )
),
updated_at = now()
WHERE name = 'Banner + Grid' AND deleted_at IS NULL;

UPDATE public.smart_hub_templates
SET json_layout = jsonb_build_object(
  'version', 1,
  'blocks', ARRAY['banner','logo','header','whatsapp','contact','buttons','social','map','footer'],
  'preview', jsonb_build_object(
    'banner', true,
    'profile', true,
    'whatsapp_featured', true,
    'grid', false,
    'style', 'whatsapp_first',
    'floating_whatsapp', true
  )
),
updated_at = now()
WHERE name = 'WhatsApp First' AND deleted_at IS NULL;

-- ============================================================================
-- Origem: supabase/migrations/20260805190000_smart_hub_click_action_booking.sql
-- ============================================================================

-- Smart Hub: permitir click_action = 'booking' na check constraint.
-- Idempotente (DROP IF EXISTS + ADD). Não altera dados, RLS nem colunas.
-- Ver PRODUCAO_38_SMART_HUB_CLICK_ACTION_BOOKING.sql (execução manual).

ALTER TABLE public.smart_hub_buttons
  DROP CONSTRAINT IF EXISTS smart_hub_buttons_click_action_check;

ALTER TABLE public.smart_hub_buttons
  ADD CONSTRAINT smart_hub_buttons_click_action_check
  CHECK (click_action IN (
    'auto',
    'form',
    'whatsapp',
    'link',
    'phone',
    'email',
    'map',
    'info',
    'booking'
  ));

COMMENT ON COLUMN public.smart_hub_buttons.click_action IS
  'Ação ao clicar: auto (deriva do type) | form | whatsapp | link | phone | email | map | info | booking';

-- ============================================================================
-- Origem: supabase/migrations/20260805220000_smart_hub_public_payload.sql
-- ============================================================================

-- Restringe get_public_smart_hub a whitelist pública.
-- Equivalente operacional: supabase/PRODUCAO_40_SMART_HUB_PUBLIC_PAYLOAD.sql
-- Preferir execução manual do PRODUCAO_40 no SQL Editor em produção.

CREATE OR REPLACE FUNCTION public.smart_hub_public_capture_config(p_cfg jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN '{}'::jsonb
    ELSE jsonb_strip_nulls(jsonb_build_object(
      'mode', p_cfg->'mode',
      'form_title', p_cfg->'form_title',
      'form_description', p_cfg->'form_description',
      'submit_label', p_cfg->'submit_label',
      'success_message', p_cfg->'success_message',
      'redirect_url', p_cfg->'redirect_url',
      'redirect_whatsapp_after_submit', p_cfg->'redirect_whatsapp_after_submit',
      'whatsapp_phone', p_cfg->'whatsapp_phone',
      'whatsapp_message', p_cfg->'whatsapp_message',
      'whatsapp_followup_message', p_cfg->'whatsapp_followup_message',
      'require_privacy_accept', p_cfg->'require_privacy_accept',
      'privacy_text', p_cfg->'privacy_text',
      'privacy_url', p_cfg->'privacy_url',
      'privacy_version', p_cfg->'privacy_version',
      'fields', p_cfg->'fields',
      'manual_copy_message', p_cfg->'manual_copy_message'
    ))
  END;
$$;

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
      'email_subject', p_cfg->'email_subject'
    ))
  END;
$$;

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
    AND h.status = 'published';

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

-- ---------------------------------------------------------------------------
-- Agendamento online e formulário público (chamados pela página /hub/:slug)
-- ---------------------------------------------------------------------------

-- Dígitos do telefone sem o DDI 55.
CREATE OR REPLACE FUNCTION public.smart_hub_phone_key(p_phone TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN length(d) > 11 AND left(d, 2) = '55' THEN substr(d, 3) ELSE d END
  FROM (SELECT regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g') AS d) s;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_format_phone(p_phone TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN length(d) = 11 THEN '(' || substr(d, 1, 2) || ') ' || substr(d, 3, 5) || '-' || substr(d, 8, 4)
    WHEN length(d) = 10 THEN '(' || substr(d, 1, 2) || ') ' || substr(d, 3, 4) || '-' || substr(d, 7, 4)
    ELSE d
  END
  FROM (SELECT left(public.smart_hub_phone_key(p_phone), 11) AS d) s;
$$;

-- Mesmo padrão de DEFAULT_BUSINESS_HOURS (src/lib/clinicSettings.ts).
CREATE OR REPLACE FUNCTION public.clinic_business_hours(p_hours JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_hours IS NULL OR jsonb_typeof(p_hours) <> 'object'
      THEN '{"days":[1,2,3,4,5],"start":"08:00","end":"18:00","breakStart":"12:00","breakEnd":"13:00"}'::jsonb
    ELSE p_hours
  END;
$$;

-- Horários livres: passo = duração do procedimento, respeitando o intervalo,
-- agendamentos ativos do profissional e horários já passados no fuso da clínica.
-- Com p_professional_id NULL, retorna a grade sem checar conflitos.
CREATE OR REPLACE FUNCTION public.smart_hub_available_slots(
  p_clinic_id UUID,
  p_professional_id UUID,
  p_from DATE,
  p_to DATE,
  p_duration INT
)
RETURNS TABLE (slot_date DATE, slot_start TIME, slot_end TIME)
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
DECLARE
  v_tz TEXT;
  v_hours JSONB;
  v_days INT[];
  v_periods INT[];
  v_local_now TIMESTAMP;
  v_today DATE;
  v_now_min INT;
  v_day DATE;
  v_min INT;
  v_start TIME;
  v_end TIME;
  i INT;
BEGIN
  IF p_duration IS NULL OR p_duration < 5 OR p_duration > 720 OR p_from IS NULL OR p_to IS NULL THEN
    RETURN;
  END IF;

  SELECT c.timezone, public.clinic_business_hours(c.business_hours)
  INTO v_tz, v_hours
  FROM public.clinics c
  WHERE c.id = p_clinic_id;

  IF v_hours IS NULL OR jsonb_typeof(v_hours->'days') IS DISTINCT FROM 'array' THEN
    RETURN;
  END IF;

  SELECT COALESCE(array_agg(t.v::INT), '{}')
  INTO v_days
  FROM jsonb_array_elements_text(v_hours->'days') AS t(v);

  IF NULLIF(v_hours->>'breakStart', '') IS NOT NULL AND NULLIF(v_hours->>'breakEnd', '') IS NOT NULL THEN
    v_periods := ARRAY[
      (EXTRACT(EPOCH FROM (v_hours->>'start')::TIME) / 60)::INT,
      (EXTRACT(EPOCH FROM (v_hours->>'breakStart')::TIME) / 60)::INT,
      (EXTRACT(EPOCH FROM (v_hours->>'breakEnd')::TIME) / 60)::INT,
      (EXTRACT(EPOCH FROM (v_hours->>'end')::TIME) / 60)::INT
    ];
  ELSE
    v_periods := ARRAY[
      (EXTRACT(EPOCH FROM (v_hours->>'start')::TIME) / 60)::INT,
      (EXTRACT(EPOCH FROM (v_hours->>'end')::TIME) / 60)::INT
    ];
  END IF;

  v_local_now := now() AT TIME ZONE COALESCE(v_tz, 'America/Sao_Paulo');
  v_today := v_local_now::DATE;
  v_now_min := EXTRACT(HOUR FROM v_local_now)::INT * 60 + EXTRACT(MINUTE FROM v_local_now)::INT;

  v_day := GREATEST(p_from, v_today);
  WHILE v_day <= p_to LOOP
    IF EXTRACT(DOW FROM v_day)::INT = ANY (v_days) THEN
      i := 1;
      WHILE i < array_length(v_periods, 1) LOOP
        v_min := v_periods[i];
        WHILE v_min + p_duration <= v_periods[i + 1] AND v_min + p_duration < 1440 LOOP
          IF NOT (v_day = v_today AND v_min < v_now_min) THEN
            v_start := make_time(v_min / 60, v_min % 60, 0);
            v_end := make_time((v_min + p_duration) / 60, (v_min + p_duration) % 60, 0);
            IF p_professional_id IS NULL OR NOT EXISTS (
              SELECT 1
              FROM public.appointments a
              WHERE a.clinic_id = p_clinic_id
                AND a.professional_id = p_professional_id
                AND a.date = v_day
                AND a.status NOT IN ('cancelled', 'no_show')
                AND a.start_time < v_end
                AND v_start < a.end_time
            ) THEN
              slot_date := v_day;
              slot_start := v_start;
              slot_end := v_end;
              RETURN NEXT;
            END IF;
          END IF;
          v_min := v_min + p_duration;
        END LOOP;
        i := i + 2;
      END LOOP;
    END IF;
    v_day := v_day + 1;
  END LOOP;
END;
$$;

-- Hub alvo do agendamento: publicado, ou rascunho visto pelo dono (prévia).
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
    AND (
      h.status = 'published'
      OR (NOT p_require_published AND public.user_belongs_to_clinic(h.clinic_id))
    );
  RETURN v_hub;
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_booking_catalog(p_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_has_days BOOLEAN;
  v_professionals JSONB;
BEGIN
  v_hub := public.smart_hub_booking_target(p_slug, false);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;

  SELECT jsonb_array_length(COALESCE(public.clinic_business_hours(c.business_hours)->'days', '[]'::jsonb)) > 0
  INTO v_has_days
  FROM public.clinics c
  WHERE c.id = v_hub.clinic_id;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name), '[]'::jsonb)
  INTO v_professionals
  FROM public.professionals p
  WHERE p.clinic_id = v_hub.clinic_id
    AND p.is_active
    AND COALESCE(v_has_days, false);

  RETURN jsonb_build_object(
    'ok', true,
    'booking_enabled', true,
    'procedures', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', pr.id,
          'name', pr.name,
          'duration_minutes', pr.duration_minutes,
          'professionals', v_professionals
        )
        ORDER BY pr.name
      )
      FROM public.procedures pr
      WHERE pr.clinic_id = v_hub.clinic_id
        AND pr.is_active
        AND pr.duration_minutes BETWEEN 5 AND 720
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_booking_availability(
  p_slug TEXT,
  p_procedure_id UUID,
  p_professional_id UUID,
  p_from_date DATE,
  p_to_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_proc public.procedures;
  v_prof public.professionals;
  v_tz TEXT;
BEGIN
  v_hub := public.smart_hub_booking_target(p_slug, false);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;
  IF p_from_date IS NULL OR p_to_date IS NULL OR p_to_date < p_from_date OR p_to_date - p_from_date > 31 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_date_range');
  END IF;

  SELECT * INTO v_proc
  FROM public.procedures
  WHERE id = p_procedure_id
    AND clinic_id = v_hub.clinic_id
    AND is_active
    AND duration_minutes BETWEEN 5 AND 720;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'procedure_not_found');
  END IF;

  SELECT * INTO v_prof
  FROM public.professionals
  WHERE id = p_professional_id AND clinic_id = v_hub.clinic_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'professional_not_found');
  END IF;

  SELECT timezone INTO v_tz FROM public.clinics WHERE id = v_hub.clinic_id;

  RETURN jsonb_build_object(
    'ok', true,
    'booking_enabled', true,
    'procedure', jsonb_build_object(
      'id', v_proc.id,
      'name', v_proc.name,
      'duration_minutes', v_proc.duration_minutes
    ),
    'professional', jsonb_build_object('id', v_prof.id, 'name', v_prof.name),
    'timezone', v_tz,
    'slots', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'date', s.slot_date,
          'start_time', to_char(s.slot_start, 'HH24:MI'),
          'end_time', to_char(s.slot_end, 'HH24:MI')
        )
        ORDER BY s.slot_date, s.slot_start
      )
      FROM public.smart_hub_available_slots(
        v_hub.clinic_id, v_prof.id, p_from_date, p_to_date, v_proc.duration_minutes
      ) s
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_booking_confirm(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_key TEXT := NULLIF(trim(p_payload->>'idempotency_key'), '');
  v_name TEXT := NULLIF(trim(p_payload->'patient'->>'name'), '');
  v_phone_key TEXT := public.smart_hub_phone_key(p_payload->'patient'->>'phone');
  v_email TEXT := NULLIF(trim(p_payload->'patient'->>'email'), '');
  v_cpf TEXT := NULLIF(regexp_replace(COALESCE(p_payload->'patient'->>'cpf', ''), '\D', '', 'g'), '');
  v_cpf_fmt TEXT;
  v_birth DATE;
  v_insurance TEXT := left(NULLIF(trim(p_payload->'patient'->>'insurance'), ''), 120);
  v_notes TEXT := NULLIF(trim(p_payload->>'notes'), '');
  v_procedure_id UUID;
  v_professional_id UUID;
  v_date DATE;
  v_start TIME;
  v_proc public.procedures;
  v_prof public.professionals;
  v_existing public.appointments;
  v_slot_date DATE;
  v_slot_start TIME;
  v_slot_end TIME;
  v_patient_id UUID;
  v_patient_name TEXT;
  v_patient_phone TEXT;
  v_duplicate BOOLEAN := false;
  v_appointment_id UUID;
BEGIN
  v_hub := public.smart_hub_booking_target(p_payload->>'slug', true);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;
  IF p_payload->'privacy_accepted' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'privacy_required');
  END IF;

  IF v_key IS NULL OR length(v_key) > 100
     OR v_name IS NULL OR length(v_name) > 120
     OR length(v_phone_key) NOT BETWEEN 10 AND 11
     OR (v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
     OR (v_cpf IS NOT NULL AND length(v_cpf) <> 11)
     OR length(COALESCE(v_notes, '')) > 1000 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END IF;

  BEGIN
    v_procedure_id := (p_payload->>'procedure_id')::UUID;
    v_professional_id := (p_payload->>'professional_id')::UUID;
    v_date := (p_payload->>'date')::DATE;
    v_start := (p_payload->>'start_time')::TIME;
    v_birth := NULLIF(p_payload->'patient'->>'birth_date', '')::DATE;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END;
  IF v_procedure_id IS NULL OR v_professional_id IS NULL OR v_date IS NULL OR v_start IS NULL
     OR (v_birth IS NOT NULL AND (v_birth > CURRENT_DATE OR v_birth < DATE '1900-01-01')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END IF;
  IF v_cpf IS NOT NULL THEN
    v_cpf_fmt := substr(v_cpf, 1, 3) || '.' || substr(v_cpf, 4, 3) || '.' || substr(v_cpf, 7, 3) || '-' || substr(v_cpf, 10, 2);
  END IF;

  -- Serializa reservas do mesmo profissional para não vender o mesmo horário duas vezes.
  PERFORM pg_advisory_xact_lock(hashtextextended(v_hub.clinic_id::TEXT || ':' || v_professional_id::TEXT, 0));

  SELECT * INTO v_existing
  FROM public.appointments
  WHERE clinic_id = v_hub.clinic_id AND booking_idempotency_key = v_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'success', true,
      'appointment_id', v_existing.id,
      'status', v_existing.status,
      'patient_id', v_existing.patient_id,
      'duplicate_patient', true,
      'slot', jsonb_build_object(
        'date', v_existing.date,
        'start_time', to_char(v_existing.start_time, 'HH24:MI'),
        'end_time', to_char(v_existing.end_time, 'HH24:MI'),
        'professional_id', v_existing.professional_id
      )
    );
  END IF;

  IF (
    SELECT count(*) FROM public.appointments a
    WHERE a.clinic_id = v_hub.clinic_id
      AND a.booking_idempotency_key IS NOT NULL
      AND a.created_at > now() - interval '10 minutes'
  ) >= 30 OR (
    SELECT count(*) FROM public.appointments a
    WHERE a.clinic_id = v_hub.clinic_id
      AND a.booking_idempotency_key IS NOT NULL
      AND a.date = v_date
      AND a.status NOT IN ('cancelled', 'no_show')
      AND public.smart_hub_phone_key(a.patient_phone) = v_phone_key
  ) >= 3 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited');
  END IF;

  SELECT * INTO v_proc
  FROM public.procedures
  WHERE id = v_procedure_id
    AND clinic_id = v_hub.clinic_id
    AND is_active
    AND duration_minutes BETWEEN 5 AND 720;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'procedure_not_found');
  END IF;

  SELECT * INTO v_prof
  FROM public.professionals
  WHERE id = v_professional_id AND clinic_id = v_hub.clinic_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'professional_not_found');
  END IF;

  SELECT s.slot_date, s.slot_start, s.slot_end
  INTO v_slot_date, v_slot_start, v_slot_end
  FROM public.smart_hub_available_slots(v_hub.clinic_id, v_prof.id, v_date, v_date, v_proc.duration_minutes) s
  WHERE s.slot_start = v_start;
  IF NOT FOUND THEN
    IF EXISTS (
      SELECT 1
      FROM public.smart_hub_available_slots(v_hub.clinic_id, NULL, v_date, v_date, v_proc.duration_minutes) s
      WHERE s.slot_start = v_start
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'slot_taken');
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'outside_work_schedule');
  END IF;

  -- Paciente já cadastrado: procura pelo CPF e depois pelo telefone.
  IF v_cpf IS NOT NULL THEN
    SELECT p.id, p.name, p.phone
    INTO v_patient_id, v_patient_name, v_patient_phone
    FROM public.patients p
    WHERE p.clinic_id = v_hub.clinic_id
      AND regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') = v_cpf
    ORDER BY (p.status = 'active') DESC, p.created_at
    LIMIT 1;
  END IF;
  IF v_patient_id IS NULL THEN
    SELECT p.id, p.name, p.phone
    INTO v_patient_id, v_patient_name, v_patient_phone
    FROM public.patients p
    WHERE p.clinic_id = v_hub.clinic_id
      AND public.smart_hub_phone_key(p.phone) = v_phone_key
    ORDER BY (p.status = 'active') DESC, p.created_at
    LIMIT 1;
  END IF;

  IF v_patient_id IS NOT NULL THEN
    v_duplicate := true;
    -- Visitante anônimo só completa campos vazios; nunca sobrescreve o cadastro da clínica.
    UPDATE public.patients SET
      cpf = COALESCE(NULLIF(cpf, ''), v_cpf_fmt),
      birth_date = COALESCE(birth_date, v_birth),
      email = COALESCE(NULLIF(email, ''), v_email),
      insurance = COALESCE(NULLIF(insurance, ''), v_insurance),
      phone = CASE WHEN COALESCE(phone, '') = '' THEN public.smart_hub_format_phone(v_phone_key) ELSE phone END
    WHERE id = v_patient_id
    RETURNING phone INTO v_patient_phone;
  ELSE
    INSERT INTO public.patients (clinic_id, name, phone, email, cpf, birth_date, insurance)
    VALUES (
      v_hub.clinic_id, v_name, public.smart_hub_format_phone(v_phone_key), v_email,
      v_cpf_fmt, v_birth, v_insurance
    )
    RETURNING id, name, phone INTO v_patient_id, v_patient_name, v_patient_phone;
  END IF;

  INSERT INTO public.appointments (
    clinic_id, date, start_time, end_time, patient_name, patient_phone, patient_id,
    professional_id, procedure_name, procedure_id, procedure_price, status, payment_status,
    notes, booking_idempotency_key
  ) VALUES (
    v_hub.clinic_id, v_slot_date, v_slot_start, v_slot_end, v_patient_name, v_patient_phone, v_patient_id,
    v_prof.id, v_proc.name, v_proc.id, v_proc.default_price, 'confirmed', 'pending',
    concat_ws(E'\n', v_notes, 'Agendamento online Smart Hub (' || v_hub.slug || ')'), v_key
  )
  RETURNING id INTO v_appointment_id;

  INSERT INTO public.smart_hub_events (clinic_id, hub_id, event_type, event_name, payload)
  VALUES (
    v_hub.clinic_id, v_hub.id, 'booking_confirmed', v_proc.name,
    jsonb_build_object(
      'appointment_id', v_appointment_id,
      'professional_name', v_prof.name,
      'date', v_slot_date,
      'start_time', to_char(v_slot_start, 'HH24:MI')
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'success', true,
    'appointment_id', v_appointment_id,
    'status', 'confirmed',
    'patient_id', v_patient_id,
    'duplicate_patient', v_duplicate,
    'slot', jsonb_build_object(
      'date', v_slot_date,
      'start_time', to_char(v_slot_start, 'HH24:MI'),
      'end_time', to_char(v_slot_end, 'HH24:MI'),
      'professional_id', v_prof.id
    )
  );
END;
$$;

-- Formulário de contato do Smart Hub. Devolve as configurações públicas de captação
-- para o app montar mensagem de sucesso e redirecionamento (resolveCaptureConfig).
CREATE OR REPLACE FUNCTION public.smart_hub_capture_submit(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_action TEXT := COALESCE(NULLIF(p_payload->>'action', ''), 'submit');
  v_hub public.smart_hubs;
  v_button public.smart_hub_buttons;
  v_hub_cfg JSONB;
  v_btn_cfg JSONB;
  v_name TEXT := left(NULLIF(trim(p_payload->>'name'), ''), 120);
  v_phone_key TEXT := public.smart_hub_phone_key(p_payload->>'phone');
  v_is_test BOOLEAN;
  v_stage TEXT;
  v_interest TEXT;
  v_lead_id UUID;
  v_created BOOLEAN := true;
  v_configs JSONB;
BEGIN
  IF v_action NOT IN ('submit', 'validate', 'test') THEN
    v_action := 'submit';
  END IF;
  v_is_test := v_action = 'test';

  SELECT * INTO v_hub
  FROM public.smart_hubs h
  WHERE h.slug = public.normalize_smart_hub_slug(p_payload->>'slug')
    AND h.deleted_at IS NULL
    AND h.status = 'published';

  IF v_action = 'validate' THEN
    IF v_hub.id IS NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'ready', false,
        'issues', jsonb_build_array('Publique o Smart Hub para receber contatos.'),
        'message', 'Corrija os seguintes itens:'
      );
    END IF;
    RETURN jsonb_build_object('ok', true, 'ready', true, 'message', 'Formulário pronto para receber contatos.');
  END IF;

  IF v_hub.id IS NULL OR (v_is_test AND NOT public.user_belongs_to_clinic(v_hub.clinic_id)) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_unavailable');
  END IF;

  IF (p_payload->>'button_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO v_button
    FROM public.smart_hub_buttons b
    WHERE b.id = (p_payload->>'button_id')::UUID
      AND b.hub_id = v_hub.id
      AND b.deleted_at IS NULL;
  END IF;

  v_hub_cfg := CASE WHEN jsonb_typeof(v_hub.capture_config) = 'object' THEN v_hub.capture_config ELSE '{}'::jsonb END;
  v_btn_cfg := CASE WHEN jsonb_typeof(v_button.capture_config) = 'object' THEN v_button.capture_config ELSE '{}'::jsonb END;
  v_configs := jsonb_build_object(
    'hub_capture_config', public.smart_hub_public_capture_config(v_hub_cfg),
    'button_capture_config', public.smart_hub_public_button_capture_config(v_btn_cfg)
  );

  -- Honeypot preenchido: responde sucesso sem gravar (bot).
  IF NULLIF(trim(p_payload->>'website'), '') IS NOT NULL THEN
    RETURN jsonb_build_object('ok', true) || v_configs;
  END IF;

  IF v_name IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_name');
  END IF;
  IF length(v_phone_key) NOT BETWEEN 10 AND 11 AND NOT v_is_test THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_phone');
  END IF;
  IF COALESCE(v_hub_cfg->'require_privacy_accept', 'true'::jsonb) <> 'false'::jsonb
     AND p_payload->'privacy_accepted' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'consent_required');
  END IF;

  IF (
    SELECT count(*) FROM public.smart_hub_leads l
    WHERE l.hub_id = v_hub.id AND l.created_at > now() - interval '10 minutes'
  ) >= 30 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'rate_limited');
  END IF;

  v_stage := CASE
    WHEN v_btn_cfg->'use_hub_defaults' = 'false'::jsonb
      AND v_btn_cfg->>'initial_stage' IN ('new', 'contact', 'scheduled', 'won', 'lost')
      THEN v_btn_cfg->>'initial_stage'
    WHEN v_hub_cfg->>'initial_stage' IN ('new', 'contact', 'scheduled', 'won', 'lost')
      THEN v_hub_cfg->>'initial_stage'
    ELSE 'new'
  END;
  v_interest := left(COALESCE(
    NULLIF(trim(p_payload->>'interest'), ''),
    NULLIF(trim(v_btn_cfg->>'interest'), ''),
    v_button.title
  ), 200);

  IF NOT v_is_test THEN
    SELECT l.id INTO v_lead_id
    FROM public.smart_hub_leads l
    WHERE l.hub_id = v_hub.id AND NOT l.is_test AND l.phone_key = v_phone_key
    ORDER BY l.created_at DESC
    LIMIT 1;
  END IF;

  IF v_lead_id IS NOT NULL THEN
    v_created := false;
    UPDATE public.smart_hub_leads SET
      name = v_name,
      email = COALESCE(left(NULLIF(trim(p_payload->>'email'), ''), 254), email),
      interest = COALESCE(v_interest, interest),
      message = COALESCE(left(NULLIF(trim(p_payload->>'message'), ''), 2000), message),
      preferred_date = COALESCE(left(NULLIF(trim(p_payload->>'preferred_date'), ''), 40), preferred_date),
      preferred_time = COALESCE(left(NULLIF(trim(p_payload->>'preferred_time'), ''), 40), preferred_time)
    WHERE id = v_lead_id;
  ELSE
    INSERT INTO public.smart_hub_leads (
      clinic_id, hub_id, button_id, name, phone, phone_key, email, interest, message,
      preferred_date, preferred_time, stage, utm_source, utm_medium, utm_campaign,
      referrer, landing_url, privacy_accepted_at, is_test
    ) VALUES (
      v_hub.clinic_id, v_hub.id, v_button.id, v_name,
      public.smart_hub_format_phone(v_phone_key), v_phone_key,
      left(NULLIF(trim(p_payload->>'email'), ''), 254),
      v_interest,
      left(NULLIF(trim(p_payload->>'message'), ''), 2000),
      left(NULLIF(trim(p_payload->>'preferred_date'), ''), 40),
      left(NULLIF(trim(p_payload->>'preferred_time'), ''), 40),
      v_stage,
      left(p_payload->>'utm_source', 200),
      left(p_payload->>'utm_medium', 200),
      left(p_payload->>'utm_campaign', 200),
      left(p_payload->>'referrer', 500),
      left(p_payload->>'landing_url', 500),
      CASE WHEN p_payload->'privacy_accepted' = 'true'::jsonb THEN now() END,
      v_is_test
    )
    RETURNING id INTO v_lead_id;
  END IF;

  INSERT INTO public.smart_hub_events (clinic_id, hub_id, event_type, event_name, payload)
  VALUES (
    v_hub.clinic_id, v_hub.id,
    CASE WHEN v_created THEN 'form_submitted' ELSE 'form_duplicate' END,
    COALESCE(v_button.title, 'Formulário'),
    jsonb_build_object('button_id', v_button.id, 'lead_id', v_lead_id, 'test', v_is_test)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'result', CASE WHEN v_created THEN 'created' ELSE 'updated' END,
    'created', v_created,
    'duplicate', NOT v_created,
    'stage', v_stage,
    'lead_id', v_lead_id
  ) || v_configs;
END;
$$;

-- ---------------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------------

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON public.smart_hubs, public.smart_hub_pages, public.smart_hub_buttons,
  public.smart_hub_theme, public.smart_hub_assets
  TO anon;

REVOKE ALL ON FUNCTION public.provision_user_account(UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.smart_hub_available_slots(UUID, UUID, DATE, DATE, INT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.smart_hub_booking_target(TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.ensure_my_clinic() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_my_clinic() TO authenticated;

GRANT EXECUTE ON FUNCTION public.smart_hub_booking_catalog(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_booking_availability(TEXT, UUID, UUID, DATE, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_booking_confirm(JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_capture_submit(JSONB) TO anon, authenticated;

-- Atualiza o cache de schema da API (PostgREST) para enxergar as tabelas novas.
NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_02_WHATSAPP_SURI.sql
-- ============================================================================

-- ============================================================================
-- ATUALIZAÇÃO 02 — WhatsApp automático
--
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).
--
-- O SmartHub chama o webhook de gatilho de um fluxo do WhatsApp:
--   * ao criar uma consulta (confirmação do agendamento);
--   * na véspera, a partir do horário configurado;
--   * no dia, X horas antes da consulta.
-- O fluxo do WhatsApp responde chamando smart_hub_appointment_reply (confirmar,
-- cancelar ou pedir para remarcar) com o token enviado no webhook.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- ---------------------------------------------------------------------------
-- Consultas: token público (vai para o WhatsApp) e resposta do paciente
-- ---------------------------------------------------------------------------
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS public_token UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS patient_reply TEXT
    CHECK (patient_reply IN ('confirmed', 'cancelled', 'reschedule')),
  ADD COLUMN IF NOT EXISTS patient_replied_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_appointments_public_token
  ON public.appointments(public_token);

-- ---------------------------------------------------------------------------
-- Configuração por clínica
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.clinic_whatsapp_settings (
  clinic_id UUID PRIMARY KEY REFERENCES public.clinics(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'suri' CHECK (provider IN ('suri')),
  is_active BOOLEAN NOT NULL DEFAULT false,
  booking_enabled BOOLEAN NOT NULL DEFAULT true,
  booking_webhook_url TEXT
    CHECK (booking_webhook_url IS NULL OR booking_webhook_url ~ '^https://[^\s]+$'),
  day_before_enabled BOOLEAN NOT NULL DEFAULT true,
  day_before_time TIME NOT NULL DEFAULT '18:00',
  day_before_webhook_url TEXT
    CHECK (day_before_webhook_url IS NULL OR day_before_webhook_url ~ '^https://[^\s]+$'),
  same_day_enabled BOOLEAN NOT NULL DEFAULT false,
  same_day_hours_before INT NOT NULL DEFAULT 2 CHECK (same_day_hours_before BETWEEN 1 AND 12),
  same_day_webhook_url TEXT
    CHECK (same_day_webhook_url IS NULL OR same_day_webhook_url ~ '^https://[^\s]+$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_clinic_whatsapp_settings_updated_at ON public.clinic_whatsapp_settings;
CREATE TRIGGER trg_clinic_whatsapp_settings_updated_at
  BEFORE UPDATE ON public.clinic_whatsapp_settings
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.clinic_whatsapp_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic owner manages whatsapp settings" ON public.clinic_whatsapp_settings;
CREATE POLICY "Clinic owner manages whatsapp settings"
ON public.clinic_whatsapp_settings FOR ALL
USING (public.user_belongs_to_clinic(clinic_id))
WITH CHECK (public.user_belongs_to_clinic(clinic_id));

-- ---------------------------------------------------------------------------
-- Histórico de envios (um por consulta e tipo: nunca envia duas vezes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.whatsapp_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  appointment_id UUID REFERENCES public.appointments(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('booking', 'day_before', 'same_day', 'test')),
  phone TEXT NOT NULL,
  patient_name TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'error')),
  request_id BIGINT,
  http_status INT,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_notifications_once
  ON public.whatsapp_notifications(appointment_id, kind)
  WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_whatsapp_notifications_clinic
  ON public.whatsapp_notifications(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_whatsapp_notifications_queued
  ON public.whatsapp_notifications(request_id)
  WHERE status = 'queued';

ALTER TABLE public.whatsapp_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Clinic owner views whatsapp notifications" ON public.whatsapp_notifications;
CREATE POLICY "Clinic owner views whatsapp notifications"
ON public.whatsapp_notifications FOR SELECT
USING (public.user_belongs_to_clinic(clinic_id));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.clinic_whatsapp_settings TO authenticated;
REVOKE ALL ON public.whatsapp_notifications FROM anon, authenticated;
GRANT SELECT ON public.whatsapp_notifications TO authenticated;

-- ---------------------------------------------------------------------------
-- Payload enviado ao WhatsApp (chaves planas: @Integrations.<id>.nome etc.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.whatsapp_appointment_payload(p_appointment_id UUID, p_kind TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'evento', p_kind,
    'teste', false,
    'telefone', '55' || public.smart_hub_phone_key(COALESCE(NULLIF(a.patient_phone, ''), pt.phone)),
    'nome', a.patient_name,
    'primeiro_nome', split_part(btrim(a.patient_name), ' ', 1),
    'data', to_char(a.date, 'DD/MM/YYYY'),
    'dia_semana', (ARRAY['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
                         'quinta-feira', 'sexta-feira', 'sábado'])[EXTRACT(DOW FROM a.date)::INT + 1],
    'horario', to_char(a.start_time, 'HH24:MI'),
    'horario_fim', to_char(a.end_time, 'HH24:MI'),
    'procedimento', a.procedure_name,
    'profissional', COALESCE(pr.name, ''),
    'clinica', c.name,
    'status', a.status,
    'token', a.public_token::TEXT
  )
  FROM public.appointments a
  JOIN public.clinics c ON c.id = a.clinic_id
  LEFT JOIN public.professionals pr ON pr.id = a.professional_id
  LEFT JOIN public.patients pt ON pt.id = a.patient_id
  WHERE a.id = p_appointment_id;
$$;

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
  END), '');
$$;

-- Registra o envio e coloca a chamada HTTP na fila do pg_net.
CREATE OR REPLACE FUNCTION public.whatsapp_post(
  p_clinic_id UUID,
  p_appointment_id UUID,
  p_kind TEXT,
  p_url TEXT,
  p_payload JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
  v_request BIGINT;
BEGIN
  IF length(COALESCE(p_payload->>'telefone', '')) NOT BETWEEN 12 AND 13 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.whatsapp_notifications (clinic_id, appointment_id, kind, phone, patient_name)
  VALUES (p_clinic_id, p_appointment_id, p_kind, p_payload->>'telefone', p_payload->>'nome')
  ON CONFLICT (appointment_id, kind) WHERE appointment_id IS NOT NULL DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN NULL;
  END IF;

  BEGIN
    SELECT net.http_post(
      url := p_url,
      body := p_payload,
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 15000
    ) INTO v_request;
    UPDATE public.whatsapp_notifications SET request_id = v_request WHERE id = v_id;
  EXCEPTION WHEN OTHERS THEN
    UPDATE public.whatsapp_notifications
    SET status = 'error', error = left(SQLERRM, 300), updated_at = now()
    WHERE id = v_id;
  END;

  RETURN v_id;
END;
$$;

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
  IF v_clinic_id IS NULL THEN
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
-- Gatilhos na tabela de consultas
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.whatsapp_on_appointment_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_local_now TIMESTAMP;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Consulta remarcada: os lembretes valem para a nova data.
    IF (NEW.date, NEW.start_time) IS DISTINCT FROM (OLD.date, OLD.start_time) THEN
      DELETE FROM public.whatsapp_notifications
      WHERE appointment_id = NEW.id AND kind IN ('day_before', 'same_day');
    END IF;
    RETURN NEW;
  END IF;

  SELECT now() AT TIME ZONE c.timezone INTO v_local_now
  FROM public.clinics c WHERE c.id = NEW.clinic_id;

  IF NEW.status IN ('pending', 'confirmed', 'return')
     AND (NEW.date + NEW.start_time) > v_local_now THEN
    PERFORM public.whatsapp_dispatch(NEW.id, 'booking');
  END IF;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Falha no envio nunca pode impedir o agendamento.
  RAISE WARNING 'whatsapp_on_appointment_change: %', SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_whatsapp ON public.appointments;
CREATE TRIGGER trg_appointments_whatsapp
  AFTER INSERT OR UPDATE OF date, start_time ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.whatsapp_on_appointment_change();

-- ---------------------------------------------------------------------------
-- Respostas do pg_net → status do envio
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.whatsapp_sync_responses()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INT := 0;
BEGIN
  BEGIN
    UPDATE public.whatsapp_notifications w
    SET status = CASE WHEN r.status_code BETWEEN 200 AND 299 THEN 'sent' ELSE 'error' END,
        http_status = r.status_code,
        error = CASE
          WHEN r.status_code BETWEEN 200 AND 299 THEN NULL
          WHEN r.timed_out THEN 'O WhatsApp não respondeu a tempo.'
          ELSE left(COALESCE(NULLIF(r.error_msg, ''), r.content, 'Erro HTTP ' || r.status_code), 300)
        END,
        updated_at = now()
    FROM net._http_response r
    WHERE w.status = 'queued' AND w.request_id = r.id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'whatsapp_sync_responses: %', SQLERRM;
  END;

  UPDATE public.whatsapp_notifications
  SET status = 'error', error = 'Sem resposta do WhatsApp.', updated_at = now()
  WHERE status = 'queued' AND created_at < now() - INTERVAL '30 minutes';

  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- Lembretes (roda a cada 5 minutos pelo pg_cron)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.whatsapp_dispatch_due()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
  v_sent INT := 0;
BEGIN
  PERFORM public.whatsapp_sync_responses();

  FOR r IN
    SELECT a.id, 'day_before'::TEXT AS kind
    FROM public.appointments a
    JOIN public.clinics c ON c.id = a.clinic_id
    JOIN public.clinic_whatsapp_settings s ON s.clinic_id = a.clinic_id
    CROSS JOIN LATERAL (SELECT now() AT TIME ZONE c.timezone AS local_now) t
    WHERE s.is_active
      AND s.day_before_enabled
      AND COALESCE(btrim(s.day_before_webhook_url), '') <> ''
      AND a.status IN ('pending', 'confirmed', 'return')
      AND a.date = t.local_now::DATE + 1
      AND t.local_now::TIME >= s.day_before_time
      -- Agendou depois do horário do lembrete: a confirmação já basta.
      AND (a.created_at AT TIME ZONE c.timezone) < ((a.date - 1) + s.day_before_time)
      AND NOT EXISTS (
        SELECT 1 FROM public.whatsapp_notifications w
        WHERE w.appointment_id = a.id AND w.kind = 'day_before'
      )
    UNION ALL
    SELECT a.id, 'same_day'::TEXT
    FROM public.appointments a
    JOIN public.clinics c ON c.id = a.clinic_id
    JOIN public.clinic_whatsapp_settings s ON s.clinic_id = a.clinic_id
    CROSS JOIN LATERAL (SELECT now() AT TIME ZONE c.timezone AS local_now) t
    WHERE s.is_active
      AND s.same_day_enabled
      AND COALESCE(btrim(s.same_day_webhook_url), '') <> ''
      AND a.status IN ('pending', 'confirmed', 'return')
      AND a.date = t.local_now::DATE
      AND t.local_now >= (a.date + a.start_time) - make_interval(hours => s.same_day_hours_before)
      AND t.local_now < (a.date + a.start_time)
      AND (a.created_at AT TIME ZONE c.timezone)
          < (a.date + a.start_time) - make_interval(hours => s.same_day_hours_before)
      AND NOT EXISTS (
        SELECT 1 FROM public.whatsapp_notifications w
        WHERE w.appointment_id = a.id AND w.kind = 'same_day'
      )
  LOOP
    IF public.whatsapp_dispatch(r.id, r.kind) IS NOT NULL THEN
      v_sent := v_sent + 1;
    END IF;
  END LOOP;

  RETURN v_sent;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'smarthub-whatsapp-lembretes') THEN
    PERFORM cron.unschedule('smarthub-whatsapp-lembretes');
  END IF;
  PERFORM cron.schedule(
    'smarthub-whatsapp-lembretes',
    '*/5 * * * *',
    'SELECT public.whatsapp_dispatch_due()'
  );
END $$;

-- ---------------------------------------------------------------------------
-- Resposta do paciente (chamada pela "Requisição HTTP" do fluxo do WhatsApp)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.smart_hub_appointment_reply(p_token TEXT, p_action TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_token UUID;
  v_action TEXT := lower(btrim(COALESCE(p_action, '')));
  v_appt public.appointments%ROWTYPE;
  v_local_now TIMESTAMP;
  v_when TEXT;
BEGIN
  BEGIN
    v_token := btrim(p_token)::UUID;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'token_invalido',
      'mensagem', 'Não encontramos esta consulta.');
  END;

  v_action := CASE
    WHEN v_action IN ('confirm', 'confirmar', 'confirmado', 'sim') THEN 'confirm'
    WHEN v_action IN ('cancel', 'cancelar', 'cancelado', 'nao', 'não') THEN 'cancel'
    WHEN v_action IN ('reschedule', 'remarcar', 'reagendar') THEN 'reschedule'
    ELSE NULL
  END;
  IF v_action IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'acao_invalida',
      'mensagem', 'Use confirmar, cancelar ou remarcar.');
  END IF;

  SELECT * INTO v_appt FROM public.appointments WHERE public_token = v_token FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'token_invalido',
      'mensagem', 'Não encontramos esta consulta.');
  END IF;

  SELECT now() AT TIME ZONE c.timezone INTO v_local_now
  FROM public.clinics c WHERE c.id = v_appt.clinic_id;
  v_when := to_char(v_appt.date, 'DD/MM') || ' às ' || to_char(v_appt.start_time, 'HH24:MI');

  IF (v_appt.date + v_appt.start_time) <= v_local_now
     OR v_appt.status IN ('completed', 'no_show') THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'consulta_passada',
      'mensagem', 'Esta consulta já aconteceu. Fale com a clínica se precisar de ajuda.');
  END IF;

  IF v_appt.status = 'cancelled' THEN
    RETURN jsonb_build_object('ok', false, 'codigo', 'consulta_cancelada',
      'mensagem', 'Esta consulta já está cancelada. Fale com a clínica para agendar novamente.');
  END IF;

  IF v_action = 'confirm' THEN
    UPDATE public.appointments
    SET status = CASE WHEN status = 'pending' THEN 'confirmed' ELSE status END,
        patient_reply = 'confirmed', patient_replied_at = now()
    WHERE id = v_appt.id;
    RETURN jsonb_build_object('ok', true, 'codigo', 'confirmada', 'status', 'confirmed',
      'mensagem', 'Consulta confirmada! Te esperamos em ' || v_when || '.');
  END IF;

  IF v_action = 'cancel' THEN
    UPDATE public.appointments
    SET status = 'cancelled', patient_reply = 'cancelled', patient_replied_at = now()
    WHERE id = v_appt.id;
    RETURN jsonb_build_object('ok', true, 'codigo', 'cancelada', 'status', 'cancelled',
      'mensagem', 'Consulta de ' || v_when || ' cancelada.');
  END IF;

  UPDATE public.appointments
  SET patient_reply = 'reschedule', patient_replied_at = now(),
      notes = concat_ws(E'\n', NULLIF(btrim(notes), ''),
        'Paciente pediu para remarcar pelo WhatsApp em '
        || to_char(v_local_now, 'DD/MM/YYYY HH24:MI') || '.')
  WHERE id = v_appt.id;
  RETURN jsonb_build_object('ok', true, 'codigo', 'remarcar', 'status', v_appt.status,
    'mensagem', 'Pedido de remarcação recebido. A clínica vai falar com você.');
END;
$$;

-- ---------------------------------------------------------------------------
-- Envio de teste (tela WhatsApp do app)
-- ---------------------------------------------------------------------------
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
BEGIN
  IF NOT public.user_belongs_to_clinic(p_clinic_id) THEN
    RAISE EXCEPTION 'Sem acesso a esta clínica.' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('booking', 'day_before', 'same_day') THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Tipo de mensagem inválido.');
  END IF;
  IF length(v_phone) NOT BETWEEN 10 AND 11 THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Informe um telefone com DDD.');
  END IF;

  SELECT * INTO v_settings FROM public.clinic_whatsapp_settings WHERE clinic_id = p_clinic_id;
  v_url := CASE WHEN FOUND THEN public.whatsapp_webhook_url(v_settings, p_kind, true) END;
  IF v_url IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Salve a URL do webhook desta mensagem antes de testar.');
  END IF;

  IF (SELECT count(*) FROM public.whatsapp_notifications
      WHERE clinic_id = p_clinic_id AND kind = 'test'
        AND created_at > now() - INTERVAL '1 hour') >= 10 THEN
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Limite de 10 testes por hora atingido.');
  END IF;

  SELECT c.name, (now() AT TIME ZONE c.timezone)::DATE + 1
  INTO v_clinic_name, v_tomorrow
  FROM public.clinics c WHERE c.id = p_clinic_id;

  v_id := public.whatsapp_post(
    p_clinic_id,
    NULL,
    'test',
    v_url,
    jsonb_build_object(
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
    )
  );

  RETURN jsonb_build_object('ok', v_id IS NOT NULL, 'id', v_id,
    'mensagem', CASE WHEN v_id IS NULL THEN 'Não foi possível enviar o teste.' ELSE 'Teste enviado para o WhatsApp.' END);
END;
$$;

CREATE OR REPLACE FUNCTION public.whatsapp_refresh_status()
RETURNS INT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.whatsapp_sync_responses();
$$;

REVOKE ALL ON FUNCTION public.whatsapp_appointment_payload(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_post(UUID, UUID, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_dispatch(UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_sync_responses() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_dispatch_due() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_on_appointment_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_send_test(UUID, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.whatsapp_refresh_status() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.smart_hub_appointment_reply(TEXT, TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.whatsapp_send_test(UUID, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_refresh_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_appointment_reply(TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_03_SUPERADMIN.sql
-- ============================================================================

-- ============================================================================
-- ATUALIZAÇÃO 03 — Superadmin: clientes, teste grátis, cobrança e bloqueio
--
-- Rode no SQL Editor do Supabase (pode rodar mais de uma vez).
-- Depende das atualizações 01 e 02.
--
-- Para tornar uma conta superadmin (crie a conta pelo app antes):
--   INSERT INTO public.user_roles (user_id, role)
--   SELECT id, 'superadmin' FROM auth.users WHERE email = 'admin@seudominio.com'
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

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_04_SUPERADMIN_ACESSO_CLIENTE.sql
-- ============================================================================

-- ============================================================================
-- ATUALIZAÇÃO 04 — Superadmin abre o painel de um cliente (com registro)
--
-- Rode no SQL Editor do Supabase depois da ATUALIZAÇÃO 03 (pode rodar mais de uma vez).
--
-- O superadmin inicia uma sessão de acesso a uma clínica; enquanto ela durar
-- (no máximo 8 horas), o app dele mostra e edita os dados dessa clínica.
-- Cada entrada e saída fica em superadmin_access_log.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.superadmin_sessions (
  admin_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.superadmin_access_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  admin_email TEXT,
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_superadmin_access_log_clinic
  ON public.superadmin_access_log(clinic_id, started_at DESC);

ALTER TABLE public.superadmin_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.superadmin_access_log ENABLE ROW LEVEL SECURITY;

-- Sessões só mudam pelas funções abaixo.
REVOKE ALL ON public.superadmin_sessions FROM anon, authenticated;

DROP POLICY IF EXISTS "Superadmins view access log" ON public.superadmin_access_log;
CREATE POLICY "Superadmins view access log"
ON public.superadmin_access_log FOR SELECT
USING (public.is_superadmin(auth.uid()));

DROP POLICY IF EXISTS "Owner views accesses to own clinic" ON public.superadmin_access_log;
CREATE POLICY "Owner views accesses to own clinic"
ON public.superadmin_access_log FOR SELECT
USING (EXISTS (SELECT 1 FROM public.clinics c WHERE c.id = clinic_id AND c.owner_id = auth.uid()));

REVOKE ALL ON public.superadmin_access_log FROM anon;
GRANT SELECT ON public.superadmin_access_log TO authenticated;

-- Clínica que o superadmin logado está acessando agora (NULL se nenhuma).
CREATE OR REPLACE FUNCTION public.admin_viewing_clinic()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT s.clinic_id
  FROM public.superadmin_sessions s
  WHERE s.admin_id = auth.uid()
    AND s.started_at > now() - INTERVAL '8 hours'
    AND public.is_superadmin(auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.user_belongs_to_clinic(_clinic_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT (
    EXISTS (SELECT 1 FROM public.clinics WHERE id = _clinic_id AND owner_id = auth.uid())
    AND (public.clinic_has_access(_clinic_id) OR public.is_superadmin(auth.uid()))
  ) OR COALESCE(_clinic_id = public.admin_viewing_clinic(), false);
$$;

DROP POLICY IF EXISTS "Superadmin views accessed clinic" ON public.clinics;
CREATE POLICY "Superadmin views accessed clinic"
ON public.clinics FOR SELECT
USING (id = public.admin_viewing_clinic());

DROP POLICY IF EXISTS "Superadmin updates accessed clinic" ON public.clinics;
CREATE POLICY "Superadmin updates accessed clinic"
ON public.clinics FOR UPDATE
USING (id = public.admin_viewing_clinic())
WITH CHECK (id = public.admin_viewing_clinic());

-- O app inteiro pergunta "qual é a minha clínica" por aqui.
CREATE OR REPLACE FUNCTION public.ensure_my_clinic()
RETURNS public.clinics
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_viewing UUID;
  v_clinic public.clinics;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  v_viewing := public.admin_viewing_clinic();
  IF v_viewing IS NOT NULL THEN
    SELECT * INTO v_clinic FROM public.clinics WHERE id = v_viewing;
    RETURN v_clinic;
  END IF;

  PERFORM public.provision_user_account(v_uid);

  SELECT * INTO v_clinic FROM public.clinics WHERE owner_id = v_uid;
  RETURN v_clinic;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_view_clinic(p_clinic_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_name TEXT;
BEGIN
  PERFORM public.assert_superadmin();

  SELECT name INTO v_name FROM public.clinics WHERE id = p_clinic_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Clínica não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.superadmin_access_log
  SET ended_at = now()
  WHERE admin_id = v_uid AND ended_at IS NULL;

  INSERT INTO public.superadmin_sessions (admin_id, clinic_id, started_at)
  VALUES (v_uid, p_clinic_id, now())
  ON CONFLICT (admin_id) DO UPDATE SET clinic_id = EXCLUDED.clinic_id, started_at = EXCLUDED.started_at;

  INSERT INTO public.superadmin_access_log (admin_id, admin_email, clinic_id)
  SELECT v_uid, u.email, p_clinic_id FROM auth.users u WHERE u.id = v_uid;

  RETURN jsonb_build_object('clinic_id', p_clinic_id, 'clinic_name', v_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_stop_view()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.assert_superadmin();
  DELETE FROM public.superadmin_sessions WHERE admin_id = auth.uid();
  UPDATE public.superadmin_access_log
  SET ended_at = now()
  WHERE admin_id = auth.uid() AND ended_at IS NULL;
END;
$$;

-- Situação do usuário logado; para o superadmin, inclui a clínica que ele está acessando.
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
  v_viewing UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_settings FROM public.platform_settings LIMIT 1;

  IF public.is_superadmin(v_uid) THEN
    v_viewing := public.admin_viewing_clinic();
    RETURN jsonb_build_object(
      'has_access', true,
      'reason', 'superadmin',
      'viewing_clinic_id', v_viewing,
      'viewing_clinic_name', (SELECT name FROM public.clinics WHERE id = v_viewing)
    );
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

REVOKE ALL ON FUNCTION public.admin_viewing_clinic() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_view_clinic(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_stop_view() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_viewing_clinic() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_view_clinic(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_stop_view() TO authenticated;

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_05_KANBAN_FORMULARIOS.sql
-- ============================================================================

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
-- 6. Lead novo no Kanban → o WhatsApp é enviado (mesmo fluxo, evento new_lead).
-- 7. Link de recebimento de leads (Meta Lead Ads via Zapier/Make/n8n/Pluga).
--
-- Requer as atualizações 02 (WhatsApp) e 03 (superadmin) já executadas.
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
  WHERE lower(h.slug) = public.normalize_smart_hub_slug(p_hub_slug)
    AND h.deleted_at IS NULL;
  IF v_hub.id IS NULL THEN
    RETURN NULL;
  END IF;

  v_is_owner := public.user_belongs_to_clinic(v_hub.clinic_id);
  IF NOT v_is_owner AND v_hub.status <> 'published' THEN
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
  WHERE lower(h.slug) = public.normalize_smart_hub_slug(p_payload->>'hub_slug')
    AND h.deleted_at IS NULL
    AND h.status = 'published';
  IF v_hub.id IS NULL THEN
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
-- 6. Lead novo → WhatsApp (evento new_lead no mesmo webhook)
-- ---------------------------------------------------------------------------

ALTER TABLE public.clinic_whatsapp_settings
  ADD COLUMN IF NOT EXISTS new_lead_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.whatsapp_notifications
  DROP CONSTRAINT IF EXISTS whatsapp_notifications_kind_check;
ALTER TABLE public.whatsapp_notifications
  ADD CONSTRAINT whatsapp_notifications_kind_check
  CHECK (kind IN ('booking', 'day_before', 'same_day', 'test', 'new_lead'));

-- Todas as mensagens usam o mesmo fluxo do WhatsApp; o lead novo reaproveita o link.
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
    RETURN jsonb_build_object('ok', false, 'mensagem', 'Salve o link do webhook antes de testar.');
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
    'mensagem', CASE WHEN v_id IS NULL THEN 'Não foi possível enviar o teste.' ELSE 'Teste enviado para o WhatsApp.' END);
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

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_06_SALAS.sql
-- ============================================================================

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

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_07_RESERVA_SALA.sql
-- ============================================================================

-- ============================================================================
-- ATUALIZACAO 07 — Reserva pública de sala
--
-- O visitante escolhe a sala e um ou mais horários (15:00, 16:00 e 17:00
-- viram um bloco até 18:00). O nome informado vira o profissional do
-- agendamento, então não precisa existir um profissional cadastrado antes.
--
-- Cole no SQL Editor do Supabase e clique em Run.
-- Rode também ATUALIZACAO_06_SALAS.sql se as tabelas de sala ainda não existirem.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.clinic_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.clinic_rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  unit_id UUID NOT NULL REFERENCES public.clinic_units(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS room_id UUID REFERENCES public.clinic_rooms(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.smart_hub_room_availability(
  p_slug TEXT,
  p_room_id UUID,
  p_from_date DATE,
  p_to_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
BEGIN
  v_hub := public.smart_hub_booking_target(p_slug, false);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false)
     OR COALESCE(v_hub.visual_config->>'booking_pick', '') <> 'room' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;
  IF p_from_date IS NULL OR p_to_date IS NULL OR p_to_date < p_from_date OR p_to_date - p_from_date > 31 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_date_range');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.clinic_rooms r
    WHERE r.id = p_room_id AND r.clinic_id = v_hub.clinic_id AND r.is_active
  ) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'room_not_found');
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'slots', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'date', s.slot_date,
          'start_time', to_char(s.slot_start, 'HH24:MI'),
          'end_time', to_char(s.slot_end, 'HH24:MI')
        )
        ORDER BY s.slot_date, s.slot_start
      )
      FROM public.smart_hub_available_slots(v_hub.clinic_id, NULL, p_from_date, p_to_date, 60) s
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.appointments a
        WHERE a.room_id = p_room_id
          AND a.date = s.slot_date
          AND a.status NOT IN ('cancelled', 'no_show')
          AND a.start_time < s.slot_end
          AND s.slot_start < a.end_time
      )
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.smart_hub_room_reserve(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hub public.smart_hubs;
  v_key TEXT := NULLIF(trim(p_payload->>'idempotency_key'), '');
  v_name TEXT := NULLIF(trim(p_payload->'patient'->>'name'), '');
  v_phone_key TEXT := public.smart_hub_phone_key(p_payload->'patient'->>'phone');
  v_email TEXT := NULLIF(trim(p_payload->'patient'->>'email'), '');
  v_cpf TEXT := NULLIF(regexp_replace(COALESCE(p_payload->'patient'->>'cpf', ''), '\D', '', 'g'), '');
  v_cpf_fmt TEXT;
  v_birth DATE;
  v_insurance TEXT := left(NULLIF(trim(p_payload->'patient'->>'insurance'), ''), 120);
  v_notes TEXT := NULLIF(trim(p_payload->>'notes'), '');
  v_profession TEXT := NULLIF(lower(trim(p_payload->>'profession')), '');
  v_crn TEXT := left(NULLIF(trim(p_payload->>'crn'), ''), 40);
  v_cref TEXT := left(NULLIF(trim(p_payload->>'cref'), ''), 40);
  v_specialty TEXT := '';
  v_council TEXT;
  v_registration TEXT;
  v_procedure_id UUID;
  v_room_id UUID;
  v_date DATE;
  v_times TIME[];
  v_proc public.procedures;
  v_room public.clinic_rooms;
  v_prof_id UUID;
  v_patient_id UUID;
  v_patient_name TEXT;
  v_patient_phone TEXT;
  v_existing public.appointments;
  v_i INT;
  v_block_start TIME;
  v_prev TIME;
  v_block_end TIME;
  v_first_id UUID;
  v_row_id UUID;
  v_block_n INT := 0;
  v_price NUMERIC(12, 2);
  v_minutes INT;
  v_starts TIME[] := '{}';
  v_ends TIME[] := '{}';
BEGIN
  IF v_profession = 'nutricao' THEN
    v_cref := NULL;
    v_specialty := 'Nutrição';
  ELSIF v_profession = 'personal' THEN
    v_crn := NULL;
    v_specialty := 'Personal';
  ELSE
    v_profession := NULL;
  END IF;

  v_council := CASE
    WHEN v_profession = 'nutricao' THEN 'CRN'
    WHEN v_profession = 'personal' THEN 'CREF'
    WHEN v_crn IS NOT NULL AND v_cref IS NOT NULL THEN 'CRN/CREF'
    WHEN v_crn IS NOT NULL THEN 'CRN'
    WHEN v_cref IS NOT NULL THEN 'CREF'
    ELSE NULL
  END;
  v_registration := NULLIF(concat_ws(' / ',
    CASE WHEN v_crn IS NOT NULL THEN 'CRN ' || v_crn END,
    CASE WHEN v_cref IS NOT NULL THEN 'CREF ' || v_cref END
  ), '');

  v_hub := public.smart_hub_booking_target(p_payload->>'slug', true);
  IF v_hub.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'code', 'hub_not_found');
  END IF;
  IF NOT COALESCE(v_hub.public_booking_enabled, false)
     OR COALESCE(v_hub.visual_config->>'booking_pick', '') <> 'room' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'booking_disabled');
  END IF;
  IF p_payload->'privacy_accepted' IS DISTINCT FROM 'true'::jsonb THEN
    RETURN jsonb_build_object('ok', false, 'code', 'privacy_required');
  END IF;
  IF v_key IS NULL OR length(v_key) > 80
     OR v_name IS NULL OR length(v_name) > 120
     OR length(v_phone_key) NOT BETWEEN 10 AND 11
     OR (v_email IS NOT NULL AND (length(v_email) > 254 OR v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
     OR (v_cpf IS NOT NULL AND length(v_cpf) <> 11)
     OR length(COALESCE(v_notes, '')) > 1000
     OR jsonb_typeof(p_payload->'start_times') IS DISTINCT FROM 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END IF;

  BEGIN
    v_procedure_id := (p_payload->>'procedure_id')::UUID;
    v_room_id := (p_payload->>'room_id')::UUID;
    v_date := (p_payload->>'date')::DATE;
    v_birth := NULLIF(p_payload->'patient'->>'birth_date', '')::DATE;
    SELECT array_agg(DISTINCT t.hora ORDER BY t.hora)
    INTO v_times
    FROM (
      SELECT (e.value)::TIME AS hora
      FROM jsonb_array_elements_text(p_payload->'start_times') AS e(value)
    ) t;
  EXCEPTION WHEN others THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END;

  IF v_procedure_id IS NULL OR v_room_id IS NULL OR v_date IS NULL
     OR v_times IS NULL OR array_length(v_times, 1) IS NULL
     OR array_length(v_times, 1) < 1 OR array_length(v_times, 1) > 16
     OR (v_birth IS NOT NULL AND (v_birth > CURRENT_DATE OR v_birth < DATE '1900-01-01')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid_payload');
  END IF;
  IF v_cpf IS NOT NULL THEN
    v_cpf_fmt := substr(v_cpf, 1, 3) || '.' || substr(v_cpf, 4, 3) || '.' || substr(v_cpf, 7, 3) || '-' || substr(v_cpf, 10, 2);
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(v_hub.clinic_id::TEXT || ':room:' || v_room_id::TEXT, 0));

  SELECT * INTO v_existing
  FROM public.appointments
  WHERE clinic_id = v_hub.clinic_id AND booking_idempotency_key = v_key;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'success', true,
      'appointment_id', v_existing.id,
      'status', v_existing.status,
      'patient_id', v_existing.patient_id,
      'duplicate_patient', true
    );
  END IF;

  SELECT * INTO v_proc
  FROM public.procedures
  WHERE id = v_procedure_id AND clinic_id = v_hub.clinic_id AND is_active
    AND duration_minutes BETWEEN 5 AND 720;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'procedure_not_found');
  END IF;

  SELECT * INTO v_room
  FROM public.clinic_rooms
  WHERE id = v_room_id AND clinic_id = v_hub.clinic_id AND is_active;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'room_not_found');
  END IF;

  FOR v_i IN 1..array_length(v_times, 1) LOOP
    IF EXTRACT(MINUTE FROM v_times[v_i]) <> 0 OR EXTRACT(SECOND FROM v_times[v_i]) <> 0 THEN
      RETURN jsonb_build_object('ok', false, 'code', 'outside_work_schedule');
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM public.smart_hub_available_slots(v_hub.clinic_id, NULL, v_date, v_date, 60) s
      WHERE s.slot_start = v_times[v_i]
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'outside_work_schedule');
    END IF;
  END LOOP;

  v_block_start := v_times[1];
  v_prev := v_times[1];
  FOR v_i IN 1..array_length(v_times, 1) LOOP
    IF v_i < array_length(v_times, 1) AND v_times[v_i + 1] = v_prev + interval '1 hour' THEN
      v_prev := v_times[v_i + 1];
      CONTINUE;
    END IF;
    v_block_end := v_prev + interval '1 hour';
    v_starts := v_starts || v_block_start;
    v_ends := v_ends || v_block_end;
    IF v_i < array_length(v_times, 1) THEN
      v_block_start := v_times[v_i + 1];
      v_prev := v_times[v_i + 1];
    END IF;
  END LOOP;

  FOR v_i IN 1..array_length(v_starts, 1) LOOP
    IF EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.room_id = v_room.id
        AND a.date = v_date
        AND a.status NOT IN ('cancelled', 'no_show')
        AND a.start_time < v_ends[v_i]
        AND v_starts[v_i] < a.end_time
    ) THEN
      RETURN jsonb_build_object('ok', false, 'code', 'room_taken');
    END IF;
  END LOOP;

  SELECT p.id INTO v_prof_id
  FROM public.professionals p
  WHERE p.clinic_id = v_hub.clinic_id
    AND p.is_active
    AND lower(p.name) = lower(v_name)
  ORDER BY p.created_at
  LIMIT 1;
  IF v_prof_id IS NOT NULL THEN
    FOR v_i IN 1..array_length(v_starts, 1) LOOP
      IF EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.professional_id = v_prof_id
          AND a.date = v_date
          AND a.status NOT IN ('cancelled', 'no_show')
          AND a.start_time < v_ends[v_i]
          AND v_starts[v_i] < a.end_time
      ) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'room_taken');
      END IF;
    END LOOP;
  ELSE
    INSERT INTO public.professionals (clinic_id, name, specialty, council, registration, phone, is_active)
    VALUES (
      v_hub.clinic_id, v_name, v_specialty, v_council, v_registration,
      public.smart_hub_format_phone(v_phone_key), true
    )
    RETURNING id INTO v_prof_id;
  END IF;
  IF v_specialty <> '' OR v_council IS NOT NULL THEN
    UPDATE public.professionals
    SET specialty = CASE WHEN v_specialty <> '' THEN v_specialty ELSE specialty END,
        council = COALESCE(v_council, council),
        registration = CASE WHEN v_specialty <> '' THEN v_registration ELSE COALESCE(v_registration, registration) END,
        phone = public.smart_hub_format_phone(v_phone_key)
    WHERE id = v_prof_id;
  END IF;

  IF v_cpf IS NOT NULL THEN
    SELECT p.id, p.name, p.phone INTO v_patient_id, v_patient_name, v_patient_phone
    FROM public.patients p
    WHERE p.clinic_id = v_hub.clinic_id
      AND regexp_replace(COALESCE(p.cpf, ''), '\D', '', 'g') = v_cpf
    ORDER BY (p.status = 'active') DESC, p.created_at
    LIMIT 1;
  END IF;
  IF v_patient_id IS NULL THEN
    SELECT p.id, p.name, p.phone INTO v_patient_id, v_patient_name, v_patient_phone
    FROM public.patients p
    WHERE p.clinic_id = v_hub.clinic_id
      AND public.smart_hub_phone_key(p.phone) = v_phone_key
    ORDER BY (p.status = 'active') DESC, p.created_at
    LIMIT 1;
  END IF;
  IF v_patient_id IS NOT NULL THEN
    UPDATE public.patients SET
      cpf = COALESCE(NULLIF(cpf, ''), v_cpf_fmt),
      birth_date = COALESCE(birth_date, v_birth),
      email = COALESCE(NULLIF(email, ''), v_email),
      insurance = COALESCE(NULLIF(insurance, ''), v_insurance),
      phone = CASE WHEN COALESCE(phone, '') = '' THEN public.smart_hub_format_phone(v_phone_key) ELSE phone END
    WHERE id = v_patient_id
    RETURNING phone INTO v_patient_phone;
  ELSE
    INSERT INTO public.patients (clinic_id, name, phone, email, cpf, birth_date, insurance)
    VALUES (
      v_hub.clinic_id, v_name, public.smart_hub_format_phone(v_phone_key), v_email,
      v_cpf_fmt, v_birth, v_insurance
    )
    RETURNING id, name, phone INTO v_patient_id, v_patient_name, v_patient_phone;
  END IF;

  FOR v_i IN 1..array_length(v_starts, 1) LOOP
    v_minutes := EXTRACT(EPOCH FROM (v_ends[v_i] - v_starts[v_i]))::INT / 60;
    v_price := round((v_proc.default_price * v_minutes / GREATEST(v_proc.duration_minutes, 1))::numeric, 2);
    v_block_n := v_block_n + 1;

    INSERT INTO public.appointments (
      clinic_id, date, start_time, end_time, patient_name, patient_phone, patient_id,
      professional_id, room_id, procedure_name, procedure_id, procedure_price, status, payment_status,
      notes, booking_idempotency_key
    ) VALUES (
      v_hub.clinic_id, v_date, v_starts[v_i], v_ends[v_i], v_patient_name, v_patient_phone, v_patient_id,
      v_prof_id, v_room.id, v_proc.name, v_proc.id, v_price, 'confirmed', 'pending',
      concat_ws(E'\n', v_notes, v_registration, 'Reserva de sala Smart Hub (' || v_hub.slug || ') · ' || v_room.name),
      CASE WHEN v_block_n = 1 THEN v_key ELSE v_key || '-' || v_block_n::TEXT END
    )
    RETURNING id INTO v_row_id;
    IF v_first_id IS NULL THEN
      v_first_id := v_row_id;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'success', true,
    'appointment_id', v_first_id,
    'patient_id', v_patient_id,
    'status', 'confirmed'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.smart_hub_room_availability(TEXT, UUID, DATE, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.smart_hub_room_reserve(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_hub_room_availability(TEXT, UUID, DATE, DATE) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.smart_hub_room_reserve(JSONB) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_08_PAGAMENTO_RESERVA.sql
-- ============================================================================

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

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_09_COR_UNIDADE.sql
-- ============================================================================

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

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_10_POLITICA_SALAS.sql
-- ============================================================================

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

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_11_SYNC_SALAS_HUB.sql
-- ============================================================================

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

-- ============================================================================
-- Origem: supabase/ATUALIZACAO_12_CPF_LEAD.sql
-- ============================================================================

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
