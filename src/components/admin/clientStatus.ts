import type { AccessReason } from '@/hooks/useAccessStatus';

export type ClientGroup = 'trial' | 'active' | 'overdue' | 'no_access';

export const CLIENT_STATUS: Record<AccessReason, { label: string; className: string; group: ClientGroup }> = {
  trial: { label: 'Em teste', className: 'bg-amber-100 text-amber-800', group: 'trial' },
  active: { label: 'Ativo', className: 'bg-emerald-100 text-emerald-800', group: 'active' },
  overdue_grace: { label: 'Em atraso', className: 'bg-orange-100 text-orange-800', group: 'overdue' },
  overdue: { label: 'Suspenso por atraso', className: 'bg-red-100 text-red-800', group: 'no_access' },
  trial_expired: { label: 'Teste vencido', className: 'bg-red-100 text-red-800', group: 'no_access' },
  blocked: { label: 'Bloqueado', className: 'bg-slate-200 text-slate-800', group: 'no_access' },
  cancelled: { label: 'Cancelado', className: 'bg-slate-200 text-slate-700', group: 'no_access' },
  no_subscription: { label: 'Sem assinatura', className: 'bg-slate-200 text-slate-700', group: 'no_access' },
  not_found: { label: '—', className: 'bg-slate-100 text-slate-600', group: 'no_access' },
  superadmin: { label: 'Superadmin', className: 'bg-slate-100 text-slate-600', group: 'active' },
  no_clinic: { label: '—', className: 'bg-slate-100 text-slate-600', group: 'no_access' },
  not_installed: { label: '—', className: 'bg-slate-100 text-slate-600', group: 'active' },
};

export const CLIENT_GROUP_LABELS: Record<ClientGroup | 'all', string> = {
  all: 'Todas as situações',
  trial: 'Em teste',
  active: 'Ativos',
  overdue: 'Em atraso (carência)',
  no_access: 'Sem acesso',
};

export const PAYMENT_STATUS_LABELS: Record<string, { label: string; className: string }> = {
  paid: { label: 'Pago', className: 'bg-emerald-100 text-emerald-800' },
  pending: { label: 'Aguardando', className: 'bg-amber-100 text-amber-800' },
  overdue: { label: 'Vencido', className: 'bg-red-100 text-red-800' },
  refunded: { label: 'Estornado', className: 'bg-slate-200 text-slate-700' },
  cancelled: { label: 'Cancelado', className: 'bg-slate-200 text-slate-700' },
};

export const BILLING_TYPE_LABELS: Record<string, string> = {
  UNDEFINED: 'Cliente escolhe (Pix, boleto ou cartão)',
  PIX: 'Pix',
  BOLETO: 'Boleto',
  CREDIT_CARD: 'Cartão de crédito',
};
