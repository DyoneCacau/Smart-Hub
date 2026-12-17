import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  CalendarCheck,
  Check,
  ClipboardList,
  Copy,
  Info,
  Link2,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  SmartHubLayout,
  SmartHubImageUpload,
  ColorField,
  FieldHelpLabel,
  FieldHint,
  ButtonEditorPreview,
  ButtonSortableList,
  ContrastPairAlert,
  ButtonIconPicker,
} from '@/components/smart-hub';
import { BUTTON_FIELD_HELP } from '@/components/smart-hub/buttonEditorCopy';
import {
  accentFromBackground,
  colorsFromImage,
  decodeFlagColors,
  encodeFlagColors,
  flagPaletteForSegment,
} from '@/lib/buttonFlagStyle';
import { ensureHubFonts, hubFontFamily } from '@/lib/hubFonts';
import { isPublicBookingEnabled } from '@/components/smart-hub/buttonIntentOptions';
import { isCondoSegment } from '@/lib/condoBooking';
import { useSmartHub } from '@/hooks/useSmartHub';
import { useHubButtons } from '@/hooks/useHubButtons';
import { useHubForms } from '@/hooks/useHubForms';
import { useClinic } from '@/hooks/useClinic';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useAuth } from '@/hooks/useAuth';
import { usePasswordGate } from '@/hooks/usePasswordGate';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AssetService, fetchBookingReadiness } from '@/services/smartHub';
import {
  SMART_HUB_VARIANT_LABELS,
  type SmartHubButton,
  type SmartHubButtonType,
  type SmartHubButtonVisualVariant,
  type SmartHubClickAction,
} from '@/types/smartHub';
import { cn } from '@/lib/utils';

const VARIANT_KEYS = Object.keys(SMART_HUB_VARIANT_LABELS) as SmartHubButtonVisualVariant[];

type ButtonAction = 'booking' | 'form' | 'whatsapp' | 'location' | 'link';

const ACTIONS: Record<
  ButtonAction,
  {
    label: string;
    hint: string;
    type: SmartHubButtonType;
    clickAction: SmartHubClickAction;
    defaultTitle: string;
    icon: LucideIcon;
  }
> = {
  booking: {
    label: 'Agendamento online',
    hint: 'O visitante escolhe procedimento, profissional e horário livre na sua agenda.',
    type: 'appointment',
    clickAction: 'booking',
    defaultTitle: 'Agendar online',
    icon: CalendarCheck,
  },
  form: {
    label: 'Formulário (vai para o Kanban)',
    hint: 'Abre um formulário seu; as respostas viram um card no Kanban de leads.',
    type: 'form',
    clickAction: 'form',
    defaultTitle: 'Quero uma avaliação',
    icon: ClipboardList,
  },
  whatsapp: {
    label: 'WhatsApp',
    hint: 'Abre uma conversa no WhatsApp com a mensagem que você definir.',
    type: 'whatsapp',
    clickAction: 'whatsapp',
    defaultTitle: 'Falar no WhatsApp',
    icon: MessageCircle,
  },
  location: {
    label: 'Localização / mapa',
    hint: 'Abre o Google Maps com o endereço ou o link do mapa da clínica.',
    type: 'map',
    clickAction: 'map',
    defaultTitle: 'Como chegar',
    icon: MapPin,
  },
  link: {
    label: 'Link externo',
    hint: 'Abre qualquer endereço (site, Instagram, cardápio de serviços…).',
    type: 'link',
    clickAction: 'link',
    defaultTitle: 'Conheça nosso site',
    icon: Link2,
  },
};

const ACTION_KEYS = Object.keys(ACTIONS) as ButtonAction[];

/** Onde o dono resolve cada requisito do checklist de agendamento. */
const READINESS_LINKS: Record<string, { to: string; label: string }> = {
  procedure_active: { to: '/procedimentos', label: 'Cadastrar' },
  professional_active: { to: '/profissionais', label: 'Cadastrar' },
  work_schedule: { to: '/configuracoes', label: 'Definir horários' },
};

function storagePathFromPublicUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const clean = url.split('?')[0];
    const marker = '/smart-hub-assets/';
    const idx = clean.indexOf(marker);
    if (idx === -1) return null;
    return decodeURIComponent(clean.slice(idx + marker.length));
  } catch {
    return null;
  }
}

/** null = botão antigo de outro tipo, que precisa ser reconfigurado. */
function buttonAction(btn: SmartHubButton): ButtonAction | null {
  if (btn.click_action === 'booking') return 'booking';
  if (btn.click_action === 'form' && btn.capture_config?.form_id) return 'form';
  if (btn.click_action === 'whatsapp' || (btn.type === 'whatsapp' && btn.click_action === 'auto')) {
    return 'whatsapp';
  }
  if (btn.click_action === 'map' || btn.type === 'map') return 'location';
  if (btn.click_action === 'link' && btn.url) return 'link';
  return null;
}

const emptyForm = {
  action: 'booking' as ButtonAction,
  form_id: '',
  url: '',
  whatsapp_phone: '',
  whatsapp_message: '',
  title: ACTIONS.booking.defaultTitle,
  subtitle: '',
  visual_variant: 'simple' as SmartHubButtonVisualVariant,
  icon: 'calendar',
  image: '',
  image_alt: '',
  visible: true,
  order_index: 0,
  track_click: true,
  background_color: '',
  text_color: '',
  flag_accent: '',
};

type FormState = typeof emptyForm;

export default function SmartHubButtons() {
  const { clinicId } = useClinic();
  const { segment } = useClinicSettings();
  const isGym = segment.id === 'academia';
  const isCondo = isCondoSegment(segment.id);
  const relaxedBooking = isGym || isCondo;
  const place = isCondo ? 'condomínio' : isGym ? 'academia' : 'clínica';
  const { user } = useAuth();
  const { hub, isLoading, updateHub } = useSmartHub();
  const buttonFont = hubFontFamily(hub?.visual_config?.button_font || hub?.visual_config?.title_font);

  useEffect(() => {
    ensureHubFonts([hub?.visual_config?.button_font || hub?.visual_config?.title_font]);
  }, [hub?.visual_config?.button_font, hub?.visual_config?.title_font]);
  const {
    buttons,
    isLoading: loadingButtons,
    createButton,
    updateButton,
    duplicateButton,
    deleteButton,
    reorderButtons,
  } = useHubButtons(hub?.id);
  const { forms, notInstalled: formsNotInstalled } = useHubForms();
  const { confirmWithPassword, passwordGate } = usePasswordGate();
  const bookingEnabled = isPublicBookingEnabled(hub);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<SmartHubButton | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [samplingColors, setSamplingColors] = useState(false);
  const imageFileRef = useRef<File | null>(null);

  const readinessQuery = useQuery({
    queryKey: ['smart-hub-booking-readiness', clinicId, hub?.visual_config?.booking_pick, relaxedBooking],
    enabled: Boolean(clinicId && hub),
    queryFn: () =>
      fetchBookingReadiness({
        clinicId: clinicId as string,
        hasSmartHubModule: true,
        hasAgendaModule: true,
        skipProfessional: hub?.visual_config?.booking_pick === 'room',
        optionalSetup: relaxedBooking,
      }),
  });
  const readiness = readinessQuery.data;
  const readinessItems = (readiness?.items || []).filter((i) => !i.id.startsWith('module_'));

  const handleBookingToggle = async (next: boolean) => {
    if (next) {
      const result = await readinessQuery.refetch();
      if (!result.data?.ok) {
        toast.error('Complete os itens pendentes para ativar o agendamento online.');
        return;
      }
    }
    await updateHub.mutateAsync({ public_booking_enabled: next }).catch(() => undefined);
  };

  const openCreate = () => {
    setEditing(null);
    imageFileRef.current = null;
    setForm({ ...emptyForm, order_index: buttons.length });
    setOpen(true);
  };

  const openEdit = async (btn: SmartHubButton) => {
    const ok = await confirmWithPassword({
      title: 'Editar botão',
      description: `Para editar "${btn.title}", confirme com a senha da sua conta.`,
      confirmLabel: 'Continuar',
    });
    if (!ok) return;
    const action = buttonAction(btn) ?? 'booking';
    const flag = decodeFlagColors(btn.background_color);
    imageFileRef.current = null;
    setEditing(btn);
    setForm({
      action,
      form_id: btn.capture_config?.form_id || '',
      url: action === 'link' || action === 'location' ? btn.url || '' : '',
      whatsapp_phone: action === 'whatsapp' ? btn.url || btn.capture_config?.whatsapp_phone || '' : '',
      whatsapp_message: btn.whatsapp_message || '',
      title: btn.title,
      subtitle: btn.subtitle || '',
      visual_variant: flag ? 'flag' : (btn.visual_variant as SmartHubButtonVisualVariant) || 'simple',
      icon: btn.icon || '',
      image: btn.image || '',
      image_alt: btn.image_alt || '',
      visible: btn.visible,
      order_index: btn.order_index,
      track_click: btn.track_click,
      background_color: flag?.background || btn.background_color || '',
      text_color: btn.text_color || '',
      flag_accent: flag?.accent || '',
    });
    setOpen(true);
  };

  const handleDeleteButton = async (btn: SmartHubButton) => {
    const ok = await confirmWithPassword({
      title: 'Remover botão',
      description: `Para remover "${btn.title}", confirme com a senha da sua conta.`,
      confirmLabel: 'Remover',
    });
    if (!ok) return;
    deleteButton.mutate(btn.id);
  };

  const changeAction = (action: ButtonAction) => {
    setForm((f) => {
      const titleIsDefault = ACTION_KEYS.some((key) => ACTIONS[key].defaultTitle === f.title.trim()) || !f.title.trim();
      return {
        ...f,
        action,
        title: titleIsDefault ? ACTIONS[action].defaultTitle : f.title,
        form_id: action === 'form' && !f.form_id && forms.length ? forms[0].id : f.form_id,
      };
    });
  };

  const save = async () => {
    if (!form.title.trim()) {
      toast.error('Informe o título do botão.');
      return;
    }
    const linkUrl = form.url.trim();
    if (form.action === 'form' && !forms.some((f) => f.id === form.form_id)) {
      toast.error('Escolha qual formulário o botão vai abrir.');
      return;
    }
    if (form.action === 'link' && !/^https?:\/\/\S+\.\S+/i.test(linkUrl)) {
      toast.error('Informe o link completo, começando com https://');
      return;
    }
    if (form.action === 'location' && !linkUrl) {
      toast.error('Informe o endereço ou o link do Google Maps.');
      return;
    }
    const phoneDigits = form.whatsapp_phone.replace(/\D/g, '');
    if (form.action === 'whatsapp' && phoneDigits && (phoneDigits.length < 10 || phoneDigits.length > 13)) {
      toast.error('Informe o WhatsApp com DDD, ou deixe em branco para usar o número do Smart Hub.');
      return;
    }

    const action = ACTIONS[form.action];
    const isFlag = form.visual_variant === 'flag';
    const segmentPalette = flagPaletteForSegment(segment.id);
    const flagBackground = form.background_color || segmentPalette.background;
    const flagAccent = form.flag_accent || accentFromBackground(flagBackground);
    const payload = {
      title: form.title.trim(),
      subtitle: form.subtitle.trim() || null,
      type: action.type,
      click_action: action.clickAction,
      url:
        form.action === 'link' || form.action === 'location'
          ? linkUrl
          : form.action === 'whatsapp'
            ? phoneDigits || null
            : null,
      whatsapp_message: form.action === 'whatsapp' ? form.whatsapp_message.trim() || null : null,
      capture_config:
        form.action === 'form'
          ? { form_id: form.form_id }
          : form.action === 'link' || form.action === 'location'
            ? { open_in_new_tab: true }
            : {},
      visual_variant: isFlag ? 'horizontal_card' : form.visual_variant,
      icon: form.icon || null,
      image: form.image || null,
      image_alt: form.image_alt || null,
      visible: form.visible,
      order_index: editing ? Number(form.order_index) || 0 : buttons.length,
      track_click: form.track_click,
      background_color: isFlag ? encodeFlagColors(flagBackground, flagAccent) : form.background_color || null,
      text_color: isFlag ? form.text_color || segmentPalette.text : form.text_color || null,
      status: 'active' as const,
    };

    if (editing) {
      await updateButton.mutateAsync({ id: editing.id, ...payload });
    } else {
      await createButton.mutateAsync(payload);
    }
    setOpen(false);
  };

  const handleButtonImageUpload = async (file: File) => {
    if (!clinicId || !hub?.id) {
      toast.error('Abra o Smart Hub antes de enviar a imagem.');
      return;
    }
    imageFileRef.current = file;
    setUploadingImage(true);
    try {
      const asset = await AssetService.upload(clinicId, hub.id, file, {
        userId: user?.id,
        kind: 'button',
        buttonId: editing?.id,
        previousStoragePath: storagePathFromPublicUrl(form.image),
      });
      const url = asset.public_url || '';
      setForm((f) => ({ ...f, image: url }));
      if (editing?.id) {
        await updateButton.mutateAsync({ id: editing.id, image: url || null });
        setEditing((prev) => (prev ? { ...prev, image: url || null } : prev));
      }
      toast.success(editing?.id ? 'Imagem enviada com sucesso.' : 'Imagem pronta. Salve o botão para publicar.');
    } catch (err) {
      const message =
        err && typeof err === 'object' && 'message' in err
          ? String((err as { message: string }).message)
          : 'Não foi possível enviar a imagem.';
      toast.error(message);
      throw err;
    } finally {
      setUploadingImage(false);
    }
  };

  const handleButtonImageRemove = async () => {
    imageFileRef.current = null;
    setForm((f) => ({ ...f, image: '' }));
    if (editing?.id) {
      await updateButton.mutateAsync({ id: editing.id, image: null });
      setEditing((prev) => (prev ? { ...prev, image: null } : prev));
    }
  };

  const fixContrast = (nextTextColor: string) => {
    setForm((f) => ({ ...f, text_color: nextTextColor }));
    toast.message('Contraste ajustado', {
      description: 'A cor do texto foi atualizada para melhorar a leitura. Salve para aplicar.',
    });
  };

  const applySegmentFlag = () => {
    const palette = flagPaletteForSegment(segment.id);
    setForm((f) => ({
      ...f,
      visual_variant: 'flag',
      background_color: palette.background,
      text_color: palette.text,
      flag_accent: palette.accent,
    }));
  };

  const applyImageFlag = async () => {
    const source = imageFileRef.current || form.image;
    if (!source) {
      toast.error('Envie uma imagem para usar as cores dela.');
      return;
    }
    setSamplingColors(true);
    try {
      const palette = await colorsFromImage(source);
      setForm((f) => ({
        ...f,
        visual_variant: 'flag',
        background_color: palette.background,
        text_color: palette.text,
        flag_accent: palette.accent,
      }));
      toast.success('Cores da imagem aplicadas no estilo bandeira.');
    } catch {
      toast.error('Não consegui ler as cores desta imagem. Envie o arquivo de novo.');
    } finally {
      setSamplingColors(false);
    }
  };

  const previewPalette = flagPaletteForSegment(segment.id);
  const previewBackground =
    form.visual_variant === 'flag'
      ? encodeFlagColors(
          form.background_color || previewPalette.background,
          form.flag_accent || previewPalette.accent,
        )
      : form.background_color || '#0F766E';

  const previewModel = {
    title: form.title,
    subtitle: form.subtitle,
    type: ACTIONS[form.action].type,
    click_action: ACTIONS[form.action].clickAction,
    visual_variant: form.visual_variant,
    url: form.action === 'link' ? form.url : '',
    whatsapp_message: form.action === 'whatsapp' ? form.whatsapp_message : '',
    icon: form.icon,
    image: form.image,
    image_alt: form.image_alt,
    background_color: previewBackground,
    text_color: form.visual_variant === 'flag' ? form.text_color || previewPalette.text : form.text_color || '#FFFFFF',
  };

  const bookingCard = (
    <div className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <CalendarCheck className="h-5 w-5" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-semibold">{isCondo ? 'Reservas no link' : 'Agendamento online'}</h2>
              <Badge variant={bookingEnabled ? 'default' : 'secondary'}>
                {bookingEnabled ? 'Ativo' : 'Desativado'}
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              {isCondo
                ? 'Ao clicar no botão, o visitante reserva o espaço. A reserva entra direto em Reservas.'
                : isGym
                  ? 'Ao clicar no botão, o visitante escolhe a sala, a data e um horário livre. A reserva entra direto na Agenda.'
                  : 'Ao clicar no botão, o visitante escolhe o procedimento, o profissional, a data e um horário livre na sua agenda. O agendamento entra direto na Agenda como confirmado.'}
            </p>
          </div>
        </div>
        <Switch
          checked={bookingEnabled}
          disabled={updateHub.isPending || readinessQuery.isFetching}
          onCheckedChange={(v) => void handleBookingToggle(v)}
          aria-label="Ativar agendamento online"
        />
      </div>
      <div className="flex items-start justify-between gap-4 rounded-lg border px-3 py-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">
            {isCondo ? 'Mostrar dias e horários já reservados' : 'Mostrar horários já agendados'}
          </p>
          <p className="text-sm text-muted-foreground">
            {isCondo
              ? 'No link externo, o visitante vê os dias e horários já reservados, com o nome do morador, e só escolhe um horário livre.'
              : 'No link externo, o visitante vê os dias e horários ocupados como reservados e só escolhe um horário livre.'}
          </p>
        </div>
        <Switch
          checked={hub?.visual_config?.show_booked_slots === true}
          disabled={updateHub.isPending}
          onCheckedChange={(v) =>
            void updateHub
              .mutateAsync({ visual_config: { ...(hub?.visual_config ?? {}), show_booked_slots: v } })
              .catch(() => undefined)
          }
          aria-label="Mostrar horários já agendados no link"
        />
      </div>

      {readinessItems.length ? (
        <ul className="grid gap-2 sm:grid-cols-2">
          {readinessItems.map((item) => {
            const link = READINESS_LINKS[item.id];
            return (
              <li
                key={item.id}
                className={cn(
                  'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm',
                  item.ok ? 'text-muted-foreground' : 'border-amber-300 bg-amber-50 text-amber-900'
                )}
              >
                <span className="flex items-center gap-2">
                  {item.ok ? (
                    <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                  ) : (
                    <X className="h-4 w-4 shrink-0" />
                  )}
                  {item.label}
                </span>
                {!item.ok && link ? (
                  <Button variant="link" size="sm" className="h-auto p-0" asChild>
                    <Link to={link.to}>{link.label}</Link>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {bookingEnabled && hub?.status !== 'published' ? (
        <p className="text-xs text-muted-foreground">
          Publique o Smart Hub no Dashboard para que os visitantes consigam agendar.
        </p>
      ) : null}
    </div>
  );

  const imageFields = (
    <div className="space-y-2">
      <FieldHelpLabel label="Imagem do botão" help={BUTTON_FIELD_HELP.image} />
      {clinicId && hub ? (
        <>
          <SmartHubImageUpload
            kind="button"
            currentUrl={form.image || null}
            clinicId={clinicId}
            hubId={hub.id}
            disabled={uploadingImage || updateButton.isPending}
            onUpload={handleButtonImageUpload}
            onRemove={handleButtonImageRemove}
          />
          <div className="space-y-2">
            <FieldHelpLabel
              htmlFor="img-alt"
              label="Texto alternativo da imagem"
              help={BUTTON_FIELD_HELP.image_alt}
            />
            <Input
              id="img-alt"
              value={form.image_alt}
              onChange={(e) => setForm((f) => ({ ...f, image_alt: e.target.value }))}
            />
          </div>
        </>
      ) : (
        <FieldHint>Abra o Smart Hub para enviar uma imagem.</FieldHint>
      )}
    </div>
  );
  const showImageNow =
    form.visual_variant === 'image_card' ||
    form.visual_variant === 'horizontal_card' ||
    form.visual_variant === 'flag';

  const formFields = (
    <div className="space-y-5">
      {editing && !buttonAction(editing) ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Escolha o que este botão faz</AlertTitle>
          <AlertDescription>
            Este botão foi criado com um tipo antigo. Escolha abaixo a ação e salve para atualizar.
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2">
        <p className="text-sm font-medium">O que acontece ao clicar</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {ACTION_KEYS.map((key) => {
            const item = ACTIONS[key];
            const Icon = item.icon;
            const selected = form.action === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => changeAction(key)}
                className={cn(
                  'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
                  selected ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'hover:bg-muted/50'
                )}
                aria-pressed={selected}
              >
                <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', selected ? 'text-primary' : 'text-muted-foreground')} />
                <span className="space-y-0.5">
                  <span className="block text-sm font-medium">{item.label}</span>
                  <span className="block text-xs text-muted-foreground">
                    {item.hint.replace('clínica', place)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {form.action === 'booking' && !bookingEnabled ? (
        <Alert>
          <Info className="h-4 w-4" />
          <AlertTitle>Agendamento online desativado</AlertTitle>
          <AlertDescription>
            Você pode salvar o botão agora, mas os visitantes só conseguirão agendar depois que o
            agendamento online for ativado na tela de Botões.
          </AlertDescription>
        </Alert>
      ) : null}

      {form.action === 'form' ? (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <p className="text-sm font-medium">Qual formulário abrir</p>
          {formsNotInstalled ? (
            <p className="text-sm text-muted-foreground">
              Execute a ATUALIZACAO_05_KANBAN_FORMULARIOS.sql no Supabase para usar formulários.
            </p>
          ) : forms.length ? (
            <>
              <Select value={form.form_id} onValueChange={(v) => setForm((f) => ({ ...f, form_id: v }))}>
                <SelectTrigger>
                  <SelectValue placeholder="Escolha um formulário" />
                </SelectTrigger>
                <SelectContent position="popper">
                  {forms.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.title}
                      {f.is_active ? '' : ' (desativado)'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldHint>
                Quem responder entra como card no{' '}
                <Link to="/kanban" className="underline">
                  Kanban de leads
                </Link>
                . As perguntas você edita na aba{' '}
                <Link to="/smart-hub/formularios" className="underline">
                  Formulários
                </Link>
                .
              </FieldHint>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Você ainda não tem formulários.{' '}
              <Link to="/smart-hub/formularios" className="font-medium text-primary underline">
                Crie um na aba Formulários
              </Link>{' '}
              e volte aqui para escolher.
            </p>
          )}
        </div>
      ) : null}

      {form.action === 'whatsapp' ? (
        <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
          <div className="space-y-2">
            <label htmlFor="btn-wa-phone" className="text-sm font-medium">
              Número do WhatsApp (opcional)
            </label>
            <Input
              id="btn-wa-phone"
              inputMode="tel"
              value={form.whatsapp_phone}
              onChange={(e) => setForm((f) => ({ ...f, whatsapp_phone: e.target.value }))}
              placeholder={hub?.whatsapp_number || '(11) 99999-9999'}
            />
            <FieldHint>Em branco usa o WhatsApp cadastrado no Smart Hub.</FieldHint>
          </div>
          <div className="space-y-2">
            <label htmlFor="btn-wa-msg" className="text-sm font-medium">
              Mensagem que já vem escrita
            </label>
            <Textarea
              id="btn-wa-msg"
              rows={2}
              value={form.whatsapp_message}
              onChange={(e) => setForm((f) => ({ ...f, whatsapp_message: e.target.value }))}
              placeholder="Olá! Vim pelo site e quero mais informações."
            />
          </div>
        </div>
      ) : null}

      {form.action === 'location' ? (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <label htmlFor="btn-map" className="text-sm font-medium">
            Endereço ou link do mapa
          </label>
          <Input
            id="btn-map"
            value={form.url}
            onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
            placeholder="Rua Exemplo, 100 — São Paulo ou https://maps.google.com/…"
          />
          <FieldHint>
            Pode colar o link do Google Maps / Waze ou só o endereço em texto. No celular abre o app de
            mapas.
          </FieldHint>
        </div>
      ) : null}

      {form.action === 'link' ? (
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <label htmlFor="btn-url" className="text-sm font-medium">
            Endereço do link
          </label>
          <Input
            id="btn-url"
            type="url"
            value={form.url}
            onChange={(e) => setForm((f) => ({ ...f, url: e.target.value }))}
            placeholder="https://..."
          />
        </div>
      ) : null}

      <div className="space-y-2">
        <FieldHelpLabel htmlFor="btn-title" label="Título" help={BUTTON_FIELD_HELP.title} />
        <Input
          id="btn-title"
          value={form.title}
          onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
          placeholder={isGym ? 'Ex.: Reservar sala' : 'Ex.: Agendar consulta'}
        />
      </div>

      <div className="space-y-2">
        <FieldHelpLabel htmlFor="btn-subtitle" label="Subtítulo" help={BUTTON_FIELD_HELP.subtitle} />
        <Input
          id="btn-subtitle"
          value={form.subtitle}
          onChange={(e) => setForm((f) => ({ ...f, subtitle: e.target.value }))}
          placeholder="Ex.: Escolha o profissional e o melhor horário"
        />
      </div>

      <div className="space-y-3">
        <p className="text-sm font-medium">Aparência</p>
        <div className="space-y-2">
          <FieldHelpLabel label="Variante visual" help={BUTTON_FIELD_HELP.visual_variant} />
          <Select
            value={form.visual_variant}
            onValueChange={(v) => {
              if (v === 'flag') {
                const palette = flagPaletteForSegment(segment.id);
                setForm((f) =>
                  f.visual_variant === 'flag'
                    ? f
                    : {
                        ...f,
                        visual_variant: 'flag',
                        background_color: palette.background,
                        text_color: palette.text,
                        flag_accent: palette.accent,
                      },
                );
                return;
              }
              setForm((f) => ({ ...f, visual_variant: v as SmartHubButtonVisualVariant }));
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper" className="max-h-72">
              {VARIANT_KEYS.map((v) => (
                <SelectItem key={v} value={v}>
                  {SMART_HUB_VARIANT_LABELS[v]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
          <p className="text-sm font-medium">Estilo bandeira</p>
          <p className="text-xs text-muted-foreground">
            Logo redonda, título, subtítulo e um recorte colorido na ponta. Use as cores de {segment.label} ou as cores da imagem enviada.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={applySegmentFlag}>
              Cores do segmento
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!form.image || samplingColors}
              onClick={() => void applyImageFlag()}
            >
              {samplingColors ? 'Lendo a imagem…' : 'Cores da imagem'}
            </Button>
          </div>
        </div>
        {showImageNow ? imageFields : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <ColorField
            id="btn_bg"
            label="Cor de fundo"
            help={BUTTON_FIELD_HELP.background_color}
            value={form.background_color || '#0F766E'}
            fallback="#0F766E"
            onChange={(v) => setForm((f) => ({ ...f, background_color: v }))}
          />
          <ColorField
            id="btn_text"
            label="Cor do texto"
            help={BUTTON_FIELD_HELP.text_color}
            value={form.text_color || '#FFFFFF'}
            fallback="#FFFFFF"
            onChange={(v) => setForm((f) => ({ ...f, text_color: v }))}
          />
        </div>
        <ContrastPairAlert
          backgroundColor={form.background_color || '#0F766E'}
          textColor={form.text_color || '#FFFFFF'}
          onFix={fixContrast}
        />
        <div className="space-y-2">
          <FieldHelpLabel label="Ícone" help={BUTTON_FIELD_HELP.icon} />
          <ButtonIconPicker
            value={form.icon}
            onChange={(next) => setForm((f) => ({ ...f, icon: next }))}
          />
        </div>
        {showImageNow ? null : imageFields}
      </div>

      <div className="lg:hidden">
        <ButtonEditorPreview model={previewModel} showActualColors fontFamily={buttonFont} />
      </div>

      <div className="grid gap-4 rounded-lg border px-3 py-3 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-2">
          <FieldHelpLabel label="Visível" help={BUTTON_FIELD_HELP.visible} />
          <Switch
            checked={form.visible}
            onCheckedChange={(v) => setForm((f) => ({ ...f, visible: v }))}
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <FieldHelpLabel label="Rastrear cliques" help={BUTTON_FIELD_HELP.track_click} />
          <Switch
            checked={form.track_click}
            onCheckedChange={(v) => setForm((f) => ({ ...f, track_click: v }))}
          />
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Para mudar a ordem na página pública, arraste o botão pela alça na lista (não precisa
          salvar aqui).
        </p>
      </div>
    </div>
  );

  return (
    <SmartHubLayout
      title="Botões"
      description="Botões da página pública. Arraste pela alça para mudar a ordem."
      actions={
        hub ? (
          <Button onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Novo botão
          </Button>
        ) : undefined
      }
    >
      {isLoading || loadingButtons ? (
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
        </div>
      ) : !hub ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
          Crie um Smart Hub no Dashboard para gerenciar botões.
        </div>
      ) : (
        <div className="space-y-6">
          {bookingCard}

          {buttons.length ? (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">
                Segure a alça à esquerda e arraste para reordenar. No celular, use as setas do
                teclado com o foco na alça.
              </p>
              <ButtonSortableList
                buttons={buttons}
                disabled={reorderButtons.isPending}
                onReorder={(items) => reorderButtons.mutate(items)}
              >
                {(btn) => {
                  const action = buttonAction(btn);
                  const ActionIcon = action ? ACTIONS[action].icon : Info;
                  const linkedForm =
                    action === 'form' ? forms.find((f) => f.id === btn.capture_config?.form_id) : null;
                  return (
                    <>
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        {btn.image ? (
                          <img
                            src={btn.image}
                            alt={btn.image_alt || btn.title}
                            className="h-12 w-12 shrink-0 rounded-md border object-cover"
                          />
                        ) : (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border bg-muted text-muted-foreground">
                            <ActionIcon className="h-5 w-5" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="font-medium">{btn.title}</p>
                          {linkedForm ? (
                            <p className="truncate text-sm text-muted-foreground">Abre: {linkedForm.title}</p>
                          ) : btn.subtitle ? (
                            <p className="truncate text-sm text-muted-foreground">{btn.subtitle}</p>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {action ? (
                          <Badge variant="outline">{ACTIONS[action].label}</Badge>
                        ) : (
                          <Badge variant="secondary" title="Edite e escolha o que o botão faz">
                            Tipo antigo — edite para ajustar
                          </Badge>
                        )}
                        <Badge variant={btn.visible ? 'default' : 'secondary'}>
                          {btn.visible ? 'Visível' : 'Oculto'}
                        </Badge>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={duplicateButton.isPending}
                          onClick={() => duplicateButton.mutate(btn)}
                          aria-label="Clonar botão"
                          title="Clonar botão"
                        >
                          <Copy className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => void openEdit(btn)}
                          aria-label="Editar"
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Remover"
                          onClick={() => void handleDeleteButton(btn)}
                        >
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </div>
                    </>
                  );
                }}
              </ButtonSortableList>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
              <p className="font-medium text-foreground">Nenhum botão ainda</p>
              <p className="mt-1 text-sm">
                Crie botões para agendar online, abrir formulário, WhatsApp, localização ou um link.
              </p>
              <Button className="mt-4" onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" />
                Criar botão
              </Button>
            </div>
          )}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className={cn(
            'flex max-h-[min(92vh,100dvh)] flex-col gap-0 overflow-hidden p-0',
            'w-[calc(100vw-1.5rem)] max-w-lg sm:max-w-3xl lg:max-w-4xl'
          )}
        >
          <DialogHeader className="shrink-0 space-y-1 border-b px-4 py-3 text-left sm:px-5 sm:py-4">
            <DialogTitle>{editing ? 'Editar botão' : 'Novo botão'}</DialogTitle>
            <DialogDescription>{ACTIONS[form.action].hint}</DialogDescription>
          </DialogHeader>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
            <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1.85fr)_minmax(0,1fr)] lg:items-start lg:gap-6">
              <div className="min-w-0">{formFields}</div>
              <div className="hidden min-w-0 lg:sticky lg:top-0 lg:block lg:self-start">
                <ButtonEditorPreview model={previewModel} showActualColors fontFamily={buttonFont} />
              </div>
            </div>
          </div>

          <DialogFooter className="shrink-0 gap-2 border-t bg-background px-4 py-3 sm:px-5 sm:py-4">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={!form.title.trim() || createButton.isPending || updateButton.isPending}
              onClick={() => void save()}
            >
              Salvar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {passwordGate}
    </SmartHubLayout>
  );
}
