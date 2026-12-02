import { useState } from 'react';
import { AlertTriangle, Lightbulb } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { supabasePublicKey, supabasePublicUrl } from '@/integrations/supabase/client';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { CopyField } from './CopyField';

export const WHATSAPP_GUIDE_ID = 'guia-whatsapp';

const PAYLOAD_FIELDS: { key: string; description: string }[] = [
  { key: 'primeiro_nome', description: 'Primeiro nome do paciente' },
  { key: 'nome', description: 'Nome completo' },
  { key: 'telefone', description: 'WhatsApp com DDI (caminho do telefone)' },
  { key: 'data', description: 'Data da consulta (DD/MM/AAAA)' },
  { key: 'dia_semana', description: 'Dia da semana (ex.: segunda-feira)' },
  { key: 'horario', description: 'Horário de início (HH:MM)' },
  { key: 'horario_fim', description: 'Horário de término' },
  { key: 'procedimento', description: 'Procedimento / serviço' },
  { key: 'profissional', description: 'Nome do profissional' },
  { key: 'clinica', description: 'Nome da clínica' },
  { key: 'evento', description: 'booking, day_before, same_day ou new_lead' },
  { key: 'teste', description: 'true quando for envio de teste' },
  { key: 'token', description: 'Código da consulta (usado nos botões)' },
];

/** Só no evento new_lead (lead novo no Kanban). */
const LEAD_FIELDS: { key: string; description: string }[] = [
  { key: 'formulario', description: 'Nome do formulário ou anúncio' },
  { key: 'origem', description: 'Smart Hub, Facebook, Instagram…' },
  { key: 'interesse', description: 'Interesse informado' },
  { key: 'respostas', description: 'Todas as respostas, uma por linha' },
  { key: 'email', description: 'E-mail (quando houver)' },
];

const TEMPLATES: { title: string; text: string; vars: string[]; note?: string }[] = [
  {
    title: 'Confirmação do agendamento',
    text: 'Olá, {{1}}! Seu agendamento de {{2}} com {{3}} foi recebido para {{4}} às {{5}}. Podemos confirmar sua presença?',
    vars: ['primeiro_nome', 'procedimento', 'profissional', 'data', 'horario'],
  },
  {
    title: 'Lembrete da véspera',
    text: 'Olá, {{1}}! Passando para lembrar: amanhã, {{2}}, às {{3}}, você tem {{4}} com {{5}} na {{6}}. Confirma sua presença?',
    vars: ['primeiro_nome', 'data', 'horario', 'procedimento', 'profissional', 'clinica'],
  },
  {
    title: 'Lembrete do dia',
    text: 'Olá, {{1}}! Sua consulta de {{2}} é hoje às {{3}} com {{4}}. Te esperamos na {{5}}!',
    vars: ['primeiro_nome', 'procedimento', 'horario', 'profissional', 'clinica'],
  },
  {
    title: 'Boas-vindas ao lead',
    text: 'Olá, {{1}}! Recebemos suas respostas do formulário "{{2}}" da {{3}}. Em instantes nossa equipe fala com você por aqui. Se quiser, já pode responder esta mensagem.',
    vars: ['primeiro_nome', 'formulario', 'clinica'],
    note: 'Sem botões de Confirmar/Remarcar/Cancelar. A Meta costuma aprovar como Marketing.',
  },
];

const EVENT_ROUTES: { value: string; template: string }[] = [
  { value: 'booking', template: 'Confirmação do agendamento' },
  { value: 'day_before', template: 'Lembrete da véspera' },
  { value: 'same_day', template: 'Lembrete do dia' },
  { value: 'new_lead', template: 'Boas-vindas ao lead' },
];

const REPLY_ACTIONS: { button: string; action: string }[] = [
  { button: 'Confirmar', action: 'confirmar' },
  { button: 'Remarcar', action: 'remarcar' },
  { button: 'Cancelar', action: 'cancelar' },
];

function Step({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li className="space-y-2">
      <p className="font-medium">{title}</p>
      <div className="space-y-2 text-muted-foreground">{children}</div>
    </li>
  );
}

function FieldRow({ field, children }: { field: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b py-2 last:border-b-0 sm:grid-cols-[14rem_1fr] sm:items-center sm:gap-3">
      <span className="text-xs font-medium text-foreground">{field}</span>
      <div className="min-w-0 text-xs">{children}</div>
    </div>
  );
}

export function WhatsAppSetupGuide() {
  const { segment } = useClinicSettings();
  const isGym = segment.id === 'academia';
  const person = isGym ? 'aluno' : 'paciente';
  const place = isGym ? 'academia' : 'clínica';
  const visit = isGym ? 'reserva' : 'consulta';
  const say = (text: string) =>
    text.split('paciente').join(person).split('consulta').join(visit).split('clínica').join(place);
  const fields = PAYLOAD_FIELDS.map((field) => ({ ...field, description: say(field.description) }));
  const leadFields = LEAD_FIELDS;
  const templates = TEMPLATES.map((template) => ({ ...template, text: say(template.text) }));
  const [identifier, setIdentifier] = useState('smarthub');
  const id = identifier.trim() || 'smarthub';
  const macro = (key: string) => `@Integrations.${id}.${key}`;
  const replyUrl = `${supabasePublicUrl}/rest/v1/rpc/smart_hub_appointment_reply`;

  return (
    <Card id={WHATSAPP_GUIDE_ID} className="scroll-mt-24">
      <CardHeader>
        <CardTitle className="text-lg">Passo a passo: como ligar o WhatsApp ao SmartHub</CardTitle>
        <CardDescription>
          Faça uma vez só. Um único fluxo recebe todas as mensagens (confirmação, véspera, dia e lead novo).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 text-sm">
        <div className="flex gap-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sky-900">
          <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium">De onde vem o link do webhook?</p>
            <p>
              Quem gera o link é o painel da <strong>API oficial</strong>, dentro de um <strong>fluxo</strong>. Você
              copia o link de lá e cola aqui no SmartHub, no campo <strong>Link do webhook</strong>.
            </p>
          </div>
        </div>

        <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            <strong>Não use</strong> o campo <strong>Webhook</strong> que fica em <strong>Configurações › Geral</strong>{' '}
            do painel (aquele com new-contact, message-received…). Ele serve para avisar outros sistemas e não é
            usado aqui: pode deixar vazio.
          </p>
        </div>

        <ol className="list-decimal space-y-5 pl-5">
          <Step title="Crie os modelos de mensagem">
            <p>
              No painel da API oficial, vá em <strong>Configurações › Modelos de Mensagem › Novo Modelo</strong>. Marque{' '}
              <strong>Mensagem Template do WhatsApp</strong>, categoria <strong>Utilidade</strong>, e adicione os botões
              de resposta rápida <strong>Confirmar</strong>, <strong>Remarcar</strong> e <strong>Cancelar</strong>.
              Crie um modelo para cada mensagem (pode copiar os textos abaixo). A Meta leva de alguns minutos a algumas
              horas para aprovar. O de boas-vindas ao lead só é preciso se você for usar o Kanban de leads.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {templates.map((t) => (
                <div key={t.title} className="space-y-2 rounded-lg border p-3">
                  <p className="text-xs font-semibold text-foreground">{t.title}</p>
                  {t.note ? <p className="text-xs">{t.note}</p> : null}
                  <CopyField value={t.text} multiline />
                  <ul className="space-y-0.5 text-xs">
                    {t.vars.map((v, i) => (
                      <li key={v} className="truncate">
                        <span className="font-mono">{`{{${i + 1}}}`}</span> →{' '}
                        <code className="font-mono text-foreground">{macro(v)}</code>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </Step>

          <Step title="Crie o fluxo e o gatilho de webhook">
            <p>
              Na barra lateral, clique em <strong>Fluxos</strong> (ícone de organograma) e crie um fluxo novo,
              por exemplo “SmartHub – Lembretes”. No painel do gatilho (à esquerda), desça até{' '}
              <strong>WEBHOOKS</strong>, clique para adicionar um webhook e preencha exatamente assim:
            </p>
            <div className="rounded-lg border px-3">
              <FieldRow field="Tipo de Webhook">
                <code className="font-mono text-foreground">Customizado</code>
              </FieldRow>
              <FieldRow field="Canal">Escolha o canal do WhatsApp da {place}</FieldRow>
              <FieldRow field="Caminho do nome do contato">
                <CopyField value="nome" />
              </FieldRow>
              <FieldRow field="Funcionar durante atendimento">
                Deixe <strong>marcado</strong> (o lembrete chega mesmo se o {person} estiver em atendimento)
              </FieldRow>
              <FieldRow field="Identificador da integração">
                <div className="space-y-1">
                  <CopyField value={id} />
                  <div className="flex items-center gap-2">
                    <Label htmlFor="whatsapp-identifier" className="shrink-0 text-xs font-normal">
                      Usou outro identificador? Digite aqui:
                    </Label>
                    <Input
                      id="whatsapp-identifier"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value.replace(/[^\w]/g, ''))}
                      className="h-8 font-mono text-xs"
                    />
                  </div>
                </div>
              </FieldRow>
              <FieldRow field="Caminho do telefone no JSON">
                <CopyField value="telefone" />
              </FieldRow>
            </div>
            <p>
              Se aparecer uma <strong>Frase de treinamento</strong> vazia em vermelho, apague-a na lixeira ao lado: este
              fluxo não começa por frase, só pelo webhook.
            </p>
          </Step>

          <Step title="Salve o fluxo e copie o link para o SmartHub">
            <p>
              Salve o fluxo. O painel mostra o link do webhook no mesmo bloco, parecido com{' '}
              <code className="font-mono text-foreground [overflow-wrap:anywhere]">
                https://….azurewebsites.net/flow/hook?type=1000&amp;channelId=…&amp;flowId=…
              </code>
              . Copie esse link, cole no campo <strong>Link do webhook</strong> no topo desta página e clique em{' '}
              <strong>Salvar</strong>.
            </p>
          </Step>

          <Step title="Separe as mensagens pelo evento">
            <p>
              No fluxo, logo depois do gatilho, adicione uma <strong>Condição</strong> com a variável{' '}
              <code className="font-mono text-foreground">{macro('evento')}</code> e crie um caminho para cada valor:
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {EVENT_ROUTES.map((r) => (
                <div key={r.value} className="rounded-md border px-2.5 py-1.5">
                  <code className="font-mono text-xs text-foreground">{r.value}</code>
                  <p className="text-xs">envia o modelo “{r.template}”</p>
                </div>
              ))}
            </div>
          </Step>

          <Step title="Envie o modelo em cada caminho">
            <p>
              Em cada caminho, use a ação de <strong>envio de template</strong>, escolha o modelo certo e preencha as
              variáveis com os dados que o SmartHub manda:
            </p>
            <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
              {fields.map((f) => (
                <div key={f.key} className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5">
                  <code className="truncate font-mono text-xs text-foreground">{macro(f.key)}</code>
                  <span className="shrink-0 text-xs">{f.description}</span>
                </div>
              ))}
            </div>
            <p>
              No caminho <code className="font-mono text-foreground">new_lead</code> não há data, horário nem
              profissional; em vez disso chegam <code className="font-mono">nome</code>,{' '}
              <code className="font-mono">primeiro_nome</code>, <code className="font-mono">telefone</code>,{' '}
              <code className="font-mono">clinica</code> e:
            </p>
            <div className="grid gap-x-4 gap-y-1.5 sm:grid-cols-2">
              {leadFields.map((f) => (
                <div key={f.key} className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5">
                  <code className="truncate font-mono text-xs text-foreground">{macro(f.key)}</code>
                  <span className="shrink-0 text-xs">{f.description}</span>
                </div>
              ))}
            </div>
          </Step>

          <Step title={`Ligue os botões do ${person} à Agenda`}>
            <p>
              Depois de cada botão do modelo (Confirmar, Remarcar, Cancelar), adicione uma ação{' '}
              <strong>Requisição HTTP</strong>, método <strong>POST</strong>, com a URL e os cabeçalhos abaixo. A
              {visit} muda sozinha para confirmada ou cancelada na Agenda; o pedido de remarcação aparece nas
              observações. A resposta traz o campo <code className="font-mono">mensagem</code>, que você pode mostrar
              ao {person}.
            </p>
            <div className="grid gap-3 lg:grid-cols-2">
              <CopyField label="URL" value={replyUrl} />
              <CopyField label="Cabeçalho apikey" value={supabasePublicKey} />
              <CopyField label="Cabeçalho Content-Type" value="application/json" />
            </div>
            <div className="grid gap-3 lg:grid-cols-3">
              {REPLY_ACTIONS.map((r) => (
                <CopyField
                  key={r.action}
                  label={`Corpo do botão ${r.button}`}
                  value={`{ "p_token": "${macro('token')}", "p_action": "${r.action}" }`}
                  multiline
                />
              ))}
            </div>
          </Step>

          <Step title="Teste">
            <p>
              Aqui no SmartHub, preencha o <strong>Telefone para testes</strong> (no quadro Mensagens) e clique em{' '}
              <strong>Enviar teste</strong> em cada mensagem. A mensagem deve chegar no WhatsApp em alguns segundos; o
              resultado aparece no histórico logo abaixo. Por fim, ligue <strong>Envios automáticos</strong> e salve.
            </p>
          </Step>
        </ol>
      </CardContent>
    </Card>
  );
}
