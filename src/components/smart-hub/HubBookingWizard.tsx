import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  DoorOpen,
  Loader2,
  UserRound,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatCPF, isValidCPF } from '@/lib/patientFormat';
import {
  AnalyticsService,
  BOOKING_INITIAL_WINDOW_DAYS,
  BOOKING_MAX_WINDOW_DAYS,
  BOOKING_PUBLIC_ERROR_MESSAGES,
  BookingService,
  CONDO_BOOKING_PLACEHOLDER_PROFESSIONAL,
  addDaysYmd,
  createIdempotencyKey,
  digitsOnlyPhone,
  formatBookingDateLabel,
  formatBookingTimeRange,
  formatPhoneMaskBr,
  groupSlotsByDate,
  isPhoneVisuallyValid,
  mergeCaptureConfig,
  todayYmdLocal,
} from '@/services/smartHub';
import { isPublicBookingEnabled } from '@/components/smart-hub/buttonIntentOptions';
import { CondoBookingResident } from '@/components/smart-hub/CondoBookingResident';
import type { SmartHub, SmartHubButton } from '@/types/smartHub';
import type {
  BookingCatalogProcedure,
  BookingCatalogProfessional,
  BookingShiftOption,
  BookingSlot,
  BookingSpaceUse,
} from '@/services/smartHub/BookingService';
import { CONDO_AREA_FIELDS, CONDO_SPACE_RULES_TEXT, condoSpaceLabel } from '@/lib/condoBooking';
import { bookingChargeAmount, buildRoomHourSlots, formatMoney, groupConsecutiveHours } from '@/lib/roomRental';
import { normalizeStaffCode } from '@/lib/staffPass';
import { pixCopiaECola } from '@/lib/pixBrCode';
import { PixCharge } from '@/components/smart-hub/PixCharge';
import { cn } from '@/lib/utils';

type WizardStep =
  | 'procedure'
  | 'professional'
  | 'slots'
  | 'patient'
  | 'review'
  | 'done'
  | 'disabled';

const FLOW_STEPS: WizardStep[] = ['procedure', 'professional', 'slots', 'patient', 'review'];
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const ALL_SPACE_USE: BookingSpaceUse = { deck: true, grill: true, pool: true };

function spaceUseFromProcedure(item: BookingCatalogProcedure | null): BookingSpaceUse {
  if (!item?.areas) return { ...ALL_SPACE_USE };
  const allowed = item.areas;
  const next = {
    deck: allowed.deck,
    grill: allowed.grill,
    pool: allowed.pool,
  };
  if (!next.deck && !next.grill && !next.pool) return { ...ALL_SPACE_USE };
  return next;
}

function formatBirthDate(ymd: string): string {
  const [y, m, d] = ymd.split('-');
  return y && m && d ? `${d}/${m}/${y}` : ymd;
}

interface HubBookingWizardProps {
  hub: SmartHub;
  button?: SmartHubButton | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preview?: boolean;
  className?: string;
}

function trackBooking(
  hubId: string | undefined,
  buttonId: string | null | undefined,
  event: string,
  extra?: Record<string, unknown>
) {
  if (!hubId) return;
  AnalyticsService.trackClick(hubId, buttonId?.startsWith('hub-') ? null : buttonId || null, {
    target_url: `booking:${event}`,
    button_type: 'appointment',
    click_action: 'booking',
    device_type:
      typeof window !== 'undefined'
        ? window.innerWidth < 768
          ? 'mobile'
          : window.innerWidth < 1024
            ? 'tablet'
            : 'desktop'
        : 'desktop',
    ...extra,
  }).catch(() => undefined);
}

export function HubBookingWizard({
  hub,
  button,
  open,
  onOpenChange,
  preview = false,
  className,
}: HubBookingWizardProps) {
  const bookingOn = isPublicBookingEnabled(hub);
  const capture = useMemo(() => mergeCaptureConfig(hub.capture_config), [hub.capture_config]);
  const roomMode = hub.visual_config?.booking_pick === 'room';
  const configuredRooms = useMemo(
    () => (hub.visual_config?.booking_rooms ?? []).filter((room) => room.id && room.name),
    [hub.visual_config?.booking_rooms]
  );
  const roomUnits = useMemo(() => {
    const units: { name: string; color?: string }[] = [];
    for (const room of configuredRooms) {
      const name = room.unit_name || '';
      if (!name || units.some((unit) => unit.name === name)) continue;
      units.push({ name, color: room.unit_color });
    }
    return units;
  }, [configuredRooms]);

  const [step, setStep] = useState<WizardStep>(bookingOn ? 'procedure' : 'disabled');
  const [bookingMode, setBookingMode] = useState<'standard' | 'condo'>('standard');
  const [condoShifts, setCondoShifts] = useState<BookingShiftOption[]>([]);
  const [spaceUse, setSpaceUse] = useState<BookingSpaceUse>({ ...ALL_SPACE_USE });
  const [guestCount, setGuestCount] = useState('1');
  const [block, setBlock] = useState('');
  const [apartment, setApartment] = useState('');
  const [intercom, setIntercom] = useState('');
  const [procedures, setProcedures] = useState<BookingCatalogProcedure[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [procedure, setProcedure] = useState<BookingCatalogProcedure | null>(null);
  const [professional, setProfessional] = useState<BookingCatalogProfessional | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<{ id: string; name: string } | null>(null);
  const [bookingUnit, setBookingUnit] = useState('');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<BookingSlot | null>(null);
  const [selectedSlots, setSelectedSlots] = useState<BookingSlot[]>([]);
  const [windowFrom, setWindowFrom] = useState(todayYmdLocal());
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [cpf, setCpf] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [insurance, setInsurance] = useState('');
  const [profession, setProfession] = useState<'nutricao' | 'personal' | ''>('');
  const [crn, setCrn] = useState('');
  const [cref, setCref] = useState('');
  const [notes, setNotes] = useState('');
  const [staffCode, setStaffCode] = useState('');
  const [isStaff, setIsStaff] = useState(false);
  const [staffMatch, setStaffMatch] = useState<{ matched: boolean; amount: number; name: string } | null>(null);
  const [staffChecking, setStaffChecking] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [rulesAccepted, setRulesAccepted] = useState(false);
  const [residentId, setResidentId] = useState<string | null>(null);

  const [fieldError, setFieldError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const idempotencyRef = useRef<string | null>(null);
  const startedRef = useRef(false);

  const windowTo = useMemo(
    () => addDaysYmd(windowFrom, BOOKING_INITIAL_WINDOW_DAYS - 1),
    [windowFrom]
  );

  const maxFrom = useMemo(() => {
    const today = todayYmdLocal();
    return addDaysYmd(today, BOOKING_MAX_WINDOW_DAYS - BOOKING_INITIAL_WINDOW_DAYS);
  }, []);

  const condoMode = bookingMode === 'condo';
  const roomQuote = useMemo(() => {
    if (!roomMode) return 0;
    const room = (hub.visual_config?.booking_rooms || []).find((item) => item.id === selectedRoom?.id);
    return bookingChargeAmount({
      mode: hub.visual_config?.booking_charge,
      hourPrice: hub.visual_config?.booking_hour_price,
      roomHourPrice: room?.hour_price,
      fixedPrice: hub.visual_config?.booking_fixed_price,
      minutes: selectedSlots.length * 60,
    });
  }, [roomMode, hub.visual_config, selectedRoom?.id, selectedSlots.length]);
  const staffExempt = roomMode && isStaff && staffMatch?.matched === true;
  const chargeAmount = staffExempt ? 0 : roomQuote;
  const pixPayload = useMemo(() => {
    if (!roomMode || chargeAmount <= 0) return null;
    return pixCopiaECola({
      key: hub.visual_config?.booking_pix_key || '',
      merchantName: hub.title,
      merchantCity: hub.contact_address || undefined,
      amount: chargeAmount,
    });
  }, [roomMode, hub.visual_config?.booking_pix_key, hub.title, hub.contact_address, chargeAmount]);

  useEffect(() => {
    if (!roomMode || !isStaff) {
      setStaffMatch(null);
      setStaffChecking(false);
      return;
    }
    const code = normalizeStaffCode(staffCode);
    if (code.length < 3) {
      setStaffMatch(null);
      setStaffChecking(false);
      return;
    }
    let cancel = false;
    setStaffMatch(null);
    setStaffChecking(true);
    void BookingService.staffQuote(hub.slug, code, roomQuote).then((result) => {
      if (cancel) return;
      setStaffMatch(result);
      setStaffChecking(false);
    });
    return () => {
      cancel = true;
    };
  }, [roomMode, isStaff, staffCode, hub.slug, roomQuote]);

  useEffect(() => {
    if (staffMatch?.matched && staffMatch.name) setName(staffMatch.name);
  }, [staffMatch]);

  const chargeText = !roomMode
    ? ''
    : staffExempt
      ? 'R$ 0,00 · isento, pagamento registrado'
      : chargeAmount > 0
        ? `${formatMoney(chargeAmount)} · pendente`
        : '';

  const daysWithSlots = useMemo(() => groupSlotsByDate(slots), [slots]);
  const slotsForSelectedDate = useMemo(() => {
    if (!selectedDate) return [];
    return daysWithSlots.find((d) => d.date === selectedDate)?.slots || [];
  }, [daysWithSlots, selectedDate]);

  const resetFlow = useCallback(() => {
    setStep(bookingOn ? (roomMode ? 'professional' : 'procedure') : 'disabled');
    setBookingMode('standard');
    setCondoShifts([]);
    setSpaceUse({ ...ALL_SPACE_USE });
    setGuestCount('1');
    setBlock('');
    setApartment('');
    setIntercom('');
    setProcedures([]);
    setCatalogLoading(false);
    setCatalogError(null);
    setProcedure(null);
    setProfessional(null);
    setSelectedRoom(null);
    setBookingUnit('');
    setSelectedDate(null);
    setSelectedSlot(null);
    setSelectedSlots([]);
    setWindowFrom(todayYmdLocal());
    setSlots([]);
    setSlotsLoading(false);
    setSlotsError(null);
    setName('');
    setPhone('');
    setEmail('');
    setCpf('');
    setBirthDate('');
    setInsurance('');
    setProfession('');
    setCrn('');
    setCref('');
    setNotes('');
    setStaffCode('');
    setIsStaff(false);
    setStaffMatch(null);
    setPrivacyAccepted(false);
    setRulesAccepted(false);
    setResidentId(null);
    setFieldError(null);
    setConfirmError(null);
    setSubmitting(false);
    idempotencyRef.current = null;
    startedRef.current = false;
  }, [bookingOn, roomMode]);

  useEffect(() => {
    if (!open) return;
    if (!bookingOn) {
      setStep('disabled');
      return;
    }
    if (!startedRef.current) {
      startedRef.current = true;
      trackBooking(hub.id, button?.id, 'booking_started');
    }

    let cancelled = false;
    setCatalogLoading(true);
    setCatalogError(null);
    void (async () => {
      const result = await BookingService.getCatalog(hub.slug);
      if (cancelled) return;
      setCatalogLoading(false);
      if (!result.ok) {
        if (result.code === 'booking_disabled') {
          setStep('disabled');
          return;
        }
        setProcedures([]);
        setCatalogError(result.error || BOOKING_PUBLIC_ERROR_MESSAGES.server_error);
        return;
      }
      const list = result.procedures || [];
      setProcedures(list);
      if (result.booking_mode === 'condo') {
        setBookingMode('condo');
        setCondoShifts(result.shifts || []);
        if (list.length === 1) {
          setProcedure(list[0]);
          setSpaceUse(spaceUseFromProcedure(list[0]));
          setStep('slots');
        } else {
          setStep('procedure');
        }
        return;
      }
      if (roomMode && list.length === 1) {
        setProcedure(list[0]);
        setStep((current) => (current === 'procedure' ? 'professional' : current));
      } else if (roomMode && list.length > 1) {
        setStep('procedure');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, bookingOn, roomMode, hub.id, hub.slug, button?.id]);

  const clearAvailability = useCallback(() => {
    setSlots([]);
    setSlotsError(null);
    setSelectedDate(null);
    setSelectedSlot(null);
    setSelectedSlots([]);
    idempotencyRef.current = null;
  }, []);

  const loadAvailability = useCallback(
    async (procId: string, profId: string, from: string, to: string) => {
      setSlotsLoading(true);
      setSlotsError(null);
      const result = await BookingService.getAvailability({
        slug: hub.slug,
        procedure_id: procId,
        professional_id: profId,
        from_date: from,
        to_date: to,
      });
      setSlotsLoading(false);
      if (!result.ok) {
        if (result.code === 'booking_disabled') {
          setStep('disabled');
          return;
        }
        setSlots([]);
        setSlotsError(result.error || BOOKING_PUBLIC_ERROR_MESSAGES.server_error);
        return;
      }
      setSlots(result.slots || []);
    },
    [hub.slug]
  );

  const loadRoomAvailability = useCallback(
    async (roomId: string, from: string, to: string) => {
      setSlotsLoading(true);
      setSlotsError(null);
      const result = await BookingService.getRoomAvailability({
        slug: hub.slug,
        room_id: roomId,
        from_date: from,
        to_date: to,
      });
      setSlotsLoading(false);
      if (!result.ok) {
        if (result.code === 'booking_disabled') {
          setStep('disabled');
          return;
        }
        if (result.code === 'sql_missing') {
          setSlots(buildRoomHourSlots(from, to, hub.visual_config?.booking_hours));
          return;
        }
        setSlots([]);
        setSlotsError(result.error || BOOKING_PUBLIC_ERROR_MESSAGES.server_error);
        return;
      }
      setSlots(result.slots || []);
    },
    [hub.slug, hub.visual_config?.booking_hours]
  );

  useEffect(() => {
    if (!open || step !== 'slots' || !procedure) return;
    if (condoMode) {
      const from = todayYmdLocal();
      void loadAvailability(procedure.id, CONDO_BOOKING_PLACEHOLDER_PROFESSIONAL, from, addDaysYmd(from, 30));
      return;
    }
    if (roomMode) {
      if (!selectedRoom) return;
      void loadRoomAvailability(selectedRoom.id, windowFrom, windowTo);
      return;
    }
    if (!professional) return;
    void loadAvailability(procedure.id, professional.id, windowFrom, windowTo);
  }, [
    open,
    step,
    procedure,
    professional,
    selectedRoom,
    condoMode,
    roomMode,
    windowFrom,
    windowTo,
    loadAvailability,
    loadRoomAvailability,
  ]);

  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(resetFlow, 250);
    return () => window.clearTimeout(timer);
  }, [open, resetFlow]);

  const handleClose = (next: boolean) => {
    if (!next && submitting) return;
    onOpenChange(next);
  };

  const goBack = () => {
    setFieldError(null);
    setConfirmError(null);
    if (step === 'professional') {
      setProfessional(null);
      setSelectedRoom(null);
      clearAvailability();
      setStep('procedure');
      return;
    }
    if (step === 'slots') {
      clearAvailability();
      setStep(condoMode && procedures.length > 1 ? 'procedure' : condoMode ? 'slots' : 'professional');
      return;
    }
    if (step === 'patient') {
      setStep('slots');
      return;
    }
    if (step === 'review') {
      setStep('patient');
    }
  };

  const selectProcedure = (item: BookingCatalogProcedure) => {
    setProcedure(item);
    setProfessional(null);
    setSelectedRoom(null);
    clearAvailability();
    setWindowFrom(todayYmdLocal());
    trackBooking(hub.id, button?.id, 'procedure_selected', {
      procedure_name: item.name,
    });
    setSpaceUse(spaceUseFromProcedure(item));
    setStep(condoMode ? 'slots' : 'professional');
  };

  const selectProfessional = (item: BookingCatalogProfessional) => {
    setProfessional(item);
    setSelectedRoom(null);
    clearAvailability();
    setWindowFrom(todayYmdLocal());
    trackBooking(hub.id, button?.id, 'professional_selected', {
      professional_name: item.name,
    });
    setStep('slots');
  };

  const selectRoom = (item: { id: string; name: string }) => {
    setSelectedRoom(item);
    setProfessional(null);
    clearAvailability();
    setWindowFrom(todayYmdLocal());
    trackBooking(hub.id, button?.id, 'room_selected', { room_name: item.name });
    setStep('slots');
  };

  const toggleRoomHour = (slot: BookingSlot) => {
    setSelectedDate(slot.date);
    if (slot.taken) return;
    setSelectedSlots((current) => {
      const sameDay = current.filter((item) => item.date === slot.date);
      const exists = sameDay.some((item) => item.start_time === slot.start_time);
      const next = exists
        ? sameDay.filter((item) => item.start_time !== slot.start_time)
        : [...sameDay, slot];
      return next.sort((a, b) => a.start_time.localeCompare(b.start_time));
    });
    idempotencyRef.current = null;
  };

  const reservedHoursLabel = (slotsToShow: BookingSlot[]) => {
    if (slotsToShow.length === 0) return '—';
    return groupConsecutiveHours(slotsToShow.map((slot) => slot.start_time))
      .map((range) => formatBookingTimeRange(range.start, range.end))
      .join(', ');
  };

  const selectDate = (date: string) => {
    setSelectedDate(date);
    setSelectedSlot(null);
    if (roomMode) setSelectedSlots([]);
    idempotencyRef.current = null;
  };

  const selectSlot = (slot: BookingSlot) => {
    if (slot.taken) return;
    setSelectedSlot(slot);
    setSelectedDate(slot.date);
    idempotencyRef.current = null;
    trackBooking(hub.id, button?.id, 'slot_selected', {
      slot_date: slot.date,
      slot_start: slot.start_time,
    });
  };

  const validatePatient = (): boolean => {
    if (name.trim().split(/\s+/).filter(Boolean).length < 2) {
      setFieldError(roomMode ? 'Informe nome e sobrenome.' : 'Informe seu nome completo.');
      return false;
    }
    if (!isPhoneVisuallyValid(phone)) {
      setFieldError('Informe um telefone válido com DDD.');
      return false;
    }
    if (roomMode && profession !== 'nutricao' && profession !== 'personal') {
      setFieldError('Selecione a profissão.');
      return false;
    }
    if (roomMode && isStaff) {
      const code = normalizeStaffCode(staffCode);
      if (code.length < 3) {
        setFieldError('Informe o CPF ou a matrícula do funcionário.');
        return false;
      }
      if (staffChecking || !staffMatch) {
        setFieldError('Aguarde a conferência do funcionário.');
        return false;
      }
      if (!staffMatch.matched) {
        setFieldError('Este CPF ou matrícula não está cadastrado como funcionário.');
        return false;
      }
    }
    if (condoMode) {
      if (!residentId) {
        setFieldError('Escolha o morador cadastrado ou use Não estou cadastrado.');
        return false;
      }
      const people = Number(guestCount);
      if (!spaceUse.deck && !spaceUse.grill && !spaceUse.pool) {
        setFieldError('Marque o que vai usar: deck, churrasqueira ou piscina.');
        return false;
      }
      if (!Number.isInteger(people) || people < 1 || people > 300) {
        setFieldError('Informe a quantidade de pessoas.');
        return false;
      }
      if (!block.trim()) {
        setFieldError('Informe o bloco.');
        return false;
      }
      if (!apartment.trim()) {
        setFieldError('Informe o apartamento.');
        return false;
      }
      if (!intercom.trim()) {
        setFieldError('Informe o interfone.');
        return false;
      }
    } else if (!roomMode) {
      if (!isValidCPF(cpf)) {
        setFieldError('Informe um CPF válido.');
        return false;
      }
      if (!birthDate || birthDate > todayYmdLocal() || birthDate < '1900-01-01') {
        setFieldError('Informe uma data de nascimento válida.');
        return false;
      }
      if (email.trim() && !EMAIL_PATTERN.test(email.trim())) {
        setFieldError('Informe um e-mail válido ou deixe em branco.');
        return false;
      }
    }
    if (condoMode && !rulesAccepted) {
      setFieldError('Marque que está ciente das regras de uso e limpeza do espaço.');
      return false;
    }
    if (!privacyAccepted) {
      setFieldError('Aceite a política de privacidade para continuar.');
      return false;
    }
    setFieldError(null);
    return true;
  };

  const submitConfirm = async () => {
    if (preview) {
      setConfirmError('Prévia: o agendamento real não é enviado.');
      return;
    }
    if (roomMode) {
      if (!procedure || !selectedRoom || selectedSlots.length === 0) return;
      if (isStaff && !staffExempt) {
        setConfirmError('Este CPF ou matrícula não está cadastrado como funcionário.');
        setStep('patient');
        return;
      }
      if (!privacyAccepted) {
        setConfirmError(BOOKING_PUBLIC_ERROR_MESSAGES.privacy_required);
        return;
      }
      if (!idempotencyRef.current) idempotencyRef.current = createIdempotencyKey();
      setSubmitting(true);
      setConfirmError(null);
      const result = await BookingService.reserveRoom({
        slug: hub.slug,
        procedure_id: procedure.id,
        room_id: selectedRoom.id,
        date: selectedSlots[0].date,
        start_times: selectedSlots.map((slot) => slot.start_time),
        idempotency_key: idempotencyRef.current,
        privacy_accepted: true,
        notes: [
          notes.trim(),
          staffExempt ? `STAFF:${normalizeStaffCode(staffCode)}` : '',
          staffExempt ? 'Funcionário isento' : '',
        ]
          .filter(Boolean)
          .join('\n') || undefined,
        profession: profession === 'nutricao' || profession === 'personal' ? profession : undefined,
        crn: profession === 'nutricao' ? crn.trim() || undefined : undefined,
        cref: profession === 'personal' ? cref.trim() || undefined : undefined,
        patient: {
          name: name.trim(),
          phone: digitsOnlyPhone(phone),
          email: email.trim() || undefined,
          cpf: staffExempt && normalizeStaffCode(staffCode).length === 11 ? normalizeStaffCode(staffCode) : cpf,
          birth_date: birthDate,
          insurance: insurance.trim() || undefined,
        },
      });
      setSubmitting(false);
      if (!result.ok) {
        trackBooking(hub.id, button?.id, 'booking_failed', { code: result.code });
        if (result.code === 'booking_disabled') {
          setStep('disabled');
          return;
        }
        if (result.code === 'room_taken' || result.code === 'slot_taken') {
          setConfirmError(BOOKING_PUBLIC_ERROR_MESSAGES.room_taken);
          setSelectedSlots([]);
          idempotencyRef.current = null;
          setStep('slots');
          void loadRoomAvailability(selectedRoom.id, windowFrom, windowTo);
          return;
        }
        setConfirmError(result.error || BOOKING_PUBLIC_ERROR_MESSAGES.server_error);
        return;
      }
      trackBooking(hub.id, button?.id, 'booking_confirmed');
      setStep('done');
      return;
    }
    if (condoMode) {
      if (!procedure || !selectedSlot) return;
      if (!rulesAccepted) {
        setConfirmError(BOOKING_PUBLIC_ERROR_MESSAGES.rules_required);
        return;
      }
      if (!privacyAccepted) {
        setConfirmError(BOOKING_PUBLIC_ERROR_MESSAGES.privacy_required);
        return;
      }
      if (!idempotencyRef.current) idempotencyRef.current = createIdempotencyKey();
      setSubmitting(true);
      setConfirmError(null);
      const result = await BookingService.confirm({
        slug: hub.slug,
        procedure_id: procedure.id,
        professional_id: CONDO_BOOKING_PLACEHOLDER_PROFESSIONAL,
        date: selectedSlot.date,
        start_time: selectedSlot.start_time,
        idempotency_key: idempotencyRef.current,
        privacy_accepted: true,
        rules_accepted: true,
        notes: [
          `Bloco: ${block.trim()}`,
          `Apartamento: ${apartment.trim()}`,
          `Interfone: ${intercom.trim()}`,
          notes.trim(),
        ]
          .filter(Boolean)
          .join('\n'),
        space_use: spaceUse,
        guest_count: Number(guestCount),
        patient: {
          name: name.trim(),
          phone: digitsOnlyPhone(phone),
        },
      });
      setSubmitting(false);
      if (!result.ok) {
        trackBooking(hub.id, button?.id, 'booking_failed', { code: result.code });
        if (result.code === 'booking_disabled') {
          setStep('disabled');
          return;
        }
        if (result.code === 'slot_taken') {
          setConfirmError(BOOKING_PUBLIC_ERROR_MESSAGES.slot_taken);
          setSelectedSlot(null);
          idempotencyRef.current = null;
          setStep('slots');
          void loadAvailability(
            procedure.id,
            CONDO_BOOKING_PLACEHOLDER_PROFESSIONAL,
            todayYmdLocal(),
            addDaysYmd(todayYmdLocal(), 30),
          );
          return;
        }
        setConfirmError(result.error || BOOKING_PUBLIC_ERROR_MESSAGES.server_error);
        return;
      }
      trackBooking(hub.id, button?.id, 'booking_confirmed');
      setStep('done');
      return;
    }
    if (!procedure || !professional || !selectedSlot) return;
    if (!privacyAccepted) {
      setConfirmError(BOOKING_PUBLIC_ERROR_MESSAGES.privacy_required);
      return;
    }
    if (!idempotencyRef.current) {
      idempotencyRef.current = createIdempotencyKey();
    }
    setSubmitting(true);
    setConfirmError(null);

    const result = await BookingService.confirm({
      slug: hub.slug,
      procedure_id: procedure.id,
      professional_id: professional.id,
      date: selectedSlot.date,
      start_time: selectedSlot.start_time,
      idempotency_key: idempotencyRef.current,
      privacy_accepted: true,
      notes: notes.trim() || undefined,
      patient: {
        name: name.trim(),
        phone: digitsOnlyPhone(phone),
        email: email.trim() || undefined,
        cpf,
        birth_date: birthDate,
        insurance: insurance.trim() || undefined,
      },
    });

    setSubmitting(false);

    if (!result.ok) {
      trackBooking(hub.id, button?.id, 'booking_failed', { code: result.code });
      if (result.code === 'booking_disabled') {
        setStep('disabled');
        return;
      }
      if (result.code === 'slot_taken') {
        setConfirmError(BOOKING_PUBLIC_ERROR_MESSAGES.slot_taken);
        setSelectedSlot(null);
        idempotencyRef.current = null;
        setStep('slots');
        void loadAvailability(procedure.id, professional.id, windowFrom, windowTo);
        return;
      }
      setConfirmError(result.error || BOOKING_PUBLIC_ERROR_MESSAGES.server_error);
      return;
    }

    trackBooking(hub.id, button?.id, 'booking_confirmed');
    setStep('done');
  };

  const stepTitle: Record<WizardStep, string> = {
    procedure: condoMode ? 'Escolha o espaço' : 'Escolha o procedimento',
    professional: roomMode ? (roomUnits.length > 1 ? 'Escolha a unidade e a sala' : 'Escolha a sala') : 'Escolha o profissional',
    slots: condoMode ? 'Escolha a data e o turno' : roomMode ? 'Escolha os horários' : 'Escolha data e horário',
    patient: condoMode ? 'Dados da reserva' : roomMode ? 'Quem está reservando' : 'Dados do paciente',
    review: 'Revise e confirme',
    done: 'Agendamento confirmado',
    disabled: 'Agendamento indisponível',
  };

  const roomFirst = roomMode && procedures.length <= 1;
  const condoSingle = condoMode && procedures.length <= 1;
  const flowSteps: WizardStep[] = condoMode
    ? condoSingle
      ? ['slots', 'patient', 'review']
      : ['procedure', 'slots', 'patient', 'review']
    : roomFirst
      ? FLOW_STEPS.filter((item) => item !== 'procedure')
      : FLOW_STEPS;

  const canGoBack =
    (step === 'professional' && !roomFirst) ||
    (step === 'slots' && !condoSingle) ||
    step === 'patient' ||
    step === 'review';

  const stepIndex = flowSteps.indexOf(step);
  const showSummary = Boolean(procedure) && stepIndex > 0;

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent
        className={cn(
          'flex max-h-[min(90vh,100dvh)] w-[calc(100vw-1.5rem)] max-w-lg flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:rounded-2xl',
          className
        )}
        aria-describedby="booking-wizard-desc"
        onInteractOutside={(e) => {
          if (submitting || stepIndex > 0) e.preventDefault();
        }}
      >
        <DialogHeader className="space-y-0 border-b px-5 pb-4 pt-5 text-left">
          <div className="flex items-start gap-2 pr-6">
            {canGoBack ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-ml-2 h-8 w-8 shrink-0"
                onClick={goBack}
                disabled={submitting}
                aria-label="Voltar"
              >
                <ChevronLeft className="h-5 w-5" />
              </Button>
            ) : null}
            <div className="min-w-0 flex-1">
              <DialogTitle className="text-lg">{stepTitle[step]}</DialogTitle>
              <DialogDescription id="booking-wizard-desc" className="text-sm">
                {hub.title}
              </DialogDescription>
            </div>
          </div>
          {stepIndex >= 0 ? (
            <div className="mt-4 space-y-1.5" aria-hidden>
              <div className="flex gap-1">
                {flowSteps.map((s, i) => (
                  <span
                    key={s}
                    className={cn(
                      'h-1.5 flex-1 rounded-full transition-colors',
                      i <= stepIndex ? 'bg-primary' : 'bg-muted'
                    )}
                  />
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                Etapa {stepIndex + 1} de {flowSteps.length}
              </p>
            </div>
          ) : null}
        </DialogHeader>

        {showSummary && procedure ? (
          <div className="flex flex-wrap gap-1.5 border-b bg-muted/30 px-5 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1">
              <ClipboardList className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
              {procedure.name}
            </span>
            {!condoMode && (roomMode ? selectedRoom : professional) && stepIndex > 1 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1">
                {roomMode ? (
                  <DoorOpen className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                ) : (
                  <UserRound className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                )}
                {roomMode ? selectedRoom?.name : professional?.name}
              </span>
            ) : null}
            {(roomMode ? selectedSlots.length > 0 : selectedSlot) && (step === 'patient' || step === 'review') ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1">
                <CalendarDays className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
                {roomMode
                  ? `${formatBookingDateLabel(selectedSlots[0].date)} · ${reservedHoursLabel(selectedSlots)}`
                  : `${formatBookingDateLabel(selectedSlot!.date)} · ${
                      condoMode
                        ? formatBookingTimeRange(selectedSlot!.start_time, selectedSlot!.end_time)
                        : selectedSlot!.start_time
                    }`}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
          {step === 'disabled' ? (
            <div className="space-y-4" role="alert">
              <p className="text-sm text-muted-foreground">
                {BOOKING_PUBLIC_ERROR_MESSAGES.booking_disabled}
              </p>
              <Button type="button" className="h-12 w-full" onClick={() => handleClose(false)}>
                Voltar ao Smart Hub
              </Button>
            </div>
          ) : null}

          {step === 'procedure' ? (
            <div className="space-y-3" role="list">
              {catalogLoading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                  Carregando procedimentos…
                </div>
              ) : null}
              {!catalogLoading && catalogError ? (
                <p className="text-sm text-muted-foreground" role="alert">
                  {catalogError}
                </p>
              ) : null}
              {!catalogLoading && !catalogError && procedures.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {BOOKING_PUBLIC_ERROR_MESSAGES.catalog_empty}
                </p>
              ) : null}
              {!catalogLoading &&
                procedures.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="listitem"
                    className="flex w-full flex-col items-start gap-1 rounded-xl border bg-background p-4 text-left transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => selectProcedure(item)}
                  >
                    <span className="font-medium text-foreground">{item.name}</span>
                    <span className="text-sm text-muted-foreground">
                      {condoMode
                        ? condoSpaceLabel(item.areas ?? ALL_SPACE_USE)
                        : `Duração: ${item.duration_minutes} min`}
                    </span>
                  </button>
                ))}
            </div>
          ) : null}

          {step === 'professional' ? (
            <div className="space-y-3" role="list">
              {roomMode ? (
                configuredRooms.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Nenhuma sala foi cadastrada nesta academia. Em Configurações, crie a unidade, informe
                    as salas e atualize esta página.
                  </p>
                ) : (
                  <>
                    {roomUnits.length > 1 ? (
                      <div className="flex flex-wrap gap-2">
                        {roomUnits.map((unit) => (
                          <Button
                            key={unit.name}
                            type="button"
                            size="sm"
                            variant={(bookingUnit || roomUnits[0].name) === unit.name ? 'default' : 'outline'}
                            onClick={() => setBookingUnit(unit.name)}
                          >
                            <span
                              className="mr-2 h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: unit.color || '#0F766E' }}
                            />
                            {unit.name}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    {configuredRooms
                      .filter((item) => {
                        if (roomUnits.length < 2) return true;
                        const current = bookingUnit || roomUnits[0]?.name;
                        return (item.unit_name || '') === current;
                      })
                      .map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="listitem"
                          className="flex w-full items-center gap-2 rounded-xl border bg-background p-4 text-left font-medium transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          onClick={() => selectRoom(item)}
                        >
                          {item.unit_color ? (
                            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.unit_color }} />
                          ) : null}
                          <span>
                            {item.name}
                            {roomUnits.length < 2 && item.unit_name ? (
                              <span className="mt-0.5 block text-sm font-normal text-muted-foreground">
                                {item.unit_name}
                              </span>
                            ) : null}
                          </span>
                        </button>
                      ))}
                  </>
                )
              ) : (procedure?.professionals || []).length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum profissional está disponível para este procedimento no momento.
                </p>
              ) : (
                (procedure?.professionals || []).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="listitem"
                    className="flex w-full items-center rounded-xl border bg-background p-4 text-left font-medium transition hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => selectProfessional(item)}
                  >
                    {item.name}
                  </button>
                ))
              )}
            </div>
          ) : null}

          {step === 'slots' ? (
            <div className="space-y-4">
              {condoMode ? (
                <p className="text-sm text-muted-foreground">
                  Datas de hoje até 30 dias à frente. Escolha o dia e o turno.
                </p>
              ) : (
              <div className="flex items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10"
                  disabled={windowFrom <= todayYmdLocal() || slotsLoading}
                  onClick={() => {
                    const prev = addDaysYmd(windowFrom, -BOOKING_INITIAL_WINDOW_DAYS);
                    setWindowFrom(prev < todayYmdLocal() ? todayYmdLocal() : prev);
                    setSelectedDate(null);
                    setSelectedSlot(null);
                    setSelectedSlots([]);
                    idempotencyRef.current = null;
                  }}
                  aria-label="Período anterior"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <p className="text-center text-xs text-muted-foreground">
                  {formatBookingDateLabel(windowFrom)} — {formatBookingDateLabel(windowTo)}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10"
                  disabled={windowFrom >= maxFrom || slotsLoading}
                  onClick={() => {
                    const next = addDaysYmd(windowFrom, BOOKING_INITIAL_WINDOW_DAYS);
                    setWindowFrom(next > maxFrom ? maxFrom : next);
                    setSelectedDate(null);
                    setSelectedSlot(null);
                    setSelectedSlots([]);
                    idempotencyRef.current = null;
                  }}
                  aria-label="Próximo período"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
              )}

              {slotsLoading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
                  Carregando horários…
                </div>
              ) : null}

              {!slotsLoading && slotsError ? (
                <p className="text-sm text-destructive" role="alert">
                  {slotsError}
                </p>
              ) : null}

              {!slotsLoading && !slotsError && daysWithSlots.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nenhum horário disponível neste período. Tente avançar as datas.
                </p>
              ) : null}

              {!slotsLoading && daysWithSlots.length > 0 ? (
                <div className="space-y-3">
                  {condoMode && daysWithSlots.some((day) => day.slots.some((slot) => slot.taken)) ? (
                    <div className="space-y-2 rounded-lg border bg-muted/40 p-3">
                      <p className="text-sm font-medium">Reservas já feitas</p>
                      <ul className="space-y-2">
                        {daysWithSlots
                          .filter((day) => day.slots.some((slot) => slot.taken))
                          .map((day) => (
                            <li key={`reserved-${day.date}`}>
                              <p className="text-sm font-medium capitalize">{formatBookingDateLabel(day.date)}</p>
                              <ul className="mt-1 space-y-1">
                                {day.slots
                                  .filter((slot) => slot.taken)
                                  .map((slot) => (
                                    <li
                                      key={`reserved-${slot.date}-${slot.start_time}`}
                                      className="text-sm text-muted-foreground"
                                    >
                                      {slot.label || 'Turno'} · {formatBookingTimeRange(slot.start_time, slot.end_time)}
                                      {' · '}
                                      {slot.resident || 'Morador'}
                                      {slot.unit ? ` · ${slot.unit}` : ''}
                                    </li>
                                  ))}
                              </ul>
                            </li>
                          ))}
                      </ul>
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2" role="list" aria-label="Datas disponíveis">
                    {daysWithSlots.map((day) => (
                      <button
                        key={day.date}
                        type="button"
                        role="listitem"
                        className={cn(
                          'min-h-11 rounded-lg border px-3 py-2 text-sm capitalize focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                          selectedDate === day.date
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'bg-background hover:border-primary'
                        )}
                        onClick={() => selectDate(day.date)}
                      >
                        {formatBookingDateLabel(day.date)}
                      </button>
                    ))}
                  </div>

                  {selectedDate ? (
                    <div className="space-y-2">
                      {roomMode ? (
                        <p className="text-sm text-muted-foreground">
                          Pode marcar vários horários. 15:00, 16:00 e 17:00 viram um bloco até 18:00.
                        </p>
                      ) : null}
                    <div
                      className={cn(
                        'grid gap-2',
                        condoMode ? 'grid-cols-1' : 'grid-cols-2 sm:grid-cols-3',
                      )}
                      role="list"
                      aria-label={`Horários em ${formatBookingDateLabel(selectedDate)}`}
                    >
                      {slotsForSelectedDate.map((slot) => {
                        const active = roomMode
                          ? selectedSlots.some(
                              (item) => item.date === slot.date && item.start_time === slot.start_time
                            )
                          : selectedSlot?.date === slot.date &&
                            selectedSlot?.start_time === slot.start_time;
                        return (
                          <button
                            key={`${slot.date}-${slot.start_time}`}
                            type="button"
                            role="listitem"
                            aria-pressed={active}
                            disabled={slot.taken === true}
                            className={cn(
                              'min-h-12 rounded-lg border px-2 py-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                              slot.taken
                                ? 'cursor-not-allowed border-dashed bg-muted text-muted-foreground'
                                : active
                                  ? 'border-primary bg-primary text-primary-foreground'
                                  : 'bg-background hover:border-primary'
                            )}
                            onClick={() => (roomMode ? toggleRoomHour(slot) : selectSlot(slot))}
                          >
                            {slot.taken ? (
                              <span className="flex flex-col gap-0.5">
                                <span>
                                  {condoMode
                                    ? `${slot.label || 'Turno'} · ${formatBookingTimeRange(slot.start_time, slot.end_time)}`
                                    : slot.start_time}
                                </span>
                                <span className="text-xs font-normal">
                                  Reservado{slot.resident ? ` · ${slot.resident}` : ''}
                                  {slot.unit ? ` · ${slot.unit}` : ''}
                                </span>
                              </span>
                            ) : condoMode ? (
                              `${slot.label || 'Turno'} · ${formatBookingTimeRange(slot.start_time, slot.end_time)}`
                            ) : (
                              slot.start_time
                            )}
                          </button>
                        );
                      })}
                    </div>
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground">Selecione uma data.</p>
                  )}
                </div>
              ) : null}

              {confirmError && step === 'slots' ? (
                <p className="text-sm text-destructive" role="alert">
                  {confirmError}
                </p>
              ) : null}

              <Button
                type="button"
                className="h-12 w-full"
                disabled={roomMode ? selectedSlots.length === 0 : !selectedSlot}
                onClick={() => {
                  setConfirmError(null);
                  setStep('patient');
                }}
              >
                Continuar
              </Button>
            </div>
          ) : null}

          {step === 'patient' ? (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (validatePatient()) setStep('review');
              }}
            >
              <p className="text-sm text-muted-foreground">
                {condoMode
                  ? 'Escolha o morador, marque o que vai usar e informe quantas pessoas vão.'
                  : roomMode
                    ? 'Se for funcionário, marque a opção e informe o CPF ou a matrícula. O nome aparece quando o cadastro for encontrado.'
                    : 'Preencha para concluir o agendamento e o seu cadastro na clínica.'}
              </p>
              {condoMode ? (
                <CondoBookingResident
                  slug={hub.slug}
                  selectedId={residentId}
                  onSelect={(resident) => {
                    setResidentId(resident.id);
                    setName(resident.name);
                    setPhone(formatPhoneMaskBr(resident.phone));
                    setBlock(resident.block || '');
                    setApartment(resident.apartment || '');
                    setFieldError(null);
                  }}
                />
              ) : null}
              {condoMode ? (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <Label>O que vai usar</Label>
                    <div className="grid gap-2 sm:grid-cols-3">
                      {CONDO_AREA_FIELDS.filter((field) => (procedure?.areas ?? ALL_SPACE_USE)[field.key]).map((field) => (
                        <label
                          key={field.key}
                          className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm"
                        >
                          {field.label}
                          <Checkbox
                            checked={spaceUse[field.key]}
                            onCheckedChange={(checked) =>
                              setSpaceUse((current) => ({ ...current, [field.key]: checked === true }))
                            }
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="booking-guests">Quantidade de pessoas</Label>
                    <Input
                      id="booking-guests"
                      type="number"
                      min={1}
                      max={300}
                      inputMode="numeric"
                      value={guestCount}
                      onChange={(event) => setGuestCount(event.target.value)}
                      className="h-11"
                      required
                    />
                  </div>
                </div>
              ) : null}
              {roomMode ? (
                <div className="space-y-3 rounded-xl border p-4">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Checkbox checked={isStaff} onCheckedChange={(checked) => setIsStaff(checked === true)} />
                    Sou funcionário
                  </label>
                  {isStaff ? (
                    <div className="space-y-2">
                      <Label htmlFor="booking-staff">CPF ou matrícula</Label>
                      <Input
                        id="booking-staff"
                        value={staffCode}
                        placeholder="O mesmo cadastrado em Profissionais"
                        onChange={(event) => setStaffCode(event.target.value)}
                        className="h-11"
                      />
                      {staffChecking ? (
                        <p className="text-xs text-muted-foreground">Conferindo o cadastro…</p>
                      ) : null}
                      {!staffChecking && normalizeStaffCode(staffCode).length >= 3 && staffMatch && !staffMatch.matched ? (
                        <p className="text-xs text-destructive">
                          Funcionário não cadastrado. A reserva não pode continuar.
                        </p>
                      ) : null}
                      {staffExempt ? (
                        <p className="text-xs text-emerald-700">
                          {staffMatch?.name ? `${staffMatch.name}. ` : ''}
                          Isento. O valor fica R$ 0,00 e o pagamento é registrado.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {!condoMode || residentId ? (
              <>
              <div className="space-y-2">
                <Label htmlFor="booking-name">
                  {condoMode ? 'Nome completo' : roomMode ? 'Nome e sobrenome' : 'Nome completo'}
                </Label>
                <Input
                  id="booking-name"
                  name="name"
                  autoComplete="name"
                  maxLength={120}
                  placeholder={condoMode || roomMode ? 'Maria da Silva' : undefined}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-11"
                  required
                />
              </div>
              {condoMode ? (
                <>
                  <div className="space-y-2">
                    <Label htmlFor="booking-phone">Telefone</Label>
                    <Input
                      id="booking-phone"
                      name="tel"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="(11) 99999-9999"
                      value={phone}
                      onChange={(e) => setPhone(formatPhoneMaskBr(e.target.value))}
                      className="h-11"
                      required
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <Label htmlFor="booking-block">Bloco</Label>
                      <Input
                        id="booking-block"
                        value={block}
                        maxLength={20}
                        onChange={(event) => setBlock(event.target.value)}
                        className="h-11"
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="booking-apartment">Apartamento</Label>
                      <Input
                        id="booking-apartment"
                        value={apartment}
                        maxLength={20}
                        onChange={(event) => setApartment(event.target.value)}
                        className="h-11"
                        required
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="booking-intercom">Interfone</Label>
                      <Input
                        id="booking-intercom"
                        value={intercom}
                        maxLength={20}
                        onChange={(event) => setIntercom(event.target.value)}
                        className="h-11"
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="booking-notes">Observações (opcional)</Label>
                    <Textarea
                      id="booking-notes"
                      name="notes"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      rows={3}
                      placeholder="Ex.: aniversário, precisa de mesas extras"
                    />
                  </div>
                </>
              ) : null}
              </>
              ) : null}
              {roomMode ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="booking-phone">Telefone</Label>
                    <Input
                      id="booking-phone"
                      name="tel"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="(11) 99999-9999"
                      value={phone}
                      onChange={(e) => setPhone(formatPhoneMaskBr(e.target.value))}
                      className="h-11"
                      required
                    />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label>Profissão</Label>
                    <div className="grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        variant={profession === 'nutricao' ? 'default' : 'outline'}
                        className="h-11"
                        onClick={() => {
                          setProfession('nutricao');
                          setCref('');
                        }}
                      >
                        Nutrição
                      </Button>
                      <Button
                        type="button"
                        variant={profession === 'personal' ? 'default' : 'outline'}
                        className="h-11"
                        onClick={() => {
                          setProfession('personal');
                          setCrn('');
                        }}
                      >
                        Personal
                      </Button>
                    </div>
                  </div>
                  {profession === 'nutricao' ? (
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor="booking-crn">CRN (opcional)</Label>
                      <Input
                        id="booking-crn"
                        name="crn"
                        maxLength={40}
                        placeholder="Número do CRN"
                        value={crn}
                        onChange={(e) => setCrn(e.target.value)}
                        className="h-11"
                      />
                    </div>
                  ) : null}
                  {profession === 'personal' ? (
                    <div className="space-y-2 sm:col-span-2">
                      <Label htmlFor="booking-cref">CREF (opcional)</Label>
                      <Input
                        id="booking-cref"
                        name="cref"
                        maxLength={40}
                        placeholder="Número do CREF"
                        value={cref}
                        onChange={(e) => setCref(e.target.value)}
                        className="h-11"
                      />
                    </div>
                  ) : null}
                </div>
              ) : null}
              {!roomMode && !condoMode ? (
              <>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="booking-phone">Telefone / WhatsApp</Label>
                  <Input
                    id="booking-phone"
                    name="tel"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    placeholder="(11) 99999-9999"
                    value={phone}
                    onChange={(e) => setPhone(formatPhoneMaskBr(e.target.value))}
                    className="h-11"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="booking-cpf">CPF</Label>
                  <Input
                    id="booking-cpf"
                    name="cpf"
                    inputMode="numeric"
                    placeholder="000.000.000-00"
                    value={cpf}
                    onChange={(e) => setCpf(formatCPF(e.target.value))}
                    className="h-11"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="booking-birth">Data de nascimento</Label>
                  <Input
                    id="booking-birth"
                    name="bday"
                    type="date"
                    autoComplete="bday"
                    min="1900-01-01"
                    max={todayYmdLocal()}
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className="h-11"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="booking-insurance">Convênio (opcional)</Label>
                  <Input
                    id="booking-insurance"
                    name="insurance"
                    maxLength={120}
                    placeholder="Particular"
                    value={insurance}
                    onChange={(e) => setInsurance(e.target.value)}
                    className="h-11"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="booking-email">E-mail (opcional)</Label>
                <Input
                  id="booking-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-11"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="booking-notes">Observações (opcional)</Label>
                <Textarea
                  id="booking-notes"
                  name="notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={3}
                />
              </div>
              </>
              ) : null}
              {condoMode ? (
                <div className="space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="text-sm font-medium text-amber-950">Regras de uso do espaço</p>
                  <p className="text-sm leading-relaxed text-amber-950">{CONDO_SPACE_RULES_TEXT}</p>
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id="booking-rules"
                      checked={rulesAccepted}
                      onCheckedChange={(v) => setRulesAccepted(v === true)}
                      className="mt-1"
                    />
                    <Label htmlFor="booking-rules" className="text-sm font-normal leading-snug text-amber-950">
                      Li e estou ciente. Vou deixar o local limpo para o próximo morador, sob pena de advertência e multa.
                    </Label>
                  </div>
                </div>
              ) : null}
              <div className="flex items-start gap-3 rounded-lg border p-3">
                <Checkbox
                  id="booking-privacy"
                  checked={privacyAccepted}
                  onCheckedChange={(v) => setPrivacyAccepted(v === true)}
                  className="mt-1"
                />
                <Label htmlFor="booking-privacy" className="text-sm font-normal leading-snug">
                  {condoMode
                    ? 'Autorizo o uso dos meus dados para a reserva do espaço.'
                    : roomMode &&
                        (!capture.privacy_text ||
                          capture.privacy_text ===
                            'Autorizo o uso dos meus dados para contato e atendimento pela clínica.')
                      ? 'Autorizo o uso dos meus dados para contato pela academia.'
                      : capture.privacy_text ||
                        'Autorizo o uso dos meus dados para contato e atendimento pela clínica.'}
                  {capture.privacy_url ? (
                    <>
                      {' '}
                      <a
                        href={capture.privacy_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline"
                      >
                        Saiba mais
                      </a>
                    </>
                  ) : null}
                </Label>
              </div>
              {fieldError ? (
                <p className="text-sm text-destructive" role="alert">
                  {fieldError}
                </p>
              ) : null}
              <Button
                type="submit"
                className="h-12 w-full"
                disabled={roomMode && isStaff && (staffChecking || !staffExempt)}
              >
                {condoMode || roomMode ? 'Revisar reserva' : 'Revisar agendamento'}
              </Button>
            </form>
          ) : null}

          {step === 'review' ? (
            <div className="space-y-4">
              <section className="space-y-3 rounded-xl border p-4">
                <h3 className="text-sm font-semibold">Agendamento</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  <div>
                    <dt className="text-muted-foreground">Procedimento</dt>
                    <dd className="font-medium">{procedure?.name}</dd>
                  </div>
                  {condoMode ? (
                    <>
                      <div>
                        <dt className="text-muted-foreground">Uso</dt>
                        <dd className="font-medium">{condoSpaceLabel(spaceUse)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Pessoas</dt>
                        <dd className="font-medium">{guestCount}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Bloco</dt>
                        <dd className="font-medium">{block.trim()}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Apartamento</dt>
                        <dd className="font-medium">{apartment.trim()}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Interfone</dt>
                        <dd className="font-medium">{intercom.trim()}</dd>
                      </div>
                    </>
                  ) : (
                    <div>
                      <dt className="text-muted-foreground">{roomMode ? 'Sala' : 'Profissional'}</dt>
                      <dd className="font-medium">{roomMode ? selectedRoom?.name : professional?.name}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-muted-foreground">Data</dt>
                    <dd className="font-medium first-letter:uppercase">
                      {roomMode
                        ? selectedSlots[0]
                          ? formatBookingDateLabel(selectedSlots[0].date)
                          : '—'
                        : selectedSlot
                          ? formatBookingDateLabel(selectedSlot.date)
                          : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Horário</dt>
                    <dd className="font-medium">
                      {roomMode
                        ? reservedHoursLabel(selectedSlots)
                        : selectedSlot
                          ? formatBookingTimeRange(selectedSlot.start_time, selectedSlot.end_time)
                          : '—'}
                    </dd>
                  </div>
                  {chargeText ? (
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">Valor</dt>
                      <dd className="font-medium">{chargeText}</dd>
                    </div>
                  ) : null}
                </dl>
              </section>
              <section className="space-y-3 rounded-xl border p-4">
                <h3 className="text-sm font-semibold">{condoMode ? 'Morador' : roomMode ? 'Profissional' : 'Paciente'}</h3>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">Nome</dt>
                    <dd className="font-medium">{name}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Telefone</dt>
                    <dd className="font-medium">{phone}</dd>
                  </div>
                  {condoMode ? null : roomMode ? (
                    <>
                      <div>
                        <dt className="text-muted-foreground">Profissão</dt>
                        <dd className="font-medium">
                          {profession === 'nutricao' ? 'Nutrição' : 'Personal'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">
                          {profession === 'nutricao' ? 'CRN' : 'CREF'}
                        </dt>
                        <dd className="font-medium">
                          {(profession === 'nutricao' ? crn : cref).trim() || '—'}
                        </dd>
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <dt className="text-muted-foreground">CPF</dt>
                        <dd className="font-medium">{cpf}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Nascimento</dt>
                        <dd className="font-medium">{formatBirthDate(birthDate)}</dd>
                      </div>
                      <div>
                        <dt className="text-muted-foreground">Convênio</dt>
                        <dd className="font-medium">{insurance.trim() || 'Particular'}</dd>
                      </div>
                    </>
                  )}
                  {email.trim() ? (
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">E-mail</dt>
                      <dd className="break-all font-medium">{email}</dd>
                    </div>
                  ) : null}
                </dl>
              </section>
              {roomMode && (chargeAmount > 0 || staffExempt) ? (
                <div className="space-y-3 rounded-xl border p-4 text-sm">
                  {pixPayload ? (
                    <>
                      <p>
                        Pague este Pix para a academia. A reserva entra pendente e a academia dá a baixa
                        quando o valor cair na conta.
                      </p>
                      <PixCharge payload={pixPayload} amount={chargeAmount} />
                    </>
                  ) : (
                    <p>
                      {staffExempt
                        ? 'Funcionário isento. Valor R$ 0,00. O pagamento fica registrado, sem Pix.'
                        : 'A reserva entra pendente. A academia combina o pagamento e dá a baixa na agenda.'}
                    </p>
                  )}
                </div>
              ) : null}
              {condoMode ? (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-relaxed text-amber-950">
                  {CONDO_SPACE_RULES_TEXT}
                </p>
              ) : null}
              {confirmError ? (
                <p className="text-sm text-destructive" role="alert">
                  {confirmError}
                </p>
              ) : null}
              <Button
                type="button"
                className="h-12 w-full"
                disabled={submitting || (roomMode && isStaff && !staffExempt)}
                onClick={() => void submitConfirm()}
              >
                {submitting ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden />
                    Confirmando…
                  </>
                ) : (
                  'Confirmar agendamento'
                )}
              </Button>
            </div>
          ) : null}

          {step === 'done' ? (
            <div className="space-y-5">
              <div className="flex flex-col items-center gap-2 text-center">
                <CheckCircle2 className="h-12 w-12 text-emerald-600" aria-hidden />
                <p className="text-base font-semibold text-foreground">
                  Agendamento confirmado com sucesso!
                </p>
                <p className="text-sm text-muted-foreground">
                  Te esperamos, {name.trim().split(/\s+/)[0]}.
                </p>
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border p-4 text-sm">
                <div>
                  <dt className="text-muted-foreground">Procedimento</dt>
                  <dd className="font-medium">{procedure?.name}</dd>
                </div>
                {condoMode ? (
                  <>
                    <div>
                      <dt className="text-muted-foreground">Uso</dt>
                      <dd className="font-medium">{condoSpaceLabel(spaceUse)}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Pessoas</dt>
                      <dd className="font-medium">{guestCount}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-muted-foreground">Unidade</dt>
                      <dd className="font-medium">
                        Bloco {block.trim()} · apto {apartment.trim()} · interfone {intercom.trim()}
                      </dd>
                    </div>
                  </>
                ) : (
                  <div>
                    <dt className="text-muted-foreground">{roomMode ? 'Sala' : 'Profissional'}</dt>
                    <dd className="font-medium">{roomMode ? selectedRoom?.name : professional?.name}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-muted-foreground">Data</dt>
                  <dd className="font-medium first-letter:uppercase">
                    {roomMode
                      ? selectedSlots[0]
                        ? formatBookingDateLabel(selectedSlots[0].date)
                        : '—'
                      : selectedSlot
                        ? formatBookingDateLabel(selectedSlot.date)
                        : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Horário</dt>
                  <dd className="font-medium">
                    {roomMode
                      ? reservedHoursLabel(selectedSlots)
                      : selectedSlot
                        ? formatBookingTimeRange(selectedSlot.start_time, selectedSlot.end_time)
                        : '—'}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-muted-foreground">{condoMode ? 'Condomínio' : roomMode ? 'Academia' : 'Clínica'}</dt>
                  <dd className="font-medium">{hub.title}</dd>
                </div>
                {chargeText ? (
                  <div className="col-span-2">
                    <dt className="text-muted-foreground">Pagamento</dt>
                    <dd className="font-medium">{chargeText}</dd>
                  </div>
                ) : null}
              </dl>
              {roomMode ? (
                <div className="space-y-3 rounded-xl border p-4 text-sm">
                  <p>
                    {pixPayload
                      ? 'A reserva ficou pendente. Se ainda não pagou, use o Pix abaixo. A academia dá a baixa quando o valor cair na conta.'
                      : 'A reserva ficou pendente para a academia. Ela dá baixa quando receber, deixa fiado ou cobra no mês.'}
                  </p>
                  {pixPayload ? <PixCharge payload={pixPayload} amount={chargeAmount} /> : null}
                </div>
              ) : null}
              <Button type="button" className="h-12 w-full" onClick={() => handleClose(false)}>
                Voltar ao Smart Hub
              </Button>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
