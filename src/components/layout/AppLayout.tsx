import { Link, useLocation } from 'react-router-dom';
import {
  Building2,
  CalendarDays,
  ClipboardList,
  KanbanSquare,
  LogOut,
  MessageCircle,
  Settings,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useMyAccounts } from '@/hooks/useMyClinic';
import { getHealthSegment } from '@/lib/healthSegments';
import { AccessNotice } from '@/components/layout/AccessNotice';
import { useAccessStatus } from '@/hooks/useAccessStatus';
import { useAuth } from '@/hooks/useAuth';
import { usePermissions } from '@/hooks/usePermissions';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { isCondoSegment } from '@/lib/condoBooking';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { cn } from '@/lib/utils';

function AccountFooter() {
  const { user, signOut } = useAuth();
  if (!isSupabaseConfigured || !user) return null;

  const handleSignOut = () => {
    signOut().catch(() => toast.error('Não foi possível sair. Tente novamente.'));
  };

  return (
    <div className="hidden border-t border-border px-3 py-4 sm:mt-auto sm:block">
      <span className="block truncate px-3 text-xs text-muted-foreground">{user.email}</span>
      <button
        type="button"
        onClick={handleSignOut}
        className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
      >
        <LogOut className="h-4 w-4 shrink-0" />
        Sair
      </button>
    </div>
  );
}

function AccountSwitcher() {
  const { accounts, currentId, selectAccount } = useMyAccounts();
  if (accounts.length < 2 || !currentId) return null;

  return (
    <div className="px-3 pb-3">
      <Select
        value={currentId}
        onValueChange={(clinicId) => {
          selectAccount(clinicId).catch(() => toast.error('Não foi possível trocar de conta.'));
        }}
      >
        <SelectTrigger aria-label="Conta ativa">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {accounts.map((account) => {
            const segmentLabel = getHealthSegment(account.segment).label;
            const name = account.name?.trim() || segmentLabel;
            return (
              <SelectItem key={account.id} value={account.id}>
                {name} · {segmentLabel}
              </SelectItem>
            );
          })}
        </SelectContent>
      </Select>
    </div>
  );
}

function Sidebar() {
  const location = useLocation();
  const { segment, establishmentName } = useClinicSettings();
  const { isSuperAdmin } = useAccessStatus();
  const { can } = usePermissions();

  const condo = isCondoSegment(segment.id);
  const mainNav = [
    ...(isSuperAdmin ? [{ label: 'Superadmin', path: '/admin', icon: ShieldCheck, feature: '' }] : []),
    { label: condo ? 'Reservas' : 'Agenda', path: '/agenda', icon: CalendarDays, feature: 'agenda' },
    { label: segment.client?.plural ?? 'Pacientes', path: '/pacientes', icon: condo ? Building2 : Users, feature: 'pacientes' },
    ...(condo
      ? []
      : [{ label: segment.professional?.plural ?? 'Profissionais', path: '/profissionais', icon: Stethoscope, feature: 'profissionais' }]),
    { label: segment.service.plural, path: '/procedimentos', icon: ClipboardList, feature: 'procedimentos' },
    { label: 'Kanban de leads', path: '/kanban', icon: KanbanSquare, feature: 'crm' },
    { label: 'Smart Hub', path: '/smart-hub', icon: Sparkles, feature: 'smart_hub' },
    { label: 'Conectar API Oficial', path: '/whatsapp', icon: MessageCircle, feature: 'whatsapp' },
    { label: 'Configurações', path: '/configuracoes', icon: Settings, feature: 'configuracoes' },
  ].filter((item) => !item.feature || can(item.feature, 'can_view'));

  return (
    <aside className="border-b border-border bg-card sm:sticky sm:top-0 sm:flex sm:h-screen sm:w-60 sm:shrink-0 sm:flex-col sm:border-b-0 sm:border-r">
      <div className="hidden items-center gap-3 px-5 py-5 sm:flex">
        <img src="/logo-192.png" alt="" className="h-10 w-10 shrink-0" width={40} height={40} />
        <div className="min-w-0">
          <span className="block text-lg font-bold leading-tight tracking-tight">SmartHub</span>
          <span className="block truncate text-xs text-muted-foreground">{establishmentName ?? segment.label}</span>
        </div>
      </div>
      <AccountSwitcher />
      <nav className="overflow-x-auto px-3 py-2 sm:overflow-visible sm:py-0">
        <ul className="flex min-w-max gap-1 sm:min-w-0 sm:flex-col">
          {mainNav.map(({ label, path, icon: Icon }) => {
            const isActive = location.pathname === path || location.pathname.startsWith(`${path}/`);
            return (
              <li key={path}>
                <Link
                  to={path}
                  className={cn(
                    'flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition',
                    isActive
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <AccountFooter />
    </aside>
  );
}

interface AppLayoutProps {
  children: React.ReactNode;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  /** Navegação horizontal exibida no topo da área de conteúdo. */
  topNav?: React.ReactNode;
}

export function AppLayout({ children, title, description, actions, topNav }: AppLayoutProps) {
  return (
    <div className="min-h-screen sm:flex">
      <Sidebar />
      <div className="min-w-0 flex-1">
        <AccessNotice />
        {topNav}
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6">
          <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
              {description && <p className="mt-1 text-muted-foreground">{description}</p>}
            </div>
            {actions}
          </div>
          {children}
        </main>
      </div>
    </div>
  );
}
