import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  AlertTriangle,
  Ban,
  Building2,
  CheckCircle2,
  Hourglass,
  Plus,
  Search,
  Settings,
  Wallet,
} from 'lucide-react';
import { ClientDetailsDialog } from '@/components/admin/ClientDetailsDialog';
import { ClientStatusBadge } from '@/components/admin/ClientStatusBadge';
import { CLIENT_GROUP_LABELS, CLIENT_STATUS, type ClientGroup } from '@/components/admin/clientStatus';
import { NewClientDialog } from '@/components/admin/NewClientDialog';
import { PlatformSettingsDialog } from '@/components/admin/PlatformSettingsDialog';
import { AppLayout } from '@/components/layout/AppLayout';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAccessStatus } from '@/hooks/useAccessStatus';
import { useSuperAdmin, type AdminClient } from '@/hooks/useSuperAdmin';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { formatDateBR, formatMoneyBR } from '@/lib/accessFormat';

function groupOf(client: AdminClient): ClientGroup {
  return (CLIENT_STATUS[client.access.reason] ?? CLIENT_STATUS.not_found).group;
}

function dueLabel(client: AdminClient): string {
  if (client.access.reason === 'trial' || client.access.reason === 'trial_expired') {
    return `Teste até ${formatDateBR(client.trial_ends_at)}`;
  }
  return client.next_due_date ? `Vence ${formatDateBR(client.next_due_date)}` : '—';
}

function lastSeen(iso: string | null): string {
  if (!iso) return 'nunca entrou';
  return formatDistanceToNow(parseISO(iso), { addSuffix: true, locale: ptBR });
}

export default function SuperAdmin() {
  const { isSuperAdmin, isLoading: accessLoading } = useAccessStatus();
  const admin = useSuperAdmin();
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState<ClientGroup | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const { clients } = admin;
  const selected = clients.find((c) => c.clinic_id === selectedId) ?? null;

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return clients.filter((c) => {
      if (group !== 'all' && groupOf(c) !== group) return false;
      if (!term) return true;
      return `${c.clinic_name} ${c.owner_name ?? ''} ${c.owner_email ?? ''} ${c.owner_phone ?? ''}`
        .toLowerCase()
        .includes(term);
    });
  }, [clients, search, group]);

  const stats = useMemo(() => {
    const count = (g: ClientGroup) => clients.filter((c) => groupOf(c) === g).length;
    const mrr = clients
      .filter((c) => c.access.reason === 'active' || c.access.reason === 'overdue_grace')
      .reduce((sum, c) => sum + Number(c.monthly_price ?? 0), 0);
    return [
      { label: 'Clientes', value: clients.length, icon: Building2, color: 'bg-blue-100 text-blue-600' },
      { label: 'Em teste', value: count('trial'), icon: Hourglass, color: 'bg-amber-100 text-amber-600' },
      { label: 'Ativos', value: count('active'), icon: CheckCircle2, color: 'bg-emerald-100 text-emerald-600' },
      { label: 'Em atraso', value: count('overdue'), icon: AlertTriangle, color: 'bg-orange-100 text-orange-600' },
      { label: 'Sem acesso', value: count('no_access'), icon: Ban, color: 'bg-red-100 text-red-600' },
      { label: 'Receita mensal', value: formatMoneyBR(mrr), icon: Wallet, color: 'bg-purple-100 text-purple-600' },
    ];
  }, [clients]);

  if (!isSupabaseConfigured) return <Navigate to="/" replace />;
  if (!accessLoading && !isSuperAdmin) return <Navigate to="/" replace />;

  const setupMissing = (admin.clientsError as { code?: string } | null)?.code === 'PGRST202';

  return (
    <AppLayout
      title="Superadmin"
      description="Clientes da plataforma, testes grátis, cobranças e bloqueios."
      actions={
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setSettingsOpen(true)} disabled={!admin.settings}>
            <Settings className="mr-2 h-4 w-4" />
            Configurações
          </Button>
          <Button onClick={() => setNewOpen(true)} disabled={admin.functionsMissing}>
            <Plus className="mr-2 h-4 w-4" />
            Novo cliente
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {setupMissing && (
          <Alert variant="destructive">
            <AlertDescription>
              Rode <code>supabase/ATUALIZACAO_03_SUPERADMIN.sql</code> no SQL Editor do Supabase.
            </AlertDescription>
          </Alert>
        )}
        {admin.functionsMissing && (
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>
              Para convidar clientes e usar o Asaas, publique a Edge Function <code>superadmin</code> no Supabase.
              Bloqueio, teste grátis e pagamentos manuais já funcionam.
            </AlertDescription>
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {stats.map(({ label, value, icon: Icon, color }) => (
            <Card key={label}>
              <CardContent className="flex items-center gap-3 p-4">
                <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${color}`}>
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs text-muted-foreground">{label}</p>
                  <p className="truncate text-lg font-semibold tabular-nums">{value}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Buscar por clínica, responsável, e-mail ou telefone"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Select value={group} onValueChange={(v) => setGroup(v as ClientGroup | 'all')}>
            <SelectTrigger className="sm:w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(CLIENT_GROUP_LABELS).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="hidden md:table-cell">Mensalidade</TableHead>
                <TableHead className="hidden md:table-cell">Prazo</TableHead>
                <TableHead className="hidden lg:table-cell">Uso (30 dias)</TableHead>
                <TableHead className="hidden lg:table-cell">Último acesso</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {admin.clientsLoading ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                    Carregando clientes…
                  </TableCell>
                </TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                    {clients.length === 0 ? 'Nenhum cliente ainda. Clique em "Novo cliente".' : 'Nenhum cliente encontrado.'}
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((c) => (
                  <TableRow key={c.clinic_id} className="cursor-pointer" onClick={() => setSelectedId(c.clinic_id)}>
                    <TableCell>
                      <p className="font-medium">{c.clinic_name || 'Clínica sem nome'}</p>
                      <p className="text-xs text-muted-foreground">
                        {c.owner_name ? `${c.owner_name} · ` : ''}
                        {c.owner_email}
                      </p>
                    </TableCell>
                    <TableCell>
                      <ClientStatusBadge access={c.access} showDays />
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums md:table-cell">
                      {formatMoneyBR(c.monthly_price)}
                      {c.billing_method === 'asaas' && <span className="ml-1 text-xs text-muted-foreground">Asaas</span>}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap text-sm md:table-cell">{dueLabel(c)}</TableCell>
                    <TableCell className="hidden text-sm lg:table-cell">
                      {c.appointments_30d} agend. · {c.patients_total} pac.
                    </TableCell>
                    <TableCell className="hidden text-sm text-muted-foreground lg:table-cell">
                      {lastSeen(c.last_sign_in_at)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      </div>

      <ClientDetailsDialog
        client={selected}
        onOpenChange={(open) => !open && setSelectedId(null)}
        functionsConfig={admin.functionsConfig}
        functionsMissing={admin.functionsMissing}
        onUpdate={admin.updateClient}
        onRegisterPayment={admin.registerPayment}
        onRefresh={admin.refreshClients}
      />
      <NewClientDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        settings={admin.settings}
        onCreated={() => {
          void admin.refreshClients();
        }}
      />
      {admin.settings && (
        <PlatformSettingsDialog
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          settings={admin.settings}
          functionsConfig={admin.functionsConfig}
          functionsMissing={admin.functionsMissing}
          onSave={admin.saveSettings}
        />
      )}
    </AppLayout>
  );
}
