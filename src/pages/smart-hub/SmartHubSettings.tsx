import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eye, Monitor, Smartphone, Tablet } from 'lucide-react';
import { toast } from 'sonner';
import {
  SmartHubLayout,
  PublishWorkflowCard,
  SmartHubImageUpload,
  SmartHubDevicePreview,
  ColorField,
  HubPublicView,
} from '@/components/smart-hub';
import { useSmartHub } from '@/hooks/useSmartHub';
import { useHubButtons } from '@/hooks/useHubButtons';
import { useClinic } from '@/hooks/useClinic';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useClinicSpaces } from '@/hooks/useClinicSpaces';
import { PixKeyField } from '@/components/scheduling/PixKeyField';
import { RoomsSettingsCard } from '@/components/scheduling/RoomsSettingsCard';
import { usePasswordGate } from '@/hooks/usePasswordGate';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import { maskStaffCode, normalizeStaffCode, type StaffPass, type StaffPassKind } from '@/lib/staffPass';
import { useAuth } from '@/hooks/useAuth';
import { usePermissions } from '@/hooks/usePermissions';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  AssetService,
  HubService,
  STYLE_PRESETS,
  mergeVisualConfig,
  generateSlugFromTitle,
  defaultCaptureConfig,
  mergeCaptureConfig,
  CaptureService,
  assertValidOwnerInput,
  normalizeOwnerUserId,
  fetchBookingReadiness,
  formatBookingReadinessChecklist,
  type BookingReadinessItem,
} from '@/services/smartHub';
import {
  SMART_HUB_STYLE_PRESET_LABELS,
  type PublicSmartHubPayload,
  type SmartHubAssetKind,
  type SmartHubCaptureConfig,
  type SmartHubStylePreset,
  type SmartHubVisualConfig,
} from '@/types/smartHub';
import type { SmartHubPreviewDevice } from '@/components/smart-hub/SmartHubDevicePreview';
import { useSubscription } from '@/hooks/useSubscription';
import { useClinicStaffOptions } from '@/hooks/useClinicStaffOptions';
import { CRM_STAGES } from '@/types/crm';
import { parseChargeAmount } from '@/lib/roomRental';
import { HUB_FONT_OPTIONS, ensureHubFonts, hubFontFamily } from '@/lib/hubFonts';
import { normalizePixKey, pixCopiaECola } from '@/lib/pixBrCode';
import { PixCharge } from '@/components/smart-hub/PixCharge';
const STYLE_PRESET_KEYS = Object.keys(SMART_HUB_STYLE_PRESET_LABELS) as SmartHubStylePreset[];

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

export default function SmartHubSettings() {
  const queryClient = useQueryClient();
  const { clinicId } = useClinic();
  const { segment, businessHours } = useClinicSettings();
  const spaces = useClinicSpaces();
  const { user } = useAuth();
  const { hasFeature } = useSubscription();
  const { can, isLoading: permissionsLoading } = usePermissions();
  const { staff } = useClinicStaffOptions();
  const hasCrm = hasFeature('crm');
  const hasAgenda = hasFeature('agenda');
  const hasSmartHubModule = hasFeature('smart_hub');
  const canEditHub = permissionsLoading ? false : can('smart_hub', 'can_edit');
  const { confirmWithPassword, passwordGate } = usePasswordGate();
  const {
    hub,
    theme,
    isLoading,
    updateHub,
    checkSlug,
    publicUrl,
    lastValidation,
    validateHub,
    publishHub,
    pauseHub,
    revertToDraft,
    refetch,
  } = useSmartHub();
  const { buttons } = useHubButtons(hub?.id);

  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [description, setDescription] = useState('');
  const [slug, setSlug] = useState('');
  const [seoTitle, setSeoTitle] = useState('');
  const [seoDescription, setSeoDescription] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [bannerUrl, setBannerUrl] = useState('');
  const [profileUrl, setProfileUrl] = useState('');
  const [primaryColor, setPrimaryColor] = useState('#0F766E');
  const [secondaryColor, setSecondaryColor] = useState('#134E4A');
  const [stylePreset, setStylePreset] = useState<SmartHubStylePreset>('clean');
  const [visualConfig, setVisualConfig] = useState<SmartHubVisualConfig>({});
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactAddress, setContactAddress] = useState('');
  const [mapEmbedUrl, setMapEmbedUrl] = useState('');
  const [captureConfig, setCaptureConfig] = useState<SmartHubCaptureConfig>(
    defaultCaptureConfig()
  );
  const [publicBookingEnabled, setPublicBookingEnabled] = useState(false);
  const [bookingPick, setBookingPick] = useState<'professional' | 'room'>('professional');
  const [chargeMode, setChargeMode] = useState<'hour' | 'room' | 'fixed'>('hour');
  const [hourPrice, setHourPrice] = useState('');
  const [fixedPrice, setFixedPrice] = useState('');
  const [roomPrices, setRoomPrices] = useState<Record<string, string>>({});
  const [pixKey, setPixKey] = useState('');
  const [pixRevealed, setPixRevealed] = useState(false);
  const [staffEnabled, setStaffEnabled] = useState(false);
  const [staffFee, setStaffFee] = useState('');
  const [staffPasses, setStaffPasses] = useState<StaffPass[]>([]);
  const [staffKind, setStaffKind] = useState<StaffPassKind>('cpf');
  const [staffDraft, setStaffDraft] = useState('');
  const [staffBusy, setStaffBusy] = useState(false);
  const [staffTableMissing, setStaffTableMissing] = useState(false);
  const [bookingChecklist, setBookingChecklist] = useState<BookingReadinessItem[] | null>(
    null
  );
  const [bookingCheckBusy, setBookingCheckBusy] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<SmartHubPreviewDevice>('mobile');
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState('pagina');
  const [imageBusy, setImageBusy] = useState(false);

  useEffect(() => {
    ensureHubFonts(HUB_FONT_OPTIONS.map((font) => font.id));
  }, []);

  const hydratedHub = useRef<string | null>(null);

  useEffect(() => {
    if (!hub) return;
    const stamp = `${hub.id}:${hub.updated_at ?? ''}:${segment.id}`;
    if (hydratedHub.current === stamp) return;
    hydratedHub.current = stamp;
    setTitle(hub.title);
    setSubtitle(hub.subtitle || '');
    setDescription(hub.description || '');
    setSlug(hub.slug);
    setSeoTitle(hub.seo_title || '');
    setSeoDescription(hub.seo_description || '');
    setLogoUrl(hub.logo_url || '');
    setBannerUrl(hub.banner_url || '');
    setProfileUrl(hub.profile_url || '');
    setPrimaryColor(hub.primary_color || '#0F766E');
    setSecondaryColor(hub.secondary_color || '#134E4A');
    const preset = (hub.style_preset as SmartHubStylePreset) || 'clean';
    setStylePreset(STYLE_PRESETS[preset] ? preset : 'clean');
    setVisualConfig(mergeVisualConfig(hub.style_preset, hub.visual_config));
    setWhatsappNumber(hub.whatsapp_number || '');
    setContactPhone(hub.contact_phone || '');
    setContactEmail(hub.contact_email || '');
    setContactAddress(hub.contact_address || '');
    setMapEmbedUrl(hub.map_embed_url || '');
    setCaptureConfig(mergeCaptureConfig(hub.capture_config));
    setPublicBookingEnabled(hub.public_booking_enabled === true);
    const savedPick = hub.visual_config?.booking_pick;
    if (savedPick === 'room' || savedPick === 'professional') {
      setBookingPick(savedPick);
    } else {
      setBookingPick(segment.id === 'academia' ? 'room' : 'professional');
    }
    const savedCharge = hub.visual_config?.booking_charge;
    setChargeMode(savedCharge === 'room' || savedCharge === 'fixed' ? savedCharge : 'hour');
    setHourPrice(
      hub.visual_config?.booking_hour_price
        ? String(hub.visual_config.booking_hour_price).replace('.', ',')
        : ''
    );
    setFixedPrice(
      hub.visual_config?.booking_fixed_price
        ? String(hub.visual_config.booking_fixed_price).replace('.', ',')
        : ''
    );
    setPixKey(hub.visual_config?.booking_pix_key || '');
    setPixRevealed(false);
    setStaffEnabled(hub.visual_config?.booking_staff_enabled === true);
    setStaffFee(
      hub.visual_config?.booking_staff_fee
        ? String(hub.visual_config.booking_staff_fee).replace('.', ',')
        : ''
    );
    const prices: Record<string, string> = {};
    for (const room of hub.visual_config?.booking_rooms || []) {
      if (room.hour_price) prices[room.id] = String(room.hour_price).replace('.', ',');
    }
    setRoomPrices(prices);
  }, [hub, segment.id]);

  useEffect(() => {
    if (!hub?.id) return;
    let cancel = false;
    void remoteDb
      .from('smart_hub_staff_passes')
      .select('id, kind, code')
      .eq('hub_id', hub.id)
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (cancel) return;
        const missing = error?.code === '42P01' || error?.code === 'PGRST205';
        setStaffTableMissing(Boolean(error) && missing);
        if (error || !Array.isArray(data)) {
          if (error && !missing) toast.error('Não foi possível carregar as isenções.');
          return;
        }
        setStaffTableMissing(false);
        setStaffPasses(
          data
            .filter((row) => row.kind === 'cpf' || row.kind === 'matricula')
            .map((row) => ({ id: String(row.id), kind: row.kind, code: String(row.code) }))
        );
      });
    return () => {
      cancel = true;
    };
  }, [hub?.id]);

  const bookingVisual = useMemo(() => {
    const activeRooms = spaces.rooms
      .filter((room) => room.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const unitById = new Map(spaces.units.map((unit) => [unit.id, unit]));
    return {
      ...visualConfig,
      booking_pick: bookingPick,
      booking_rooms:
        bookingPick === 'room'
          ? activeRooms.map((room) => {
              const unit = unitById.get(room.unitId);
              return {
                id: room.id,
                name: room.name,
                hour_price: parseChargeAmount(roomPrices[room.id] || '') || undefined,
                unit_name: unit?.name,
                unit_color: unit?.color,
              };
            })
          : [],
      booking_hours:
        bookingPick === 'room'
          ? { start: businessHours.start, end: businessHours.end, days: businessHours.days }
          : undefined,
      booking_charge: bookingPick === 'room' ? chargeMode : undefined,
      booking_hour_price: bookingPick === 'room' ? parseChargeAmount(hourPrice) || undefined : undefined,
      booking_fixed_price: bookingPick === 'room' ? parseChargeAmount(fixedPrice) || undefined : undefined,
      booking_pix_key: bookingPick === 'room' ? normalizePixKey(pixKey) || undefined : undefined,
      booking_staff_enabled: bookingPick === 'room' ? staffEnabled : undefined,
      booking_staff_fee: bookingPick === 'room' && staffEnabled ? parseChargeAmount(staffFee) : undefined,
    };
  }, [visualConfig, bookingPick, spaces.rooms, spaces.units, businessHours, chargeMode, hourPrice, fixedPrice, roomPrices, pixKey, staffEnabled, staffFee]);

  const pixPreview = useMemo(() => {
    const priced =
      chargeMode === 'fixed'
        ? parseChargeAmount(fixedPrice)
        : chargeMode === 'room'
          ? Math.max(0, ...Object.values(roomPrices).map((value) => parseChargeAmount(value)))
          : parseChargeAmount(hourPrice);
    const amount = priced > 0 ? priced : 1;
    return {
      amount,
      sample: priced <= 0,
      payload: pixCopiaECola({
        key: pixKey,
        merchantName: title || 'Academia',
        merchantCity: contactAddress || undefined,
        amount,
      }),
    };
  }, [chargeMode, fixedPrice, hourPrice, roomPrices, pixKey, title, contactAddress]);

  const previewPayload = useMemo((): PublicSmartHubPayload | null => {
    if (!hub) return null;
    const visibleButtons = buttons.filter(
      (b) => b.visible && b.status === 'active' && !b.deleted_at
    );
    return {
      hub: {
        ...hub,
        title,
        subtitle: subtitle || null,
        description: description || null,
        slug,
        logo_url: logoUrl || null,
        banner_url: bannerUrl || null,
        profile_url: profileUrl || null,
        primary_color: primaryColor,
        secondary_color: secondaryColor,
        style_preset: stylePreset,
        visual_config: bookingVisual,
        whatsapp_number: whatsappNumber || null,
        contact_phone: contactPhone || null,
        contact_email: contactEmail || null,
        contact_address: contactAddress || null,
        map_embed_url: mapEmbedUrl || null,
        seo_title: seoTitle || null,
        seo_description: seoDescription || null,
        capture_config: captureConfig,
        public_booking_enabled: publicBookingEnabled,
      },
      theme: theme
        ? {
            ...theme,
            primary_color: primaryColor,
            secondary_color: secondaryColor,
            background_color: visualConfig.background_color ?? theme.background_color,
            text_color: visualConfig.text_color ?? theme.text_color,
          }
        : null,
      buttons: visibleButtons,
      page: null,
      assets: [],
      preview: true,
    };
  }, [
    hub,
    theme,
    buttons,
    title,
    subtitle,
    description,
    slug,
    logoUrl,
    bannerUrl,
    profileUrl,
    primaryColor,
    secondaryColor,
    stylePreset,
    visualConfig,
    bookingVisual,
    whatsappNumber,
    contactPhone,
    contactEmail,
    contactAddress,
    mapEmbedUrl,
    seoTitle,
    seoDescription,
    captureConfig,
    publicBookingEnabled,
  ]);

  const patchVisual = (patch: Partial<SmartHubVisualConfig>) => {
    setVisualConfig((prev) => ({ ...prev, ...patch }));
  };

  const applyStylePreset = (preset: SmartHubStylePreset) => {
    const cfg = STYLE_PRESETS[preset];
    if (!cfg) return;
    setStylePreset(preset);
    setPrimaryColor(cfg.primary_color);
    setSecondaryColor(cfg.secondary_color);
    setVisualConfig((prev) => ({
      ...cfg.visual_config,
      title_font: prev.title_font,
      button_font: prev.button_font,
    }));
  };

  const restoreTemplateColors = () => {
    if (
      !confirm(
        'Restaurar as cores do template atual? As cores personalizadas da prévia serão substituídas.'
      )
    ) {
      return;
    }
    applyStylePreset(stylePreset);
    toast.success('Cores do template restauradas na prévia.');
  };

  const refreshHubQueries = async () => {
    if (clinicId) {
      await queryClient.invalidateQueries({ queryKey: ['smart-hub', clinicId] });
      await queryClient.invalidateQueries({ queryKey: ['smart-hub-preview', hub?.id] });
      await queryClient.invalidateQueries({ queryKey: ['public-smart-hub'] });
    }
    await refetch();
  };

  const persistImageField = async (
    kind: Extract<SmartHubAssetKind, 'logo' | 'banner' | 'profile'>,
    url: string | null
  ) => {
    if (!clinicId || !hub?.id) throw new Error('Hub não encontrado.');
    const patch =
      kind === 'logo'
        ? { logo_url: url }
        : kind === 'banner'
          ? { banner_url: url }
          : { profile_url: url };

    await HubService.update(hub.id, clinicId, patch, user?.id);
    if (kind === 'logo') setLogoUrl(url || '');
    if (kind === 'banner') setBannerUrl(url || '');
    if (kind === 'profile') setProfileUrl(url || '');
    await refreshHubQueries();
  };

  const handleImageUpload = async (
    kind: Extract<SmartHubAssetKind, 'logo' | 'banner' | 'profile'>,
    file: File
  ) => {
    if (!clinicId || !hub?.id) throw new Error('Hub não encontrado.');
    const currentUrl =
      kind === 'logo' ? logoUrl : kind === 'banner' ? bannerUrl : profileUrl;

    setImageBusy(true);
    try {
      const asset = await AssetService.upload(clinicId, hub.id, file, {
        userId: user?.id,
        kind,
        previousStoragePath: storagePathFromPublicUrl(currentUrl),
      });

      const url = asset.public_url || '';
      await persistImageField(kind, url || null);
      toast.success(
        kind === 'logo'
          ? 'Logo atualizada.'
          : kind === 'banner'
            ? 'Banner atualizado.'
            : 'Foto de perfil atualizada.'
      );
    } finally {
      setImageBusy(false);
    }
  };

  const handleImageRemove = async (
    kind: Extract<SmartHubAssetKind, 'logo' | 'banner' | 'profile'>
  ) => {
    setImageBusy(true);
    try {
      await persistImageField(kind, null);
      toast.success(
        kind === 'logo'
          ? 'Logo removida.'
          : kind === 'banner'
            ? 'Banner removido.'
            : 'Foto de perfil removida.'
      );
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Não foi possível remover a imagem.'
      );
    } finally {
      setImageBusy(false);
    }
  };

  const saveSettings = async () => {
    if (!canEditHub) {
      toast.error('Você não tem permissão para editar o Smart Hub.');
      return;
    }
    const ownerCheck = assertValidOwnerInput(captureConfig.default_owner_user_id);
    if (ownerCheck.ok === false) {
      toast.error(ownerCheck.message);
      return;
    }

    const enablingBooking =
      publicBookingEnabled === true && hub?.public_booking_enabled !== true;

    if (enablingBooking) {
      if (!clinicId) {
        toast.error('Clínica não encontrada.');
        return;
      }
      setBookingCheckBusy(true);
      try {
        const readiness = await fetchBookingReadiness({
          clinicId,
          hasSmartHubModule,
          hasAgendaModule: hasAgenda,
          skipProfessional: bookingPick === 'room',
        });
        setBookingChecklist(readiness.items);
        if (!readiness.ok) {
          setPublicBookingEnabled(false);
          toast.error('Não é possível ativar o agendamento online.', {
            description: formatBookingReadinessChecklist(readiness.items),
          });
          return;
        }
      } catch (err) {
        setPublicBookingEnabled(hub?.public_booking_enabled === true);
        toast.error(
          err instanceof Error
            ? err.message
            : 'Não foi possível validar os requisitos do agendamento online.'
        );
        return;
      } finally {
        setBookingCheckBusy(false);
      }
    }

    const sanitizedCapture: SmartHubCaptureConfig = {
      ...captureConfig,
      default_owner_user_id: normalizeOwnerUserId(ownerCheck.owner),
      initial_stage: captureConfig.initial_stage || 'new',
    };

    const savedPix = normalizePixKey(hub?.visual_config?.booking_pix_key || '');
    const nextPix = normalizePixKey(pixKey);
    if (bookingPick === 'room' && nextPix !== savedPix && !pixRevealed) {
      const ok = await confirmWithPassword({
        title: 'Alterar chave Pix',
        description: 'A nova chave passa a receber o pagamento das reservas. Confirme a senha da conta.',
        confirmLabel: 'Confirmar alteração',
      });
      if (!ok) return;
    }

    try {
      // Nome público e slug são enviados em campos separados — nunca sobrescrever um pelo outro.
      await updateHub.mutateAsync({
        title: title.trim(),
        subtitle: subtitle || null,
        description: description || null,
        slug: slug.trim(),
        seo_title: seoTitle || null,
        seo_description: seoDescription || null,
        logo_url: logoUrl || null,
        banner_url: bannerUrl || null,
        profile_url: profileUrl || null,
        primary_color: primaryColor,
        secondary_color: secondaryColor,
        style_preset: stylePreset,
        visual_config: bookingVisual,
        whatsapp_number: whatsappNumber || null,
        contact_phone: contactPhone || null,
        contact_email: contactEmail || null,
        contact_address: contactAddress || null,
        map_embed_url: mapEmbedUrl || null,
        capture_config: sanitizedCapture,
        public_booking_enabled: publicBookingEnabled,
      });
      setBookingChecklist(null);
      await refreshHubQueries();
    } catch {
      // Toast único vem de updateHub.onError; restaura o switch ao valor persistido.
      setPublicBookingEnabled(hub?.public_booking_enabled === true);
    }
  };

  const handlePublicBookingToggle = async (next: boolean) => {
    if (!canEditHub) {
      toast.error('Você não tem permissão para editar o Smart Hub.');
      return;
    }
    if (!next) {
      setPublicBookingEnabled(false);
      setBookingChecklist(null);
      return;
    }
    if (!clinicId) {
      toast.error('Clínica não encontrada.');
      return;
    }
    setBookingCheckBusy(true);
    try {
      const readiness = await fetchBookingReadiness({
        clinicId,
        hasSmartHubModule,
        hasAgendaModule: hasAgenda,
        skipProfessional: bookingPick === 'room',
      });
      setBookingChecklist(readiness.items);
      if (!readiness.ok) {
        setPublicBookingEnabled(false);
        toast.error('Não é possível ativar o agendamento online.', {
          description: formatBookingReadinessChecklist(readiness.items),
        });
        return;
      }
      setPublicBookingEnabled(true);
    } catch (err) {
      setPublicBookingEnabled(hub?.public_booking_enabled === true);
      toast.error(
        err instanceof Error
          ? err.message
          : 'Não foi possível validar os requisitos do agendamento online.'
      );
    } finally {
      setBookingCheckBusy(false);
    }
  };

  const previewBody = previewPayload ? (
    <SmartHubDevicePreview device={previewDevice}>
      <HubPublicView payload={previewPayload} preview className="min-h-0" />
    </SmartHubDevicePreview>
  ) : null;

  const previewControls = (
    <div className="mb-3 space-y-2">
      <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        As alterações da prévia só serão publicadas após salvar.
      </div>
      <ToggleGroup
        type="single"
        value={previewDevice}
        onValueChange={(v) => {
          if (v) setPreviewDevice(v as SmartHubPreviewDevice);
        }}
        variant="outline"
        size="sm"
        className="justify-start"
      >
        <ToggleGroupItem value="mobile" aria-label="Prévia celular">
          <Smartphone className="mr-1.5 h-3.5 w-3.5" />
          Celular
        </ToggleGroupItem>
        <ToggleGroupItem value="tablet" aria-label="Prévia tablet">
          <Tablet className="mr-1.5 h-3.5 w-3.5" />
          Tablet
        </ToggleGroupItem>
        <ToggleGroupItem value="desktop" aria-label="Prévia desktop">
          <Monitor className="mr-1.5 h-3.5 w-3.5" />
          Desktop
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );

  const addStaffPass = async () => {
    if (!hub?.id || !clinicId) return;
    const code = normalizeStaffCode(staffDraft);
    if (code.length < 3) {
      toast.error(staffKind === 'cpf' ? 'Informe o CPF.' : 'Informe a matrícula.');
      return;
    }
    if (staffKind === 'cpf' && code.length !== 11) {
      toast.error('O CPF precisa ter 11 dígitos.');
      return;
    }
    setStaffBusy(true);
    const { data, error } = await remoteDb
      .from('smart_hub_staff_passes')
      .insert({ clinic_id: clinicId, hub_id: hub.id, kind: staffKind, code })
      .select('id, kind, code')
      .single();
    setStaffBusy(false);
    if (error || !data) {
      const missing = error?.code === '42P01' || error?.code === 'PGRST205';
      setStaffTableMissing(missing);
      toast.error(missing ? 'A isenção ainda não está ativa neste projeto.' : 'Não foi possível incluir.');
      return;
    }
    setStaffPasses((current) => [
      ...current.filter((item) => item.code !== code),
      { id: String(data.id), kind: data.kind === 'matricula' ? 'matricula' : 'cpf', code: String(data.code) },
    ]);
    setStaffDraft('');
  };

  const removeStaffPass = async (id: string) => {
    setStaffBusy(true);
    const { error } = await remoteDb.from('smart_hub_staff_passes').delete().eq('id', id);
    setStaffBusy(false);
    if (error) {
      toast.error('Não foi possível remover.');
      return;
    }
    setStaffPasses((current) => current.filter((item) => item.id !== id));
  };

  const formSection = hub && clinicId ? (
    <div className="space-y-6">
      <PublishWorkflowCard
        hub={hub}
        validating={validateHub.isPending}
        publishing={publishHub.isPending}
        pausing={pauseHub.isPending}
        lastValidation={lastValidation}
        onValidate={() => validateHub.mutateAsync()}
        onPublish={() => publishHub.mutate()}
        onPause={() => pauseHub.mutate()}
        onRevertDraft={() => revertToDraft.mutate()}
      />

      <Tabs value={settingsTab} onValueChange={setSettingsTab}>
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-xl border-2 border-primary/40 bg-primary/10 p-1.5 shadow-sm sm:grid-cols-4">
          <TabsTrigger
            value="pagina"
            className="rounded-lg px-3 py-2.5 text-sm font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow"
          >
            Página
          </TabsTrigger>
          <TabsTrigger
            value="visual"
            className="rounded-lg px-3 py-2.5 text-sm font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow"
          >
            Visual
          </TabsTrigger>
          <TabsTrigger
            value="agenda"
            className="rounded-lg px-3 py-2.5 text-sm font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow"
          >
            Agenda
          </TabsTrigger>
          <TabsTrigger
            value="mais"
            className="rounded-lg px-3 py-2.5 text-sm font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow"
          >
            Mais
          </TabsTrigger>
        </TabsList>

        <TabsContent value="pagina" className="space-y-6">
      <div className="space-y-6 rounded-lg border bg-card p-4 sm:p-6">
        <h3 className="text-sm font-semibold">Identidade</h3>

        <div className="space-y-2">
          <Label htmlFor="title">Nome público {segment.id === 'academia' ? 'da academia' : 'da clínica'}</Label>
          <Input
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={segment.id === 'academia' ? 'Academia Centro' : 'Clínica Sorriso'}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="subtitle">Subtítulo</Label>
          <Input id="subtitle" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="description">Descrição</Label>
          <Textarea
            id="description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={3}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="slug">Slug (endereço da página)</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              className="min-w-[180px] flex-1"
              placeholder="clinica-sorriso"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => setSlug(generateSlugFromTitle(title))}
            >
              Gerar do nome
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={checkSlug.isPending}
              onClick={async () => {
                const ok = await checkSlug.mutateAsync(slug);
                if (ok) toast.success('Slug disponível.');
                else toast.error('Slug indisponível ou inválido.');
              }}
            >
              Validar slug
            </Button>
          </div>
          {publicUrl && (
            <p className="break-all text-xs text-muted-foreground">{publicUrl}</p>
          )}
        </div>

        <div className="space-y-4">
          <h4 className="text-sm font-medium">Imagens</h4>

          <div className="flex flex-wrap gap-4">
            <div className="space-y-1.5">
              <Label>Logo</Label>
              <SmartHubImageUpload
                kind="logo"
                currentUrl={logoUrl || null}
                clinicId={clinicId}
                hubId={hub.id}
                disabled={imageBusy || updateHub.isPending}
                onUpload={(file) => handleImageUpload('logo', file)}
                onRemove={() => handleImageRemove('logo')}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Foto de perfil</Label>
              <SmartHubImageUpload
                kind="profile"
                currentUrl={profileUrl || null}
                clinicId={clinicId}
                hubId={hub.id}
                disabled={imageBusy || updateHub.isPending}
                onUpload={(file) => handleImageUpload('profile', file)}
                onRemove={() => handleImageRemove('profile')}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Banner</Label>
            <SmartHubImageUpload
              kind="banner"
              currentUrl={bannerUrl || null}
              clinicId={clinicId}
              hubId={hub.id}
              disabled={imageBusy || updateHub.isPending}
              onUpload={(file) => handleImageUpload('banner', file)}
              onRemove={() => handleImageRemove('banner')}
            />
          </div>
        </div>
      </div>

      <div className="space-y-6 rounded-lg border bg-card p-4 sm:p-6">
        <h3 className="text-sm font-semibold">Contatos</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="whatsapp">WhatsApp</Label>
            <Input
              id="whatsapp"
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder="5511999999999"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="phone">Telefone</Label>
            <Input
              id="phone"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">E-mail</Label>
            <Input
              id="email"
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="address">Endereço</Label>
            <Input
              id="address"
              value={contactAddress}
              onChange={(e) => setContactAddress(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="map">Mapa</Label>
          <Input
            id="map"
            value={mapEmbedUrl}
            onChange={(e) => setMapEmbedUrl(e.target.value)}
            placeholder="https://www.google.com/maps/embed?..."
          />
        </div>
      </div>
        </TabsContent>

        <TabsContent value="visual" className="space-y-6">
      <div className="space-y-6 rounded-lg border bg-card p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h3 className="text-sm font-semibold">Visual</h3>
          <Button type="button" variant="outline" size="sm" onClick={restoreTemplateColors}>
            Restaurar cores do template
          </Button>
        </div>

        <div className="space-y-2">
          <Label>Estilo visual</Label>
          <Select
            value={stylePreset}
            onValueChange={(v) => applyStylePreset(v as SmartHubStylePreset)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STYLE_PRESET_KEYS.map((key) => (
                <SelectItem key={key} value={key}>
                  {SMART_HUB_STYLE_PRESET_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <ColorField
            id="primary_color"
            label="Cor primária"
            value={primaryColor}
            fallback={STYLE_PRESETS[stylePreset]?.primary_color || '#0F766E'}
            onChange={setPrimaryColor}
          />
          <ColorField
            id="secondary_color"
            label="Cor secundária"
            value={secondaryColor}
            fallback={STYLE_PRESETS[stylePreset]?.secondary_color || '#134E4A'}
            onChange={setSecondaryColor}
          />
          <ColorField
            id="bg_color"
            label="Cor de fundo"
            value={visualConfig.background_color || '#F8FAFC'}
            fallback={STYLE_PRESETS[stylePreset]?.visual_config.background_color || '#F8FAFC'}
            onChange={(v) => patchVisual({ background_color: v })}
          />
          <ColorField
            id="text_color"
            label="Cor do nome"
            help="Cor do nome da academia na página, como IronCT."
            value={visualConfig.text_color || '#111111'}
            fallback={STYLE_PRESETS[stylePreset]?.visual_config.text_color || '#0F172A'}
            contrastAgainst={visualConfig.background_color || '#F8FAFC'}
            onChange={(v) => patchVisual({ text_color: v })}
          />
          <ColorField
            id="button_bg"
            label="Cor do botão"
            value={visualConfig.button_bg_color || primaryColor}
            fallback={STYLE_PRESETS[stylePreset]?.visual_config.button_bg_color || primaryColor}
            onChange={(v) => patchVisual({ button_bg_color: v })}
          />
          <ColorField
            id="button_text"
            label="Texto do botão"
            value={visualConfig.button_text_color || '#FFFFFF'}
            fallback={STYLE_PRESETS[stylePreset]?.visual_config.button_text_color || '#FFFFFF'}
            contrastAgainst={visualConfig.button_bg_color || primaryColor}
            onChange={(v) => patchVisual({ button_text_color: v })}
          />
          <ColorField
            id="card_bg"
            label="Fundo do card"
            value={visualConfig.card_bg_color || '#FFFFFF'}
            fallback={STYLE_PRESETS[stylePreset]?.visual_config.card_bg_color || '#FFFFFF'}
            onChange={(v) => patchVisual({ card_bg_color: v })}
          />
          <ColorField
            id="border_color"
            label="Cor da borda"
            value={visualConfig.border_color || '#E2E8F0'}
            fallback={STYLE_PRESETS[stylePreset]?.visual_config.border_color || '#E2E8F0'}
            onChange={(v) => patchVisual({ border_color: v })}
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Fonte do título</Label>
            <Select
              value={
                visualConfig.title_font && HUB_FONT_OPTIONS.some((font) => font.id === visualConfig.title_font)
                  ? visualConfig.title_font
                  : 'padrao'
              }
              onValueChange={(v) => patchVisual({ title_font: v })}
            >
              <SelectTrigger style={{ fontFamily: hubFontFamily(visualConfig.title_font) }}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {HUB_FONT_OPTIONS.map((font) => (
                  <SelectItem key={font.id} value={font.id} style={{ fontFamily: hubFontFamily(font.id) }}>
                    {font.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>Fonte dos botões</Label>
            <Select
              value={
                visualConfig.button_font && HUB_FONT_OPTIONS.some((font) => font.id === visualConfig.button_font)
                  ? visualConfig.button_font
                  : 'padrao'
              }
              onValueChange={(v) => patchVisual({ button_font: v })}
            >
              <SelectTrigger style={{ fontFamily: hubFontFamily(visualConfig.button_font) }}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {HUB_FONT_OPTIONS.map((font) => (
                  <SelectItem key={`btn-${font.id}`} value={font.id} style={{ fontFamily: hubFontFamily(font.id) }}>
                    {font.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Modo de fundo</Label>
            <Select
              value={visualConfig.background_mode || 'solid'}
              onValueChange={(v) =>
                patchVisual({ background_mode: v as SmartHubVisualConfig['background_mode'] })
              }
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="solid">Sólido</SelectItem>
                <SelectItem value="gradient">Gradiente</SelectItem>
                <SelectItem value="image">Imagem</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
            <div>
              <Label htmlFor="floating_wa">WhatsApp flutuante</Label>
              <p className="text-xs text-muted-foreground">Botão fixo no canto da página</p>
            </div>
            <Switch
              id="floating_wa"
              checked={Boolean(visualConfig.floating_whatsapp)}
              onCheckedChange={(v) => patchVisual({ floating_whatsapp: v })}
            />
          </div>
        </div>
      </div>
        </TabsContent>

        <TabsContent value="agenda" className="space-y-6">
      <div className="space-y-6 rounded-lg border bg-card p-4 sm:p-6">
        <h3 className="text-sm font-semibold">Agendamento online</h3>
        <div className="flex items-start justify-between gap-3 rounded-lg border px-3 py-3">
          <div className="space-y-1 pr-2">
            <Label htmlFor="public_booking_enabled">
              Permitir agendamento online pelo Smart Hub
            </Label>
            {!canEditHub ? (
              <p className="text-xs text-amber-800">
                Sua permissão atual não permite alterar esta configuração.
              </p>
            ) : null}
          </div>
          <Switch
            id="public_booking_enabled"
            checked={publicBookingEnabled}
            disabled={!canEditHub || bookingCheckBusy || updateHub.isPending || imageBusy}
            onCheckedChange={(v) => void handlePublicBookingToggle(v)}
          />
        </div>
        <div className="space-y-3">
          <p className="text-sm font-medium">Quem o visitante escolhe</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button
              type="button"
              variant={bookingPick === 'professional' ? 'default' : 'outline'}
              disabled={!canEditHub}
              onClick={() => setBookingPick('professional')}
            >
              Profissional
            </Button>
            <Button
              type="button"
              variant={bookingPick === 'room' ? 'default' : 'outline'}
              disabled={!canEditHub}
              onClick={() => setBookingPick('room')}
            >
              Sala
            </Button>
          </div>
          {bookingPick === 'room' ? (
            <div className="space-y-3">
              <RoomsSettingsCard />
              <div className="space-y-3 rounded-lg border p-4">
                <p className="text-sm font-medium">Cobrança do profissional</p>
                <div className="grid gap-2 sm:grid-cols-3">
                  {(
                    [
                      ['hour', 'Por hora'],
                      ['room', 'Por sala'],
                      ['fixed', 'Valor fixo'],
                    ] as const
                  ).map(([mode, label]) => (
                    <Button
                      key={mode}
                      type="button"
                      variant={chargeMode === mode ? 'default' : 'outline'}
                      disabled={!canEditHub}
                      onClick={() => setChargeMode(mode)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                {chargeMode === 'hour' ? (
                  <div className="space-y-2">
                    <Label htmlFor="booking-hour-price">Valor da hora</Label>
                    <Input
                      id="booking-hour-price"
                      inputMode="decimal"
                      placeholder="80,00"
                      value={hourPrice}
                      onChange={(event) => setHourPrice(event.target.value)}
                      disabled={!canEditHub}
                    />
                  </div>
                ) : null}
                {chargeMode === 'fixed' ? (
                  <div className="space-y-2">
                    <Label htmlFor="booking-fixed-price">Valor fixo da reserva</Label>
                    <Input
                      id="booking-fixed-price"
                      inputMode="decimal"
                      placeholder="150,00"
                      value={fixedPrice}
                      onChange={(event) => setFixedPrice(event.target.value)}
                      disabled={!canEditHub}
                    />
                  </div>
                ) : null}
                {chargeMode === 'room' ? (
                  <div className="space-y-3">
                    {spaces.rooms
                      .filter((room) => room.isActive)
                      .sort((a, b) => a.sortOrder - b.sortOrder)
                      .map((room) => (
                        <div key={room.id} className="space-y-2">
                          <Label htmlFor={`room-price-${room.id}`}>Hora da {room.name}</Label>
                          <Input
                            id={`room-price-${room.id}`}
                            inputMode="decimal"
                            placeholder="80,00"
                            value={roomPrices[room.id] || ''}
                            onChange={(event) =>
                              setRoomPrices((current) => ({ ...current, [room.id]: event.target.value }))
                            }
                            disabled={!canEditHub}
                          />
                        </div>
                      ))}
                    {spaces.rooms.filter((room) => room.isActive).length === 0 ? (
                      <p className="text-xs text-muted-foreground">Crie as salas acima para informar o valor de cada uma.</p>
                    ) : null}
                  </div>
                ) : null}
                <PixKeyField
                  value={pixKey}
                  revealed={pixRevealed}
                  disabled={!canEditHub}
                  onChange={setPixKey}
                  onRequestEdit={() => {
                    void confirmWithPassword({
                      title: 'Alterar chave Pix',
                      description:
                        'Quem tiver a chave pode receber os pagamentos no lugar da academia. Confirme a senha da conta.',
                      confirmLabel: 'Liberar alteração',
                    }).then((ok) => {
                      if (ok) setPixRevealed(true);
                    });
                  }}
                />
                {pixRevealed && pixPreview.payload ? (
                  <div className="rounded-lg border bg-muted/30 p-4">
                    <PixCharge payload={pixPreview.payload} amount={pixPreview.amount} title="Prévia do QR" />
                    {pixPreview.sample ? (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Prévia com R$ 1,00. Na reserva, o QR usa o valor calculado da sala.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="space-y-3 rounded-lg border p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">Isenção de funcionário</p>
                    <p className="text-xs text-muted-foreground">
                      Quem informar um CPF ou matrícula desta lista não paga o aluguel. Pode ficar uma taxa.
                    </p>
                  </div>
                  <Switch
                    checked={staffEnabled}
                    disabled={!canEditHub}
                    onCheckedChange={setStaffEnabled}
                  />
                </div>
                {staffEnabled ? (
                  <div className="space-y-3">
                    <div className="space-y-2">
                      <Label htmlFor="staff-fee">Taxa no lugar do aluguel</Label>
                      <Input
                        id="staff-fee"
                        inputMode="decimal"
                        placeholder="0,00 isenta tudo"
                        value={staffFee}
                        onChange={(event) => setStaffFee(event.target.value)}
                        disabled={!canEditHub}
                      />
                    </div>
                    {staffTableMissing ? (
                      <p className="text-xs text-amber-800">
                        Falta ativar a lista no banco. Rode supabase/ATUALIZACAO_16_ISENCAO_FUNCIONARIO.sql no projeto do Smart Hub.
                      </p>
                    ) : (
                      <>
                        <div className="grid gap-2 sm:grid-cols-[8rem_1fr_auto]">
                          <Select value={staffKind} onValueChange={(value) => setStaffKind(value as StaffPassKind)}>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="cpf">CPF</SelectItem>
                              <SelectItem value="matricula">Matrícula</SelectItem>
                            </SelectContent>
                          </Select>
                          <Input
                            value={staffDraft}
                            placeholder={staffKind === 'cpf' ? '000.000.000-00' : 'Matrícula'}
                            onChange={(event) => setStaffDraft(event.target.value)}
                            disabled={!canEditHub || staffBusy}
                          />
                          <Button type="button" variant="outline" disabled={!canEditHub || staffBusy} onClick={() => void addStaffPass()}>
                            Incluir
                          </Button>
                        </div>
                        <ul className="space-y-1">
                          {staffPasses.map((pass) => (
                            <li key={pass.id} className="flex items-center justify-between gap-2 text-sm">
                              <span>
                                {pass.kind === 'cpf' ? 'CPF' : 'Matrícula'} {maskStaffCode(pass.kind, pass.code)}
                              </span>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={!canEditHub || staffBusy}
                                onClick={() => void removeStaffPass(pass.id)}
                              >
                                Remover
                              </Button>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
        {bookingChecklist ? (
          <ul className="space-y-1 rounded-md border bg-muted/40 px-3 py-2 text-xs">
            {bookingChecklist.map((item) => (
              <li
                key={item.id}
                className={item.ok ? 'text-muted-foreground' : 'text-destructive'}
              >
                {item.ok ? '✓' : '✗'} {item.label}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
        </TabsContent>

        <TabsContent value="mais" className="space-y-6">
      <div className="space-y-6 rounded-lg border bg-card p-4 sm:p-6">
        <h3 className="text-sm font-semibold">Formulário e CRM</h3>

        {!hasCrm ? (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            O módulo CRM no plano é necessário para receber leads pelos formulários do Smart Hub.
            Botões com ação “Abrir WhatsApp” continuam funcionando normalmente.
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Etapa inicial padrão</Label>
              <Select
                value={captureConfig.initial_stage || 'new'}
                onValueChange={(v) =>
                  setCaptureConfig((prev) => ({
                    ...prev,
                    initial_stage: v as SmartHubCaptureConfig['initial_stage'],
                  }))
                }
              >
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
            <div className="space-y-2">
              <Label>Responsável padrão</Label>
              <Select
                value={captureConfig.default_owner_user_id || '__none__'}
                onValueChange={(v) =>
                  setCaptureConfig((prev) => ({
                    ...prev,
                    default_owner_user_id: v === '__none__' ? null : v,
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Sem responsável" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Sem responsável</SelectItem>
                  {staff.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Título do formulário</Label>
              <Input
                value={captureConfig.form_title || ''}
                onChange={(e) =>
                  setCaptureConfig((prev) => ({ ...prev, form_title: e.target.value }))
                }
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Descrição do formulário</Label>
              <Textarea
                value={captureConfig.form_description || ''}
                onChange={(e) =>
                  setCaptureConfig((prev) => ({ ...prev, form_description: e.target.value }))
                }
                rows={2}
              />
            </div>
            <div className="space-y-2">
              <Label>Texto do botão Enviar</Label>
              <Input
                value={captureConfig.submit_label || ''}
                onChange={(e) =>
                  setCaptureConfig((prev) => ({ ...prev, submit_label: e.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label>URL opcional após envio</Label>
              <Input
                value={captureConfig.redirect_url || ''}
                onChange={(e) =>
                  setCaptureConfig((prev) => ({ ...prev, redirect_url: e.target.value || null }))
                }
                placeholder="https://..."
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 sm:col-span-2">
              <div>
                <Label>Exigir aceite de privacidade</Label>
              </div>
              <Switch
                checked={captureConfig.require_privacy_accept !== false}
                onCheckedChange={(v) =>
                  setCaptureConfig((prev) => ({ ...prev, require_privacy_accept: v }))
                }
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Texto do consentimento</Label>
              <Textarea
                value={captureConfig.privacy_text || ''}
                onChange={(e) =>
                  setCaptureConfig((prev) => ({ ...prev, privacy_text: e.target.value }))
                }
                rows={2}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Mensagem de confirmação</Label>
              <Input
                value={captureConfig.success_message || ''}
                onChange={(e) =>
                  setCaptureConfig((prev) => ({ ...prev, success_message: e.target.value }))
                }
              />
            </div>
            <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 sm:col-span-2">
              <div>
                <Label>Abrir WhatsApp após envio</Label>
                <p className="text-xs text-muted-foreground">
                  Só abre o WhatsApp depois de confirmar o salvamento no CRM.
                </p>
              </div>
              <Switch
                checked={Boolean(captureConfig.redirect_whatsapp_after_submit)}
                onCheckedChange={(v) =>
                  setCaptureConfig((prev) => ({ ...prev, redirect_whatsapp_after_submit: v }))
                }
              />
            </div>
            {captureConfig.redirect_whatsapp_after_submit ? (
              <>
                <div className="space-y-2">
                  <Label>Telefone do WhatsApp</Label>
                  <Input
                    value={captureConfig.whatsapp_phone || whatsappNumber || ''}
                    onChange={(e) =>
                      setCaptureConfig((prev) => ({
                        ...prev,
                        whatsapp_phone: e.target.value || null,
                      }))
                    }
                    placeholder={whatsappNumber || '5511999999999'}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Mensagem do WhatsApp</Label>
                  <Input
                    value={
                      captureConfig.whatsapp_followup_message ||
                      captureConfig.whatsapp_message ||
                      ''
                    }
                    onChange={(e) =>
                      setCaptureConfig((prev) => ({
                        ...prev,
                        whatsapp_followup_message: e.target.value || null,
                      }))
                    }
                    placeholder="Olá! Acabei de enviar o formulário…"
                  />
                </div>
              </>
            ) : null}

            <div className="flex flex-wrap gap-2 sm:col-span-2">
              <Button
                type="button"
                variant="outline"
                disabled={!hub?.slug || !hasCrm}
                onClick={async () => {
                  if (!hub?.slug) return;
                  const result = await CaptureService.validateCapture(hub.slug);
                  if (result.ready || result.ok) {
                    toast.success(result.message || 'Formulário pronto para receber contatos.');
                  } else {
                    const issues = result.issues?.length
                      ? result.issues.join(' ')
                      : result.error || 'Corrija a configuração.';
                    toast.error(result.message || 'Corrija os seguintes itens:', {
                      description: issues,
                    });
                  }
                }}
              >
                Verificar configuração
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={!hub?.slug || !hasCrm || hub.status !== 'published'}
                onClick={async () => {
                  if (!hub?.slug) return;
                  const result = await CaptureService.submitTestLead(hub.slug);
                  if (!result.ok) {
                    toast.error(result.error || 'Falha no teste', {
                      description: result.request_id
                        ? `Código: ${result.request_id}`
                        : undefined,
                    });
                    return;
                  }
                  toast.success(result.message || 'Lead de teste criado.', {
                    description: result.stage
                      ? `Etapa: ${result.stage}. Procure no CRM por “TESTE Smart Hub”.`
                      : 'Procure no CRM por “TESTE Smart Hub”.',
                  });
                }}
              >
                Enviar lead de teste
              </Button>
            </div>
          </div>
        )}
      </div>

      <div className="space-y-6 rounded-lg border bg-card p-4 sm:p-6">
        <h3 className="text-sm font-semibold">SEO</h3>
        <div className="space-y-2">
          <Label htmlFor="seo_title">SEO Title</Label>
          <Input
            id="seo_title"
            value={seoTitle}
            onChange={(e) => setSeoTitle(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="seo_description">SEO Description</Label>
          <Textarea
            id="seo_description"
            value={seoDescription}
            onChange={(e) => setSeoDescription(e.target.value)}
            rows={2}
          />
        </div>
      </div>
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap gap-2">
        <Button
          disabled={!canEditHub || updateHub.isPending || imageBusy || bookingCheckBusy}
          onClick={() => void saveSettings()}
        >
          {updateHub.isPending || bookingCheckBusy ? 'Salvando…' : 'Salvar configurações'}
        </Button>
        <Button
          type="button"
          variant="outline"
          className={settingsTab === 'pagina' || settingsTab === 'visual' ? 'lg:hidden' : undefined}
          onClick={() => setMobilePreviewOpen(true)}
        >
          <Eye className="mr-2 h-4 w-4" />
          Ver prévia
        </Button>
      </div>
    </div>
  ) : null;

  return (
    <SmartHubLayout
      title="Configurações"
      description="Ajuste a página pública por partes."
    >
      {isLoading ? (
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
        </div>
      ) : !hub ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
          Crie um Smart Hub no Dashboard para configurar.
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
            <div className="min-w-0 flex-1">{formSection}</div>

            <aside
              className={
                settingsTab === 'pagina' || settingsTab === 'visual'
                  ? 'hidden w-[min(100%,440px)] shrink-0 lg:block'
                  : 'hidden'
              }
            >
              <div className="sticky top-4 space-y-2">
                <h3 className="text-sm font-semibold">Prévia ao vivo</h3>
                {previewControls}
                <div className="rounded-2xl bg-muted/50 p-3">
                  {previewBody}
                </div>
              </div>
            </aside>
          </div>

          <Sheet open={mobilePreviewOpen} onOpenChange={setMobilePreviewOpen}>
            <SheetContent
              side="bottom"
              className="h-[92vh] overflow-y-auto px-3 sm:max-w-none"
            >
              <SheetHeader>
                <SheetTitle>Prévia</SheetTitle>
              </SheetHeader>
              <div className="mt-4 space-y-3">
                {previewControls}
                {previewBody}
              </div>
            </SheetContent>
          </Sheet>
        </>
      )}
      {passwordGate}
    </SmartHubLayout>
  );
}
