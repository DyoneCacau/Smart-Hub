import { Navigate, Outlet } from 'react-router-dom';
import { usePermissions } from '@/hooks/usePermissions';

/** Esconde a rota quando o administrador não liberou a aba para este usuário. */
export function RequireFeature({ feature }: { feature: string }) {
  const { can, isLoading } = usePermissions();
  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">Carregando…</div>
    );
  }
  if (!can(feature, 'can_view')) return <Navigate to="/" replace />;
  return <Outlet />;
}
