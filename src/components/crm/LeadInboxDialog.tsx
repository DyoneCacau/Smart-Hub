import { useState } from 'react';
import { formatDistanceToNow, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Loader2, RefreshCw, Send } from 'lucide-react';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { CopyField } from '@/components/whatsapp/CopyField';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useLeadInbox } from '@/hooks/useCrmLeads';

const SAMPLE_BODY = `{
  "nome": "{{Full Name}}",
  "telefone": "{{Phone Number}}",
  "email": "{{Email}}",
  "formulario": "{{Form Name}}",
  "Qual procedimento procura?": "{{resposta do anúncio}}"
}`;

const TEST_ERRORS: Record<number, string> = {
  401: 'O link mudou. Feche e abra esta janela de novo.',
  404: 'A função leads-webhook ainda não foi publicada no Supabase.',
  422: 'Informe um WhatsApp válido com DDD.',
};

interface LeadInboxDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function LeadInboxDialog({ open, onOpenChange }: LeadInboxDialogProps) {
  const { url, lastReceivedAt, isLoading, notInstalled, error, rotate } = useLeadInbox(open);
  const queryClient = useQueryClient();
  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);

  const sendTest = async () => {
    if (!url) return;
    if (testPhone.replace(/\D/g, '').length < 10) {
      toast.error('Informe seu WhatsApp com DDD para o teste.');
      return;
    }
    setTesting(true);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nome: 'Lead de teste (Meta)',
          telefone: testPhone,
          formulario: 'Teste do link de recebimento',
          'Qual procedimento procura?': 'Avaliação',
        }),
      });
      if (!response.ok) {
        toast.error(TEST_ERRORS[response.status] ?? `O link respondeu com erro ${response.status}.`);
        return;
      }
      toast.success('Lead de teste criado no Kanban, na coluna Novo.');
      await queryClient.invalidateQueries({ queryKey: ['crm-leads'] });
      await queryClient.invalidateQueries({ queryKey: ['crm-lead-inbox'] });
    } catch {
      toast.error('A função leads-webhook não respondeu. Confira se ela foi publicada no Supabase.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Receber leads dos anúncios da Meta</DialogTitle>
          <DialogDescription>
            Quem preencher o formulário do anúncio (Facebook ou Instagram) cai direto na coluna{' '}
            <strong>Novo</strong> deste Kanban, com as respostas. Se a mensagem de lead novo estiver ligada na
            aba Conectar API Oficial, a Suri já manda o WhatsApp para ele.
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : notInstalled ? (
          <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            Execute a ATUALIZACAO_05_KANBAN_FORMULARIOS.sql no SQL Editor do Supabase para gerar o link.
          </p>
        ) : error || !url ? (
          <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            Não foi possível gerar o link agora. Recarregue a página e tente de novo.
          </p>
        ) : (
          <div className="space-y-5">
            <div className="space-y-2">
              <CopyField label="Seu link de recebimento (não compartilhe)" value={url} />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {lastReceivedAt
                    ? `Último lead recebido ${formatDistanceToNow(parseISO(lastReceivedAt), { addSuffix: true, locale: ptBR })}.`
                    : 'Nenhum lead recebido por este link ainda.'}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={rotate.isPending}
                  onClick={() => {
                    if (confirm('Gerar um link novo? O link antigo para de funcionar e você precisa trocar no Zapier/Make.')) {
                      rotate.mutate();
                    }
                  }}
                >
                  <RefreshCw className="mr-1 h-3.5 w-3.5" />
                  Trocar link
                </Button>
              </div>
            </div>

            <Tabs defaultValue="zapier">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="zapier">Zapier</TabsTrigger>
                <TabsTrigger value="make">Make</TabsTrigger>
                <TabsTrigger value="outro">n8n / Pluga / outro</TabsTrigger>
              </TabsList>

              <TabsContent value="zapier" className="space-y-2 text-sm">
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    No Zapier, clique em <strong>Create › Zap</strong>. No gatilho (Trigger) escolha{' '}
                    <strong>Facebook Lead Ads</strong> › <strong>New Lead</strong>, conecte sua conta, a página e o
                    formulário do anúncio.
                  </li>
                  <li>
                    Na ação (Action) escolha <strong>Webhooks by Zapier</strong> › <strong>POST</strong>.
                  </li>
                  <li>
                    Em <strong>URL</strong> cole o link acima. Em <strong>Payload Type</strong> deixe{' '}
                    <strong>json</strong>.
                  </li>
                  <li>
                    Em <strong>Data</strong>, crie uma linha para cada campo: à esquerda o nome (
                    <code>nome</code>, <code>telefone</code>, <code>email</code>) e à direita escolha o campo do
                    lead da Meta. Qualquer outra pergunta do anúncio pode ser adicionada com o nome que você quiser
                    — ela aparece no card com esse nome.
                  </li>
                  <li>
                    Clique em <strong>Test step</strong>. O lead de teste aparece aqui no Kanban. Depois,{' '}
                    <strong>Publish</strong>.
                  </li>
                </ol>
              </TabsContent>

              <TabsContent value="make" className="space-y-2 text-sm">
                <ol className="list-decimal space-y-2 pl-5">
                  <li>
                    No Make, crie um cenário com o módulo <strong>Facebook Lead Ads › Watch Leads</strong> e escolha a
                    página e o formulário.
                  </li>
                  <li>
                    Adicione o módulo <strong>HTTP › Make a request</strong>: método <strong>POST</strong>, URL = o
                    link acima, <strong>Body type: Raw</strong>, <strong>Content type: JSON</strong>.
                  </li>
                  <li>No conteúdo (Request content), use este modelo trocando pelos campos do lead:</li>
                </ol>
                <CopyField value={SAMPLE_BODY} multiline />
                <p className="text-xs text-muted-foreground">
                  Também funciona mandar o lead inteiro da Meta (com <code>field_data</code>): o SmartHub entende o
                  formato original.
                </p>
              </TabsContent>

              <TabsContent value="outro" className="space-y-2 text-sm">
                <p>
                  Qualquer ferramenta que faça um <strong>POST</strong> em JSON para o link acima funciona. Campos
                  reconhecidos:
                </p>
                <ul className="list-disc space-y-1 pl-5">
                  <li>
                    <code>nome</code> (ou <code>name</code>, <code>full_name</code>) e <code>telefone</code> (ou{' '}
                    <code>phone</code>, <code>phone_number</code>, <code>whatsapp</code>) — telefone é obrigatório.
                  </li>
                  <li>
                    <code>email</code>, <code>formulario</code> (nome do formulário que aparece no card) e{' '}
                    <code>origem</code> (<code>facebook</code> ou <code>instagram</code>).
                  </li>
                  <li>Todo o resto vira resposta no card, usando o nome do campo como pergunta.</li>
                </ul>
                <CopyField value={SAMPLE_BODY} multiline />
              </TabsContent>
            </Tabs>

            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">Testar o link agora</p>
              <p className="text-xs text-muted-foreground">
                Cria um lead de teste no Kanban. Use o seu WhatsApp: se a mensagem de lead novo estiver ligada, a Suri
                manda a mensagem para você.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  inputMode="tel"
                  placeholder="Seu WhatsApp com DDD"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                />
                <Button onClick={() => void sendTest()} disabled={testing} className="shrink-0">
                  {testing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
                  Enviar lead de teste
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
