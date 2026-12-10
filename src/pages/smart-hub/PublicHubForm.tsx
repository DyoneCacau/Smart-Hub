import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Eye, Loader2, MessageCircle } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { submitHubForm, usePublicHubForm, type FormSubmitResult } from '@/hooks/useHubForms';
import { buildWhatsappUrl } from '@/services/smartHub/localBooking';
import type { FormQuestion } from '@/types/forms';
import { cn } from '@/lib/utils';
import NotFound from '@/pages/NotFound';

type Answers = Record<string, string | string[]>;

const SUBMIT_ERRORS: Record<string, string> = {
  hub_unavailable: 'Este formulário não está recebendo respostas no momento.',
  invalid_name: 'Informe seu nome.',
  invalid_phone: 'Informe um WhatsApp válido com DDD.',
  invalid_email: 'Informe um e-mail válido.',
  invalid_answer: 'Confira a resposta destacada.',
  required_answer: 'Responda a pergunta destacada.',
  rate_limited: 'Muitos envios em pouco tempo. Tente de novo em alguns minutos.',
};

function formatPhone(value: string): string {
  const d = value.replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function isEmpty(value: string | string[] | undefined): boolean {
  return Array.isArray(value) ? value.length === 0 : !value?.trim();
}

function answerText(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value.join(' ') : (value ?? '');
}

/** A pergunta já pede o nome ou o WhatsApp, então o campo fixo não deve aparecer de novo. */
function questionRole(question: FormQuestion): 'name' | 'phone' | null {
  const label = question.label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (/\b(outra|outro|segunda|segundo|2)\b/.test(label)) return null;
  if (/\b(whatsapp|telefone|celular|fone)\b/.test(label) || /numero de contato/.test(label)) return 'phone';
  if (/\bnome\b/.test(label) && !/\b(empresa|clinica|negocio|empreendimento|estabelecimento|segmento)\b/.test(label)) {
    return 'name';
  }
  return null;
}

export default function PublicHubForm() {
  const { slug, form: formRef } = useParams<{ slug: string; form: string }>();
  const { data, isLoading, error } = usePublicHubForm(slug, formRef);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [answers, setAnswers] = useState<Answers>({});
  const [invalidId, setInvalidId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<FormSubmitResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const utm = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      utm_source: params.get('utm_source'),
      utm_medium: params.get('utm_medium'),
      utm_campaign: params.get('utm_campaign'),
    };
  }, []);

  useEffect(() => {
    if (!data?.form) return;
    const previous = document.title;
    document.title = `${data.form.title} · ${data.hub.title}`;
    return () => {
      document.title = previous;
    };
  }, [data]);

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-muted/30">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }
  if (error || !data?.form) return <NotFound />;

  const { hub, form } = data;
  const accent = hub.primary_color || '#0F766E';
  const logo = hub.logo_url || hub.profile_url;
  const nameQuestion = form.questions.find((question) => questionRole(question) === 'name');
  const phoneQuestion = form.questions.find((question) => questionRole(question) === 'phone');

  const setAnswer = (id: string, value: string | string[]) => {
    setAnswers((prev) => ({ ...prev, [id]: value }));
    if (invalidId === id) setInvalidId(null);
  };

  const toggleOption = (id: string, option: string, checked: boolean) => {
    const current = Array.isArray(answers[id]) ? (answers[id] as string[]) : [];
    setAnswer(id, checked ? [...current, option] : current.filter((o) => o !== option));
  };

  const focusQuestion = (id: string) => {
    setInvalidId(id);
    document.getElementById(`q-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    const leadName = (nameQuestion ? answerText(answers[nameQuestion.id]) : name).trim();
    const leadPhone = phoneQuestion ? answerText(answers[phoneQuestion.id]) : phone;
    if (!leadName) return focusQuestion(nameQuestion?.id ?? '__name');
    if (leadPhone.replace(/\D/g, '').length < 10) return focusQuestion(phoneQuestion?.id ?? '__phone');
    const missing = form.questions.find((q) => q.required && isEmpty(answers[q.id]));
    if (missing) return focusQuestion(missing.id);

    setSubmitting(true);
    try {
      const result = await submitHubForm({
        hub_slug: hub.slug,
        form: form.id,
        name: leadName,
        phone: leadPhone,
        email: form.ask_email ? email.trim() : undefined,
        answers,
        hp: website,
        ...utm,
      });
      if (!result.ok) {
        const code = result.code ?? '';
        if (result.question_id) focusQuestion(result.question_id);
        else if (code === 'invalid_name') focusQuestion(nameQuestion?.id ?? '__name');
        else if (code === 'invalid_phone') focusQuestion(phoneQuestion?.id ?? '__phone');
        else if (code === 'invalid_email') focusQuestion('__email');
        setErrorMessage(SUBMIT_ERRORS[code] ?? 'Não foi possível enviar. Tente novamente.');
        return;
      }
      setName(leadName);
      setPhone(leadPhone);
      setDone(result);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setErrorMessage('Não foi possível enviar. Verifique sua conexão e tente novamente.');
    } finally {
      setSubmitting(false);
    }
  };

  const whatsappLink = done?.whatsapp_phone
    ? buildWhatsappUrl(
        done.whatsapp_phone,
        `Olá! Acabei de preencher o formulário "${form.title}". Meu nome é ${(nameQuestion ? answerText(answers[nameQuestion.id]) : name).trim()}.`,
      )
    : null;

  return (
    <div className="min-h-screen bg-muted/30 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-xl space-y-4">
        <Link
          to={`/hub/${hub.slug}${window.location.search}`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {hub.title}
        </Link>

        {data.preview ? (
          <Alert>
            <Eye className="h-4 w-4" />
            <AlertDescription>
              Prévia: só você está vendo. Para o público acessar, publique o Smart Hub e deixe o
              formulário ativo.
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="h-2" style={{ backgroundColor: accent }} />
          <div className="space-y-6 p-5 sm:p-8">
            <div className="flex items-start gap-3">
              {logo ? (
                <img src={logo} alt={hub.title} className="h-12 w-12 shrink-0 rounded-full border object-cover" />
              ) : null}
              <div className="space-y-1">
                <h1 className="text-xl font-semibold sm:text-2xl">{form.title}</h1>
                {form.description ? (
                  <p className="whitespace-pre-line text-sm text-muted-foreground">{form.description}</p>
                ) : null}
              </div>
            </div>

            {done ? (
              <div className="space-y-4 py-6 text-center">
                <CheckCircle2 className="mx-auto h-12 w-12" style={{ color: accent }} />
                <p className="whitespace-pre-line text-base font-medium">
                  {done.success_message || form.success_message}
                </p>
                {whatsappLink ? (
                  <Button asChild size="lg" className="text-white" style={{ backgroundColor: accent }}>
                    <a href={whatsappLink} target="_blank" rel="noopener noreferrer">
                      <MessageCircle className="mr-2 h-4 w-4" />
                      Continuar no WhatsApp
                    </a>
                  </Button>
                ) : null}
              </div>
            ) : (
              <form className="space-y-5" onSubmit={(e) => void handleSubmit(e)} noValidate>
                {nameQuestion ? null : (
                <Field id="__name" label="Seu nome" required invalid={invalidId === '__name'}>
                  <Input
                    id="f-__name"
                    autoComplete="name"
                    value={name}
                    maxLength={120}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (invalidId === '__name') setInvalidId(null);
                    }}
                  />
                </Field>
                )}
                {phoneQuestion ? null : (
                <Field id="__phone" label="WhatsApp com DDD" required invalid={invalidId === '__phone'}>
                  <Input
                    id="f-__phone"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="(11) 99999-9999"
                    value={phone}
                    onChange={(e) => {
                      setPhone(formatPhone(e.target.value));
                      if (invalidId === '__phone') setInvalidId(null);
                    }}
                  />
                </Field>
                )}
                {form.ask_email ? (
                  <Field id="__email" label="E-mail" invalid={invalidId === '__email'}>
                    <Input
                      id="f-__email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      maxLength={254}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (invalidId === '__email') setInvalidId(null);
                      }}
                    />
                  </Field>
                ) : null}

                {form.questions.map((question) => (
                  <QuestionField
                    key={question.id}
                    question={question}
                    value={answers[question.id]}
                    invalid={invalidId === question.id}
                    accent={accent}
                    onChange={(v) => setAnswer(question.id, v)}
                    onToggle={(option, checked) => toggleOption(question.id, option, checked)}
                  />
                ))}

                <input
                  type="text"
                  name="sh_hp"
                  tabIndex={-1}
                  autoComplete="off"
                  aria-hidden="true"
                  className="absolute -left-[9999px] h-0 w-0 opacity-0"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />

                {data.preview ? (
                  <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                    Este formulário ainda não recebe respostas. Publique o Smart Hub e deixe o formulário ativo.
                  </p>
                ) : errorMessage ? (
                  <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{errorMessage}</p>
                ) : null}

                <Button
                  type="submit"
                  size="lg"
                  className="w-full text-white"
                  style={{ backgroundColor: accent }}
                  disabled={submitting || data.preview}
                >
                  {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {form.submit_label || 'Enviar'}
                </Button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  required,
  invalid,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  invalid?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      id={`q-${id}`}
      className={cn('space-y-2 rounded-lg', invalid && 'bg-destructive/5 p-3 ring-1 ring-destructive')}
    >
      <Label htmlFor={`f-${id}`} className="text-sm font-medium leading-snug">
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </Label>
      {children}
      {invalid ? <p className="text-xs text-destructive">Preencha este campo corretamente.</p> : null}
    </div>
  );
}

function QuestionField({
  question,
  value,
  invalid,
  accent,
  onChange,
  onToggle,
}: {
  question: FormQuestion;
  value: string | string[] | undefined;
  invalid: boolean;
  accent: string;
  onChange: (value: string) => void;
  onToggle: (option: string, checked: boolean) => void;
}) {
  const text = typeof value === 'string' ? value : '';
  const selected = Array.isArray(value) ? value : [];
  const inputId = `f-${question.id}`;

  return (
    <Field id={question.id} label={question.label} required={question.required} invalid={invalid}>
      {question.type === 'short_text' ? (
        <Input id={inputId} value={text} maxLength={500} placeholder={question.placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : question.type === 'long_text' ? (
        <Textarea
          id={inputId}
          rows={4}
          value={text}
          maxLength={2000}
          placeholder={question.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : question.type === 'number' ? (
        <Input
          id={inputId}
          inputMode="decimal"
          value={text}
          placeholder={question.placeholder}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,-]/g, ''))}
        />
      ) : question.type === 'date' ? (
        <Input id={inputId} type="date" value={text} onChange={(e) => onChange(e.target.value)} />
      ) : question.type === 'single_choice' ? (
        <div role="radiogroup" className="grid gap-2">
          {(question.options ?? []).map((option) => {
            const active = text === option;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChange(active && !question.required ? '' : option)}
                className={cn(
                  'flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors',
                  !active && 'hover:bg-muted/60'
                )}
                style={active ? { borderColor: accent, boxShadow: `0 0 0 1px ${accent}` } : undefined}
              >
                <span
                  className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                  style={active ? { borderColor: accent } : undefined}
                >
                  {active ? <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accent }} /> : null}
                </span>
                {option}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="grid gap-2">
          {(question.options ?? []).map((option, index) => {
            const id = `${inputId}-${index}`;
            return (
              <label
                key={option}
                htmlFor={id}
                className="flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm hover:bg-muted/60"
              >
                <Checkbox
                  id={id}
                  checked={selected.includes(option)}
                  onCheckedChange={(checked) => onToggle(option, checked === true)}
                />
                {option}
              </label>
            );
          })}
        </div>
      )}
    </Field>
  );
}
