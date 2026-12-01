import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UNIT_COLORS, useClinicSpaces, type ClinicRoom, type ClinicUnit } from '@/hooks/useClinicSpaces';

function explain(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error && 'message' in error
        ? String(error.message)
        : 'Não foi possível salvar as salas.';
  if (/permission|42501|row-level|policy/i.test(message)) {
    return 'Sem permissão para gravar as salas. Se esta academia é a do superadmin, rode no SQL Editor o ajuste de user_belongs_to_clinic.';
  }
  return message;
}

function UnitEditor({
  unit,
  rooms,
  canRemove,
  onRename,
  onCount,
  onColor,
  onRenameRoom,
  onRemove,
}: {
  unit: ClinicUnit;
  rooms: ClinicRoom[];
  canRemove: boolean;
  onRename: (name: string) => Promise<void>;
  onCount: (count: number) => Promise<void>;
  onColor: (color: string) => Promise<void>;
  onRenameRoom: (roomId: string, name: string) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const active = rooms.filter((room) => room.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const [name, setName] = useState(unit.name);
  const [count, setCount] = useState(String(Math.max(active.length, 1)));
  const [busy, setBusy] = useState(false);

  useEffect(() => setName(unit.name), [unit.name]);
  useEffect(() => setCount(String(Math.max(active.length, 1))), [active.length]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } catch (error) {
      toast.error(explain(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border p-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
        <div className="space-y-2">
          <Label htmlFor={`unit-${unit.id}`}>Unidade</Label>
          <Input
            id={`unit-${unit.id}`}
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              if (name.trim() && name.trim() !== unit.name) void run(() => onRename(name));
            }}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`rooms-${unit.id}`}>Quantas salas</Label>
          <Input
            id={`rooms-${unit.id}`}
            type="number"
            min={1}
            max={30}
            value={count}
            onChange={(event) => setCount(event.target.value)}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          disabled={busy || Number(count) === active.length}
          onClick={() => void run(() => onCount(Number(count)))}
        >
          Atualizar salas
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Cor na agenda</span>
        {UNIT_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={`Cor ${color}`}
            className="h-6 w-6 rounded-full border-2"
            style={{
              backgroundColor: color,
              borderColor: unit.color === color ? '#111827' : 'transparent',
            }}
            onClick={() => {
              if (color !== unit.color) void run(() => onColor(color));
            }}
          />
        ))}
      </div>

      {active.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-2">
          {active.map((room) => (
            <RoomName key={room.id} room={room} onRename={(value) => run(() => onRenameRoom(room.id, value))} />
          ))}
        </div>
      )}

      {canRemove && (
        <Button
          type="button"
          variant="ghost"
          className="h-8 px-2 text-destructive"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Remover ${unit.name} e as salas dela?`)) void run(onRemove);
          }}
        >
          Remover unidade
        </Button>
      )}
    </div>
  );
}

function RoomName({ room, onRename }: { room: ClinicRoom; onRename: (name: string) => Promise<void> }) {
  const [name, setName] = useState(room.name);
  useEffect(() => setName(room.name), [room.name]);
  return (
    <div className="space-y-1">
      <Label htmlFor={`room-${room.id}`} className="text-xs text-muted-foreground">
        Nome da sala
      </Label>
      <Input
        id={`room-${room.id}`}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onBlur={() => {
          if (name.trim() && name.trim() !== room.name) void onRename(name);
        }}
      />
    </div>
  );
}

export function RoomsSettingsCard() {
  const spaces = useClinicSpaces();
  const [unitName, setUnitName] = useState('Unidade 1');
  const [roomCount, setRoomCount] = useState('1');
  const [busy, setBusy] = useState(false);
  const hasUnits = spaces.units.length > 0;

  const create = async () => {
    setBusy(true);
    try {
      await spaces.createUnit(unitName, Number(roomCount));
      toast.success('Salas salvas. Elas já aparecem no agendamento.');
      setUnitName(`Unidade ${spaces.units.length + 2}`);
      setRoomCount('1');
    } catch (error) {
      toast.error(explain(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Unidades e salas</CardTitle>
        <CardDescription>
          Crie uma unidade para cada endereço. A agenda filtra por unidade e usa a cor escolhida. Em cada
          uma, informe quantas salas existem.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {spaces.missingSchema && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            Rode o arquivo <span className="font-medium">supabase/ATUALIZACAO_06_SALAS.sql</span> no SQL Editor do
            Supabase e atualize esta página.
          </div>
        )}
        {!spaces.missingSchema && spaces.errorMessage && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
            {spaces.errorMessage}
          </div>
        )}

        {spaces.units
          .slice()
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((unit) => (
            <UnitEditor
              key={unit.id}
              unit={unit}
              rooms={spaces.rooms.filter((room) => room.unitId === unit.id)}
              canRemove={spaces.units.length > 1}
              onRename={(name) => spaces.renameUnit(unit.id, name)}
              onCount={(count) => spaces.setRoomCount(unit.id, count)}
              onColor={(color) => spaces.setUnitColor(unit.id, color)}
              onRenameRoom={spaces.renameRoom}
              onRemove={() => spaces.removeUnit(unit.id)}
            />
          ))}

        {!spaces.missingSchema && (
          <div className="space-y-3 rounded-lg border border-dashed p-4">
            <p className="text-sm font-medium">{hasUnits ? 'Adicionar outra unidade' : 'Esta academia começa com 1 sala'}</p>
            <div className="grid gap-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
              <div className="space-y-2">
                <Label htmlFor="new-unit">Nome da unidade</Label>
                <Input id="new-unit" value={unitName} onChange={(event) => setUnitName(event.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-room-count">Quantas salas</Label>
                <Input
                  id="new-room-count"
                  type="number"
                  min={1}
                  max={30}
                  value={roomCount}
                  onChange={(event) => setRoomCount(event.target.value)}
                />
              </div>
              <Button type="button" onClick={() => void create()} disabled={busy || spaces.isLoading}>
                {hasUnits ? 'Adicionar unidade' : 'Criar salas'}
              </Button>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
