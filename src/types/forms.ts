import type { CrmLeadStage } from './crm';

export type FormQuestionType =
  | 'short_text'
  | 'long_text'
  | 'single_choice'
  | 'multiple_choice'
  | 'number'
  | 'date';

export interface FormQuestion {
  id: string;
  label: string;
  type: FormQuestionType;
  required: boolean;
  options?: string[];
  placeholder?: string;
}

export interface HubForm {
  id: string;
  clinic_id: string;
  title: string;
  slug: string;
  description: string | null;
  questions: FormQuestion[];
  ask_email: boolean;
  submit_label: string;
  success_message: string;
  whatsapp_after_submit: boolean;
  initial_stage: CrmLeadStage;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type HubFormInput = Omit<HubForm, 'id' | 'clinic_id' | 'created_at' | 'updated_at'>;

/** Resposta gravada no card do Kanban (texto da pergunta copiado no envio). */
export interface LeadAnswer {
  question_id: string;
  label: string;
  answer: string;
}

export interface PublicHubForm {
  preview: boolean;
  hub: {
    slug: string;
    title: string;
    logo_url: string | null;
    profile_url: string | null;
    primary_color: string | null;
    secondary_color: string | null;
  };
  form: Pick<
    HubForm,
    'id' | 'slug' | 'title' | 'description' | 'questions' | 'ask_email' | 'submit_label' | 'success_message'
  >;
}

export const FORM_QUESTION_TYPE_LABELS: Record<FormQuestionType, string> = {
  short_text: 'Resposta curta',
  long_text: 'Resposta longa',
  single_choice: 'Escolha uma opção',
  multiple_choice: 'Caixas de seleção (várias)',
  number: 'Número',
  date: 'Data',
};

export function questionHasOptions(type: FormQuestionType): boolean {
  return type === 'single_choice' || type === 'multiple_choice';
}
