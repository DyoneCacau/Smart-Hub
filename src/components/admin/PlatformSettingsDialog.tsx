import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { CurrencyInput } from '@/components/ui/currency-input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CopyField } from '@/components/whatsapp/CopyField';
import type { AdminFunctionsConfig, PlatformSettings } from '@/hooks/useSuperAdmin';
import { supabasePublicUrl } from '@/integrations/supabase/client';

interface PlatformSettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: PlatformSettings;
  functionsConfig: AdminFunctionsConfig | null;
  functionsMissing: boolean;
  onSave: (next: PlatformSettings) => Promise<void>;
}

function SettingsForm({
  settings,
  functionsConfig,
  functionsMissing,
  onSave,
  onClose,
}: Omit<PlatformSettingsDialogProps, 'open' | 'onOpenChange'> & { onClose: () => void }) {
  const [trialDays, setTrialDays] = useState(String(settings.trial_days));
  const [graceDays, setGraceDays] = useState(String(settings.overdue_grace_days));
  const [price, setPrice] = useState(Number(settings.default_monthly_price));
  const [whatsapp, setWhatsapp] = useState(settings.support_whatsapp ?? '');
  const [email, setEmail] = useState(settings.support_email ?? '');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await onSave({
        trial_days: Math.min(90, Math.max(1, Number(trialDays) || 14)),
        overdue_grace_days: Math.min(30, Math.max(0, Number(graceDays) || 0)),
        default_monthly_price: price,
        support_whatsapp: whatsapp.replace(/\D/g, '') || null,
        support_email: email.trim() || null,
      });
      toast.success('Configurações salvas');
      onClose();
    } catch {
      toast.error('Não foi possível salvar.');
    } finally {
      setBusy(false);
    }
  };

  const asaasStatus = functionsMissing
    ? 'Edge Function "superadmin" não publicada.'
    : !functionsConfig
      ? 'Verificando…'
      : functionsConfig.asaas_configured
        ? `Conectado (${functionsConfig.asaas_env === 'production' ? 'produção' : 'sandbox'})${functionsConfig.webhook_configured ? '' : ' · falta o secret ASAAS_WEBHOOK_TOKEN'}`
        : 'Falta o secret ASAAS_API_KEY.';

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <DialogHeader>
        <DialogTitle>Configurações da plataforma</DialogTitle>
        <DialogDescription>Valem para os próximos clientes e para a tela de bloqueio.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="ps-trial">Teste grátis (dias)</Label>
          <Input id="ps-trial" type="number" min={1} max={90} value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ps-grace">Carência após vencer</Label>
          <Input id="ps-grace" type="number" min={0} max={30} value={graceDays} onChange={(e) => setGraceDays(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ps-price">Mensalidade padrão</Label>
          <CurrencyInput id="ps-price" value={price} onValueChange={setPrice} />
        </div>
        <div className="space-y-2 sm:col-span-3">
          <Label htmlFor="ps-wa">WhatsApp do suporte</Label>
          <Input
            id="ps-wa"
            inputMode="tel"
            placeholder="(85) 99999-9999"
            value={whatsapp}
            onChange={(e) => setWhatsapp(e.target.value)}
          />
        </div>
        <div className="space-y-2 sm:col-span-3">
          <Label htmlFor="ps-email">E-mail do suporte</Label>
          <Input id="ps-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
      </div>

      <div className="space-y-3 rounded-lg border bg-muted/30 p-4 text-sm">
        <p>
          <span className="font-medium">Asaas:</span> <span className="text-muted-foreground">{asaasStatus}</span>
        </p>
        {supabasePublicUrl && (
          <CopyField label="URL do webhook (cadastre no Asaas › Integrações › Webhooks)" value={`${supabasePublicUrl}/functions/v1/asaas-webhook`} />
        )}
      </div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function PlatformSettingsDialog({ open, onOpenChange, ...rest }: PlatformSettingsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        {open && <SettingsForm {...rest} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
