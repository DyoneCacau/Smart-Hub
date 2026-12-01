import { AlertTriangle, ExternalLink, Hourglass } from 'lucide-react';
import { useAccessStatus } from '@/hooks/useAccessStatus';
import { formatDateBR, pluralDays, supportWhatsAppLink } from '@/lib/accessFormat';
import { cn } from '@/lib/utils';

const TRIAL_WARNING_DAYS = 7;

/** Aviso no topo do painel: fim do teste grátis chegando ou mensalidade em atraso. */
export function AccessNotice() {
  const { access } = useAccessStatus();
  if (!access) return null;

  const daysLeft = access.days_left ?? 0;
  const isTrialEnding = access.reason === 'trial' && daysLeft <= TRIAL_WARNING_DAYS;
  const isOverdue = access.reason === 'overdue_grace';
  if (!isTrialEnding && !isOverdue) return null;

  const message = isOverdue
    ? `Mensalidade vencida em ${formatDateBR(access.next_due_date)}. O acesso será suspenso em ${formatDateBR(access.grace_until)} se o pagamento não for identificado.`
    : daysLeft === 0
      ? 'Seu teste grátis termina hoje.'
      : `Seu teste grátis termina em ${pluralDays(daysLeft)} (${formatDateBR(access.trial_ends_at)}).`;

  const link =
    (isOverdue && access.invoice_url) ||
    supportWhatsAppLink(
      access.support_whatsapp,
      isOverdue ? 'Olá! Quero regularizar a mensalidade do SmartHub.' : 'Olá! Quero assinar o SmartHub.',
    );
  const linkLabel = isOverdue && access.invoice_url ? 'Pagar agora' : 'Falar com a gente';
  const Icon = isOverdue ? AlertTriangle : Hourglass;

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm sm:px-6',
        isOverdue ? 'border-red-200 bg-red-50 text-red-800' : 'border-amber-200 bg-amber-50 text-amber-900',
      )}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">{message}</span>
      {link && (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
        >
          {linkLabel}
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      )}
    </div>
  );
}
