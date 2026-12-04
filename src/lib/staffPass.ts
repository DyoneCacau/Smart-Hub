export type StaffPassKind = 'cpf' | 'matricula';

export interface StaffPass {
  id: string;
  kind: StaffPassKind;
  code: string;
}

/** CPF fica só com dígitos. Matrícula fica em maiúsculas, sem espaço. */
export function normalizeStaffCode(value: string): string {
  const compact = value.trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
  const digits = compact.replace(/\D/g, '');
  if (digits.length === compact.length) return digits;
  return compact;
}

export function maskStaffCode(kind: StaffPassKind, code: string): string {
  if (kind === 'cpf' && code.length === 11) {
    return `${code.slice(0, 3)}.***.***-${code.slice(9)}`;
  }
  return code;
}
