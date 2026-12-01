import { useState, type FormEvent } from 'react';
import { ExternalLink, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { DateInput } from '@/components/ui/date-input';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useClientPayments, type AdminClient } from '@/hooks/useSuperAdmin';
import { formatDateBR, formatMoneyBR, todayIso } from '@/lib/accessFormat';
import { cn } from '@/lib/utils';
import { BILLING_TYPE_LABELS, PAYMENT_STATUS_LABELS } from './clientStatus';

interface ClientPaymentsTabProps {
  client: AdminClient;
  onRegister: (input: { amount: number; paidAt: string; dueDate: string | null; notes: string }) => Promise<void>;
}

export function ClientPaymentsTab({ client, onRegister }: ClientPaymentsTabProps) {
  const { data: payments = [], isLoading } = useClientPayments(client.clinic_id);
  const [amount, setAmount] = useState(Number(client.monthly_price ?? 0));
  const [paidAt, setPaidAt] = useState(todayIso);
  const [dueDate, setDueDate] = useState(client.next_due_date ?? '');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!paidAt) return;
    setBusy(true);
    try {
      await onRegister({ amount, paidAt, dueDate: dueDate || null, notes });
      setNotes('');
      toast.success('Pagamento registrado. Acesso liberado por mais 1 mês.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível registrar.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 rounded-lg border p-4">
        <h3 className="text-sm font-semibold">Registrar pagamento recebido (Pix, transferência, dinheiro…)</h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="pay-amount">Valor</Label>
            <CurrencyInput id="pay-amount" value={amount} onValueChange={setAmount} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-date">Pago em</Label>
            <DateInput id="pay-date" value={paidAt} onChange={setPaidAt} showCalendar />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pay-due">Referente ao vencimento</Label>
            <DateInput id="pay-due" value={dueDate} onChange={setDueDate} showCalendar />
          </div>
          <div className="space-y-1.5 sm:col-span-3">
            <Label htmlFor="pay-notes">Observação</Label>
            <Input id="pay-notes" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <Button type="submit" size="sm" disabled={busy || !paidAt}>
          <Plus className="mr-2 h-4 w-4" />
          {busy ? 'Registrando…' : 'Registrar pagamento'}
        </Button>
      </form>

      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Vencimento</TableHead>
              <TableHead>Valor</TableHead>
              <TableHead>Situação</TableHead>
              <TableHead className="hidden sm:table-cell">Origem</TableHead>
              <TableHead className="text-right">Fatura</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                  Carregando…
                </TableCell>
              </TableRow>
            ) : payments.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-sm text-muted-foreground">
                  Nenhum pagamento ainda.
                </TableCell>
              </TableRow>
            ) : (
              payments.map((p) => {
                const meta = PAYMENT_STATUS_LABELS[p.status] ?? PAYMENT_STATUS_LABELS.pending;
                return (
                  <TableRow key={p.id}>
                    <TableCell className="whitespace-nowrap">
                      {formatDateBR(p.due_date)}
                      {p.paid_at && (
                        <span className="block text-xs text-muted-foreground">pago {formatDateBR(p.paid_at)}</span>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap tabular-nums">{formatMoneyBR(p.amount)}</TableCell>
                    <TableCell>
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', meta.className)}>{meta.label}</span>
                    </TableCell>
                    <TableCell className="hidden text-xs text-muted-foreground sm:table-cell">
                      {p.method === 'asaas'
                        ? `Asaas · ${BILLING_TYPE_LABELS[p.billing_type ?? ''] ?? p.billing_type ?? '—'}`
                        : p.notes || 'Manual'}
                    </TableCell>
                    <TableCell className="text-right">
                      {p.invoice_url ? (
                        <a
                          href={p.invoice_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          Abrir
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
