import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { format, parseISO, isBefore, startOfDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import {
  AlertCircle,
  ClipboardList,
  Download,
  Link2,
  MessageCircle,
  Phone,
  Plus,
  Search,
  UserCheck,
  UserPlus,
  UserRound,
  X,
} from 'lucide-react';
import { AppLayout } from '@/components/layout/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CurrencyInput } from '@/components/ui/currency-input';
import { DateInput } from '@/components/ui/date-input';
import { LeadSourceBadge, LeadSourceLabel } from '@/components/crm/LeadSourceBadge';
import { CrmLeadQuickActions, WhatsAppMark } from '@/components/crm/CrmLeadQuickActions';
import { LeadInboxDialog } from '@/components/crm/LeadInboxDialog';
import { useAuth } from '@/hooks/useAuth';
import { isCrmNotInstalled, useCrmLeads, useCrmLeadMutations } from '@/hooks/useCrmLeads';
import { useClinicStaffOptions } from '@/hooks/useClinicStaffOptions';
import { useClinic } from '@/hooks/useClinic';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { usePasswordGate } from '@/hooks/usePasswordGate';
import { formatCurrencyBRL } from '@/lib/currency';
import { cpfFromAnswers } from '@/lib/leadAnswers';
import { contactDisplayName, leadWhatsAppUrl, whatsappContactMessage } from '@/lib/personName';
import { leadSourceLabels, type LeadSource } from '@/types/agenda';
import { CRM_STAGES, type CrmLead, type CrmLeadStage } from '@/types/crm';
import { cn } from '@/lib/utils';

const emptyForm = {
  name: '',
  cpf: '',
  phone: '',
  email: '',
  stage: 'new' as CrmLeadStage,
  lead_source: '' as '' | LeadSource,
  referral_name: '',
  interest: '',
  estimated_value: 0,
  next_follow_up: '',
  notes: '',
  allergies: [] as string[],
  owner_user_id: '',
  lost_reason: '',
};

const formatCPF = (value: string) => {
  const numbers = value.replace(/\D/g, '');
  return numbers
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d)/, '$1.$2')
    .replace(/(\d{3})(\d{1,2})/, '$1-$2')
    .slice(0, 14);
};

export default function Crm() {
  const { user, profile } = useAuth();
  const speakerName = contactDisplayName(profile?.name);
  const { data: leads = [], isLoading, error } = useCrmLeads();
  const { createLead, updateLead, moveLeadStage, deleteLead, convertToPatient } = useCrmLeadMutations();
  const { staff } = useClinicStaffOptions();
  const { clinic } = useClinic();
  const { segment } = useClinicSettings();
  const isGym = segment.id === 'academia';
  const peopleLabel = segment.client?.plural ?? 'Pacientes';
  const { confirmWithPassword, passwordGate } = usePasswordGate();

  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [editing, setEditing] = useState<CrmLead | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [newAllergy, setNewAllergy] = useState('');
  const [dragLeadId, setDragLeadId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<CrmLeadStage | null>(null);
  const [formError, setFormError] = useState('');
  const [whatsappLeadMode, setWhatsappLeadMode] = useState(false);

  const today = startOfDay(new Date());
  const notInstalled = isCrmNotInstalled(error);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return leads;
    return leads.filter((lead) => {
      const answers = lead.answers.map((a) => a.answer).join(' ');
      const hay =
        `${lead.name} ${lead.phone || ''} ${lead.interest || ''} ${lead.ownerName || ''} ${lead.formTitle || ''} ${answers}`.toLowerCase();
      return hay.includes(term);
    });
  }, [leads, search]);

  const byStage = useMemo(() => {
    const map: Record<CrmLeadStage, CrmLead[]> = { new: [], contact: [], scheduled: [], won: [], lost: [] };
    filtered.forEach((lead) => {
      map[lead.stage]?.push(lead);
    });
    return map;
  }, [filtered]);

  const overdueCount = filtered.filter(
    (l) => l.nextFollowUp && !['won', 'lost'].includes(l.stage) && isBefore(parseISO(l.nextFollowUp), today),
  ).length;

  const openCreate = () => {
    setEditing(null);
    setFormError('');
    setWhatsappLeadMode(false);
    setForm({ ...emptyForm, owner_user_id: user?.id || '' });
    setNewAllergy('');
    setDialogOpen(true);
  };

  const openWhatsAppLead = () => {
    setEditing(null);
    setFormError('');
    setWhatsappLeadMode(true);
    setForm({
      ...emptyForm,
      lead_source: 'whatsapp',
      stage: 'new',
      owner_user_id: user?.id || '',
      notes: 'Cadastro manual a partir de atendimento no WhatsApp.',
    });
    setNewAllergy('');
    setDialogOpen(true);
  };

  const handleAddAllergy = () => {
    const value = newAllergy.trim();
    if (value && !form.allergies.includes(value)) {
      setForm((prev) => ({ ...prev, allergies: [...prev.allergies, value] }));
      setNewAllergy('');
    }
  };

  const handleRemoveAllergy = (allergy: string) => {
    setForm((prev) => ({ ...prev, allergies: prev.allergies.filter((a) => a !== allergy) }));
  };

  const openEdit = (lead: CrmLead) => {
    const cpf = cpfFromAnswers(lead.cpf, lead.answers);
    setEditing(lead);
    setFormError('');
    setWhatsappLeadMode(false);
    setForm({
      name: lead.name,
      cpf: cpf ? formatCPF(cpf) : '',
      phone: lead.phone || '',
      email: lead.email || '',
      stage: lead.stage,
      lead_source: lead.leadSource || '',
      referral_name: lead.referralName || '',
      interest: lead.interest || '',
      estimated_value: lead.estimatedValue || 0,
      next_follow_up: lead.nextFollowUp || '',
      notes: lead.notes || '',
      allergies: lead.allergies || [],
      owner_user_id: lead.ownerUserId || '',
      lost_reason: lead.lostReason || '',
    });
    setNewAllergy('');
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.phone.trim() || !form.lead_source) {
      setFormError('Preencha nome, telefone e origem do lead.');
      return;
    }
    setFormError('');
    const payload = {
      name: form.name.trim(),
      cpf: form.cpf.replace(/\D/g, '') ? form.cpf.trim() : null,
      phone: form.phone.trim(),
      email: form.email || null,
      stage: form.stage,
      lead_source: form.lead_source,
      referral_name: form.referral_name || null,
      interest: form.interest || null,
      estimated_value: form.estimated_value > 0 ? form.estimated_value : null,
      next_follow_up: form.next_follow_up || null,
      notes: form.notes || null,
      allergies: form.allergies,
      owner_user_id: form.owner_user_id || user?.id || null,
      lost_reason: form.stage === 'lost' ? form.lost_reason || null : null,
    };

    if (editing) {
      await updateLead.mutateAsync({ id: editing.id, ...payload });
    } else {
      await createLead.mutateAsync(payload);
    }
    setDialogOpen(false);
  };

  const handleConvert = async (lead: CrmLead) => {
    await convertToPatient.mutateAsync({ lead, label: 'Cliente' }).catch(() => undefined);
    setDialogOpen(false);
  };

  const downloadSheet = () => {
    const questions: string[] = [];
    for (const lead of filtered) {
      for (const answer of lead.answers) {
        if (!questions.includes(answer.label)) questions.push(answer.label);
      }
    }
    const headers = [
      'Nome',
      'Telefone',
      'E-mail',
      'CPF',
      'Etapa',
      'Origem',
      'Formulário',
      'Interesse',
      'Chegou em',
      ...questions,
    ];
    const cell = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const lines = [
      headers.map(cell).join(';'),
      ...filtered.map((lead) => {
        const byLabel = new Map(lead.answers.map((answer) => [answer.label, answer.answer]));
        const cpf = cpfFromAnswers(lead.cpf, lead.answers);
        return [
          lead.name,
          lead.phone || '',
          lead.email || '',
          cpf ? formatCPF(cpf) : '',
          CRM_STAGES.find((stage) => stage.id === lead.stage)?.label || lead.stage,
          lead.leadSource ? leadSourceLabels[lead.leadSource] : '',
          lead.formTitle || '',
          lead.interest || '',
          format(parseISO(lead.createdAt), 'dd/MM/yyyy HH:mm'),
          ...questions.map((question) => byLabel.get(question) || ''),
        ]
          .map(cell)
          .join(';');
      }),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `leads-${format(new Date(), 'yyyy-MM-dd')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const actions = (
    <div className="flex flex-wrap gap-2">
      <Button onClick={openCreate} disabled={notInstalled}>
        <Plus className="mr-2 h-4 w-4" />
        Novo lead
      </Button>
      <Button variant="outline" onClick={openWhatsAppLead} disabled={notInstalled}>
        <MessageCircle className="mr-2 h-4 w-4 text-emerald-600" />
        Lead do WhatsApp
      </Button>
      <Button variant="outline" onClick={() => setInboxOpen(true)} disabled={notInstalled}>
        <Link2 className="mr-2 h-4 w-4" />
        Receber leads da Meta
      </Button>
    </div>
  );

  return (
    <AppLayout
      title="Kanban de leads"
      description="Leads dos formulários, botões do Smart Hub e anúncios da Meta. Arraste os cards entre as etapas."
      actions={actions}
    >
      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-5">
          {[1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-64" />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {error ? (
            <Card className="border-amber-200 bg-amber-50">
              <CardContent className="flex gap-3 py-4 text-sm text-amber-900">
                <AlertCircle className="h-5 w-5 shrink-0" />
                <div>
                  {notInstalled ? (
                    <>
                      O Kanban ainda não foi instalado no banco. Execute{' '}
                      <code className="font-mono">supabase/ATUALIZACAO_05_KANBAN_FORMULARIOS.sql</code> no SQL
                      Editor do Supabase.
                    </>
                  ) : (
                    'Não foi possível carregar os leads. Recarregue a página.'
                  )}
                </div>
              </CardContent>
            </Card>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-9"
                placeholder="Buscar por nome, telefone, interesse, formulário ou resposta"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <Button variant="outline" onClick={downloadSheet} disabled={notInstalled || filtered.length === 0}>
              <Download className="mr-2 h-4 w-4" />
              Baixar planilha
            </Button>
            {overdueCount > 0 && (
              <Badge variant="destructive" className="w-fit">
                {overdueCount} follow-up atrasado{overdueCount > 1 ? 's' : ''}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <Link to="/smart-hub/formularios" className="inline-flex items-center gap-1 hover:text-foreground">
              <ClipboardList className="h-3.5 w-3.5" />
              Editar formulários e perguntas
            </Link>
            <Link to="/whatsapp" className="inline-flex items-center gap-1 hover:text-foreground">
              <MessageCircle className="h-3.5 w-3.5" />
              Mensagem automática de WhatsApp para lead novo
            </Link>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {CRM_STAGES.map((stage) => (
              <Card
                key={stage.id}
                className={cn(
                  'border transition-shadow',
                  stage.tone,
                  dragOverStage === stage.id && 'shadow-md ring-2 ring-primary',
                )}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  setDragOverStage(stage.id);
                }}
                onDragLeave={() => {
                  setDragOverStage((current) => (current === stage.id ? null : current));
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  const leadId = e.dataTransfer.getData('text/crm-lead-id');
                  setDragOverStage(null);
                  setDragLeadId(null);
                  if (!leadId) return;
                  const lead = leads.find((l) => l.id === leadId);
                  if (!lead || lead.stage === stage.id) return;
                  moveLeadStage.mutate({ id: leadId, stage: stage.id });
                }}
              >
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between gap-2 text-sm">
                    <span>{stage.label}</span>
                    <Badge variant="secondary">{byStage[stage.id].length}</Badge>
                  </CardTitle>
                  <p className="text-xs text-muted-foreground">{stage.description}</p>
                </CardHeader>
                <CardContent className="max-h-[65vh] min-h-[120px] space-y-2 overflow-y-auto">
                  {byStage[stage.id].length === 0 ? (
                    <p className="py-6 text-center text-xs text-muted-foreground">
                      {dragOverStage === stage.id ? 'Solte aqui' : 'Nenhum lead'}
                    </p>
                  ) : (
                    byStage[stage.id].map((lead) => (
                      <LeadCard
                        key={lead.id}
                        lead={lead}
                        today={today}
                        dragging={dragLeadId === lead.id}
                        clinicName={clinic?.name || (isGym ? 'academia' : 'clínica')}
                        userName={speakerName || ''}
                        onDragStart={() => setDragLeadId(lead.id)}
                        onDragEnd={() => {
                          setDragLeadId(null);
                          setDragOverStage(null);
                        }}
                        onOpen={() => openEdit(lead)}
                        onMove={(next) => moveLeadStage.mutate({ id: lead.id, stage: next })}
                      />
                    ))
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}

      <LeadInboxDialog open={inboxOpen} onOpenChange={setInboxOpen} />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editing ? 'Informações do lead' : whatsappLeadMode ? 'Adicionar lead do WhatsApp' : 'Novo lead'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-1">
            {editing && (editing.formTitle || editing.answers.length > 0) ? (
              <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium">
                  <ClipboardList className="h-4 w-4 shrink-0 text-muted-foreground" />
                  Respostas do formulário
                  {editing.formTitle ? (
                    <span className="min-w-0 break-words font-normal text-muted-foreground">· {editing.formTitle}</span>
                  ) : null}
                </p>
                {editing.answers.length ? (
                  <dl className="space-y-2">
                    {editing.answers.map((a) => (
                      <div key={a.question_id}>
                        <dt className="text-xs text-muted-foreground">{a.label}</dt>
                        <dd className="break-words whitespace-pre-line text-sm">{a.answer}</dd>
                      </div>
                    ))}
                  </dl>
                ) : (
                  <p className="text-xs text-muted-foreground">Sem respostas extras.</p>
                )}
                <p className="text-[11px] text-muted-foreground">
                  Chegou em {format(parseISO(editing.createdAt), "d 'de' MMM 'às' HH:mm", { locale: ptBR })}
                  {editing.utmSource ? ` · campanha: ${editing.utmSource}${editing.utmCampaign ? ` / ${editing.utmCampaign}` : ''}` : ''}
                </p>
              </div>
            ) : null}

            <div className="space-y-2">
              <Label>Nome *</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Nome do lead" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Telefone *</Label>
                <Input
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  placeholder="(11) 99999-9999"
                />
              </div>
              <div className="space-y-2">
                <Label>E-mail</Label>
                <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="opcional" />
              </div>
            </div>
            <div className="space-y-2">
              <Label>CPF</Label>
              <Input
                value={form.cpf}
                onChange={(e) => setForm({ ...form, cpf: formatCPF(e.target.value) })}
                placeholder="000.000.000-00 (opcional)"
                maxLength={14}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Etapa</Label>
                <Select value={form.stage} onValueChange={(v) => setForm({ ...form, stage: v as CrmLeadStage })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CRM_STAGES.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Origem *</Label>
                <Select
                  value={form.lead_source || undefined}
                  onValueChange={(v) => setForm({ ...form, lead_source: v as LeadSource })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione" />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(leadSourceLabels) as LeadSource[]).map((key) => (
                      <SelectItem key={key} value={key}>
                        <LeadSourceLabel source={key} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {formError && <p className="text-sm text-destructive">{formError}</p>}
            {form.lead_source === 'referral' && (
              <div className="space-y-2">
                <Label>Quem indicou</Label>
                <Input value={form.referral_name} onChange={(e) => setForm({ ...form, referral_name: e.target.value })} />
              </div>
            )}
            <div className="space-y-2">
              <Label>Interesse / serviço</Label>
              <Input
                value={form.interest}
                onChange={(e) => setForm({ ...form, interest: e.target.value })}
                placeholder={isGym ? 'Ex.: avaliação física, aluguel de sala' : 'Ex.: avaliação, limpeza, botox'}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label>Valor estimado</Label>
                <CurrencyInput value={form.estimated_value} onValueChange={(v) => setForm({ ...form, estimated_value: v })} />
              </div>
              <div className="space-y-2">
                <Label>Próximo follow-up</Label>
                <DateInput value={form.next_follow_up} onChange={(v) => setForm({ ...form, next_follow_up: v })} />
              </div>
            </div>
            <div className="space-y-2">
              <Label>Responsável</Label>
              <Select
                value={form.owner_user_id || 'none'}
                onValueChange={(v) => setForm({ ...form, owner_user_id: v === 'none' ? '' : v })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Selecione" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem responsável</SelectItem>
                  {staff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {form.stage === 'lost' && (
              <div className="space-y-2">
                <Label>Motivo da perda</Label>
                <Input
                  value={form.lost_reason}
                  onChange={(e) => setForm({ ...form, lost_reason: e.target.value })}
                  placeholder="Ex.: preço, foi para concorrente"
                />
              </div>
            )}
            {!isGym ? (
              <div className="space-y-2">
                <Label>Alergias</Label>
                <div className="flex gap-2">
                  <Input
                    value={newAllergy}
                    onChange={(e) => setNewAllergy(e.target.value)}
                    placeholder="Digite uma alergia"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddAllergy();
                      }
                    }}
                  />
                  <Button type="button" variant="outline" onClick={handleAddAllergy}>
                    <Plus className="h-4 w-4" />
                  </Button>
                </div>
                {form.allergies.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-2">
                    {form.allergies.map((allergy) => (
                      <Badge
                        key={allergy}
                        variant="destructive"
                        className="flex cursor-pointer items-center gap-1"
                        onClick={() => handleRemoveAllergy(allergy)}
                      >
                        {allergy}
                        <X className="h-3 w-3" />
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
            <div className="space-y-2">
              <Label>Observações</Label>
              <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} />
            </div>
          </div>
          <DialogFooter className="flex-wrap gap-2 sm:gap-0">
            {editing && (
              <Button
                variant="destructive"
                className="mr-auto"
                onClick={async () => {
                  const ok = await confirmWithPassword({
                    title: 'Excluir lead',
                    description: `Para excluir "${editing.name}" do Kanban, confirme com a senha da sua conta.`,
                    confirmLabel: 'Excluir',
                  });
                  if (!ok) return;
                  await deleteLead.mutateAsync(editing.id);
                  setDialogOpen(false);
                }}
              >
                Excluir
              </Button>
            )}
            {leadWhatsAppUrl(form.phone, '') ? (
              <Button
                type="button"
                variant="outline"
                className="border-[#25D366]/40 text-[#128C7E] hover:bg-[#25D366]/10 hover:text-[#128C7E]"
                onClick={() => {
                  const url = leadWhatsAppUrl(
                    form.phone,
                    whatsappContactMessage({
                      leadName: form.name || 'olá',
                      userName: speakerName,
                      clinicName: clinic?.name || (isGym ? 'academia' : 'clínica'),
                    }),
                  );
                  if (url) window.open(url, '_blank', 'noopener,noreferrer');
                }}
              >
                <WhatsAppMark className="mr-2 h-4 w-4" />
                WhatsApp
              </Button>
            ) : null}
            {editing && !editing.patientId && editing.stage !== 'lost' ? (
              <Button variant="secondary" disabled={convertToPatient.isPending} onClick={() => void handleConvert(editing)}>
                <UserPlus className="mr-2 h-4 w-4" />
                Cadastrar cliente
              </Button>
            ) : null}
            {editing?.patientId ? (
              <Button variant="secondary" asChild>
                <Link to="/pacientes">
                  <UserCheck className="mr-2 h-4 w-4" />
                  Ver em {peopleLabel}
                </Link>
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleSave}
              disabled={
                !form.name.trim() || !form.phone.trim() || !form.lead_source || createLead.isPending || updateLead.isPending
              }
            >
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {passwordGate}
    </AppLayout>
  );
}

function LeadCard({
  lead,
  today,
  dragging,
  clinicName,
  userName,
  onDragStart,
  onDragEnd,
  onOpen,
  onMove,
}: {
  lead: CrmLead;
  today: Date;
  dragging: boolean;
  clinicName: string;
  userName: string;
  onDragStart: () => void;
  onDragEnd: () => void;
  onOpen: () => void;
  onMove: (stage: CrmLeadStage) => void;
}) {
  const overdue =
    lead.nextFollowUp &&
    !['won', 'lost'].includes(lead.stage) &&
    isBefore(parseISO(lead.nextFollowUp), today);

  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/crm-lead-id', lead.id);
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      className={cn(
        'w-full cursor-grab rounded-lg border bg-background p-3 text-left transition hover:shadow-sm active:cursor-grabbing',
        dragging && 'opacity-50',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 break-words text-sm font-medium leading-tight">{lead.name}</p>
        {lead.estimatedValue != null && lead.estimatedValue > 0 && (
          <span className="shrink-0 text-xs font-semibold text-emerald-700">R$ {formatCurrencyBRL(lead.estimatedValue)}</span>
        )}
      </div>
      {lead.interest && lead.interest !== lead.formTitle ? (
        <p className="mt-1 break-words text-xs text-muted-foreground">{lead.interest}</p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-1">
        {lead.leadSource && <LeadSourceBadge source={lead.leadSource} />}
        {lead.formTitle ? (
          <Badge variant="outline" className="h-auto max-w-full whitespace-normal break-words text-left text-[10px]">
            <ClipboardList className="mr-1 h-3 w-3 shrink-0" />
            {lead.formTitle}
          </Badge>
        ) : null}
        {lead.patientId ? (
          <Badge variant="secondary" className="text-[10px]">
            Cliente
          </Badge>
        ) : null}
        {overdue && (
          <Badge variant="destructive" className="text-[10px]">
            Atrasado
          </Badge>
        )}
      </div>
      {lead.answers.length ? (
        <div className="mt-2 space-y-1 rounded-md bg-muted/50 px-2 py-1.5 text-[11px]">
          {lead.answers.map((a) => (
            <p key={a.question_id} className="break-words">
              <span className="text-muted-foreground">{a.label}:</span> {a.answer}
            </p>
          ))}
        </div>
      ) : null}
      <div className="mt-2 space-y-1 text-[11px] text-muted-foreground">
        {lead.phone && (
          <p className="flex items-center gap-1">
            <Phone className="h-3 w-3" />
            {lead.phone}
          </p>
        )}
        {lead.ownerName && (
          <p className="flex items-center gap-1">
            <UserRound className="h-3 w-3" />
            {lead.ownerName}
          </p>
        )}
        {lead.nextFollowUp && <p>Follow-up: {format(parseISO(lead.nextFollowUp), 'd MMM', { locale: ptBR })}</p>}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1" onClick={(e) => e.stopPropagation()}>
        <CrmLeadQuickActions
          lead={lead}
          clinicName={clinicName}
          userName={userName}
          canEdit
          afterContactStage="contact"
          onEdit={onOpen}
          onMoved={onMove}
        />
        <Select value={lead.stage} onValueChange={(v) => onMove(v as CrmLeadStage)}>
          <SelectTrigger className="h-7 w-[7.5rem] text-xs" aria-label="Mover para etapa">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CRM_STAGES.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
