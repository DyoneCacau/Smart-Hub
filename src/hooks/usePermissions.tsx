import { useQuery } from '@tanstack/react-query';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import type { PermissionAction, PermissionFlags } from '@/lib/accessTabs';
import { useAuth } from './useAuth';
import { useClinic } from './useClinic';

export type { PermissionAction };

type PermissionMap = Record<string, PermissionFlags>;

function isMissingFunction(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === 'PGRST202' || error.code === '42883' || /my_tab_permissions/i.test(error.message || '');
}

/** Permissões da pessoa logada. Sem matriz salva, o acesso continua total. */
export function usePermissions() {
  const { user, isSuperAdmin } = useAuth();
  const { clinicId } = useClinic();

  const { data, isLoading } = useQuery({
    queryKey: ['tab-permissions', user?.id, clinicId, isSuperAdmin],
    queryFn: async (): Promise<'full' | PermissionMap> => {
      if (!isSupabaseConfigured || isSuperAdmin) return 'full';
      const { data: payload, error } = await remoteDb.rpc('my_tab_permissions');
      if (error) {
        if (isMissingFunction(error)) return 'full';
        console.warn('[usePermissions]', error.message);
        return 'full';
      }
      if (payload == null) return 'full';
      return payload as PermissionMap;
    },
    enabled: !isSupabaseConfigured || !!user?.id,
  });

  const can = (feature: string, action: PermissionAction): boolean => {
    if (isSuperAdmin) return true;
    if (isLoading || data == null || data === 'full') return true;
    return data[feature]?.[action] === true;
  };

  return {
    permissions: data,
    isLoading,
    can,
    canSeeAllClinicsInAgenda: () => true,
  };
}
