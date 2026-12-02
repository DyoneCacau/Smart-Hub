import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { isSupabaseConfigured, supabasePublicUrl } from '@/integrations/supabase/client';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import { useClinic } from './useClinic';
import { useAuth } from './useAuth';
import { toast } from 'sonner';
import { cpfFromAnswers } from '@/lib/leadAnswers';
import type { CrmLead, CrmLeadInput, CrmLeadStage } from '@/types/crm';
import type { LeadAnswer } from '@/types/forms';
import type { LeadSource } from '@/types/agenda';

type CrmLeadRow = {
  id: string;
  clinic_id: string;
  name: string;
  cpf: string | null;
  phone: string | null;
  email: string | null;
  stage: CrmLeadStage;
  lead_source: LeadSource | null;
  referral_name: string | null;
  interest: string | null;
  estimated_value: number | null;
  next_follow_up: string | null;
  notes: string | null;
  allergies: string[] | null;
  owner_user_id: string | null;
  patient_id: string | null;
  appointment_id: string | null;
  lost_reason: string | null;
  integration_id: string | null;
  external_lead_id: string | null;
  hub_id: string | null;
  form_id: string | null;
  form_title: string | null;
  answers: LeadAnswer[] | null;
  utm_source: string | null;
  utm_campaign: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const LEAD_COLUMNS = [
  'id',
  'clinic_id',
  'name',
  'cpf',
  'phone',
  'email',
  'stage',
  'lead_source',
  'referral_name',
  'interest',
  'estimated_value',
  'next_follow_up',
  'notes',
  'allergies',
  'owner_user_id',
  'patient_id',
  'appointment_id',
  'lost_reason',
  'integration_id',
  'external_lead_id',
  'hub_id',
  'form_id',
  'form_title',
  'answers',
  'utm_source',
  'utm_campaign',
  'created_by',
  'created_at',
  'updated_at',
].join(', ');

/** 42P01 / PGRST205: tabela ainda não criada (ATUALIZACAO_05 não executada). */
export function isCrmNotInstalled(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || code === '42883' || code === '42703';
}

function mapRow(row: CrmLeadRow, ownerName?: string | null): CrmLead {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    name: row.name,
    cpf: row.cpf ?? null,
    phone: row.phone,
    email: row.email,
    stage: row.stage,
    leadSource: row.lead_source,
    referralName: row.referral_name,
    interest: row.interest,
    estimatedValue: row.estimated_value == null ? null : Number(row.estimated_value),
    nextFollowUp: row.next_follow_up,
    notes: row.notes,
    allergies: row.allergies ?? [],
    ownerUserId: row.owner_user_id,
    ownerName: ownerName ?? null,
    patientId: row.patient_id,
    appointmentId: row.appointment_id,
    lostReason: row.lost_reason,
    integrationId: row.integration_id ?? null,
    externalLeadId: row.external_lead_id ?? null,
    formId: row.form_id ?? null,
    formTitle: row.form_title ?? null,
    answers: Array.isArray(row.answers) ? row.answers : [],
    utmSource: row.utm_source ?? null,
    utmCampaign: row.utm_campaign ?? null,
    automatic: !row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Propaga o nome do lead para o paciente vinculado (crm_leads.patient_id).
 * Silencioso: falha aqui não pode impedir a atualização do lead.
 */
async function syncNameToLinkedPatient(patientId: string, name: string) {
  const { error } = await remoteDb.from('patients').update({ name }).eq('id', patientId);
  if (error) {
    console.error('Failed to sync lead name to linked patient', error);
  }
}

export function useCrmLeads() {
  const { clinicId } = useClinic();
  const { user, profile } = useAuth();

  return useQuery({
    queryKey: ['crm-leads', clinicId],
    enabled: isSupabaseConfigured && !!clinicId,
    retry: (count, error) => !isCrmNotInstalled(error) && count < 2,
    // Leads do formulário e da Meta aparecem sem recarregar a página.
    refetchInterval: 30_000,
    queryFn: async () => {
      const { data, error } = await remoteDb
        .from('crm_leads')
        .select(LEAD_COLUMNS)
        .eq('clinic_id', clinicId)
        .order('updated_at', { ascending: false });
      if (error) throw error;

      const ownerName = profile?.name || user?.email || 'Responsável';
      return ((data ?? []) as unknown as CrmLeadRow[]).map((row) =>
        mapRow(row, row.owner_user_id ? (row.owner_user_id === user?.id ? ownerName : 'Responsável') : null),
      );
    },
  });
}

export function useCrmLeadMutations() {
  const { clinicId } = useClinic();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['crm-leads'] });
  };

  const createLead = useMutation({
    mutationFn: async (input: CrmLeadInput) => {
      if (!clinicId || !user?.id) throw new Error('Clínica ou usuário não identificado');
      if (!input.name?.trim()) throw new Error('Nome do lead é obrigatório');

      const { data, error } = await remoteDb
        .from('crm_leads')
        .insert({
          clinic_id: clinicId,
          name: input.name.trim(),
          cpf: input.cpf?.trim() || null,
          phone: input.phone?.trim() || null,
          email: input.email?.trim() || null,
          stage: input.stage || 'new',
          lead_source: input.lead_source ?? null,
          referral_name: input.referral_name?.trim() || null,
          interest: input.interest?.trim() || null,
          estimated_value: input.estimated_value ?? null,
          next_follow_up: input.next_follow_up || null,
          notes: input.notes?.trim() || null,
          allergies: input.allergies ?? [],
          owner_user_id: input.owner_user_id || user.id,
          patient_id: input.patient_id ?? null,
          lost_reason: input.lost_reason?.trim() || null,
          // Card criado à mão: não dispara a mensagem de lead novo.
          created_by: user.id,
        })
        .select(LEAD_COLUMNS)
        .single();

      if (error) throw error;
      return mapRow(data as unknown as CrmLeadRow);
    },
    onSuccess: () => {
      invalidate();
      toast.success('Lead criado no Kanban');
    },
    onError: (err: { message?: string; code?: string }) => {
      toast.error(
        isCrmNotInstalled(err)
          ? 'Execute a ATUALIZACAO_05_KANBAN_FORMULARIOS.sql no Supabase.'
          : err.message || 'Erro ao criar lead.',
      );
    },
  });

  const updateLead = useMutation({
    mutationFn: async ({ id, ...input }: CrmLeadInput & { id: string }) => {
      const payload: Record<string, unknown> = {};
      if (input.name != null) payload.name = input.name.trim();
      if (input.cpf !== undefined) payload.cpf = input.cpf?.trim() || null;
      if (input.phone !== undefined) payload.phone = input.phone?.trim() || null;
      if (input.email !== undefined) payload.email = input.email?.trim() || null;
      if (input.stage !== undefined) payload.stage = input.stage;
      if (input.lead_source !== undefined) payload.lead_source = input.lead_source;
      if (input.referral_name !== undefined) payload.referral_name = input.referral_name?.trim() || null;
      if (input.interest !== undefined) payload.interest = input.interest?.trim() || null;
      if (input.estimated_value !== undefined) payload.estimated_value = input.estimated_value;
      if (input.next_follow_up !== undefined) payload.next_follow_up = input.next_follow_up || null;
      if (input.notes !== undefined) payload.notes = input.notes?.trim() || null;
      if (input.allergies !== undefined) payload.allergies = input.allergies;
      if (input.owner_user_id !== undefined) payload.owner_user_id = input.owner_user_id;
      if (input.patient_id !== undefined) payload.patient_id = input.patient_id;
      if (input.appointment_id !== undefined) payload.appointment_id = input.appointment_id;
      if (input.lost_reason !== undefined) payload.lost_reason = input.lost_reason?.trim() || null;

      const { data, error } = await remoteDb
        .from('crm_leads')
        .update(payload)
        .eq('id', id)
        .select(LEAD_COLUMNS)
        .single();

      if (error) throw error;
      const updated = mapRow(data as unknown as CrmLeadRow);

      if (typeof payload.name === 'string' && updated.patientId) {
        await syncNameToLinkedPatient(updated.patientId, payload.name);
      }

      return updated;
    },
    onSuccess: () => {
      invalidate();
      toast.success('Lead atualizado');
    },
    onError: (err: { message?: string }) => {
      toast.error(err.message || 'Erro ao atualizar lead');
    },
  });

  const moveLeadStage = useMutation({
    mutationFn: async ({ id, stage, lostReason }: { id: string; stage: CrmLeadStage; lostReason?: string }) => {
      const payload: Record<string, unknown> = {
        stage,
        lost_reason: stage === 'lost' ? lostReason?.trim() || null : null,
      };
      const { error } = await remoteDb.from('crm_leads').update(payload).eq('id', id);
      if (error) throw error;
      return { id, stage };
    },
    // Move o card na hora; se o servidor recusar, volta ao recarregar.
    onMutate: async ({ id, stage }) => {
      await queryClient.cancelQueries({ queryKey: ['crm-leads', clinicId] });
      queryClient.setQueryData<CrmLead[]>(['crm-leads', clinicId], (prev) =>
        prev?.map((lead) => (lead.id === id ? { ...lead, stage } : lead)),
      );
    },
    onError: () => toast.error('Erro ao mover lead'),
    onSettled: invalidate,
  });

  const deleteLead = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await remoteDb.from('crm_leads').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      invalidate();
      toast.success('Lead removido');
    },
    onError: () => toast.error('Erro ao remover lead'),
  });

  /** Cria o cadastro (paciente ou cliente) com os dados do card e vincula. */
  const convertToPatient = useMutation({
    mutationFn: async ({ lead, label }: { lead: CrmLead; label: string }) => {
      if (!clinicId) throw new Error('Clínica não identificada');
      const answers = lead.answers.map((a) => `${a.label}: ${a.answer}`);
      const notes = [
        lead.interest ? `Interesse: ${lead.interest}` : null,
        lead.formTitle ? `Formulário: ${lead.formTitle}` : null,
        ...answers,
        lead.notes || null,
      ]
        .filter(Boolean)
        .join('\n');
      const cpf = cpfFromAnswers(lead.cpf, lead.answers);
      const { data, error } = await remoteDb
        .from('patients')
        .insert({
          clinic_id: clinicId,
          name: lead.name,
          cpf,
          phone: lead.phone || '',
          email: lead.email || null,
          clinical_notes: notes || null,
          allergies: lead.allergies,
          status: 'active',
        })
        .select('id')
        .single();
      if (error) throw error;
      const patientId = (data as { id: string }).id;
      const { error: linkError } = await remoteDb
        .from('crm_leads')
        .update({ patient_id: patientId, ...(cpf ? { cpf } : {}) })
        .eq('id', lead.id);
      if (linkError) throw linkError;
      return patientId;
    },
    onSuccess: (_id, { label }) => {
      invalidate();
      queryClient.invalidateQueries({ queryKey: ['collection', 'patients'] });
      toast.success(`${label} cadastrado a partir do lead`);
    },
    onError: (_error, { label }) => toast.error(`Não foi possível cadastrar o ${label.toLowerCase()}`),
  });

  return { createLead, updateLead, moveLeadStage, deleteLead, convertToPatient };
}

export interface LeadInbox {
  token: string;
  last_received_at: string | null;
}

/** Link de recebimento de leads (Meta via Zapier/Make): .../functions/v1/leads-webhook?token=... */
export function useLeadInbox(enabled: boolean) {
  const { clinicId } = useClinic();
  const queryClient = useQueryClient();
  const queryKey = ['crm-lead-inbox', clinicId];

  const query = useQuery({
    queryKey,
    enabled: enabled && isSupabaseConfigured && !!clinicId,
    retry: false,
    queryFn: async (): Promise<LeadInbox> => {
      const { data, error } = await remoteDb.rpc('crm_lead_inbox_token', { p_clinic_id: clinicId });
      if (error) throw error;
      return data as LeadInbox;
    },
  });

  const rotate = useMutation({
    mutationFn: async () => {
      const { data, error } = await remoteDb.rpc('crm_lead_inbox_token', {
        p_clinic_id: clinicId,
        p_rotate: true,
      });
      if (error) throw error;
      return data as LeadInbox;
    },
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
      toast.success('Link trocado. Atualize o link no Zapier/Make.');
    },
    onError: () => toast.error('Não foi possível trocar o link'),
  });

  const baseUrl = supabasePublicUrl.replace(/\/$/, '');
  const url = query.data?.token && baseUrl ? `${baseUrl}/functions/v1/leads-webhook?token=${query.data.token}` : null;

  return {
    url,
    lastReceivedAt: query.data?.last_received_at ?? null,
    isLoading: query.isLoading,
    notInstalled: isCrmNotInstalled(query.error),
    error: query.error,
    rotate,
  };
}
