function field(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, '0')}${value}`;
}

function pixText(value: string, max: number): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .toUpperCase()
    .slice(0, max);
}

/** CRC16-CCITT do BR Code. */
function crc16(payload: string): string {
  let crc = 0xffff;
  for (let index = 0; index < payload.length; index += 1) {
    crc ^= payload.charCodeAt(index) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1;
      crc &= 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/** CPF, CNPJ e celular ficam no formato que o Pix aceita. E-mail e chave aleatória seguem como foram digitados. */
export function normalizePixKey(raw: string): string {
  const key = raw.trim();
  if (!key || key.includes('@')) return key;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) return key.toLowerCase();
  const digits = key.replace(/\D/g, '');
  if (/[./]/.test(key) && (digits.length === 11 || digits.length === 14)) return digits;
  const looksLikePhone = key.startsWith('+') || /[()\s]/.test(key);
  if (looksLikePhone || digits.length === 10 || digits.length === 12 || digits.length === 13) {
    if (digits.length === 10 || digits.length === 11) return `+55${digits}`;
    if ((digits.length === 12 || digits.length === 13) && digits.startsWith('55')) return `+${digits}`;
  }
  if (digits.length === 11 || digits.length === 14) return digits;
  return key;
}

/** Mostra só o começo e o fim. O meio fica oculto para quem está olhando a tela. */
export function maskPixKey(raw: string): string {
  const key = normalizePixKey(raw);
  if (!key) return '';
  if (key.includes('@')) {
    const [user, domain = ''] = key.split('@');
    const parts = domain.split('.');
    const tld = parts.pop() || '';
    const host = parts.join('.');
    const hide = (value: string) =>
      value.length <= 1 ? '*' : `${value.slice(0, 1)}${'*'.repeat(Math.min(4, Math.max(2, value.length - 1)))}`;
    return `${hide(user)}@${host ? hide(host) : '*'}.${tld || '***'}`;
  }
  const digits = key.replace(/\D/g, '');
  if (key.startsWith('+') && digits.length >= 6) {
    return `+${digits.slice(0, 2)} ${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-2)}`;
  }
  if (/^\d{11}$/.test(key)) return `${key.slice(0, 3)}.***.***-${key.slice(-2)}`;
  if (/^\d{14}$/.test(key)) return `${key.slice(0, 2)}.***.***/****-${key.slice(-2)}`;
  if (key.length <= 4) return '*'.repeat(key.length);
  return `${key.slice(0, 2)}${'*'.repeat(Math.min(8, key.length - 4))}${key.slice(-2)}`;
}

/** Pix copia e cola estático. O valor vai para a chave da academia. */
export function pixCopiaECola(input: {
  key: string;
  merchantName: string;
  merchantCity?: string;
  amount: number;
}): string | null {
  const key = normalizePixKey(input.key);
  if (!key || input.amount <= 0) return null;
  const merchant = field('00', 'br.gov.bcb.pix') + field('01', key);
  const withoutCrc = [
    field('00', '01'),
    field('26', merchant),
    field('52', '0000'),
    field('53', '986'),
    field('54', input.amount.toFixed(2)),
    field('58', 'BR'),
    field('59', pixText(input.merchantName, 25) || 'ACADEMIA'),
    field('60', pixText(input.merchantCity || 'BRASIL', 15) || 'BRASIL'),
    field('62', field('05', '***')),
    '6304',
  ].join('');
  return withoutCrc + crc16(withoutCrc);
}
