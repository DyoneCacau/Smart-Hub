import { useQuery } from '@tanstack/react-query';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import { useAuth } from './useAuth';

export type AccessReason =
  | 'trial'
  | 'active'
  | 'overdue_grace'
  | 'trial_expired'
  | 'overdue'
  | 'blocked'
  | 'cancelled'
  | 'no_subscription'
  | 'not_found'
  | 'superadmin'
  | 'no_clinic'
  | 'not_installed';

export type SubscriptionStatus = 'trial' | 'active' | 'overdue' | 'cancelled';

export interface AccessInfo {
  has_access: boolean;
  reason: AccessReason;
  status?: SubscriptionStatus | null;
  trial_ends_at?: string | null;
  next_due_date?: string | null;
  grace_until?: string | null;
  days_left?: number | null;
  blocked_reason?: string | null;
}

export interface AccessStatus extends AccessInfo {
  invoice_url?: string | null;
  support_whatsapp?: string | null;
  support_email?: string | null;
  /** Superadmin dentro do painel de um cliente (ATUALIZACAO_04). */
  viewing_clinic_id?: string | null;
  viewing_clinic_name?: string | null;
}

/** Função ainda não criada no banco (ATUALIZACAO_03 não executada): não bloqueia ninguém. */
function isMissingFunction(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883';
}

export function useAccessStatus() {
  const { user } = useAuth();
  const enabled = isSupabaseConfigured && !!user?.id;

  const query = useQuery({
    queryKey: ['access-status', user?.id],
    enabled,
    staleTime: 1000 * 60 * 5,
    refetchInterval: 1000 * 60 * 10,
    queryFn: async (): Promise<AccessStatus> => {
      const { data, error } = await remoteDb.rpc('my_access_status');
      if (isMissingFunction(error)) return { has_access: true, reason: 'not_installed' };
      if (error) throw error;
      return data as AccessStatus;
    },
  });

  const isSuperAdmin = query.data?.reason === 'superadmin';
  const viewingClinicId = isSuperAdmin ? (query.data?.viewing_clinic_id ?? null) : null;

  return {
    access: query.data ?? null,
    isLoading: enabled && query.isLoading,
    error: query.error,
    isSuperAdmin,
    viewingClinic: viewingClinicId
      ? { id: viewingClinicId, name: query.data?.viewing_clinic_name || 'Clínica sem nome' }
      : null,
    refetch: query.refetch,
  };
}
