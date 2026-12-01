import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import type { AccessInfo, SubscriptionStatus } from './useAccessStatus';
import { useAccessStatus } from './useAccessStatus';

export interface AdminClient {
  clinic_id: string;
  clinic_name: string;
  segment: string | null;
  is_active: boolean;
  created_at: string;
  owner_id: string;
  owner_name: string | null;
  owner_email: string | null;
  owner_phone: string | null;
  last_sign_in_at: string | null;
  status: SubscriptionStatus | null;
  trial_ends_at: string | null;
  monthly_price: number | string | null;
  next_due_date: string | null;
  billing_method: 'manual' | 'asaas' | null;
  asaas_subscription_id: string | null;
  cpf_cnpj: string | null;
  notes: string | null;
  blocked_reason: string | null;
  access: AccessInfo;
  appointments_total: number;
  appointments_30d: number;
  patients_total: number;
  professionals_total: number;
  hub_slug: string | null;
  hub_published: boolean;
  last_payment_at: string | null;
}

export interface ClientPayment {
  id: string;
  amount: number | string;
  due_date: string | null;
  paid_at: string | null;
  status: 'pending' | 'paid' | 'overdue' | 'refunded' | 'cancelled';
  method: 'manual' | 'asaas';
  billing_type: string | null;
  invoice_url: string | null;
  notes: string | null;
  created_at: string;
}

export interface PlatformSettings {
  trial_days: number;
  overdue_grace_days: number;
  default_monthly_price: number | string;
  support_whatsapp: string | null;
  support_email: string | null;
}

export interface ClientPatch {
  clinic_name?: string;
  is_active?: boolean;
  blocked_reason?: string | null;
  status?: SubscriptionStatus;
  trial_ends_at?: string | null;
  monthly_price?: number;
  next_due_date?: string | null;
  cpf_cnpj?: string | null;
  notes?: string | null;
}

export interface AdminFunctionsConfig {
  asaas_configured: boolean;
  asaas_env: 'sandbox' | 'production';
  webhook_configured: boolean;
}

export class AdminFunctionMissingError extends Error {
  constructor() {
    super('A Edge Function "superadmin" ainda não foi publicada no Supabase.');
  }
}

/** Chama a Edge Function `superadmin` e devolve a mensagem de erro dela, quando houver. */
export async function invokeSuperadmin<T>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('superadmin', { body: { action, ...body } });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const response = error.context as Response;
      if (response.status === 404) throw new AdminFunctionMissingError();
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error ?? `Falha na função (${response.status}).`);
    }
    throw new AdminFunctionMissingError();
  }
  return data as T;
}

export function useSuperAdmin() {
  const { isSuperAdmin } = useAccessStatus();
  const queryClient = useQueryClient();

  const clientsQuery = useQuery({
    queryKey: ['admin-clients'],
    enabled: isSuperAdmin,
    queryFn: async (): Promise<AdminClient[]> => {
      const { data, error } = await remoteDb.rpc('admin_list_clients');
      if (error) throw error;
      return (data ?? []) as AdminClient[];
    },
  });

  const settingsQuery = useQuery({
    queryKey: ['platform-settings'],
    enabled: isSuperAdmin,
    queryFn: async (): Promise<PlatformSettings | null> => {
      const { data, error } = await remoteDb
        .from('platform_settings')
        .select('trial_days, overdue_grace_days, default_monthly_price, support_whatsapp, support_email')
        .maybeSingle();
      if (error) throw error;
      return data as PlatformSettings | null;
    },
  });

  const functionsQuery = useQuery({
    queryKey: ['admin-functions-config'],
    enabled: isSuperAdmin,
    retry: false,
    staleTime: 1000 * 60 * 5,
    queryFn: () => invokeSuperadmin<AdminFunctionsConfig>('config'),
  });

  const refreshClients = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin-clients'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-payments'] }),
      ]),
    [queryClient],
  );

  const updateClient = useCallback(
    async (clinicId: string, patch: ClientPatch) => {
      const { error } = await remoteDb.rpc('admin_update_client', { p_clinic_id: clinicId, p_patch: patch });
      if (error) throw error;
      await refreshClients();
    },
    [refreshClients],
  );

  const registerPayment = useCallback(
    async (clinicId: string, input: { amount: number; paidAt: string; dueDate: string | null; notes: string }) => {
      const { error } = await remoteDb.rpc('admin_register_payment', {
        p_clinic_id: clinicId,
        p_amount: input.amount,
        p_paid_at: input.paidAt,
        p_due_date: input.dueDate || null,
        p_notes: input.notes || null,
      });
      if (error) throw error;
      await refreshClients();
    },
    [refreshClients],
  );

  const saveSettings = useCallback(
    async (next: PlatformSettings) => {
      const { error } = await remoteDb.from('platform_settings').update(next).eq('id', true);
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ['platform-settings'] });
    },
    [queryClient],
  );

  return {
    clients: clientsQuery.data ?? [],
    clientsLoading: clientsQuery.isLoading,
    clientsError: clientsQuery.error,
    settings: settingsQuery.data ?? null,
    functionsConfig: functionsQuery.data ?? null,
    functionsMissing: functionsQuery.error instanceof AdminFunctionMissingError,
    refreshClients,
    updateClient,
    registerPayment,
    saveSettings,
  };
}

export interface ClientAccessLogEntry {
  id: string;
  admin_email: string | null;
  started_at: string;
  ended_at: string | null;
}

function isMissingObject(error: { code?: string } | null): boolean {
  return ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error?.code ?? '');
}

/**
 * Entra no painel do cliente. O app inteiro passa a carregar os dados dele,
 * então a página é recarregada para descartar o cache da clínica anterior.
 */
export async function startClientView(clinicId: string, path = '/agenda'): Promise<void> {
  const { error } = await remoteDb.rpc('admin_view_clinic', { p_clinic_id: clinicId });
  if (isMissingObject(error)) {
    throw new Error('Execute a ATUALIZACAO_04_SUPERADMIN_ACESSO_CLIENTE.sql no Supabase para liberar este recurso.');
  }
  if (error) throw error;
  window.location.assign(path);
}

export async function stopClientView(path = '/admin'): Promise<void> {
  const { error } = await remoteDb.rpc('admin_stop_view');
  if (error) throw error;
  window.location.assign(path);
}

/** Últimos acessos de superadmins ao painel da clínica (vazio se a atualização 04 não foi executada). */
export function useClientAccessLog(clinicId: string | null, limit = 5) {
  return useQuery({
    queryKey: ['admin-access-log', clinicId, limit],
    enabled: !!clinicId,
    queryFn: async (): Promise<ClientAccessLogEntry[]> => {
      const { data, error } = await remoteDb
        .from('superadmin_access_log')
        .select('id, admin_email, started_at, ended_at')
        .eq('clinic_id', clinicId)
        .order('started_at', { ascending: false })
        .limit(limit);
      if (isMissingObject(error)) return [];
      if (error) throw error;
      return (data ?? []) as ClientAccessLogEntry[];
    },
  });
}

export function useClientPayments(clinicId: string | null) {
  return useQuery({
    queryKey: ['admin-payments', clinicId],
    enabled: !!clinicId,
    queryFn: async (): Promise<ClientPayment[]> => {
      const { data, error } = await remoteDb
        .from('clinic_payments')
        .select('id, amount, due_date, paid_at, status, method, billing_type, invoice_url, notes, created_at')
        .eq('clinic_id', clinicId)
        .order('due_date', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as ClientPayment[];
    },
  });
}
