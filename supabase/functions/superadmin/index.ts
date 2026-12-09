/**
 * Ações do painel de superadmin que precisam de chaves secretas.
 *
 * Deploy pelo Dashboard: Edge Functions › Deploy a new function › Via Editor,
 * nome `superadmin`, cole este arquivo e desligue "Verify JWT" (a função valida
 * o usuário e o papel de superadmin por conta própria).
 *
 * Secrets (Edge Functions › Secrets):
 *   ASAAS_API_KEY  chave da API do Asaas (opcional; sem ela só o convite funciona)
 *   ASAAS_ENV      sandbox | production (padrão: sandbox)
 *   APP_URL        endereço do app, ex.: https://app.seudominio.com (opcional)
 *
 * Ações: config | invite_client | access_link | asaas_create_subscription |
 *        asaas_cancel_subscription | asaas_sync
 */
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

type Json = Record<string, unknown>

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-region, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function preflight(req: Request): Response {
  const requested = req.headers.get('Access-Control-Request-Headers')
  return new Response('ok', {
    headers: { ...corsHeaders, ...(requested ? { 'Access-Control-Allow-Headers': requested } : {}) },
  })
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

function serviceClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new HttpError(500, 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes.')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

async function requireSuperadmin(req: Request, db: SupabaseClient): Promise<string> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) throw new HttpError(401, 'Faça login novamente.')
  const { data, error } = await db.auth.getUser(token)
  if (error || !data.user) throw new HttpError(401, 'Sessão inválida. Faça login novamente.')
  const { data: role } = await db
    .from('user_roles')
    .select('role')
    .eq('user_id', data.user.id)
    .eq('role', 'superadmin')
    .maybeSingle()
  if (!role) throw new HttpError(403, 'Acesso restrito ao superadmin.')
  return data.user.id
}

function str(body: Json, key: string): string {
  const v = body[key]
  return typeof v === 'string' ? v.trim() : ''
}

const PUBLIC_APP_FALLBACK = 'https://smart-hub-sable.vercel.app';

function isLocalUrl(url: string): boolean {
  return /localhost|127\.0\.0\.1/i.test(url);
}

function appUrl(req: Request): string {
  const fromEnv = (Deno.env.get('APP_URL') ?? '').trim().replace(/\/+$/, '');
  if (fromEnv && !isLocalUrl(fromEnv)) return fromEnv;
  const origin = (req.headers.get('origin') ?? '').replace(/\/+$/, '');
  if (origin && !isLocalUrl(origin)) return origin;
  return PUBLIC_APP_FALLBACK;
}

/** Link abre o app publicado. O token só é usado quando a pessoa abre a página, não no clique do provedor de e-mail. */
function appEntryLink(
  redirectTo: string,
  properties: { hashed_token?: string; verification_type?: string; action_link?: string } | null | undefined,
): string | null {
  const token = properties?.hashed_token;
  const type = properties?.verification_type;
  if (!token || !type) return properties?.action_link ?? null;
  const url = new URL(redirectTo);
  url.searchParams.set('token_hash', token);
  url.searchParams.set('type', type);
  return url.toString();
}

// ---------------------------------------------------------------------------
// Asaas
// ---------------------------------------------------------------------------
const ASAAS_ENV = (Deno.env.get('ASAAS_ENV') ?? 'sandbox').toLowerCase()
const ASAAS_BASE = ASAAS_ENV === 'production' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3'

async function asaas<T = Json>(path: string, init: RequestInit = {}): Promise<T> {
  const key = Deno.env.get('ASAAS_API_KEY')
  if (!key) throw new HttpError(400, 'Asaas não configurado: cadastre o secret ASAAS_API_KEY.')
  const res = await fetch(`${ASAAS_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'SmartHub',
      access_token: key,
      ...(init.headers ?? {}),
    },
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg = (body as { errors?: { description?: string }[] })?.errors?.[0]?.description
    throw new HttpError(502, msg ? `Asaas: ${msg}` : `Asaas respondeu ${res.status}.`)
  }
  return body as T
}

type AsaasPayment = Json & { id: string; invoiceUrl?: string; status?: string }

async function syncPayments(db: SupabaseClient, query: string): Promise<AsaasPayment[]> {
  const list = await asaas<{ data?: AsaasPayment[] }>(`/payments?${query}&limit=50`)
  const payments = list.data ?? []
  for (const p of payments) {
    const { error } = await db.rpc('asaas_apply_payment', { p_event: 'PAYMENT_UPDATED', p_payment: p })
    if (error) throw new HttpError(500, error.message)
  }
  return payments
}

async function loadClient(db: SupabaseClient, clinicId: string) {
  if (!clinicId) throw new HttpError(400, 'clinic_id obrigatório.')
  const { data: clinic } = await db.from('clinics').select('id, name, owner_id').eq('id', clinicId).maybeSingle()
  if (!clinic) throw new HttpError(404, 'Clínica não encontrada.')
  const { data: sub } = await db.from('clinic_subscriptions').select('*').eq('clinic_id', clinicId).maybeSingle()
  const { data: profile } = await db.from('profiles').select('name, phone').eq('user_id', clinic.owner_id).maybeSingle()
  const { data: owner } = await db.auth.admin.getUserById(clinic.owner_id)
  return { clinic, sub, profile, email: owner?.user?.email ?? '' }
}

// ---------------------------------------------------------------------------
// Ações
// ---------------------------------------------------------------------------
async function userIdByEmail(db: SupabaseClient, email: string): Promise<string | null> {
  const { data: profile } = await db.from('profiles').select('user_id').ilike('email', email).maybeSingle()
  if (profile?.user_id) return String(profile.user_id)
  for (let page = 1; page <= 10; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
    if (error || !data.users.length) return null
    const found = data.users.find((user) => user.email?.toLowerCase() === email)
    if (found) return found.id
    if (data.users.length < 200) return null
  }
  return null
}

async function applyInviteTerms(
  db: SupabaseClient,
  clinicId: string,
  userId: string,
  phone: string,
  trialDays: number,
  monthlyPrice: number,
  body: Json,
) {
  const patch: Json = {}
  if (Number.isFinite(trialDays) && trialDays > 0) {
    const due = new Date()
    due.setDate(due.getDate() + Math.round(trialDays))
    patch.trial_ends_at = due.toISOString().slice(0, 10)
  }
  if (Number.isFinite(monthlyPrice) && monthlyPrice >= 0 && body.monthly_price !== '' && body.monthly_price != null) {
    patch.monthly_price = monthlyPrice
  }
  if (Object.keys(patch).length) {
    await db.from('clinic_subscriptions').update(patch).eq('clinic_id', clinicId)
  }
  if (phone) await db.from('profiles').update({ phone }).eq('user_id', userId)
}

async function inviteClient(req: Request, db: SupabaseClient, body: Json) {
  const email = str(body, 'email').toLowerCase()
  const name = str(body, 'name')
  const clinicName = str(body, 'clinic_name')
  const phone = str(body, 'phone')
  const segment = str(body, 'segment')
  const segments = new Set([
    'multidisciplinar',
    'clinica_medica',
    'odontologia',
    'laboratorio',
    'imagem',
    'psicologia',
    'fisioterapia',
    'nutricao',
    'fonoaudiologia',
    'estetica',
    'academia',
    'condominio',
  ])
  const trialDays = Number(body.trial_days)
  const monthlyPrice = Number(body.monthly_price)
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'E-mail inválido.')
  if (!name) throw new HttpError(400, 'Informe o nome do responsável.')

  const redirectTo = appUrl(req) ? `${appUrl(req)}/definir-senha` : undefined
  const chosenSegment = segments.has(segment) ? segment : 'multidisciplinar'
  const { data, error } = await db.auth.admin.generateLink({
    type: 'invite',
    email,
    options: { data: { name }, redirectTo },
  })

  let userId = data?.user?.id ?? null
  let actionLink = redirectTo ? appEntryLink(redirectTo, data?.properties) : data?.properties?.action_link ?? null

  if (error || !userId) {
    const already = /already|registered|exists/i.test(error?.message ?? '')
    if (!already) throw new HttpError(400, error?.message ?? 'Falha ao convidar.')
    userId = await userIdByEmail(db, email)
    if (!userId) throw new HttpError(409, 'Este e-mail já tem uma conta, mas não foi possível localizá-la.')
    const { data: sameSegment } = await db
      .from('clinics')
      .select('id')
      .eq('owner_id', userId)
      .eq('segment', chosenSegment)
      .limit(1)
    if (sameSegment?.length) {
      throw new HttpError(409, 'Este e-mail já tem uma conta neste segmento. Escolha outro segmento.')
    }
    const { data: created, error: insertError } = await db
      .from('clinics')
      .insert({ owner_id: userId, name: clinicName || '', segment: chosenSegment })
      .select('id')
      .single()
    if (insertError || !created) {
      const message = insertError?.message ?? 'Não foi possível criar a outra conta.'
      throw new HttpError(
        500,
        /owner_id|unique|duplicate/i.test(message)
          ? 'Rode a atualização 21 no SQL Editor para permitir mais de uma conta no mesmo e-mail.'
          : message,
      )
    }
    const recovery = await db.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo } })
    actionLink = redirectTo ? appEntryLink(redirectTo, recovery.data?.properties) : recovery.data?.properties?.action_link ?? null
    await applyInviteTerms(db, created.id, userId, phone, trialDays, monthlyPrice, body)
    return {
      ok: true,
      clinic_id: created.id,
      user_id: userId,
      action_link: actionLink,
      existing_account: true,
    }
  }

  const { data: clinic } = await db.from('clinics').select('id').eq('owner_id', userId).order('created_at').limit(1).maybeSingle()
  if (!clinic) throw new HttpError(500, 'Conta criada, mas a clínica não foi provisionada. Rode a ATUALIZAÇÃO 03.')

  const clinicPatch: Json = {}
  if (clinicName) clinicPatch.name = clinicName
  if (segments.has(segment)) clinicPatch.segment = segment
  if (Object.keys(clinicPatch).length) {
    await db.from('clinics').update(clinicPatch).eq('id', clinic.id)
  }
  await applyInviteTerms(db, clinic.id, userId, phone, trialDays, monthlyPrice, body)

  return { ok: true, clinic_id: clinic.id, user_id: userId, action_link: actionLink, existing_account: false }
}

async function accessLink(req: Request, db: SupabaseClient, body: Json) {
  const { email } = await loadClient(db, str(body, 'clinic_id'))
  if (!email) throw new HttpError(404, 'O cliente não tem e-mail cadastrado.')
  const redirectTo = appUrl(req) ? `${appUrl(req)}/definir-senha` : undefined
  const { data, error } = await db.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo } })
  if (error) throw new HttpError(400, error.message)
  return {
    ok: true,
    email,
    action_link: redirectTo ? appEntryLink(redirectTo, data.properties) : data.properties?.action_link ?? null,
  }
}

async function asaasCreateSubscription(db: SupabaseClient, body: Json) {
  const clinicId = str(body, 'clinic_id')
  const { clinic, sub, profile, email } = await loadClient(db, clinicId)
  if (sub?.asaas_subscription_id) throw new HttpError(409, 'Este cliente já tem assinatura no Asaas.')

  const value = Number(body.value)
  const nextDueDate = str(body, 'next_due_date')
  const billingType = str(body, 'billing_type') || 'UNDEFINED'
  const cpfCnpj = (str(body, 'cpf_cnpj') || sub?.cpf_cnpj || '').replace(/\D/g, '')
  if (!(value > 0)) throw new HttpError(400, 'Informe o valor da mensalidade.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDueDate)) throw new HttpError(400, 'Informe o primeiro vencimento.')
  if (![11, 14].includes(cpfCnpj.length)) throw new HttpError(400, 'Informe um CPF ou CNPJ válido.')
  if (!['UNDEFINED', 'PIX', 'BOLETO', 'CREDIT_CARD'].includes(billingType)) {
    throw new HttpError(400, 'Forma de pagamento inválida.')
  }

  let customerId: string | null = sub?.asaas_customer_id ?? null
  if (!customerId) {
    const found = await asaas<{ data?: { id: string }[] }>(`/customers?externalReference=${encodeURIComponent(clinicId)}`)
    customerId = found.data?.[0]?.id ?? null
  }
  const phoneDigits = String(profile?.phone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '')
  const customerBody = {
    name: clinic.name || profile?.name || email,
    email: email || undefined,
    cpfCnpj,
    mobilePhone: phoneDigits || undefined,
    externalReference: clinicId,
  }
  if (customerId) {
    await asaas(`/customers/${customerId}`, { method: 'POST', body: JSON.stringify(customerBody) })
  } else {
    const created = await asaas<{ id: string }>('/customers', { method: 'POST', body: JSON.stringify(customerBody) })
    customerId = created.id
  }

  const subscription = await asaas<{ id: string }>('/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      customer: customerId,
      billingType,
      value,
      nextDueDate,
      cycle: 'MONTHLY',
      description: 'SmartHub — assinatura mensal',
      externalReference: clinicId,
    }),
  })

  const update: Json = {
    billing_method: 'asaas',
    asaas_customer_id: customerId,
    asaas_subscription_id: subscription.id,
    monthly_price: value,
    cpf_cnpj: cpfCnpj,
  }
  if (sub?.status !== 'trial') update.next_due_date = nextDueDate
  const { error } = await db.from('clinic_subscriptions').update(update).eq('clinic_id', clinicId)
  if (error) throw new HttpError(500, error.message)

  const payments = await syncPayments(db, `subscription=${subscription.id}`)
  return { ok: true, subscription_id: subscription.id, invoice_url: payments[0]?.invoiceUrl ?? null }
}

async function asaasCancelSubscription(db: SupabaseClient, body: Json) {
  const clinicId = str(body, 'clinic_id')
  const { sub } = await loadClient(db, clinicId)
  if (!sub?.asaas_subscription_id) throw new HttpError(400, 'Este cliente não tem assinatura no Asaas.')

  await asaas(`/subscriptions/${sub.asaas_subscription_id}`, { method: 'DELETE' })
  await db
    .from('clinic_payments')
    .update({ status: 'cancelled' })
    .eq('clinic_id', clinicId)
    .eq('method', 'asaas')
    .eq('status', 'pending')
  const { error } = await db
    .from('clinic_subscriptions')
    .update({ billing_method: 'manual', asaas_subscription_id: null })
    .eq('clinic_id', clinicId)
  if (error) throw new HttpError(500, error.message)
  return { ok: true }
}

async function asaasSync(db: SupabaseClient, body: Json) {
  const { sub } = await loadClient(db, str(body, 'clinic_id'))
  if (!sub?.asaas_subscription_id && !sub?.asaas_customer_id) {
    throw new HttpError(400, 'Este cliente não está vinculado ao Asaas.')
  }
  const query = sub.asaas_subscription_id
    ? `subscription=${sub.asaas_subscription_id}`
    : `customer=${sub.asaas_customer_id}`
  const payments = await syncPayments(db, query)
  return { ok: true, synced: payments.length }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return preflight(req)
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)

  try {
    const db = serviceClient()
    await requireSuperadmin(req, db)
    const body = (await req.json().catch(() => ({}))) as Json
    const action = str(body, 'action')

    switch (action) {
      case 'config':
        return json({
          ok: true,
          asaas_configured: Boolean(Deno.env.get('ASAAS_API_KEY')),
          asaas_env: ASAAS_ENV === 'production' ? 'production' : 'sandbox',
          webhook_configured: Boolean(Deno.env.get('ASAAS_WEBHOOK_TOKEN')),
        })
      case 'invite_client':
        return json(await inviteClient(req, db, body))
      case 'access_link':
        return json(await accessLink(req, db, body))
      case 'asaas_create_subscription':
        return json(await asaasCreateSubscription(db, body))
      case 'asaas_cancel_subscription':
        return json(await asaasCancelSubscription(db, body))
      case 'asaas_sync':
        return json(await asaasSync(db, body))
      default:
        throw new HttpError(400, 'Ação desconhecida.')
    }
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500
    const message = err instanceof Error ? err.message : 'Erro inesperado.'
    if (status >= 500) console.error('[superadmin]', err)
    return json({ error: message }, status)
  }
})
