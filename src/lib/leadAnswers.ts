import type { LeadAnswer } from '@/types/forms';

/** CPF informado numa pergunta do formulário, quando o campo do lead ainda está vazio. */
export function cpfFromAnswers(cpf: string | null | undefined, answers: LeadAnswer[]): string | null {
  const direct = (cpf || '').replace(/\D/g, '');
  if (direct.length === 11) return direct;
  for (const answer of answers) {
    if (!/cpf/i.test(answer.label)) continue;
    const digits = answer.answer.replace(/\D/g, '');
    if (digits.length === 11) return digits;
  }
  return null;
}
