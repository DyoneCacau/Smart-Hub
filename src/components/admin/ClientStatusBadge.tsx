import type { AccessInfo } from '@/hooks/useAccessStatus';
import { pluralDays } from '@/lib/accessFormat';
import { cn } from '@/lib/utils';
import { CLIENT_STATUS } from './clientStatus';

export function ClientStatusBadge({ access, showDays = false }: { access: AccessInfo; showDays?: boolean }) {
  const meta = CLIENT_STATUS[access.reason] ?? CLIENT_STATUS.not_found;
  const days = access.days_left;
  const suffix =
    showDays && days != null && (access.reason === 'trial' || access.reason === 'overdue_grace')
      ? ` · ${days === 0 ? 'último dia' : `${pluralDays(days)}`}`
      : '';

  return (
    <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium', meta.className)}>
      {meta.label}
      {suffix}
    </span>
  );
}
