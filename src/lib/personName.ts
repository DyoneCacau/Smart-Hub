export function splitPersonName(full: string | null | undefined): { first: string; last: string } {
  const clean = (full || '').trim();
  if (!clean || clean.includes('@')) return { first: '', last: '' };
  const [first, ...rest] = clean.split(/\s+/);
  return { first: first || '', last: rest.join(' ') };
}

export function joinPersonName(first: string, last: string): string {
  return [first.trim(), last.trim()].filter(Boolean).join(' ');
}

/** Nome para mensagem. E-mail não entra no lugar do nome. */
export function contactDisplayName(name: string | null | undefined): string | null {
  const clean = (name || '').trim();
  if (!clean || clean.includes('@')) return null;
  return clean;
}

export function whatsappContactMessage(input: {
  leadName: string;
  userName: string | null;
  clinicName: string;
}): string {
  const lead = input.leadName.trim() || 'olá';
  const clinic = input.clinicName.trim() || 'nossa equipe';
  const speaker = input.userName
    ? `Sou ${input.userName} da ${clinic}`
    : `Sou da ${clinic}`;
  return `Olá, ${lead}! ${speaker}. Recebemos seu contato e gostaria de dar continuidade ao atendimento.`;
}
