import { format, parseISO } from 'date-fns';
import { ptBR } from 'date-fns/locale';

export function formatDateBR(iso: string | null | undefined): string {
  if (!iso) return '—';
  return format(parseISO(iso.slice(0, 10)), 'dd/MM/yyyy', { locale: ptBR });
}

export function formatMoneyBR(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function toIso(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function todayIso(): string {
  return toIso(new Date());
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return toIso(new Date(y, m - 1, d + days));
}

export function pluralDays(n: number): string {
  return n === 1 ? '1 dia' : `${n} dias`;
}

/** Endereço público do app. Convites e links de senha não podem cair no localhost. */
const PUBLIC_APP_URL = (
  (import.meta.env.VITE_APP_URL as string | undefined) || 'https://smart-hub-sable.vercel.app'
).replace(/\/$/, '');

/** Destino do e-mail “esqueci minha senha” e dos convites. */
export function passwordResetRedirect(): string {
  return `${PUBLIC_APP_URL}/definir-senha`;
}

/** Troca redirect_to de localhost pelo app publicado, para o cliente abrir em produção. */
export function publicActionLink(actionLink: string | null | undefined): string | null {
  if (!actionLink) return null;
  const target = passwordResetRedirect();
  try {
    const url = new URL(actionLink);
    if (url.searchParams.has('token_hash')) return url.toString();
    const current = url.searchParams.get('redirect_to') ?? '';
    if (/localhost|127\.0\.0\.1/i.test(current) || !current) {
      url.searchParams.set('redirect_to', target);
    }
    return url.toString();
  } catch {
    return actionLink.replace(/http:\/\/localhost:8080\/definir-senha/g, target);
  }
}

/** Link wa.me a partir de um número só com dígitos (com ou sem 55). */
export function supportWhatsAppLink(phone: string | null | undefined, text: string): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  const full = digits.length <= 11 ? `55${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}
