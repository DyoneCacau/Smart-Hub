import { useState, type FormEvent } from 'react';
import { CheckCircle2, MessageCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CopyField } from '@/components/whatsapp/CopyField';
import { SegmentPicker } from '@/components/admin/SegmentPicker';
import { invokeSuperadmin, type PlatformSettings } from '@/hooks/useSuperAdmin';
import { publicActionLink, supportWhatsAppLink } from '@/lib/accessFormat';
import { DEFAULT_SEGMENT_ID, type HealthSegmentId } from '@/lib/healthSegments';

interface InviteResult {
  clinic_id: string;
  action_link: string | null;
}

interface NewClientDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: PlatformSettings | null;
  onCreated: () => void;
}

const EMPTY = { name: '', email: '', phone: '', clinicName: '' };

export function NewClientDialog({ open, onOpenChange, settings, onCreated }: NewClientDialogProps) {
  const [form, setForm] = useState(EMPTY);
  const [segment, setSegment] = useState<HealthSegmentId>(DEFAULT_SEGMENT_ID);
  const [trialDays, setTrialDays] = useState('');
  const [price, setPrice] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InviteResult | null>(null);

  const effectiveTrial = trialDays || String(settings?.trial_days ?? 14);
  const effectivePrice = price ?? Number(settings?.default_monthly_price ?? 0);

  const reset = () => {
    setForm(EMPTY);
    setSegment(DEFAULT_SEGMENT_ID);
    setTrialDays('');
    setPrice(null);
    setResult(null);
  };

  const handleOpenChange = (next: boolean) => {
    if (busy) return;
    onOpenChange(next);
    if (!next) window.setTimeout(reset, 250);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const data = await invokeSuperadmin<InviteResult>('invite_client', {
        name: form.name,
        email: form.email,
        phone: form.phone,
        clinic_name: form.clinicName,
        segment,
        trial_days: Number(effectiveTrial),
        monthly_price: effectivePrice,
      });
      setResult({ ...data, action_link: publicActionLink(data.action_link) });
      onCreated();
      toast.success('Cliente criado!');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Não foi possível criar o cliente.');
    } finally {
      setBusy(false);
    }
  };

  const firstName = form.name.trim().split(/\s+/)[0] ?? '';
  const whatsapp =
    result?.action_link &&
    supportWhatsAppLink(
      form.phone,
      `Olá${firstName ? `, ${firstName}` : ''}! Seu acesso ao SmartHub está pronto. Clique no link para criar sua senha:\n${result.action_link}`,
    );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        {result ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                Cliente criado
              </DialogTitle>
              <DialogDescription>
                Envie o link abaixo para <strong>{form.email}</strong>. Ao abrir, o cliente cria a própria senha e já
                entra no painel. O teste grátis de {effectiveTrial} dias já está contando.
              </DialogDescription>
            </DialogHeader>
            {result.action_link ? (
              <CopyField label="Link de acesso (vale por 24 horas, uso único)" value={publicActionLink(result.action_link) ?? result.action_link} multiline />
            ) : (
              <p className="text-sm text-muted-foreground">
                O link não foi gerado. Use "Gerar link de acesso" nos detalhes do cliente.
              </p>
            )}
            <DialogFooter className="gap-2">
              {whatsapp && (
                <Button asChild variant="outline">
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                    <MessageCircle className="mr-2 h-4 w-4" />
                    Enviar pelo WhatsApp
                  </a>
                </Button>
              )}
              <Button onClick={() => handleOpenChange(false)}>Concluir</Button>
            </DialogFooter>
          </>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Novo cliente</DialogTitle>
              <DialogDescription>
                Cria a conta e a clínica do cliente e gera um link para ele definir a senha.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="nc-clinic">Nome da clínica / empresa</Label>
                <Input
                  id="nc-clinic"
                  maxLength={120}
                  value={form.clinicName}
                  onChange={(e) => setForm({ ...form, clinicName: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="nc-name">Responsável *</Label>
                <Input
                  id="nc-name"
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="nc-phone">WhatsApp</Label>
                <Input
                  id="nc-phone"
                  inputMode="tel"
                  placeholder="(85) 99999-9999"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="nc-email">E-mail de login *</Label>
                <Input
                  id="nc-email"
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label>Tipo de atendimento</Label>
                <p className="text-xs text-muted-foreground">
                  Define as telas, os serviços sugeridos e se a clínica cobra aluguel de sala.
                </p>
                <SegmentPicker value={segment} onChange={setSegment} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="nc-trial">Dias de teste grátis</Label>
                <Input
                  id="nc-trial"
                  type="number"
                  min={1}
                  max={90}
                  value={effectiveTrial}
                  onChange={(e) => setTrialDays(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="nc-price">Mensalidade</Label>
                <CurrencyInput id="nc-price" value={effectivePrice} onValueChange={setPrice} />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={busy}>
                Cancelar
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? 'Criando…' : 'Criar cliente'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
