/**
 * Link de recebimento de leads do Kanban (Meta Lead Ads via Zapier, Make, n8n, Pluga…).
 *
 * Deploy pelo Dashboard: Edge Functions › Deploy a new function › Via Editor,
 * nome `leads-webhook`, cole este arquivo e desligue "Verify JWT".
 *
 * Cada clínica tem o próprio link: .../functions/v1/leads-webhook?token=XXXX
 * Aceita JSON ou formulário (x-www-form-urlencoded) com nome, telefone, email e
 * quaisquer outras perguntas; também entende o formato field_data da Meta.
 */
import { createClient } from 'npm:@supabase/supabase-js@2'

const ERRORS: Record<string, [number, string]> = {
  invalid_token: [401, 'Link inválido ou trocado. Copie o link novo no Kanban do SmartHub.'],
  clinic_unavailable: [403, 'Clínica sem acesso ativo ao SmartHub.'],
  invalid_payload: [400, 'Envie os dados do lead em JSON.'],
  invalid_phone: [422, 'Telefone com DDD é obrigatório.'],
  rate_limited: [429, 'Muitos leads em pouco tempo. Tente de novo em alguns minutos.'],
}

function corsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': req.headers.get('Access-Control-Request-Headers') ?? 'content-type',
  }
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  })
}

async function readPayload(req: Request): Promise<unknown> {
  const type = req.headers.get('content-type') ?? ''
  if (type.includes('application/x-www-form-urlencoded') || type.includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null)
    if (!form) return null
    const out: Record<string, string> = {}
    form.forEach((value, key) => {
      if (typeof value === 'string') out[key] = value
    })
    return out
  }
  const body = await req.json().catch(() => null)
  // Zapier/Make às vezes mandam uma lista com um lead só.
  return Array.isArray(body) ? body[0] ?? null : body
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) })
  if (req.method !== 'POST') return json(req, { ok: false, error: 'Use POST.' }, 405)

  const token = new URL(req.url).searchParams.get('token')?.trim()
  if (!token) return json(req, { ok: false, error: ERRORS.invalid_token[1] }, 401)

  const payload = await readPayload(req)
  if (!payload || typeof payload !== 'object') {
    return json(req, { ok: false, error: ERRORS.invalid_payload[1] }, 400)
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await db.rpc('crm_ingest_lead', { p_token: token, p_payload: payload })
  if (error) {
    console.error('[leads-webhook]', error.message)
    return json(req, { ok: false, error: 'Falha ao registrar o lead.' }, 500)
  }

  if (!data?.ok) {
    const [status, message] = ERRORS[data?.code] ?? [400, 'Lead recusado.']
    return json(req, { ok: false, code: data?.code, error: message }, status)
  }
  return json(req, { ok: true, result: data.result, lead_id: data.lead_id })
})
