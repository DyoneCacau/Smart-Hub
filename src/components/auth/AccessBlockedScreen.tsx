import { ExternalLink, Lock, LogOut, Mail, MessageCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import type { AccessStatus } from '@/hooks/useAccessStatus';
import { formatDateBR, supportWhatsAppLink } from '@/lib/accessFormat';

function blockedCopy(access: AccessStatus): { title: string; text: string } {
  switch (access.reason) {
    case 'trial_expired':
      return {
        title: 'Seu período de teste terminou',
        text: `O teste grátis acabou em ${formatDateBR(access.trial_ends_at)}. Para continuar usando o SmartHub, fale com a gente e ative sua assinatura.`,
      };
    case 'overdue':
      return {
        title: 'Acesso suspenso por falta de pagamento',
        text: `A mensalidade com vencimento em ${formatDateBR(access.next_due_date)} não foi identificada. Assim que o pagamento for confirmado, o acesso volta automaticamente.`,
      };
    case 'cancelled':
      return {
        title: 'Assinatura cancelada',
        text: 'Sua assinatura do SmartHub foi cancelada. Para voltar a usar, fale com a gente.',
      };
    case 'blocked':
      return {
        title: 'Acesso bloqueado',
        text: access.blocked_reason || 'O acesso da sua conta foi bloqueado. Fale com o suporte para regularizar.',
      };
    default:
      return {
        title: 'Acesso indisponível',
        text: 'Não encontramos uma assinatura ativa para a sua conta. Fale com o suporte.',
      };
  }
}

interface AccessBlockedScreenProps {
  access: AccessStatus;
  onRetry: () => void;
  onSignOut: () => void;
}

export function AccessBlockedScreen({ access, onRetry, onSignOut }: AccessBlockedScreenProps) {
  const { title, text } = blockedCopy(access);
  const whatsapp = supportWhatsAppLink(access.support_whatsapp, 'Olá! Quero regularizar meu acesso ao SmartHub.');

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md">
        <CardContent className="space-y-5 p-6 text-center">
          <img src="/logo-192.png" alt="" className="mx-auto h-14 w-14" width={56} height={56} />
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <Lock className="h-6 w-6" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-semibold">{title}</h1>
            <p className="text-sm text-muted-foreground">{text}</p>
            <p className="text-xs text-muted-foreground">
              Enquanto isso, sua página pública e o agendamento online ficam fora do ar. Seus dados estão guardados.
            </p>
          </div>

          <div className="flex flex-col gap-2">
            {access.invoice_url && (
              <Button asChild>
                <a href={access.invoice_url} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="mr-2 h-4 w-4" />
                  Pagar fatura em aberto
                </a>
              </Button>
            )}
            {whatsapp && (
              <Button asChild variant={access.invoice_url ? 'outline' : 'default'}>
                <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                  <MessageCircle className="mr-2 h-4 w-4" />
                  Falar com o suporte no WhatsApp
                </a>
              </Button>
            )}
            {access.support_email && (
              <Button asChild variant="outline">
                <a href={`mailto:${access.support_email}`}>
                  <Mail className="mr-2 h-4 w-4" />
                  {access.support_email}
                </a>
              </Button>
            )}
            <div className="flex gap-2">
              <Button variant="ghost" className="flex-1" onClick={onRetry}>
                <RefreshCw className="mr-2 h-4 w-4" />
                Já paguei
              </Button>
              <Button variant="ghost" className="flex-1" onClick={onSignOut}>
                <LogOut className="mr-2 h-4 w-4" />
                Sair
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
