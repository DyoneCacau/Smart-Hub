/**
 * Recebe os eventos de cobrança do Asaas e atualiza a assinatura da clínica.
 *
 * Deploy pelo Dashboard: Edge Functions › Deploy a new function › Via Editor,
 * nome `asaas-webhook`, cole este arquivo e desligue "Verify JWT".
 *
 * Secret: ASAAS_WEBHOOK_TOKEN — o mesmo "Token de autenticação" cadastrado no
 * webhook do Asaas (Integrações › Webhooks), enviado no header asaas-access-token.
 */
import { createClient } from 'npm:@supabase/supabase-js@2'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405)

  const expected = Deno.env.get('ASAAS_WEBHOOK_TOKEN')
  if (!expected || req.headers.get('asaas-access-token') !== expected) {
    return json({ error: 'Token inválido.' }, 401)
  }

  const body = await req.json().catch(() => null)
  const event = typeof body?.event === 'string' ? body.event : ''
  const payment = body?.payment
  if (!event.startsWith('PAYMENT_') || !payment?.id) {
    return json({ received: true, ignored: true })
  }

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await db.rpc('asaas_apply_payment', { p_event: event, p_payment: payment })
  if (error) {
    console.error('[asaas-webhook]', event, payment.id, error.message)
    return json({ error: 'Falha ao registrar o evento.' }, 500)
  }

  return json({ received: true, result: data })
})
