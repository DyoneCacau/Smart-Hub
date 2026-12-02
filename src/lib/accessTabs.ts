export type PermissionAction = 'can_view' | 'can_create' | 'can_edit' | 'can_delete';

export interface PermissionFlags {
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
}

export interface AccessTab {
  id: string;
  label: string;
  path: string;
}

/** Abas que o administrador libera, na mesma ordem do menu. */
export const ACCESS_TABS: AccessTab[] = [
  { id: 'agenda', label: 'Agenda', path: '/agenda' },
  { id: 'pacientes', label: 'Pacientes', path: '/pacientes' },
  { id: 'profissionais', label: 'Profissionais', path: '/profissionais' },
  { id: 'procedimentos', label: 'Serviços', path: '/procedimentos' },
  { id: 'crm', label: 'Kanban de leads', path: '/kanban' },
  { id: 'smart_hub', label: 'Smart Hub', path: '/smart-hub' },
  { id: 'whatsapp', label: 'Conectar API Oficial', path: '/whatsapp' },
  { id: 'pagamento', label: 'Pagamento', path: '/configuracoes' },
  { id: 'configuracoes', label: 'Configurações', path: '/configuracoes' },
];

export const PERMISSION_FLAG_OPTIONS: { id: PermissionAction; label: string }[] = [
  { id: 'can_view', label: 'Ver' },
  { id: 'can_create', label: 'Criar' },
  { id: 'can_edit', label: 'Editar' },
  { id: 'can_delete', label: 'Excluir' },
];

export const FULL_FLAGS: PermissionFlags = {
  can_view: true,
  can_create: true,
  can_edit: true,
  can_delete: true,
};

export const EMPTY_FLAGS: PermissionFlags = {
  can_view: false,
  can_create: false,
  can_edit: false,
  can_delete: false,
};

export function fullPermissionMap(): Record<string, PermissionFlags> {
  return Object.fromEntries(ACCESS_TABS.map((tab) => [tab.id, { ...FULL_FLAGS }]));
}

export function flagsOf(value: Partial<PermissionFlags> | null | undefined): PermissionFlags {
  return {
    can_view: value?.can_view === true,
    can_create: value?.can_create === true,
    can_edit: value?.can_edit === true,
    can_delete: value?.can_delete === true,
  };
}
