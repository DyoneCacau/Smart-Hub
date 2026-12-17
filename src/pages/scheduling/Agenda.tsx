import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { AppLayout } from '@/components/layout/AppLayout';
import { AgendaFilters } from '@/components/agenda/AgendaFilters';
import { AgendaStats } from '@/components/agenda/AgendaStats';
import { DayView } from '@/components/agenda/DayView';
import { WeekView } from '@/components/agenda/WeekView';
import { MonthView } from '@/components/agenda/MonthView';
import { AppointmentFormDialog } from '@/components/agenda/AppointmentFormDialog';
import type { AppointmentActions } from '@/components/agenda/AppointmentCard';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useSmartHub } from '@/hooks/useSmartHub';
import { useClinicSpaces } from '@/hooks/useClinicSpaces';
import { usePasswordGate } from '@/hooks/usePasswordGate';
import { useAppointments, usePatients, useProcedures, useProfessionals } from '@/hooks/useScheduling';
import { describeCondoRules, isCondoSegment, resolveCondoShifts, shiftLabel } from '@/lib/condoBooking';
import { whatsappLink } from '@/lib/patientFormat';
import { formatMoney } from '@/lib/roomRental';
import type { AgendaEntry, AgendaView, Appointment, AppointmentInput } from '@/types/scheduling';

function whatsappUrl(
  appointment: AgendaEntry,
  preparation: string | null | undefined,
  establishmentName: string | null,
  condo: boolean,
  shifts: ReturnType<typeof resolveCondoShifts>,
): string | null {
  const date = format(new Date(`${appointment.date}T00:00:00`), "EEEE, dd/MM", { locale: ptBR });
  const when = condo
    ? shiftLabel(appointment.startTime, appointment.endTime, shifts)
    : `às ${appointment.startTime}, com ${appointment.professionalName}`;
  const lines = [
    `Olá, ${appointment.patientName}! Passando para lembrar ${condo ? 'da reserva' : 'do seu agendamento'} de ` +
      `${appointment.procedure} na ${date}, ${when}.`,
    preparation ? `Preparo: ${preparation}` : null,
    'Podemos confirmar?',
    establishmentName,
  ];
  return whatsappLink(appointment.patientPhone, lines.filter(Boolean).join('\n\n'));
}

export default function Agenda() {
  const { appointments, createAppointment, updateAppointment, removeAppointment } = useAppointments();
  const { professionals, activeProfessionals } = useProfessionals();
  const { rooms, units } = useClinicSpaces();
  const { procedures, activeProcedures } = useProcedures();
  const { patients } = usePatients();
  const { segment, establishmentName, businessHours } = useClinicSettings();
  const { hub, updateHub } = useSmartHub();
  const condo = isCondoSegment(segment.id);
  const condoShifts = resolveCondoShifts(businessHours);
  const { confirmWithPassword, passwordGate } = usePasswordGate();

  const [selectedDate, setSelectedDate] = useState(new Date());
  const [selectedProfessional, setSelectedProfessional] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [selectedUnit, setSelectedUnit] = useState('all');
  const [view, setView] = useState<AgendaView>('day');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Appointment | null>(null);
  const [slotDate, setSlotDate] = useState<Date | null>(null);
  const [slotStartTime, setSlotStartTime] = useState<string | null>(null);

  const entries: AgendaEntry[] = useMemo(() => {
    const names = new Map(professionals.map((p) => [p.id, p.name]));
    const roomById = new Map(rooms.map((room) => [room.id, room]));
    const unitById = new Map(units.map((unit) => [unit.id, unit]));
    return appointments.map((apt) => {
      const room = apt.roomId ? roomById.get(apt.roomId) : undefined;
      const unit = room ? unitById.get(room.unitId) : undefined;
      return {
        ...apt,
        professionalName: isCondoSegment(segment.id)
          ? shiftLabel(apt.startTime, apt.endTime, condoShifts)
          : names.get(apt.professionalId) ?? 'Profissional removido',
        roomName: apt.roomId ? room?.name ?? 'Sala removida' : undefined,
        unitId: unit?.id,
        unitName: unit?.name,
        unitColor: unit?.color,
      };
    });
  }, [appointments, professionals, rooms, units, segment.id, condoShifts]);

  const filtered = useMemo(
    () =>
      entries.filter((apt) => {
        if (apt.status === 'cancelled') return false;
        if (selectedProfessional !== 'all' && apt.professionalId !== selectedProfessional) return false;
        if (selectedStatus !== 'all' && apt.status !== selectedStatus) return false;
        if (selectedUnit !== 'all' && apt.unitId !== selectedUnit) return false;
        return true;
      }),
    [entries, selectedProfessional, selectedStatus, selectedUnit],
  );

  const dayEntries = useMemo(() => {
    const dateStr = format(selectedDate, 'yyyy-MM-dd');
    return filtered.filter((apt) => apt.date === dateStr);
  }, [filtered, selectedDate]);

  const statsEntries = useMemo(() => {
    if (view === 'day') return dayEntries;
    const start =
      view === 'week' ? startOfWeek(selectedDate, { weekStartsOn: 1 }) : startOfMonth(selectedDate);
    const end = view === 'week' ? endOfWeek(selectedDate, { weekStartsOn: 1 }) : endOfMonth(selectedDate);
    const from = format(start, 'yyyy-MM-dd');
    const to = format(end, 'yyyy-MM-dd');
    return filtered.filter((apt) => apt.date >= from && apt.date <= to);
  }, [view, dayEntries, filtered, selectedDate]);

  const awaitingPayment = useMemo(() => {
    if (segment.id !== 'academia') return [];
    return statsEntries
      .filter((apt) => apt.paymentStatus === 'pending')
      .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
  }, [segment.id, statsEntries]);

  const openForm = async (appointment: Appointment | null, date?: Date, startTime?: string) => {
    if (appointment) {
      const ok = await confirmWithPassword({
        title: 'Editar agendamento',
        description: `Para editar o horário de ${appointment.patientName}, confirme com a senha da sua conta.`,
        confirmLabel: 'Continuar',
      });
      if (!ok) return;
    }
    setEditing(appointment);
    setSlotDate(date ?? null);
    setSlotStartTime(startTime ?? null);
    setFormOpen(true);
  };

  const handleSave = (data: AppointmentInput | AppointmentInput[], id?: string) => {
    const bookings = Array.isArray(data) ? data : [data];
    if (id) {
      updateAppointment(id, bookings[0]);
      bookings.slice(1).forEach((item) => createAppointment(item));
    } else {
      bookings.forEach((item) => createAppointment(item));
    }
    toast.success(
      bookings.length > 1 && id
        ? 'Agendamento salvo e a segunda reunião foi marcada'
        : bookings.length > 1
          ? `${bookings.length} horários reservados`
          : id
            ? 'Agendamento atualizado'
            : 'Agendamento criado',
    );
  };

  const setStatus = (appointment: AgendaEntry, status: Appointment['status'], message: string) => {
    updateAppointment(appointment.id, { status });
    toast.success(message);
  };

  const actions: AppointmentActions = {
    onEdit: (apt) => void openForm(apt),
    onConfirm: (apt) => setStatus(apt, 'confirmed', 'Agendamento confirmado'),
    onComplete: (apt) => setStatus(apt, 'completed', 'Atendimento finalizado'),
    onMarkNoShow: (apt) => setStatus(apt, 'no_show', 'Marcado como faltou'),
    onCancel: (apt) => {
      updateAppointment(apt.id, { status: 'cancelled' });
      toast.success('Agendamento cancelado', {
        action: { label: 'Desfazer', onClick: () => updateAppointment(apt.id, { status: apt.status }) },
      });
    },
    onDelete: (apt) => {
      void (async () => {
        const ok = await confirmWithPassword({
          title: 'Excluir agendamento',
          description: `Para excluir o horário de ${apt.patientName}, confirme com a senha da sua conta.`,
          confirmLabel: 'Excluir',
        });
        if (!ok) return;
        removeAppointment(apt.id);
        toast.success('Agendamento excluído');
      })();
    },
    onMarkPaid: (apt) => {
      updateAppointment(apt.id, { paymentStatus: 'paid' });
      toast.success('Baixa registrada. O pagamento ficou como recebido.', {
        action: {
          label: 'Desfazer',
          onClick: () => updateAppointment(apt.id, { paymentStatus: apt.paymentStatus }),
        },
      });
    },
    onWhatsApp: (apt) => {
      const preparation = procedures.find((p) => p.id === apt.procedureId)?.preparation;
      const url = whatsappUrl(apt, preparation, establishmentName, isCondoSegment(segment.id), condoShifts);
      if (!url) {
        toast.error(`${segment.client?.singular ?? 'Paciente'} sem telefone válido cadastrado`);
        return;
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    },
  };

  return (
    <AppLayout
      title={condo ? 'Reservas' : 'Agenda'}
      description={
        condo
          ? `Deck com churrasqueira e piscina. ${describeCondoRules(businessHours)}`
          : `Gerencie os agendamentos ${segment.establishmentOf}`
      }
      actions={
        <Button onClick={() => void openForm(null, selectedDate)}>
          <Plus className="mr-2 h-4 w-4" />
          {condo ? 'Nova reserva' : 'Novo agendamento'}
        </Button>
      }
    >
      <div className="space-y-6">
        {condo && hub ? (
          <div className="flex items-start justify-between gap-4 rounded-lg border bg-card px-4 py-3">
            <div className="space-y-1">
              <p className="text-sm font-medium">Mostrar reservas no link externo</p>
              <p className="text-sm text-muted-foreground">
                O visitante vê um calendário com os dias e horários já reservados e o nome do morador. Ele só consegue escolher um horário livre.
              </p>
            </div>
            <Switch
              checked={hub.visual_config?.show_booked_slots === true}
              disabled={updateHub.isPending}
              onCheckedChange={(value) =>
                void updateHub
                  .mutateAsync({
                    visual_config: { ...(hub.visual_config ?? {}), show_booked_slots: value },
                  })
                  .catch(() => undefined)
              }
              aria-label="Mostrar reservas no link externo"
            />
          </div>
        ) : null}
        {activeProfessionals.length === 0 && segment.id !== 'academia' && !condo && rooms.filter((room) => room.isActive).length === 0 && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            Nenhum profissional ativo cadastrado.{' '}
            <Link to="/profissionais" className="font-medium underline">
              Cadastre um profissional
            </Link>{' '}
            para começar a agendar.
          </div>
        )}

        <AgendaStats appointments={statsEntries} />

        {awaitingPayment.length > 0 ? (
          <div className="space-y-3 rounded-lg border bg-card p-4">
            <div>
              <p className="text-sm font-medium">Aguardando baixa</p>
              <p className="text-xs text-muted-foreground">
                O profissional paga o Pix na reserva. Confirme aqui quando o valor cair na conta da academia.
              </p>
            </div>
            <ul className="space-y-2">
              {awaitingPayment.map((apt) => (
                <li key={apt.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium">{apt.patientName}</p>
                    <p className="text-xs text-muted-foreground">
                      {format(new Date(`${apt.date}T00:00:00`), "dd/MM", { locale: ptBR })} · {apt.startTime}
                      {apt.roomName ? ` · ${apt.roomName}` : ''}
                      {apt.procedurePrice ? ` · ${formatMoney(apt.procedurePrice)}` : ''}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => actions.onMarkPaid(apt)}>
                    Dar baixa
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <AgendaFilters
          selectedDate={selectedDate}
          onDateChange={setSelectedDate}
          selectedProfessional={selectedProfessional}
          onProfessionalChange={setSelectedProfessional}
          selectedStatus={selectedStatus}
          onStatusChange={setSelectedStatus}
          view={view}
          onViewChange={setView}
          professionals={professionals}
          units={units}
          selectedUnit={selectedUnit}
          onUnitChange={setSelectedUnit}
        />

        {view === 'day' && (
          <DayView
            date={selectedDate}
            appointments={dayEntries}
            onSlotClick={(startTime) => void openForm(null, selectedDate, startTime)}
            {...actions}
          />
        )}
        {view === 'week' && (
          <WeekView
            date={selectedDate}
            appointments={filtered}
            onSlotClick={(day, startTime) => void openForm(null, day, startTime)}
            {...actions}
          />
        )}
        {view === 'month' && (
          <MonthView
            date={selectedDate}
            appointments={filtered}
            onDayClick={(day) => {
              setSelectedDate(day);
              setView('day');
            }}
          />
        )}
      </div>

      <AppointmentFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        appointment={editing}
        patients={patients}
        professionals={activeProfessionals}
        procedures={activeProcedures}
        existingAppointments={appointments}
        onSave={handleSave}
        initialDate={slotDate ?? selectedDate}
        initialStartTime={slotStartTime ?? undefined}
      />
      {passwordGate}
    </AppLayout>
  );
}
