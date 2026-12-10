import { useEffect, useRef, useState } from 'react';
import { format, parseISO, startOfDay } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { CalendarIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import {
  CONDO_SPACE_HOLDER_NAME,
  CONDO_SPACE_NAME,
  condoDateBounds,
  describeCondoRules,
  isCondoDateOpen,
  isCondoSegment,
  isShiftStillOpen,
  resolveCondoDays,
  resolveCondoShifts,
  residentUnitLabel,
  shiftById,
  shiftFromTimes,
  shiftHint,
  shiftTaken,
} from '@/lib/condoBooking';
import { useClinicSpaces } from '@/hooks/useClinicSpaces';
import { useProfessionals } from '@/hooks/useScheduling';
import {
  commercialHourStarts,
  formatMoney,
  groupConsecutiveHours,
  hoursCoveredByRange,
  rentalPrice,
} from '@/lib/roomRental';
import type {
  Appointment,
  AppointmentInput,
  AppointmentStatus,
  Patient,
  PaymentStatus,
  Procedure,
  Professional,
} from '@/types/scheduling';
import { minutesToTime, timeToMinutes } from './agendaStatus';

const CUSTOM_PROCEDURE = '__custom__';
const UNREGISTERED_PATIENT = '__unregistered__';
const DEFAULT_DURATION = 30;

const TIME_OPTIONS = Array.from({ length: 31 }, (_, i) => minutesToTime(7 * 60 + i * 30));

function addMinutes(time: string, minutes: number): string {
  return minutesToTime(Math.min(timeToMinutes(time) + minutes, 23 * 60 + 59));
}

function withOption(options: string[], value: string): string[] {
  return options.includes(value) ? options : [...options, value].sort();
}

interface AppointmentFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  appointment?: Appointment | null;
  patients: Patient[];
  professionals: Professional[];
  procedures: Procedure[];
  existingAppointments: Appointment[];
  onSave: (data: AppointmentInput | AppointmentInput[], id?: string) => void;
  initialDate?: Date;
  initialStartTime?: string;
}

export function AppointmentFormDialog({
  open,
  onOpenChange,
  appointment,
  patients,
  professionals,
  procedures,
  existingAppointments,
  onSave,
  initialDate,
  initialStartTime,
}: AppointmentFormDialogProps) {
  const [date, setDate] = useState<Date>(new Date());
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('09:30');
  const [patientId, setPatientId] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientPhone, setPatientPhone] = useState('');
  const [professionalId, setProfessionalId] = useState('');
  const [professionalName, setProfessionalName] = useState('');
  const [selectedHours, setSelectedHours] = useState<string[]>([]);
  const [roomId, setRoomId] = useState('');
  const [procedureValue, setProcedureValue] = useState('');
  const [customProcedure, setCustomProcedure] = useState('');
  const [status, setStatus] = useState<AppointmentStatus>('pending');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('pending');
  const [notes, setNotes] = useState('');
  const [secondMeeting, setSecondMeeting] = useState(false);
  const [secondDate, setSecondDate] = useState<Date>(new Date());
  const [secondStart, setSecondStart] = useState('09:00');
  const [secondEnd, setSecondEnd] = useState('09:30');
  const [secondCalendarOpen, setSecondCalendarOpen] = useState(false);
  const [shiftId, setShiftId] = useState('A');
  const [calendarOpen, setCalendarOpen] = useState(false);

  const isEditing = !!appointment;
  const prevOpenRef = useRef(false);
  const { segment, businessHours } = useClinicSettings();
  const condoBooking = isCondoSegment(segment.id);
  const condoShifts = resolveCondoShifts(businessHours);
  const condoDays = resolveCondoDays(businessHours);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (!justOpened) return;

    if (appointment) {
      setDate(parseISO(appointment.date));
      setStartTime(appointment.startTime);
      setEndTime(appointment.endTime);
      setPatientId(appointment.patientId ?? '');
      setPatientName(appointment.patientName);
      setPatientPhone(appointment.patientPhone ?? '');
      setProfessionalId(appointment.professionalId);
      setProfessionalName(professionals.find((item) => item.id === appointment.professionalId)?.name ?? '');
      setSelectedHours(hoursCoveredByRange(appointment.startTime, appointment.endTime));
      setRoomId(appointment.roomId ?? '');
      const inCatalog = appointment.procedureId && procedures.some((p) => p.id === appointment.procedureId);
      setProcedureValue(inCatalog ? appointment.procedureId! : CUSTOM_PROCEDURE);
      setCustomProcedure(inCatalog ? '' : appointment.procedure);
      setStatus(appointment.status);
      setPaymentStatus(appointment.paymentStatus);
      setNotes(appointment.notes ?? '');
      setSecondMeeting(false);
      setSecondDate(parseISO(appointment.date));
      setSecondStart(appointment.startTime);
      setSecondEnd(appointment.endTime);
      setShiftId(shiftFromTimes(appointment.startTime, appointment.endTime, condoShifts)?.id ?? condoShifts[0]?.id ?? 'A');
    } else {
      const start = initialStartTime || '09:00';
      setDate(initialDate ? new Date(initialDate) : new Date());
      setStartTime(start);
      setEndTime(addMinutes(start, DEFAULT_DURATION));
      setPatientId('');
      setPatientName('');
      setPatientPhone('');
      setProfessionalId(professionals.length === 1 ? professionals[0].id : '');
      setProfessionalName(professionals.length === 1 ? professionals[0].name : '');
      setSelectedHours(initialStartTime ? [initialStartTime.slice(0, 2).padStart(2, '0') + ':00'] : []);
      setRoomId('');
      setProcedureValue('');
      setCustomProcedure('');
      setStatus('pending');
      setPaymentStatus('pending');
      setNotes('');
      setSecondMeeting(false);
      setSecondDate(initialDate ? new Date(initialDate) : new Date());
      setSecondStart(start);
      setSecondEnd(addMinutes(start, DEFAULT_DURATION));
      setShiftId(shiftFromTimes(initialStartTime || '', '', condoShifts)?.id ?? condoShifts[0]?.id ?? 'A');
    }
  }, [open, appointment, procedures, professionals, initialDate, initialStartTime, condoShifts]);

  useEffect(() => {
    if (!open || !condoBooking || appointment || procedureValue) return;
    const deck = procedures.find((item) => item.name === CONDO_SPACE_NAME);
    if (deck) setProcedureValue(deck.id);
  }, [open, condoBooking, appointment, procedureValue, procedures]);

  const { units, rooms } = useClinicSpaces();
  const { createProfessional } = useProfessionals();
  const { service, client } = segment;
  const activeRooms = rooms.filter((room) => room.isActive);
  const onlyRoomId = activeRooms.length === 1 ? activeRooms[0].id : '';
  const selectedProcedure = procedures.find((p) => p.id === procedureValue);

  useEffect(() => {
    if (!open || appointment?.roomId || roomId || !onlyRoomId) return;
    setRoomId(onlyRoomId);
  }, [open, appointment, roomId, onlyRoomId]);
  const patientOptions = patients.filter((p) => p.status === 'active' || p.id === patientId);

  const handlePatientChange = (value: string) => {
    const patient = patients.find((p) => p.id === value);
    if (!patient) {
      setPatientId('');
      return;
    }
    setPatientId(patient.id);
    setPatientName(patient.name);
    setPatientPhone(patient.phone);
  };

  const handlePatientNameChange = (value: string) => {
    setPatientName(value);
    if (patientId) setPatientId('');
  };

  const durationFor = () => selectedProcedure?.duration_minutes ?? DEFAULT_DURATION;

  const handleStartTimeChange = (value: string) => {
    setStartTime(value);
    setEndTime(addMinutes(value, durationFor()));
  };

  const handleProcedureChange = (value: string) => {
    setProcedureValue(value);
    const procedure = procedures.find((p) => p.id === value);
    if (procedure) {
      setCustomProcedure('');
      if (activeRooms.length === 0) setEndTime(addMinutes(startTime, procedure.duration_minutes));
    }
  };

  const roomBooking = !condoBooking && (segment.id === 'academia' || activeRooms.length > 0);
  const hourOptions = commercialHourStarts(businessHours.start, businessHours.end);
  const selectedRanges = groupConsecutiveHours(selectedHours.filter((hour) => hourOptions.includes(hour)));

  const overlapsRange = (apt: Appointment, start: string, end: string) =>
    apt.id !== appointment?.id &&
    apt.date === format(date, 'yyyy-MM-dd') &&
    apt.status !== 'cancelled' &&
    apt.status !== 'no_show' &&
    start < apt.endTime &&
    end > apt.startTime;

  const handleSave = () => {
    const procedureName =
      procedureValue === CUSTOM_PROCEDURE ? customProcedure.trim() : selectedProcedure?.name ?? '';

    if (condoBooking) {
      const shift = shiftById(shiftId, condoShifts);
      const dateKey = format(date, 'yyyy-MM-dd');
      if (!patientId || !patientName.trim()) {
        toast.error('Selecione o morador cadastrado');
        return;
      }
      if (!isCondoDateOpen(date, new Date(), condoDays)) {
        toast.error('Essa data está fora dos dias e do prazo de 30 dias configurados para o condomínio');
        return;
      }
      if (!shift || !isShiftStillOpen(shift, date)) {
        toast.error('Esse turno já encerrou');
        return;
      }
      if (shiftTaken(existingAppointments, dateKey, shift.start, shift.end, appointment?.id)) {
        toast.error(`${shift.label} já está reservado neste dia`);
        return;
      }
      const holder = professionals.find((item) => item.name.trim().toLowerCase() === CONDO_SPACE_HOLDER_NAME.toLowerCase());
      const resolvedProfessionalId =
        holder?.id ??
        createProfessional({
          name: CONDO_SPACE_HOLDER_NAME,
          specialty: 'Área comum',
          council: null,
          registration: null,
          email: null,
          phone: null,
          is_active: true,
          hire_date: null,
          birth_date: null,
          cpf: null,
          employee_code: null,
          unit_id: null,
          staff_role: 'employee',
        }).id;
      const spaceName = procedureName || CONDO_SPACE_NAME;
      onSave(
        {
          date: dateKey,
          startTime: shift.start,
          endTime: shift.end,
          patientName: patientName.trim(),
          patientPhone: patientPhone.trim() || undefined,
          patientId,
          professionalId: resolvedProfessionalId,
          procedure: spaceName,
          procedureId: selectedProcedure?.id ?? null,
          procedurePrice: selectedProcedure?.default_price ?? appointment?.procedurePrice ?? null,
          status,
          paymentStatus,
          notes: notes.trim() || undefined,
        },
        appointment?.id,
      );
      onOpenChange(false);
      return;
    }

    if (!patientName.trim() || !procedureName || (roomBooking ? !professionalName.trim() : !professionalId)) {
      toast.error(
        roomBooking
          ? `Preencha ${client.singular.toLowerCase()}, o profissional e ${service.singular.toLowerCase()}`
          : `Preencha ${client.singular.toLowerCase()}, profissional e ${service.singular.toLowerCase()}`
      );
      return;
    }
    if (activeRooms.length > 0 && !roomId) {
      toast.error('Escolha a sala deste aluguel');
      return;
    }
    if (roomBooking && selectedRanges.length === 0) {
      toast.error('Selecione pelo menos um horário, como 15:00, 16:00 e 17:00');
      return;
    }
    if (!roomBooking && endTime <= startTime) {
      toast.error('O horário de fim precisa ser depois do início');
      return;
    }
    if (roomBooking && !businessHours.days.includes(date.getDay())) {
      toast.error('A sala não abre neste dia. Ajuste os dias de atendimento em Configurações.');
      return;
    }

    let resolvedProfessionalId = professionalId;
    if (roomBooking) {
      const typed = professionalName.trim();
      const existing = professionals.find((item) => item.name.trim().toLowerCase() === typed.toLowerCase());
      if (existing) {
        resolvedProfessionalId = existing.id;
      } else if (!professionalId || professionals.find((item) => item.id === professionalId)?.name !== typed) {
        resolvedProfessionalId = createProfessional({
          name: typed,
          specialty: segment.specialties[0] ?? '',
          council: segment.defaultCouncil,
          registration: null,
          email: null,
          phone: patientPhone.trim() || null,
          is_active: true,
          hire_date: null,
          birth_date: null,
          cpf: null,
          employee_code: null,
          unit_id: null,
          staff_role: 'external',
        }).id;
      }
    }

    const clientDigits = patientPhone.replace(/\D/g, '');
    const sameClient = (apt: Appointment) => {
      if (patientId && apt.patientId === patientId) return true;
      const other = (apt.patientPhone ?? '').replace(/\D/g, '');
      return clientDigits.length >= 10 && other.endsWith(clientDigits.slice(-11));
    };
    const clientAlreadyBooked = (dateKey: string, start: string) =>
      existingAppointments.some(
        (apt) =>
          apt.id !== appointment?.id &&
          apt.date === dateKey &&
          apt.startTime === start &&
          apt.status !== 'cancelled' &&
          apt.status !== 'no_show' &&
          sameClient(apt),
      );

    const ranges = roomBooking ? selectedRanges : [{ start: startTime, end: endTime }];
    for (const range of ranges) {
      if (clientAlreadyBooked(format(date, 'yyyy-MM-dd'), range.start)) {
        toast.error('Este cliente já tem um horário nesse dia e nesse início');
        return;
      }
      if (existingAppointments.some((apt) => overlapsRange(apt, range.start, range.end) && apt.professionalId === resolvedProfessionalId)) {
        toast.error('Conflito de horário para este profissional');
        return;
      }
      if (roomId && existingAppointments.some((apt) => overlapsRange(apt, range.start, range.end) && apt.roomId === roomId)) {
        toast.error('Essa sala já está alugada em um dos horários');
        return;
      }
    }

    if (secondMeeting) {
      if (secondEnd <= secondStart) {
        toast.error('Na segunda reunião, o horário de fim precisa ser depois do início');
        return;
      }
      if (ranges.some((range) => format(date, 'yyyy-MM-dd') === format(secondDate, 'yyyy-MM-dd') && range.start === secondStart)) {
        toast.error('A segunda reunião não pode repetir o horário da primeira');
        return;
      }
      if (clientAlreadyBooked(format(secondDate, 'yyyy-MM-dd'), secondStart)) {
        toast.error('Este cliente já tem um horário nesse dia e nesse início');
        return;
      }
      const secondKey = format(secondDate, 'yyyy-MM-dd');
      const secondTaken = existingAppointments.some(
        (apt) =>
          apt.id !== appointment?.id &&
          apt.date === secondKey &&
          apt.status !== 'cancelled' &&
          apt.status !== 'no_show' &&
          secondStart < apt.endTime &&
          secondEnd > apt.startTime &&
          (apt.professionalId === resolvedProfessionalId || (roomId && apt.roomId === roomId)),
      );
      if (secondTaken) {
        toast.error('A segunda reunião conflita com outro horário');
        return;
      }
    }

    const bookings = ranges.map((range) => ({
      date: format(date, 'yyyy-MM-dd'),
      startTime: range.start,
      endTime: range.end,
      patientName: patientName.trim(),
      patientPhone: patientPhone.trim() || undefined,
      patientId: patientId || null,
      professionalId: resolvedProfessionalId,
      ...(appointment?.roomId !== undefined || activeRooms.length > 0 ? { roomId: roomId || null } : {}),
      procedure: procedureName,
      procedureId: selectedProcedure?.id ?? null,
      procedurePrice: selectedProcedure
        ? roomBooking
          ? rentalPrice(selectedProcedure.default_price, selectedProcedure.duration_minutes, range.start, range.end)
          : selectedProcedure.default_price
        : appointment?.procedurePrice ?? null,
      status,
      paymentStatus,
      notes: notes.trim() || undefined,
    }));

    if (secondMeeting) {
      bookings.push({
        date: format(secondDate, 'yyyy-MM-dd'),
        startTime: secondStart,
        endTime: secondEnd,
        patientName: patientName.trim(),
        patientPhone: patientPhone.trim() || undefined,
        patientId: patientId || null,
        professionalId: resolvedProfessionalId,
        ...(appointment?.roomId !== undefined || activeRooms.length > 0 ? { roomId: roomId || null } : {}),
        procedure: procedureName,
        procedureId: selectedProcedure?.id ?? null,
        procedurePrice: selectedProcedure?.default_price ?? appointment?.procedurePrice ?? null,
        status: 'return',
        paymentStatus,
        notes: ['Reunião 2 — continuação.', notes.trim()].filter(Boolean).join('\n'),
      });
    }

    onSave(bookings.length === 1 ? bookings[0] : bookings, appointment?.id);
    onOpenChange(false);
  };

  const quotedPrice =
    selectedProcedure && roomBooking && selectedRanges.length > 0
      ? selectedRanges.reduce(
          (total, range) =>
            total + rentalPrice(selectedProcedure.default_price, selectedProcedure.duration_minutes, range.start, range.end),
          0
        )
      : null;

  const startOptions = withOption(TIME_OPTIONS, startTime);
  const endOptions = withOption(TIME_OPTIONS, endTime);
  const currentProfessionalMissing =
    isEditing && professionalId && !professionals.some((p) => p.id === professionalId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {condoBooking
              ? isEditing
                ? 'Editar reserva'
                : 'Nova reserva do deck'
              : isEditing
                ? 'Editar agendamento'
                : 'Novo agendamento'}
          </DialogTitle>
          <DialogDescription>
            {condoBooking
              ? describeCondoRules(businessHours)
              : isEditing
                ? 'Atualize as informações do agendamento'
                : 'Preencha os dados para criar um novo agendamento'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label>{client.singular} cadastrado</Label>
            <Select
              value={condoBooking ? patientId || undefined : patientId || UNREGISTERED_PATIENT}
              onValueChange={handlePatientChange}
            >
              <SelectTrigger>
                <SelectValue placeholder={condoBooking ? 'Selecione o morador' : undefined} />
              </SelectTrigger>
              <SelectContent>
                {condoBooking ? null : (
                  <SelectItem value={UNREGISTERED_PATIENT}>Não cadastrado — digitar nome abaixo</SelectItem>
                )}
                {patientOptions.map((patient) => (
                  <SelectItem key={patient.id} value={patient.id}>
                    {patient.name}
                    {residentUnitLabel(patient) ? ` · ${residentUnitLabel(patient)}` : ` · ${patient.phone}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {patients.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Cadastre {client.plural.toLowerCase()} na aba {client.plural} para selecioná-los aqui.
              </p>
            )}
          </div>

          {condoBooking ? null : (
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="patient-name">Nome do {client.singular.toLowerCase()} *</Label>
              <Input
                id="patient-name"
                value={patientName}
                onChange={(e) => handlePatientNameChange(e.target.value)}
                placeholder={`Nome do ${client.singular.toLowerCase()}`}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="patient-phone">Telefone / WhatsApp</Label>
              <Input
                id="patient-phone"
                value={patientPhone}
                onChange={(e) => setPatientPhone(e.target.value)}
                placeholder="(11) 99999-9999"
              />
            </div>
          </div>
          )}

          <div className="grid gap-2">
            <Label>{condoBooking ? 'Data *' : 'Reunião 1 *'}</Label>
            <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className="justify-start text-left font-normal">
                  <CalendarIcon className="mr-2 h-4 w-4" />
                  {format(date, "dd/MM/yyyy '·' EEEE", { locale: ptBR })}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-auto p-0" align="start">
                <Calendar
                  mode="single"
                  selected={date}
                  onSelect={(d) => {
                    if (!d) return;
                    if (condoBooking && !isCondoDateOpen(d, new Date(), condoDays)) return;
                    setDate(d);
                    setCalendarOpen(false);
                  }}
                  disabled={
                    condoBooking
                      ? [
                          { before: startOfDay(condoDateBounds().min) },
                          { after: condoDateBounds().max },
                          ...([0, 1, 2, 3, 4, 5, 6].filter((day) => !condoDays.includes(day)).length
                            ? [
                                {
                                  dayOfWeek: [0, 1, 2, 3, 4, 5, 6].filter((day) => !condoDays.includes(day)),
                                },
                              ]
                            : []),
                        ]
                      : undefined
                  }
                  locale={ptBR}
                  initialFocus
                  className="pointer-events-auto p-3"
                />
              </PopoverContent>
            </Popover>
          </div>

          {condoBooking ? (
            <div className="grid gap-2">
              <Label>Turno *</Label>
              <div className="grid grid-cols-2 gap-2">
                {condoShifts.map((shift) => {
                  const dateKey = format(date, 'yyyy-MM-dd');
                  const taken = shiftTaken(existingAppointments, dateKey, shift.start, shift.end, appointment?.id);
                  const closed = !isShiftStillOpen(shift, date);
                  const disabled = taken || closed;
                  return (
                    <Button
                      key={shift.id}
                      type="button"
                      variant={shiftId === shift.id ? 'default' : 'outline'}
                      disabled={disabled}
                      onClick={() => setShiftId(shift.id)}
                    >
                      <span className="flex flex-col items-start">
                        <span>{shift.label}</span>
                        <span className="text-xs font-normal opacity-80">
                          {shiftHint(shift)}
                          {taken ? ' · ocupado' : closed ? ' · encerrado' : ''}
                        </span>
                      </span>
                    </Button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {!roomBooking && !condoBooking && (
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>Horário início *</Label>
              <Select value={startTime} onValueChange={handleStartTimeChange}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {startOptions.map((time) => (
                    <SelectItem key={time} value={time}>
                      {time}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Horário fim *</Label>
              <Select value={endTime} onValueChange={setEndTime}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {endOptions.map((time) => (
                    <SelectItem key={time} value={time}>
                      {time}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          )}

          {roomBooking && (
            <div className="grid gap-3">
              {activeRooms.length > 0 && (
              <div className="grid gap-2">
                <Label>Sala *</Label>
                <Select value={roomId || undefined} onValueChange={setRoomId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Selecione a sala" />
                  </SelectTrigger>
                  <SelectContent>
                    {(units.length > 0 ? units : [{ id: 'salas', name: 'Salas', sortOrder: 0 }])
                      .slice()
                      .sort((a, b) => a.sortOrder - b.sortOrder)
                      .map((unit) => {
                        const unitRooms =
                          unit.id === 'salas'
                            ? activeRooms
                            : activeRooms.filter((room) => room.unitId === unit.id);
                        if (unitRooms.length === 0) return null;
                        return (
                          <SelectGroup key={unit.id}>
                            {units.length > 1 && <SelectLabel>{unit.name}</SelectLabel>}
                            {unitRooms
                              .slice()
                              .sort((a, b) => a.sortOrder - b.sortOrder)
                              .map((room) => (
                                <SelectItem key={room.id} value={room.id}>
                                  {room.name}
                                </SelectItem>
                              ))}
                          </SelectGroup>
                        );
                      })}
                  </SelectContent>
                </Select>
              </div>
              )}
              <div className="grid gap-2">
                <Label>Horários *</Label>
                <div className="flex flex-wrap gap-2">
                  {hourOptions.map((hour) => {
                    const selected = selectedHours.includes(hour);
                    return (
                      <Button
                        key={hour}
                        type="button"
                        size="sm"
                        variant={selected ? 'default' : 'outline'}
                        onClick={() =>
                          setSelectedHours((current) =>
                            current.includes(hour)
                              ? current.filter((item) => item !== hour)
                              : [...current, hour].sort()
                          )
                        }
                      >
                        {hour}
                      </Button>
                    );
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {selectedRanges.length > 0
                    ? `Selecionados: ${selectedHours
                        .filter((hour) => hourOptions.includes(hour))
                        .sort()
                        .join(', ')}. Dá para marcar vários, como 15:00, 16:00 e 17:00.`
                    : `Marque um ou mais horários entre ${businessHours.start} e ${businessHours.end}.`}
                </p>
              </div>
            </div>
          )}

          {!condoBooking ? (
            <div className="space-y-3 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Reunião 2</p>
                  <p className="text-xs text-muted-foreground">
                    Opcional. Use quando o treinamento for interrompido e precisar continuar em outro dia.
                  </p>
                </div>
                <Switch
                  checked={secondMeeting}
                  onCheckedChange={(on) => {
                    setSecondMeeting(on);
                    if (on) {
                      setSecondStart(roomBooking ? selectedHours[0] || startTime : startTime);
                      setSecondEnd(roomBooking ? addMinutes(selectedHours[0] || startTime, 60) : endTime);
                    }
                  }}
                  aria-label="Agendar segunda reunião"
                />
              </div>
              {secondMeeting ? (
                <div className="grid gap-3">
                  <div className="grid gap-2">
                    <Label>Data da segunda reunião</Label>
                    <Popover open={secondCalendarOpen} onOpenChange={setSecondCalendarOpen}>
                      <PopoverTrigger asChild>
                        <Button variant="outline" className="justify-start text-left font-normal">
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {format(secondDate, "dd/MM/yyyy '·' EEEE", { locale: ptBR })}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar
                          mode="single"
                          selected={secondDate}
                          onSelect={(d) => {
                            if (!d) return;
                            setSecondDate(d);
                            setSecondCalendarOpen(false);
                          }}
                          locale={ptBR}
                          initialFocus
                          className="pointer-events-auto p-3"
                        />
                      </PopoverContent>
                    </Popover>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label>Início</Label>
                      <Select
                        value={secondStart}
                        onValueChange={(value) => {
                          setSecondStart(value);
                          setSecondEnd(addMinutes(value, durationFor()));
                        }}
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {withOption(TIME_OPTIONS, secondStart).map((time) => (
                            <SelectItem key={time} value={time}>
                              {time}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-2">
                      <Label>Fim</Label>
                      <Select value={secondEnd} onValueChange={setSecondEnd}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {withOption(TIME_OPTIONS, secondEnd).map((time) => (
                            <SelectItem key={time} value={time}>
                              {time}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {condoBooking ? null : (
          <div className="grid gap-2">
            <Label>{roomBooking ? 'Profissional que vai atender *' : 'Profissional *'}</Label>
            {roomBooking ? (
              <>
                <Input
                  value={professionalName}
                  onChange={(event) => {
                    setProfessionalName(event.target.value);
                    const match = professionals.find(
                      (item) => item.name.trim().toLowerCase() === event.target.value.trim().toLowerCase()
                    );
                    setProfessionalId(match?.id ?? '');
                  }}
                  placeholder="Nome de quem vai usar a sala"
                />
                <p className="text-xs text-muted-foreground">
                  Informe aqui, na reserva. Não precisa cadastrar o profissional antes.
                </p>
              </>
            ) : null}
            {!roomBooking && (
            <Select value={professionalId} onValueChange={setProfessionalId}>
              <SelectTrigger>
                <SelectValue placeholder="Selecione o profissional" />
              </SelectTrigger>
              <SelectContent>
                {professionals.length === 0 && !currentProfessionalMissing ? (
                  <SelectItem value="none" disabled>
                    Nenhum profissional ativo — cadastre na aba Profissionais
                  </SelectItem>
                ) : (
                  professionals.map((prof) => (
                    <SelectItem key={prof.id} value={prof.id}>
                      {prof.name}
                      {prof.specialty ? ` - ${prof.specialty}` : ''}
                    </SelectItem>
                  ))
                )}
                {currentProfessionalMissing && (
                  <SelectItem value={professionalId}>Profissional inativo ou removido</SelectItem>
                )}
              </SelectContent>
            </Select>
            )}
          </div>
          )}

          <div className="grid gap-2">
            <Label>{condoBooking ? 'Espaço' : `${service.singular} *`}</Label>
            <Select value={procedureValue} onValueChange={handleProcedureChange}>
              <SelectTrigger>
                <SelectValue placeholder={`Selecione o ${service.singular.toLowerCase()}`} />
              </SelectTrigger>
              <SelectContent>
                {procedures.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name} — {item.default_price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} ·{' '}
                    {item.duration_minutes} min
                  </SelectItem>
                ))}
                <SelectItem value={CUSTOM_PROCEDURE}>Outro / personalizado</SelectItem>
              </SelectContent>
            </Select>
            {procedureValue === CUSTOM_PROCEDURE && (
              <Input
                placeholder={`Ex.: ${segment.templates[0]?.name ?? 'Consulta'}`}
                value={customProcedure}
                onChange={(e) => setCustomProcedure(e.target.value)}
              />
            )}
            <p className="text-xs text-muted-foreground">
              {quotedPrice !== null && selectedProcedure
                ? `Total deste aluguel: ${formatMoney(quotedPrice)} (${formatMoney(selectedProcedure.default_price)} a cada ${selectedProcedure.duration_minutes} min).`
                : selectedProcedure
                  ? `Preço sugerido: ${formatMoney(selectedProcedure.default_price)}. A duração já foi aplicada ao horário de fim.`
                  : `Cadastre ${service.plural.toLowerCase()} na aba ${service.plural} para preencher preço e duração automaticamente.`}
            </p>
            {selectedProcedure?.preparation && (
              <p className="rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
                <span className="font-medium">Preparo:</span> {selectedProcedure.preparation}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label>Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as AppointmentStatus)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pending">Pendente</SelectItem>
                  <SelectItem value="confirmed">Confirmado</SelectItem>
                  <SelectItem value="return">Retorno</SelectItem>
                  {isEditing && <SelectItem value="completed">Concluído</SelectItem>}
                  {isEditing && <SelectItem value="no_show">Faltou</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Pagamento</Label>
              <Select value={paymentStatus} onValueChange={(v) => setPaymentStatus(v as PaymentStatus)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="pending">Pendente</SelectItem>
                  <SelectItem value="paid">Pago — dar baixa</SelectItem>
                  <SelectItem value="fiado">Fiado</SelectItem>
                  <SelectItem value="monthly">Mensal</SelectItem>
                  <SelectItem value="partial">Parcial</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {condoBooking
                  ? 'A taxa do condomínio fica no cadastro do morador, para uso futuro.'
                  : 'Pendente até a academia dar baixa, deixar fiado ou cobrar no mês.'}
              </p>
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="notes">Observações</Label>
            <Textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Anotações adicionais..."
              rows={3}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={handleSave}>
            {isEditing ? 'Salvar alterações' : condoBooking ? 'Reservar turno' : 'Criar agendamento'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
