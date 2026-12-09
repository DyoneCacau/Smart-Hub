import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PixCharge } from '@/components/smart-hub/PixCharge';
import { SegmentPicker } from '@/components/admin/SegmentPicker';
import { AppLayout } from '@/components/layout/AppLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PermissionsPanel } from '@/components/scheduling/PermissionsPanel';
import { PixKeyField } from '@/components/scheduling/PixKeyField';
import { RoomsSettingsCard, UnitsSettingsCard } from '@/components/scheduling/RoomsSettingsCard';
import { TeamSettingsCard } from '@/components/scheduling/TeamSettingsCard';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePasswordGate } from '@/hooks/usePasswordGate';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { joinPersonName, splitPersonName } from '@/lib/personName';
import { useClinic } from '@/hooks/useClinic';
import { usePermissions } from '@/hooks/usePermissions';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useClinicSpaces } from '@/hooks/useClinicSpaces';
import { useProcedures } from '@/hooks/useScheduling';
import { useSmartHub } from '@/hooks/useSmartHub';
import { DEFAULT_CONDO_SHIFTS, describeCondoRules, isCondoSegment, resolveCondoShifts, shiftsOverlap } from '@/lib/condoBooking';
import type { CondoShiftConfig } from '@/lib/clinicSettings';
import { timeToMinutes, WEEKDAY_SHORT_LABELS } from '@/lib/clinicSettings';
import { getHealthSegment, type HealthSegmentId } from '@/lib/healthSegments';
import { normalizePixKey, pixCopiaECola } from '@/lib/pixBrCode';
import { parseChargeAmount } from '@/lib/roomRental';
import { HubService } from '@/services/smartHub';

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export default function ClinicSettings() {
  const navigate = useNavigate();
  const { user, profile, refreshProfile } = useAuth();
  const savedPerson = splitPersonName(profile?.name);
  const [firstName, setFirstName] = useState(savedPerson.first);
  const [lastName, setLastName] = useState(savedPerson.last);
  const [savingName, setSavingName] = useState(false);
  const { clinicId } = useClinic();
  const { can } = usePermissions();
  const { hub } = useSmartHub();
  const spaces = useClinicSpaces();
  const { settings, isConfigured, businessHours, saveSettings } = useClinicSettings();
  const { procedures, addProcedureTemplates } = useProcedures();
  const { confirmWithPassword, passwordGate } = usePasswordGate();
  const [searchParams] = useSearchParams();
  const [settingsTab, setSettingsTab] = useState<'geral' | 'unidades' | 'equipe' | 'pagamento' | 'permissoes'>('geral');
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [pixRevealed, setPixRevealed] = useState(false);

  useEffect(() => {
    if (searchParams.get('aba') === 'equipe') setSettingsTab('equipe');
  }, [searchParams]);

  const [name, setName] = useState(settings?.name ?? '');
  const [segmentId, setSegmentId] = useState<HealthSegmentId>(
    (settings?.segment ?? 'multidisciplinar') as HealthSegmentId,
  );
  const [addTemplates, setAddTemplates] = useState(procedures.length === 0);
  const [workDays, setWorkDays] = useState<number[]>(businessHours.days);
  const [openTime, setOpenTime] = useState(businessHours.start);
  const [closeTime, setCloseTime] = useState(businessHours.end);
  const [hasBreak, setHasBreak] = useState(businessHours.breakStart !== null);
  const [breakStart, setBreakStart] = useState(businessHours.breakStart ?? '12:00');
  const [breakEnd, setBreakEnd] = useState(businessHours.breakEnd ?? '13:00');
  const [shifts, setShifts] = useState<CondoShiftConfig[]>(() => resolveCondoShifts(businessHours));
  const [chargeMode, setChargeMode] = useState<'hour' | 'room' | 'fixed'>('hour');
  const [hourPrice, setHourPrice] = useState('');
  const [fixedPrice, setFixedPrice] = useState('');
  const [roomPrices, setRoomPrices] = useState<Record<string, string>>({});
  const [pixKey, setPixKey] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings?.segment) setSegmentId(settings.segment as HealthSegmentId);
  }, [settings?.segment]);

  useEffect(() => {
    setShifts(resolveCondoShifts(settings?.businessHours));
  }, [settings?.businessHours]);

  const chooseSegment = (id: HealthSegmentId) => {
    setSegmentId(id);
    if (id === 'condominio') {
      setWorkDays([1, 2, 3, 4, 5, 6]);
      setOpenTime('08:00');
      setCloseTime('22:00');
      setHasBreak(true);
      setBreakStart('14:00');
      setBreakEnd('16:00');
      setShifts(DEFAULT_CONDO_SHIFTS.map((shift) => ({ ...shift })));
      setAddTemplates(true);
    }
  };

  useEffect(() => {
    const parts = splitPersonName(profile?.name);
    setFirstName(parts.first);
    setLastName(parts.last);
  }, [profile?.name]);

  const savePersonName = async () => {
    const fullName = joinPersonName(firstName, lastName);
    if (!fullName) {
      toast.error('Informe o nome de quem fala com o cliente.');
      return;
    }
    if (!user) return;
    setSavingName(true);
    const { error } = await supabase.from('profiles').update({ name: fullName }).eq('user_id', user.id);
    setSavingName(false);
    if (error) {
      toast.error('Não foi possível salvar o nome.');
      return;
    }
    await refreshProfile();
    toast.success('Nome salvo. As mensagens de WhatsApp passam a usar esse nome.');
  };

  useEffect(() => {
    const savedCharge = hub?.visual_config?.booking_charge;
    setChargeMode(savedCharge === 'room' || savedCharge === 'fixed' ? savedCharge : 'hour');
    setHourPrice(
      hub?.visual_config?.booking_hour_price
        ? String(hub.visual_config.booking_hour_price).replace('.', ',')
        : '',
    );
    setFixedPrice(
      hub?.visual_config?.booking_fixed_price
        ? String(hub.visual_config.booking_fixed_price).replace('.', ',')
        : '',
    );
    setPixKey(hub?.visual_config?.booking_pix_key || '');
    const prices: Record<string, string> = {};
    for (const room of hub?.visual_config?.booking_rooms || []) {
      if (room.hour_price) prices[room.id] = String(room.hour_price).replace('.', ',');
    }
    setRoomPrices(prices);
  }, [hub]);

  const segment = getHealthSegment(segmentId);
  const pluralLower = segment.service.plural.toLowerCase();
  const existingNames = new Set(procedures.map((p) => p.name.trim().toLowerCase()));
  const newTemplates = segment.templates.filter((t) => !existingNames.has(t.name.toLowerCase()));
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
        merchantName: name || 'Academia',
        amount,
      }),
    };
  }, [chargeMode, fixedPrice, hourPrice, roomPrices, pixKey, name]);

  const toggleWorkDay = (day: number) => {
    setWorkDays((prev) => (prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort()));
  };

  const handleSave = async () => {
    if (timeToMinutes(closeTime) <= timeToMinutes(openTime)) {
      toast.error('O horário de fechamento deve ser depois da abertura.');
      return;
    }
    if (
      hasBreak &&
      (timeToMinutes(breakEnd) <= timeToMinutes(breakStart) ||
        timeToMinutes(breakStart) < timeToMinutes(openTime) ||
        timeToMinutes(breakEnd) > timeToMinutes(closeTime))
    ) {
      toast.error('O intervalo deve ficar dentro do horário de atendimento.');
      return;
    }

    const savedPix = normalizePixKey(hub?.visual_config?.booking_pix_key || '');
    const nextPix = normalizePixKey(pixKey);
    if (segmentId === 'academia' && nextPix !== savedPix && !pixRevealed) {
      const ok = await confirmWithPassword({
        title: 'Alterar chave Pix',
        description: 'A nova chave passa a receber o pagamento das reservas. Confirme a senha da conta.',
        confirmLabel: 'Confirmar alteração',
      });
      if (!ok) return;
    }

    setSaving(true);
    try {
      const cleanedShifts = shifts
        .map((shift, index) => ({
          id: shift.id.trim() || String.fromCharCode(65 + index),
          label: shift.label.trim() || `Turno ${index + 1}`,
          start: shift.start,
          end: shift.end,
        }))
        .filter((shift) => shift.start && shift.end);
      if (isCondoSegment(segmentId)) {
        if (cleanedShifts.length === 0) {
          toast.error('Cadastre pelo menos um turno.');
          return;
        }
        if (cleanedShifts.some((shift) => shift.end <= shift.start)) {
          toast.error('Em cada turno, o fim precisa ser depois do início.');
          return;
        }
        if (shiftsOverlap(cleanedShifts)) {
          toast.error('Os turnos não podem se sobrepor.');
          return;
        }
      }
      const hours = {
        days: workDays,
        start: openTime,
        end: closeTime,
        breakStart: hasBreak ? breakStart : null,
        breakEnd: hasBreak ? breakEnd : null,
        ...(isCondoSegment(segmentId) ? { shifts: cleanedShifts } : {}),
      };
      await saveSettings({
        name: name.trim(),
        segment: segmentId,
        businessHours: hours,
      });
      if (segmentId === 'academia' && hub?.id && clinicId) {
        const activeRooms = spaces.rooms.filter((room) => room.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
        const unitById = new Map(spaces.units.map((unit) => [unit.id, unit]));
        await HubService.update(
          hub.id,
          clinicId,
          {
            visual_config: {
              ...hub.visual_config,
              booking_pick: 'room',
              booking_charge: chargeMode,
              booking_hour_price: parseChargeAmount(hourPrice) || undefined,
              booking_fixed_price: parseChargeAmount(fixedPrice) || undefined,
              booking_pix_key: normalizePixKey(pixKey) || undefined,
              booking_hours: { start: openTime, end: closeTime, days: workDays },
              booking_rooms: activeRooms.map((room) => {
                const unit = unitById.get(room.unitId);
                return {
                  id: room.id,
                  name: room.name,
                  hour_price: parseChargeAmount(roomPrices[room.id] || '') || undefined,
                  unit_name: unit?.name,
                  unit_color: unit?.color,
                };
              }),
            },
          },
          user?.id,
        );
      }
      setPixRevealed(false);
    } catch {
      toast.error('Não foi possível salvar as configurações. Tente novamente.');
      return;
    } finally {
      setSaving(false);
    }
    const added = addTemplates ? addProcedureTemplates(segment.templates) : 0;
    toast.success(
      added > 0
        ? `Configurações salvas. ${added} ${pluralLower} sugeridos adicionados — revise os preços.`
        : 'Configurações salvas',
    );
    if (!isConfigured) navigate('/agenda');
  };

  const openPaymentTab = async () => {
    if (!paymentOpen) {
      const ok = await confirmWithPassword({
        title: 'Abrir pagamento',
        description: 'A chave Pix fica protegida. Confirme a senha da conta para ver os valores ou alterar a chave.',
        confirmLabel: 'Abrir pagamento',
      });
      if (!ok) return;
      setPaymentOpen(true);
    }
    setSettingsTab('pagamento');
  };

  const openPermissionsTab = async () => {
    if (!permissionsOpen) {
      const ok = await confirmWithPassword({
        title: 'Abrir permissões',
        description: 'Aqui se define o que cada pessoa da equipe pode abrir. Confirme a senha da conta.',
        confirmLabel: 'Abrir permissões',
      });
      if (!ok) return;
      setPermissionsOpen(true);
    }
    setSettingsTab('permissoes');
  };

  const editPixKey = async () => {
    const ok = await confirmWithPassword({
      title: 'Alterar chave Pix',
      description: 'Quem tiver a chave pode receber os pagamentos no lugar da academia. Confirme a senha da conta.',
      confirmLabel: 'Liberar alteração',
    });
    if (!ok) return;
    setPixRevealed(true);
  };

  const showPaymentTab = segmentId === 'academia' && can('pagamento', 'can_view');

  return (
    <AppLayout
      title="Configurações"
      description="Nome, horários, unidades e a equipe que acessa a plataforma"
      actions={
        <Button onClick={() => void handleSave()} disabled={saving}>
          {saving ? 'Salvando…' : 'Salvar configurações'}
        </Button>
      }
    >
      <div className="space-y-6">
        {!isConfigured && (
          <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm">
            <p className="font-medium">Bem-vindo! Vamos configurar seu estabelecimento.</p>
            <p className="text-muted-foreground">
              Informe o nome e o horário de atendimento. O tipo de negócio é definido pela plataforma ao criar o seu
              acesso.
            </p>
          </div>
        )}

        <Tabs
          value={settingsTab}
          onValueChange={(value) => {
            if (value === 'pagamento') void openPaymentTab();
            else if (value === 'permissoes') void openPermissionsTab();
            else if (value === 'unidades') setSettingsTab('unidades');
            else if (value === 'equipe') setSettingsTab('equipe');
            else setSettingsTab('geral');
          }}
        >
          <TabsList className={`grid h-auto w-full grid-cols-2 gap-1 rounded-xl border-2 border-primary/40 bg-primary/10 p-1.5 shadow-sm ${showPaymentTab ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
            <TabsTrigger value="geral" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Geral</TabsTrigger>
            <TabsTrigger value="unidades" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Unidades</TabsTrigger>
            <TabsTrigger value="equipe" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Equipe</TabsTrigger>
            {showPaymentTab ? <TabsTrigger value="pagamento" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Pagamento</TabsTrigger> : null}
            <TabsTrigger value="permissoes" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">Permissões</TabsTrigger>
          </TabsList>
        </Tabs>

        {settingsTab === 'geral' ? (
        <>
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Seu nome no contato</CardTitle>
            <CardDescription>
              Nome e sobrenome de quem chama o cliente no WhatsApp. O e-mail de login não entra na mensagem.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid max-w-xl gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="contact-first-name">Nome</Label>
                <Input
                  id="contact-first-name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Ex.: Dyone"
                  autoComplete="given-name"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="contact-last-name">Sobrenome</Label>
                <Input
                  id="contact-last-name"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Ex.: Cacau"
                  autoComplete="family-name"
                />
              </div>
            </div>
            <Button type="button" variant="secondary" onClick={() => void savePersonName()} disabled={savingName}>
              {savingName ? 'Salvando…' : 'Salvar nome'}
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Estabelecimento</CardTitle>
            <CardDescription>O nome aparece no menu e assina as mensagens de WhatsApp.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="max-w-md space-y-2">
              <Label htmlFor="establishment-name">Nome</Label>
              <Input
                id="establishment-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  segment.id === 'academia'
                    ? 'Ex.: Academia Centro'
                    : segment.id === 'condominio'
                      ? 'Ex.: Residencial das Palmeiras'
                      : 'Ex.: Clínica Vida, Laboratório Central'
                }
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Ambiente</CardTitle>
            <CardDescription>
              Define os nomes do menu e o jeito de agendar. No condomínio, a agenda vira reserva do deck.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <SegmentPicker value={segmentId} onChange={chooseSegment} />
            {isCondoSegment(segmentId) ? (
              <div className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">
                Deck com churrasqueira e piscina. {describeCondoRules({
                  days: workDays,
                  start: openTime,
                  end: closeTime,
                  breakStart: hasBreak ? breakStart : null,
                  breakEnd: hasBreak ? breakEnd : null,
                  shifts,
                })}{' '}
                O menu troca Profissionais e Alunos por Moradores. Ajuste os dias acima e os turnos abaixo; cada
                condomínio pode ter horários diferentes.
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Horário de atendimento</CardTitle>
            <CardDescription>
              Define os horários livres oferecidos no agendamento online do Smart Hub.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Dias de atendimento</Label>
              <div className="flex flex-wrap gap-2">
                {WEEKDAY_ORDER.map((day) => {
                  const active = workDays.includes(day);
                  return (
                    <Button
                      key={day}
                      type="button"
                      size="sm"
                      variant={active ? 'default' : 'outline'}
                      aria-pressed={active}
                      onClick={() => toggleWorkDay(day)}
                    >
                      {WEEKDAY_SHORT_LABELS[day]}
                    </Button>
                  );
                })}
              </div>
            </div>
            <div className="grid max-w-md grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="open-time">Abertura</Label>
                <Input id="open-time" type="time" value={openTime} onChange={(e) => setOpenTime(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="close-time">Fechamento</Label>
                <Input id="close-time" type="time" value={closeTime} onChange={(e) => setCloseTime(e.target.value)} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={hasBreak} onCheckedChange={(checked) => setHasBreak(checked === true)} />
              Intervalo sem atendimento (almoço)
            </label>
            {hasBreak && (
              <div className="grid max-w-md grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="break-start">Início do intervalo</Label>
                  <Input id="break-start" type="time" value={breakStart} onChange={(e) => setBreakStart(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="break-end">Fim do intervalo</Label>
                  <Input id="break-end" type="time" value={breakEnd} onChange={(e) => setBreakEnd(e.target.value)} />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {isCondoSegment(segmentId) ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Turnos da reserva</CardTitle>
              <CardDescription>
                Cada cliente define quantos turnos quiser e o horário de cada um. O padrão é A, 8h–14h, e B, 16h–22h.
                Os dias continuam no horário de atendimento acima. A reserva segue limitada a 30 dias.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {shifts.map((shift, index) => (
                <div key={shift.id} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-[1fr_8rem_8rem_auto] sm:items-end">
                  <div className="space-y-2">
                    <Label htmlFor={`shift-label-${shift.id}`}>Nome</Label>
                    <Input
                      id={`shift-label-${shift.id}`}
                      value={shift.label}
                      onChange={(event) =>
                        setShifts((current) =>
                          current.map((item) => (item.id === shift.id ? { ...item, label: event.target.value } : item)),
                        )
                      }
                      placeholder={`Turno ${index + 1}`}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`shift-start-${shift.id}`}>Início</Label>
                    <Input
                      id={`shift-start-${shift.id}`}
                      type="time"
                      value={shift.start}
                      onChange={(event) =>
                        setShifts((current) =>
                          current.map((item) => (item.id === shift.id ? { ...item, start: event.target.value } : item)),
                        )
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`shift-end-${shift.id}`}>Fim</Label>
                    <Input
                      id={`shift-end-${shift.id}`}
                      type="time"
                      value={shift.end}
                      onChange={(event) =>
                        setShifts((current) =>
                          current.map((item) => (item.id === shift.id ? { ...item, end: event.target.value } : item)),
                        )
                      }
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={shifts.length <= 1}
                    onClick={() => setShifts((current) => current.filter((item) => item.id !== shift.id))}
                  >
                    Remover
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                disabled={shifts.length >= 6}
                onClick={() =>
                  setShifts((current) => [
                    ...current,
                    {
                      id: `t${Date.now()}`,
                      label: `Turno ${current.length + 1}`,
                      start: '08:00',
                      end: '12:00',
                    },
                  ])
                }
              >
                Adicionar turno
              </Button>
            </CardContent>
          </Card>
        ) : null}

        {segmentId === 'academia' && settingsTab === 'geral' ? <RoomsSettingsCard /> : null}
        </>
        ) : null}

        {settingsTab === 'equipe' ? <TeamSettingsCard /> : null}

        {settingsTab === 'unidades' ? <UnitsSettingsCard /> : null}

        {segmentId === 'academia' && settingsTab === 'pagamento' && paymentOpen ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Pagamento das salas</CardTitle>
                <CardDescription>
                  O profissional vê o QR do Pix ao reservar. O valor cai na chave da academia e a reserva fica pendente
                  até a baixa na agenda.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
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
                      onClick={() => setChargeMode(mode)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                {chargeMode === 'hour' ? (
                  <div className="max-w-xs space-y-2">
                    <Label htmlFor="booking-hour-price">Valor da hora</Label>
                    <Input
                      id="booking-hour-price"
                      inputMode="decimal"
                      placeholder="80,00"
                      value={hourPrice}
                      onChange={(event) => setHourPrice(event.target.value)}
                    />
                  </div>
                ) : null}
                {chargeMode === 'fixed' ? (
                  <div className="max-w-xs space-y-2">
                    <Label htmlFor="booking-fixed-price">Valor fixo da reserva</Label>
                    <Input
                      id="booking-fixed-price"
                      inputMode="decimal"
                      placeholder="150,00"
                      value={fixedPrice}
                      onChange={(event) => setFixedPrice(event.target.value)}
                    />
                  </div>
                ) : null}
                {chargeMode === 'room' ? (
                  <div className="max-w-md space-y-3">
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
                          />
                        </div>
                      ))}
                    {spaces.rooms.filter((room) => room.isActive).length === 0 ? (
                      <p className="text-sm text-muted-foreground">Crie as salas acima para informar o valor de cada uma.</p>
                    ) : null}
                  </div>
                ) : null}
                <PixKeyField
                  value={pixKey}
                  revealed={pixRevealed}
                  disabled={!can('pagamento', 'can_edit')}
                  onChange={setPixKey}
                  onRequestEdit={() => void editPixKey()}
                />
                {pixRevealed && pixPreview.payload ? (
                  <div className="max-w-sm rounded-lg border bg-muted/30 p-4">
                    <PixCharge payload={pixPreview.payload} amount={pixPreview.amount} title="Prévia do QR" />
                    {pixPreview.sample ? (
                      <p className="mt-2 text-xs text-muted-foreground">
                        Prévia com R$ 1,00. Na reserva, o QR usa o valor calculado.
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {!hub ? (
                  <p className="text-sm text-muted-foreground">
                    Abra o Smart Hub uma vez para a chave Pix poder ser salva na página pública.
                  </p>
                ) : null}
              </CardContent>
            </Card>
        ) : null}

        {settingsTab === 'permissoes' && permissionsOpen ? (
          <PermissionsPanel
            labels={{
              pacientes: segment.client?.plural || 'Pacientes',
              profissionais: segment.professional?.plural || 'Profissionais',
              procedimentos: segment.service.plural,
            }}
          />
        ) : null}

        {settingsTab === 'geral' ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Como fica para {segment.label.toLowerCase()}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5 text-sm">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <p className="text-muted-foreground">Aba de serviços</p>
                <p className="font-medium">{segment.service.plural}</p>
              </div>
              <div>
                <p className="text-muted-foreground">
                  {isCondoSegment(segmentId) ? 'Quem reserva' : 'Conselho padrão dos profissionais'}
                </p>
                <p className="font-medium">
                  {isCondoSegment(segmentId) ? 'Moradores do condomínio' : segment.defaultCouncil ?? 'Escolhido em cada cadastro'}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-muted-foreground">Especialidades sugeridas</p>
              <div className="flex flex-wrap gap-1.5">
                {segment.specialties.slice(0, 12).map((spec) => (
                  <Badge key={spec} variant="secondary">
                    {spec}
                  </Badge>
                ))}
                {segment.specialties.length > 12 && (
                  <Badge variant="outline">+{segment.specialties.length - 12}</Badge>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-muted-foreground">{segment.service.plural} sugeridos</p>
              <ul className="divide-y rounded-lg border">
                {segment.templates.map((t) => (
                  <li key={t.name} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
                    <span className="font-medium">
                      {t.name}
                      {existingNames.has(t.name.toLowerCase()) && (
                        <span className="ml-2 text-xs font-normal text-muted-foreground">(já cadastrado)</span>
                      )}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {t.category} · {t.duration_minutes} min
                      {t.preparation ? ` · Preparo: ${t.preparation}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              {newTemplates.length > 0 ? (
                <label className="flex items-center gap-2 pt-1">
                  <Checkbox checked={addTemplates} onCheckedChange={(checked) => setAddTemplates(checked === true)} />
                  Adicionar {newTemplates.length} {pluralLower} sugeridos ao salvar (preço inicial R$ 0,00)
                </label>
              ) : (
                <p className="pt-1 text-muted-foreground">Todos os sugeridos já estão cadastrados.</p>
              )}
            </div>
          </CardContent>
        </Card>
        ) : null}

        <div className="flex justify-end">
          <Button onClick={() => void handleSave()}>Salvar configurações</Button>
        </div>
        {passwordGate}
      </div>
    </AppLayout>
  );
}
