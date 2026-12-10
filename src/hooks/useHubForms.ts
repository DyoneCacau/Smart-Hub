import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import type { HubForm, HubFormInput, PublicHubForm } from '@/types/forms';
import { useClinic } from './useClinic';

const FORM_COLUMNS =
  'id, clinic_id, title, slug, description, questions, ask_email, submit_label, success_message, whatsapp_after_submit, initial_stage, is_active, created_at, updated_at';

/** 42P01 / PGRST205: tabela ainda não criada (ATUALIZACAO_05 não executada). */
export function isFormsNotInstalled(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202' || code === '42883';
}

export function friendlyFormError(error: unknown): string {
  const err = error as { code?: string; message?: string } | null;
  if (err?.code === '23505') return 'Já existe um formulário com esse link. Escolha outro.';
  if (err?.code === '22023' && err.message) return err.message;
  if (isFormsNotInstalled(error)) return 'Execute a ATUALIZACAO_05_KANBAN_FORMULARIOS.sql no Supabase.';
  return 'Não foi possível salvar o formulário.';
}

export function useHubForms() {
  const { clinicId } = useClinic();
  const queryClient = useQueryClient();
  const queryKey = ['hub-forms', clinicId];

  const query = useQuery({
    queryKey,
    enabled: isSupabaseConfigured && !!clinicId,
    retry: (count, error) => !isFormsNotInstalled(error) && count < 2,
    queryFn: async (): Promise<HubForm[]> => {
      const { data, error } = await remoteDb
        .from('smart_hub_forms')
        .select(FORM_COLUMNS)
        .eq('clinic_id', clinicId)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as HubForm[];
    },
  });

  const invalidate = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['hub-forms'] }),
    [queryClient],
  );

  const saveForm = useCallback(
    async (input: HubFormInput, id?: string): Promise<HubForm> => {
      const request = id
        ? remoteDb.from('smart_hub_forms').update(input).eq('id', id)
        : remoteDb.from('smart_hub_forms').insert({ ...input, clinic_id: clinicId });
      const { data, error } = await request.select(FORM_COLUMNS).single();
      if (error) throw error;
      await invalidate();
      return data as HubForm;
    },
    [clinicId, invalidate],
  );

  const deleteForm = useCallback(
    async (id: string) => {
      const { error } = await remoteDb.from('smart_hub_forms').delete().eq('id', id);
      if (error) throw error;
      await invalidate();
    },
    [invalidate],
  );

  return {
    forms: query.data ?? [],
    isLoading: query.isLoading,
    notInstalled: isFormsNotInstalled(query.error),
    error: query.error,
    saveForm,
    deleteForm,
  };
}

export function usePublicHubForm(hubSlug: string | undefined, form: string | undefined) {
  return useQuery({
    queryKey: ['public-hub-form', hubSlug, form],
    enabled: isSupabaseConfigured && !!hubSlug && !!form,
    retry: false,
    queryFn: async (): Promise<PublicHubForm | null> => {
      const { data, error } = await remoteDb.rpc('get_public_smart_hub_form', {
        p_hub_slug: hubSlug,
        p_form: form,
      });
      if (error) throw error;
      return (data as PublicHubForm | null) ?? null;
    },
  });
}

export interface FormSubmitPayload {
  hub_slug: string;
  form: string;
  name: string;
  phone: string;
  email?: string;
  answers: Record<string, string | string[]>;
  website?: string;
  hp?: string;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
}

export interface FormSubmitResult {
  ok: boolean;
  code?: string;
  question_id?: string;
  result?: 'created' | 'updated';
  success_message?: string;
  whatsapp_phone?: string | null;
}

export async function submitHubForm(payload: FormSubmitPayload): Promise<FormSubmitResult> {
  const { data, error } = await remoteDb.rpc('smart_hub_form_submit', { p_payload: payload });
  if (error) throw error;
  return data as FormSubmitResult;
}

export function publicFormPath(hubSlug: string, formSlug: string): string {
  return `/hub/${hubSlug}/formulario/${formSlug}`;
}
