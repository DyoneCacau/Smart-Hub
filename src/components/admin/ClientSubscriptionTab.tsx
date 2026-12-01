import { useState } from 'react';
import { Ban, CalendarPlus, CreditCard, RefreshCw, ShieldCheck, Unlock, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { DateInput } from '@/components/ui/date-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import type { SubscriptionStatus } from '@/hooks/useAccessStatus';
import {
  invokeSuperadmin,
  type AdminClient,
  type AdminFunctionsConfig,
  type ClientPatch,
} from '@/hooks/useSuperAdmin';
import { addDaysIso, formatDateBR, todayIso } from '@/lib/accessFormat';
import { BILLING_TYPE_LABELS } from './clientStatus';

const STATUS_OPTIONS: { value: SubscriptionStatus; label: string }[] = [
  { value: 'trial', label: 'Em teste' },
  { value: 'active', label: 'Ativa (pagando)' },
  { value: 'overdue', label: 'Em atraso' },
  { value: 'cancelled', label: 'Cancelada' },
];

function Section({ title, icon: Icon, children }: { title: string; icon: typeof ShieldCheck; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Icon className="h-4 w-4 text-muted-foreground" />
        {title}
      </h3>
      {children}
    </section>
  );
}

interface ClientSubscriptionTabProps {
  client: AdminClient;
  functionsConfig: AdminFunctionsConfig | null;
  functionsMissing: boolean;
  onUpdate: (patch: ClientPatch) => Promise<void>;
  onRefresh: () => Promise<unknown>;
}

export function ClientSubscriptionTab({ client, functionsConfig, functionsMissing, onUpdate, onRefresh }: ClientSubscriptionTabProps) {
  const [status, setStatus] = useState<SubscriptionStatus>(client.status ?? 'trial');
  const [trialEnds, setTrialEnds] = useState(client.trial_ends_at ?? '');
  const [price, setPrice] = useState(Number(client.monthly_price ?? 0));
  const [nextDue, setNextDue] = useState(client.next_due_date ?? '');
  const [cpfCnpj, setCpfCnpj] = useState(client.cpf_cnpj ?? '');
  const [blockReason, setBlockReason] = useState(client.blocked_reason ?? '');
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, task: () => Promise<unknown>, success: string) => {
    setBusy(key);
    try {
      await task();
      toast.success(success);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível concluir.');
    } finally {
      setBusy(null);
    }
  };

  const handleSave = () =>
    run(
      'save',
      () =>
        onUpdate({
          status,
          trial_ends_at: trialEnds || null,
          monthly_price: price,
          next_due_date: nextDue || null,
          cpf_cnpj: cpfCnpj || null,
        }),
      'Assinatura atualizada',
    );

  const extendTrial = (days: number) => {
    const base = client.trial_ends_at && client.trial_ends_at > todayIso() ? client.trial_ends_at : todayIso();
    const next = addDaysIso(base, days);
    return run('extend', () => onUpdate({ status: 'trial', trial_ends_at: next }), `Teste prorrogado até ${formatDateBR(next)}`);
  };

  const toggleBlock = () =>
    client.is_active
      ? run('block', () => onUpdate({ is_active: false, blocked_reason: blockReason || null }), 'Acesso bloqueado')
      : run('block', () => onUpdate({ is_active: true }), 'Acesso liberado');

  return (
    <div className="space-y-4">
      <Section title="Assinatura" icon={ShieldCheck}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label>Situação</Label>
            <Select value={status} onValueChange={(v) => setStatus(v as SubscriptionStatus)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {STATUS_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sub-price">Mensalidade</Label>
            <CurrencyInput id="sub-price" value={price} onValueChange={setPrice} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sub-trial">Fim do teste grátis</Label>
            <DateInput id="sub-trial" value={trialEnds} onChange={setTrialEnds} showCalendar />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sub-due">Próximo vencimento</Label>
            <DateInput id="sub-due" value={nextDue} onChange={setNextDue} showCalendar />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="sub-doc">CPF / CNPJ (para cobrança)</Label>
            <Input id="sub-doc" inputMode="numeric" value={cpfCnpj} onChange={(e) => setCpfCnpj(e.target.value)} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground">
          "Ativa" mantém o acesso até o próximo vencimento + carência. Registrar um pagamento empurra o vencimento em 1 mês.
        </p>
        <Button size="sm" onClick={() => void handleSave()} disabled={busy !== null}>
          {busy === 'save' ? 'Salvando…' : 'Salvar assinatura'}
        </Button>
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CalendarPlus className="h-4 w-4" />
            Prorrogar teste:
          </span>
          {[7, 15, 30].map((days) => (
            <Button key={days} size="sm" variant="outline" onClick={() => void extendTrial(days)} disabled={busy !== null}>
              +{days} dias
            </Button>
          ))}
        </div>
      </Section>

      <Section title={client.is_active ? 'Bloquear acesso' : 'Acesso bloqueado'} icon={Ban}>
        {client.is_active ? (
          <>
            <Textarea
              rows={2}
              placeholder="Motivo exibido ao cliente (opcional)"
              value={blockReason}
              onChange={(e) => setBlockReason(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              O cliente vê uma tela de bloqueio, a página pública sai do ar e os lembretes de WhatsApp param.
            </p>
            <Button size="sm" variant="destructive" onClick={() => void toggleBlock()} disabled={busy !== null}>
              <Ban className="mr-2 h-4 w-4" />
              {busy === 'block' ? 'Bloqueando…' : 'Bloquear agora'}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              Motivo: {client.blocked_reason || 'não informado'}
            </p>
            <Button size="sm" onClick={() => void toggleBlock()} disabled={busy !== null}>
              <Unlock className="mr-2 h-4 w-4" />
              {busy === 'block' ? 'Liberando…' : 'Desbloquear'}
            </Button>
          </>
        )}
      </Section>

      <Section title="Cobrança automática (Asaas)" icon={CreditCard}>
        <AsaasSection
          client={client}
          functionsConfig={functionsConfig}
          functionsMissing={functionsMissing}
          busy={busy}
          run={run}
          onRefresh={onRefresh}
        />
      </Section>
    </div>
  );
}

interface AsaasSectionProps {
  client: AdminClient;
  functionsConfig: AdminFunctionsConfig | null;
  functionsMissing: boolean;
  busy: string | null;
  run: (key: string, task: () => Promise<unknown>, success: string) => Promise<void>;
  onRefresh: () => Promise<unknown>;
}

function defaultFirstDue(client: AdminClient): string {
  const today = todayIso();
  if (client.status === 'trial' && client.trial_ends_at && client.trial_ends_at >= today) return client.trial_ends_at;
  if (client.next_due_date && client.next_due_date >= today) return client.next_due_date;
  return addDaysIso(today, 1);
}

function AsaasSection({ client, functionsConfig, functionsMissing, busy, run, onRefresh }: AsaasSectionProps) {
  const [billingType, setBillingType] = useState('UNDEFINED');
  const [value, setValue] = useState(Number(client.monthly_price ?? 0));
  const [firstDue, setFirstDue] = useState(() => defaultFirstDue(client));
  const [doc, setDoc] = useState(client.cpf_cnpj ?? '');

  if (functionsMissing) {
    return (
      <p className="text-sm text-muted-foreground">
        Publique a Edge Function <code>superadmin</code> no Supabase para usar o Asaas. Enquanto isso, registre os
        pagamentos manualmente na aba Pagamentos.
      </p>
    );
  }
  if (functionsConfig && !functionsConfig.asaas_configured) {
    return (
      <p className="text-sm text-muted-foreground">
        Cadastre o secret <code>ASAAS_API_KEY</code> nas Edge Functions do Supabase para ativar a cobrança automática.
      </p>
    );
  }

  if (client.asaas_subscription_id) {
    return (
      <div className="space-y-3">
        <p className="text-sm">
          Assinatura <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{client.asaas_subscription_id}</code> ativa.
          O Asaas gera as cobranças todo mês e o acesso é liberado/suspenso sozinho conforme os pagamentos.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={busy !== null}
            onClick={() =>
              void run(
                'sync',
                async () => {
                  await invokeSuperadmin('asaas_sync', { clinic_id: client.clinic_id });
                  await onRefresh();
                },
                'Cobranças sincronizadas',
              )
            }
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            {busy === 'sync' ? 'Sincronizando…' : 'Sincronizar cobranças'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="text-destructive hover:text-destructive"
            disabled={busy !== null}
            onClick={() => {
              if (!window.confirm('Cancelar a assinatura no Asaas? As cobranças futuras deixam de ser geradas.')) return;
              void run(
                'cancel',
                async () => {
                  await invokeSuperadmin('asaas_cancel_subscription', { clinic_id: client.clinic_id });
                  await onRefresh();
                },
                'Assinatura do Asaas cancelada',
              );
            }}
          >
            <XCircle className="mr-2 h-4 w-4" />
            Cancelar no Asaas
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <Label>Forma de pagamento</Label>
          <Select value={billingType} onValueChange={setBillingType}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(BILLING_TYPE_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="asaas-value">Valor mensal</Label>
          <CurrencyInput id="asaas-value" value={value} onValueChange={setValue} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="asaas-due">Primeiro vencimento</Label>
          <DateInput id="asaas-due" value={firstDue} onChange={setFirstDue} showCalendar />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="asaas-doc">CPF / CNPJ do cliente *</Label>
          <Input id="asaas-doc" inputMode="numeric" value={doc} onChange={(e) => setDoc(e.target.value)} />
        </div>
      </div>
      <Button
        size="sm"
        disabled={busy !== null || !firstDue || value <= 0}
        onClick={() =>
          void run(
            'create',
            async () => {
              await invokeSuperadmin('asaas_create_subscription', {
                clinic_id: client.clinic_id,
                billing_type: billingType,
                value,
                next_due_date: firstDue,
                cpf_cnpj: doc,
              });
              await onRefresh();
            },
            'Assinatura criada no Asaas',
          )
        }
      >
        <CreditCard className="mr-2 h-4 w-4" />
        {busy === 'create' ? 'Criando…' : 'Criar assinatura no Asaas'}
      </Button>
      <p className="text-xs text-muted-foreground">
        O Asaas envia a fatura por e-mail ao cliente. O link também aparece na tela de bloqueio se a fatura vencer.
      </p>
    </div>
  );
}
