import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { PixCharge } from '@/components/smart-hub/PixCharge';
import { AppLayout } from '@/components/layout/AppLayout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RoomsSettingsCard } from '@/components/scheduling/RoomsSettingsCard';
import { useAuth } from '@/hooks/useAuth';
import { useClinic } from '@/hooks/useClinic';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useClinicSpaces } from '@/hooks/useClinicSpaces';
import { useProcedures } from '@/hooks/useScheduling';
import { useSmartHub } from '@/hooks/useSmartHub';
import { timeToMinutes, WEEKDAY_SHORT_LABELS } from '@/lib/clinicSettings';
import { getHealthSegment, type HealthSegmentId } from '@/lib/healthSegments';
import { normalizePixKey, pixCopiaECola } from '@/lib/pixBrCode';
import { parseChargeAmount } from '@/lib/roomRental';
import { HubService } from '@/services/smartHub';

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

export default function ClinicSettings() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { clinicId } = useClinic();
  const { hub } = useSmartHub();
  const spaces = useClinicSpaces();
  const { settings, isConfigured, businessHours, saveSettings } = useClinicSettings();
  const { procedures, addProcedureTemplates } = useProcedures();

  const [name, setName] = useState(settings?.name ?? '');
  const segmentId = (settings?.segment ?? 'multidisciplinar') as HealthSegmentId;
  const [addTemplates, setAddTemplates] = useState(procedures.length === 0);
  const [workDays, setWorkDays] = useState<number[]>(businessHours.days);
  const [openTime, setOpenTime] = useState(businessHours.start);
  const [closeTime, setCloseTime] = useState(businessHours.end);
  const [hasBreak, setHasBreak] = useState(businessHours.breakStart !== null);
  const [breakStart, setBreakStart] = useState(businessHours.breakStart ?? '12:00');
  const [breakEnd, setBreakEnd] = useState(businessHours.breakEnd ?? '13:00');
  const [chargeMode, setChargeMode] = useState<'hour' | 'room' | 'fixed'>('hour');
  const [hourPrice, setHourPrice] = useState('');
  const [fixedPrice, setFixedPrice] = useState('');
  const [roomPrices, setRoomPrices] = useState<Record<string, string>>({});
  const [pixKey, setPixKey] = useState('');
  const [saving, setSaving] = useState(false);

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

    setSaving(true);
    try {
      const hours = {
        days: workDays,
        start: openTime,
        end: closeTime,
        breakStart: hasBreak ? breakStart : null,
        breakEnd: hasBreak ? breakEnd : null,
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

  return (
    <AppLayout
      title="Configurações"
      description="Nome, horários e, na academia, a cobrança das salas"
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
                placeholder="Ex.: Clínica Vida, Laboratório Central"
              />
            </div>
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

        {segmentId === 'academia' && (
          <>
            <RoomsSettingsCard />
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
                <div className="max-w-md space-y-2">
                  <Label htmlFor="booking-pix-key">Chave Pix da academia</Label>
                  <Input
                    id="booking-pix-key"
                    placeholder="e-mail, telefone, CPF, CNPJ ou chave aleatória"
                    value={pixKey}
                    onChange={(event) => setPixKey(event.target.value)}
                    onBlur={() => setPixKey((current) => normalizePixKey(current))}
                  />
                  <p className="text-xs text-muted-foreground">
                    A confirmação automática pelo banco fica para uma integração futura.
                  </p>
                </div>
                {pixPreview.payload ? (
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
          </>
        )}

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
                <p className="text-muted-foreground">Conselho padrão dos profissionais</p>
                <p className="font-medium">{segment.defaultCouncil ?? 'Escolhido em cada cadastro'}</p>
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

        <div className="flex justify-end">
          <Button onClick={handleSave}>Salvar configurações</Button>
        </div>
      </div>
    </AppLayout>
  );
}
