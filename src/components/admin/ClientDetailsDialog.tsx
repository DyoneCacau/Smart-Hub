import { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { ExternalLink, Eye, KeyRound, Mail, MessageCircle, Phone } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { CopyField } from '@/components/whatsapp/CopyField';
import {
  invokeSuperadmin,
  startClientView,
  useClientAccessLog,
  type AdminClient,
  type AdminFunctionsConfig,
  type ClientPatch,
} from '@/hooks/useSuperAdmin';
import { formatDateBR, formatMoneyBR, publicActionLink, supportWhatsAppLink } from '@/lib/accessFormat';
import { ClientPaymentsTab } from './ClientPaymentsTab';
import { ClientStatusBadge } from './ClientStatusBadge';
import { ClientSubscriptionTab } from './ClientSubscriptionTab';

function formatDateTime(iso: string | null): string {
  if (!iso) return 'nunca';
  return format(parseISO(iso), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR });
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function ClientPanelAccess({ client }: { client: AdminClient }) {
  const [opening, setOpening] = useState(false);
  const { data: log = [] } = useClientAccessLog(client.clinic_id);

  const open = async () => {
    setOpening(true);
    try {
      await startClientView(client.clinic_id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível abrir o painel do cliente.');
      setOpening(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-violet-200 bg-violet-50/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm">
          Entre no painel deste cliente para dar suporte. Você poderá ver e alterar os dados dele, e o acesso fica registrado.
        </p>
        <Button size="sm" onClick={() => void open()} disabled={opening}>
          <Eye className="mr-2 h-4 w-4" />
          {opening ? 'Abrindo…' : 'Abrir painel do cliente'}
        </Button>
      </div>
      {log.length > 0 && (
        <div className="space-y-1 text-xs text-muted-foreground">
          <p className="font-medium text-foreground">Últimos acessos</p>
          {log.map((entry) => (
            <p key={entry.id}>
              {formatDateTime(entry.started_at)} · {entry.admin_email ?? 'superadmin'}
              {entry.ended_at ? '' : ' · em andamento'}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function SummaryTab({ client, onUpdate }: { client: AdminClient; onUpdate: (patch: ClientPatch) => Promise<void> }) {
  const [notes, setNotes] = useState(client.notes ?? '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const [linkBusy, setLinkBusy] = useState(false);
  const whatsapp = supportWhatsAppLink(client.owner_phone, `Olá, ${client.owner_name ?? ''}!`.trim());
  const hubUrl = client.hub_slug ? `${window.location.origin}/hub/${client.hub_slug}` : null;

  const saveNotes = async () => {
    setSavingNotes(true);
    try {
      await onUpdate({ notes });
      toast.success('Observações salvas');
    } catch {
      toast.error('Não foi possível salvar.');
    } finally {
      setSavingNotes(false);
    }
  };

  const generateLink = async () => {
    setLinkBusy(true);
    try {
      const data = await invokeSuperadmin<{ action_link: string | null }>('access_link', { clinic_id: client.clinic_id });
      setLink(publicActionLink(data.action_link));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível gerar o link.');
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <ClientPanelAccess client={client} />

      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p className="flex items-center gap-2">
          <Mail className="h-4 w-4 text-muted-foreground" />
          <span className="truncate">{client.owner_email ?? '—'}</span>
        </p>
        <p className="flex items-center gap-2">
          <Phone className="h-4 w-4 text-muted-foreground" />
          {client.owner_phone || '—'}
          {whatsapp && (
            <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:text-emerald-700" aria-label="Abrir WhatsApp">
              <MessageCircle className="h-4 w-4" />
            </a>
          )}
        </p>
        <p className="text-muted-foreground">Cliente desde {formatDateBR(client.created_at)}</p>
        <p className="text-muted-foreground">Último acesso: {formatDateTime(client.last_sign_in_at)}</p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Agendamentos" value={client.appointments_total} />
        <Stat label="Últimos 30 dias" value={client.appointments_30d} />
        <Stat label="Pacientes" value={client.patients_total} />
        <Stat label="Profissionais" value={client.professionals_total} />
      </div>

      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Mensalidade</p>
          <p className="font-medium">{formatMoneyBR(client.monthly_price)}</p>
          <p className="text-xs text-muted-foreground">
            {client.billing_method === 'asaas' ? 'Cobrança automática (Asaas)' : 'Cobrança manual'}
            {client.next_due_date && ` · vence ${formatDateBR(client.next_due_date)}`}
          </p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Smart Hub</p>
          {hubUrl ? (
            <a href={hubUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
              /hub/{client.hub_slug}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : (
            <p className="font-medium">Ainda não criou</p>
          )}
          <p className="text-xs text-muted-foreground">{client.hub_published ? 'Publicado' : 'Não publicado'}</p>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">Observações internas</p>
        <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex.: negociou desconto, prefere boleto…" />
        <Button size="sm" variant="outline" onClick={() => void saveNotes()} disabled={savingNotes || notes === (client.notes ?? '')}>
          {savingNotes ? 'Salvando…' : 'Salvar observações'}
        </Button>
      </div>

      <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
        <p className="text-sm">
          O cliente esqueceu a senha ou não recebeu o convite? Gere um link para ele criar uma nova senha.
        </p>
        {link ? (
          <CopyField label="Link de acesso (uso único)" value={publicActionLink(link) ?? link} multiline />
        ) : (
          <Button size="sm" variant="outline" onClick={() => void generateLink()} disabled={linkBusy}>
            <KeyRound className="mr-2 h-4 w-4" />
            {linkBusy ? 'Gerando…' : 'Gerar link de acesso'}
          </Button>
        )}
      </div>
    </div>
  );
}

interface ClientDetailsDialogProps {
  client: AdminClient | null;
  onOpenChange: (open: boolean) => void;
  functionsConfig: AdminFunctionsConfig | null;
  functionsMissing: boolean;
  onUpdate: (clinicId: string, patch: ClientPatch) => Promise<void>;
  onRegisterPayment: (
    clinicId: string,
    input: { amount: number; paidAt: string; dueDate: string | null; notes: string },
  ) => Promise<void>;
  onRefresh: () => Promise<unknown>;
}

export function ClientDetailsDialog({
  client,
  onOpenChange,
  functionsConfig,
  functionsMissing,
  onUpdate,
  onRegisterPayment,
  onRefresh,
}: ClientDetailsDialogProps) {
  const formKey = client
    ? [client.clinic_id, client.status, client.trial_ends_at, client.next_due_date, client.monthly_price, client.is_active, client.asaas_subscription_id].join('|')
    : '';

  return (
    <Dialog open={!!client} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        {client && (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2 pr-6">
                {client.clinic_name || 'Clínica sem nome'}
                <ClientStatusBadge access={client.access} showDays />
              </DialogTitle>
              <DialogDescription>{client.owner_name || client.owner_email}</DialogDescription>
            </DialogHeader>
            <Tabs defaultValue="summary">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="summary">Resumo</TabsTrigger>
                <TabsTrigger value="subscription">Assinatura</TabsTrigger>
                <TabsTrigger value="payments">Pagamentos</TabsTrigger>
              </TabsList>
              <TabsContent value="summary" className="mt-4">
                <SummaryTab key={client.clinic_id} client={client} onUpdate={(patch) => onUpdate(client.clinic_id, patch)} />
              </TabsContent>
              <TabsContent value="subscription" className="mt-4">
                <ClientSubscriptionTab
                  key={formKey}
                  client={client}
                  functionsConfig={functionsConfig}
                  functionsMissing={functionsMissing}
                  onUpdate={(patch) => onUpdate(client.clinic_id, patch)}
                  onRefresh={onRefresh}
                />
              </TabsContent>
              <TabsContent value="payments" className="mt-4">
                <ClientPaymentsTab
                  key={formKey}
                  client={client}
                  onRegister={(input) => onRegisterPayment(client.clinic_id, input)}
                />
              </TabsContent>
            </Tabs>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
