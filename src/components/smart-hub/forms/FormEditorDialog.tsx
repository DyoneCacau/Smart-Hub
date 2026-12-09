import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { friendlyFormError } from '@/hooks/useHubForms';
import {
  CONDO_RESIDENT_FORM_DESCRIPTION,
  CONDO_RESIDENT_FORM_QUESTIONS,
  CONDO_RESIDENT_FORM_SUCCESS,
} from '@/lib/condoResidentForm';
import { createLocalId } from '@/lib/localStore';
import { normalizeSlug } from '@/services/smartHub/slugUtils';
import { CRM_STAGES, type CrmLeadStage } from '@/types/crm';
import {
  FORM_QUESTION_TYPE_LABELS,
  questionHasOptions,
  type FormQuestion,
  type FormQuestionType,
  type HubForm,
  type HubFormInput,
} from '@/types/forms';

const QUESTION_TYPES = Object.keys(FORM_QUESTION_TYPE_LABELS) as FormQuestionType[];

const DEFAULT_FORM: HubFormInput = {
  title: '',
  slug: '',
  description: '',
  questions: [],
  ask_email: false,
  submit_label: 'Enviar',
  success_message: 'Recebemos suas respostas! Em breve entraremos em contato.',
  whatsapp_after_submit: false,
  initial_stage: 'new',
  is_active: true,
};

/** Opções ficam como texto (uma por linha) enquanto o dono digita. */
type DraftQuestion = FormQuestion & { optionsText: string };

function toDraft(question: FormQuestion): DraftQuestion {
  return { ...question, optionsText: (question.options ?? []).join('\n') };
}

function newQuestion(): DraftQuestion {
  return { id: createLocalId(), label: '', type: 'short_text', required: false, optionsText: '' };
}

function parseOptions(text: string): string[] {
  return Array.from(new Set(text.split('\n').map((o) => o.trim()).filter(Boolean)));
}

interface FormEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: HubForm | null;
  hubSlug: string | null;
  onSave: (input: HubFormInput, id?: string) => Promise<unknown>;
}

export function FormEditorDialog({ open, onOpenChange, form, hubSlug, onSave }: FormEditorDialogProps) {
  const { segment } = useClinicSettings();
  const isCondo = segment.id === 'condominio';
  const place = segment.id === 'academia' ? 'academia' : isCondo ? 'condomínio' : 'clínica';
  const condoStarter: HubFormInput | null =
    !form && isCondo
      ? {
          ...DEFAULT_FORM,
          title: 'Cadastro de morador',
          slug: 'cadastro-de-morador',
          description: CONDO_RESIDENT_FORM_DESCRIPTION,
          questions: CONDO_RESIDENT_FORM_QUESTIONS,
          ask_email: true,
          success_message: CONDO_RESIDENT_FORM_SUCCESS,
        }
      : null;
  const initial = form ?? condoStarter ?? DEFAULT_FORM;
  const [values, setValues] = useState<Omit<HubFormInput, 'questions'>>({
    title: initial.title,
    slug: initial.slug,
    description: initial.description ?? '',
    ask_email: initial.ask_email,
    submit_label: initial.submit_label,
    success_message: initial.success_message,
    whatsapp_after_submit: initial.whatsapp_after_submit,
    initial_stage: initial.initial_stage,
    is_active: initial.is_active,
  });
  const [questions, setQuestions] = useState<DraftQuestion[]>(
    (form ?? condoStarter)?.questions.map(toDraft) ?? [newQuestion()],
  );
  const [slugTouched, setSlugTouched] = useState(Boolean(form));
  const [saving, setSaving] = useState(false);

  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) =>
    setValues((prev) => ({ ...prev, [key]: value }));

  const updateQuestion = (id: string, patch: Partial<DraftQuestion>) =>
    setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));

  const moveQuestion = (index: number, delta: number) =>
    setQuestions((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });

  const handleTitle = (title: string) => {
    setValues((prev) => ({ ...prev, title, slug: slugTouched ? prev.slug : normalizeSlug(title) }));
  };

  const save = async () => {
    if (!values.title.trim()) {
      toast.error('Dê um nome ao formulário.');
      return;
    }
    const finalQuestions: FormQuestion[] = [];
    for (const [index, q] of questions.entries()) {
      if (!q.label.trim()) {
        toast.error(`Escreva o texto da pergunta ${index + 1}.`);
        return;
      }
      const options = parseOptions(q.optionsText);
      if (questionHasOptions(q.type) && options.length === 0) {
        toast.error(`Informe as opções da pergunta "${q.label.trim()}".`);
        return;
      }
      finalQuestions.push({
        id: q.id,
        label: q.label.trim(),
        type: q.type,
        required: q.required,
        ...(questionHasOptions(q.type) ? { options } : {}),
        ...(q.placeholder?.trim() ? { placeholder: q.placeholder.trim() } : {}),
      });
    }

    setSaving(true);
    try {
      await onSave(
        {
          ...values,
          title: values.title.trim(),
          slug: normalizeSlug(values.slug || values.title),
          description: values.description?.trim() || null,
          submit_label: values.submit_label.trim() || 'Enviar',
          success_message: values.success_message.trim() || DEFAULT_FORM.success_message,
          questions: finalQuestions,
        },
        form?.id,
      );
      toast.success('Formulário salvo');
      onOpenChange(false);
    } catch (err) {
      toast.error(friendlyFormError(err));
    } finally {
      setSaving(false);
    }
  };

  const linkPrefix = `${window.location.origin}/hub/${hubSlug ?? 'sua-pagina'}/formulario/`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="shrink-0 border-b px-5 py-4 text-left">
          <DialogTitle>{form ? 'Editar formulário' : 'Novo formulário'}</DialogTitle>
          <DialogDescription>
            Escolha as perguntas que o seu cliente vai responder. Cada envio vira um card no Kanban.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
          <section className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="form-title">Nome do formulário *</Label>
              <Input
                id="form-title"
                value={values.title}
                onChange={(e) => handleTitle(e.target.value)}
                placeholder="Ex.: Avaliação gratuita"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="form-slug">Link</Label>
              <div className="flex items-center overflow-hidden rounded-md border focus-within:ring-2 focus-within:ring-ring">
                <span className="hidden max-w-[55%] truncate bg-muted px-2 py-2 text-xs text-muted-foreground sm:block">
                  {linkPrefix}
                </span>
                <input
                  id="form-slug"
                  className="min-w-0 flex-1 bg-transparent px-2 py-2 text-sm outline-none"
                  value={values.slug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    set('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'));
                  }}
                  placeholder="avaliacao-gratuita"
                />
              </div>
              {form && (
                <p className="text-xs text-muted-foreground">
                  Se mudar o link, quem tiver o endereço antigo não vai conseguir abrir. Os botões continuam funcionando.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="form-description">Texto de apresentação</Label>
              <Textarea
                id="form-description"
                rows={2}
                value={values.description ?? ''}
                onChange={(e) => set('description', e.target.value)}
                placeholder="Ex.: Responda rapidinho e a nossa equipe chama você no WhatsApp."
              />
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Dados de contato</h3>
                <p className="text-xs text-muted-foreground">Nome e WhatsApp são sempre pedidos, para o card do Kanban.</p>
              </div>
              {isCondo ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuestions(CONDO_RESIDENT_FORM_QUESTIONS.map(toDraft));
                    set('ask_email', true);
                    set('description', values.description?.trim() ? values.description : CONDO_RESIDENT_FORM_DESCRIPTION);
                    set('success_message', CONDO_RESIDENT_FORM_SUCCESS);
                  }}
                >
                  Campos do morador
                </Button>
              ) : null}
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <Label htmlFor="form-email" className="font-normal">
                Pedir e-mail (opcional para o cliente)
              </Label>
              <Switch id="form-email" checked={values.ask_email} onCheckedChange={(v) => set('ask_email', v)} />
            </div>
          </section>

          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Perguntas</h3>
              <span className="text-xs text-muted-foreground">{questions.length} de 30</span>
            </div>

            {questions.map((q, index) => (
              <div key={q.id} className="space-y-3 rounded-lg border bg-card p-3">
                <div className="flex items-start gap-2">
                  <span className="mt-2 w-5 shrink-0 text-sm font-medium text-muted-foreground">{index + 1}.</span>
                  <Input
                    value={q.label}
                    onChange={(e) => updateQuestion(q.id, { label: e.target.value })}
                    placeholder="Escreva a pergunta"
                    aria-label={`Texto da pergunta ${index + 1}`}
                  />
                  <div className="flex shrink-0">
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-8" disabled={index === 0} onClick={() => moveQuestion(index, -1)} aria-label="Subir pergunta">
                      <ArrowUp className="h-4 w-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-8" disabled={index === questions.length - 1} onClick={() => moveQuestion(index, 1)} aria-label="Descer pergunta">
                      <ArrowDown className="h-4 w-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-9 w-8" onClick={() => setQuestions((prev) => prev.filter((p) => p.id !== q.id))} aria-label="Remover pergunta">
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 pl-7">
                  <Select value={q.type} onValueChange={(v) => updateQuestion(q.id, { type: v as FormQuestionType })}>
                    <SelectTrigger className="h-9 w-56">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {QUESTION_TYPES.map((t) => (
                        <SelectItem key={t} value={t}>
                          {FORM_QUESTION_TYPE_LABELS[t]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-2 text-sm">
                    <Switch checked={q.required} onCheckedChange={(v) => updateQuestion(q.id, { required: v })} />
                    Obrigatória
                  </label>
                </div>
                {questionHasOptions(q.type) ? (
                  <div className="space-y-1 pl-7">
                    <Textarea
                      rows={3}
                      value={q.optionsText}
                      onChange={(e) => updateQuestion(q.id, { optionsText: e.target.value })}
                      placeholder={'Uma opção por linha\nEx.: Manhã\nTarde\nNoite'}
                      aria-label="Opções"
                    />
                    <p className="text-xs text-muted-foreground">Uma opção por linha.</p>
                  </div>
                ) : q.type === 'short_text' || q.type === 'long_text' ? (
                  <div className="pl-7">
                    <Input
                      value={q.placeholder ?? ''}
                      onChange={(e) => updateQuestion(q.id, { placeholder: e.target.value })}
                      placeholder="Texto de exemplo dentro do campo (opcional)"
                      aria-label="Texto de exemplo"
                    />
                  </div>
                ) : null}
              </div>
            ))}

            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={questions.length >= 30}
              onClick={() => setQuestions((prev) => [...prev, newQuestion()])}
            >
              <Plus className="mr-2 h-4 w-4" />
              Adicionar pergunta
            </Button>
          </section>

          <section className="space-y-3">
            <h3 className="text-sm font-semibold">Depois do envio</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="form-submit">Texto do botão de enviar</Label>
                <Input id="form-submit" value={values.submit_label} onChange={(e) => set('submit_label', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Coluna do Kanban</Label>
                <Select value={values.initial_stage} onValueChange={(v) => set('initial_stage', v as CrmLeadStage)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CRM_STAGES.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="form-success">Mensagem de agradecimento</Label>
              <Textarea id="form-success" rows={2} value={values.success_message} onChange={(e) => set('success_message', e.target.value)} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
              <Label htmlFor="form-wa" className="font-normal">
                Abrir o WhatsApp da {place} depois de enviar
                <span className="block text-xs text-muted-foreground">Usa o número cadastrado nas configurações do Smart Hub.</span>
              </Label>
              <Switch id="form-wa" checked={values.whatsapp_after_submit} onCheckedChange={(v) => set('whatsapp_after_submit', v)} />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
              <Label htmlFor="form-active" className="font-normal">
                Formulário ativo
                <span className="block text-xs text-muted-foreground">Desativado, o link para de receber respostas.</span>
              </Label>
              <Switch id="form-active" checked={values.is_active} onCheckedChange={(v) => set('is_active', v)} />
            </div>
          </section>
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t px-5 py-3">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? 'Salvando…' : 'Salvar formulário'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
