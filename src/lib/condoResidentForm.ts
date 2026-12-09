import { CONDO_COMPANION_RELATIONS, CONDO_OCCUPANCY_LABELS } from '@/lib/condoBooking';
import type { FormQuestion } from '@/types/forms';

/** Mesmos campos do cadastro de morador, para o formulário público. */
export const CONDO_RESIDENT_FORM_QUESTIONS: FormQuestion[] = [
  { id: 'condo_name', label: 'Nome completo', type: 'short_text', required: true, placeholder: 'Maria da Silva' },
  {
    id: 'condo_phone',
    label: 'Telefone / WhatsApp',
    type: 'short_text',
    required: true,
    placeholder: '(11) 99999-9999',
  },
  { id: 'condo_phone2', label: 'Telefone 2', type: 'short_text', required: false, placeholder: '(11) 98888-8888' },
  { id: 'condo_cpf', label: 'CPF (opcional)', type: 'short_text', required: false, placeholder: '000.000.000-00' },
  { id: 'condo_birth', label: 'Data de nascimento', type: 'date', required: false },
  { id: 'condo_block', label: 'Bloco', type: 'short_text', required: true, placeholder: 'Ex.: A, Torre 2' },
  { id: 'condo_apartment', label: 'Apartamento', type: 'short_text', required: true, placeholder: 'Ex.: 101' },
  { id: 'condo_floor', label: 'Andar', type: 'short_text', required: false, placeholder: 'Se precisar, ex.: 3' },
  {
    id: 'condo_address',
    label: 'Endereço',
    type: 'short_text',
    required: false,
    placeholder: 'Rua, número, bairro, cidade - UF',
  },
  {
    id: 'condo_occupancy',
    label: 'Você é',
    type: 'single_choice',
    required: true,
    options: [CONDO_OCCUPANCY_LABELS.owner, CONDO_OCCUPANCY_LABELS.tenant],
  },
  {
    id: 'condo_companion_relation',
    label: 'Parentesco da outra pessoa',
    type: 'single_choice',
    required: false,
    options: [...CONDO_COMPANION_RELATIONS],
  },
  {
    id: 'condo_companion_name',
    label: 'Nome da outra pessoa',
    type: 'short_text',
    required: false,
    placeholder: 'Esposa, esposo, filho… deixe em branco se não houver',
  },
  {
    id: 'condo_companion_phone',
    label: 'Telefone da outra pessoa',
    type: 'short_text',
    required: false,
    placeholder: '(11) 97777-7777',
  },
];

export const CONDO_RESIDENT_FORM_DESCRIPTION =
  'Preencha uma vez. Os dados entram no Kanban e no cadastro de moradores. A outra pessoa é opcional.';

export const CONDO_RESIDENT_FORM_SUCCESS =
  'Cadastro recebido. O morador já entrou na lista do condomínio.';
