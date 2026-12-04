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
  const [count, setCount] = useState(String(active.length));
  const [busy, setBusy] = useState(false);

  useEffect(() => setName(unit.name), [unit.name]);
  useEffect(() => setCount(String(active.length)), [active.length]);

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
          <Label htmlFor={`rooms-${unit.id}`}>Salas para locação</Label>
          <Input
            id={`rooms-${unit.id}`}
            type="number"
            min={0}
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

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Salas para locação</CardTitle>
        <CardDescription>
          As unidades são criadas em Configurações, na aba Unidades. Aqui você diz quantas salas cada uma aluga. Zero significa que a unidade existe, mas não tem sala para locação.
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
              canRemove={false}
              onRename={(name) => spaces.renameUnit(unit.id, name)}
              onCount={(count) => spaces.setRoomCount(unit.id, count)}
              onColor={(color) => spaces.setUnitColor(unit.id, color)}
              onRenameRoom={spaces.renameRoom}
              onRemove={() => spaces.removeUnit(unit.id)}
            />
          ))}

        {!spaces.missingSchema && spaces.units.length === 0 ? (
          <p className="text-sm text-muted-foreground">Crie as unidades em Configurações, aba Unidades. Depois informe aqui quantas salas cada uma aluga.</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function UnitsSettingsCard() {
  const spaces = useClinicSpaces();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error('Informe o nome da unidade.');
      return;
    }
    setBusy(true);
    try {
      await spaces.createUnit(trimmed, 0);
      setName('');
      toast.success('Unidade criada. Se ela tiver sala para locação, informe na área de salas.');
    } catch (error) {
      toast.error(explain(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Unidades</CardTitle>
        <CardDescription>
          Cada endereço da clínica ou academia. Uma unidade pode existir sem sala para locação.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {spaces.units
          .slice()
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((unit) => {
            const rooms = spaces.rooms.filter((room) => room.unitId === unit.id && room.isActive).length;
            return (
              <UnitNameRow
                key={unit.id}
                unit={unit}
                roomLabel={rooms === 0 ? 'Sem sala para locação' : `${rooms} sala${rooms > 1 ? 's' : ''} para locação`}
                onRename={(next) => spaces.renameUnit(unit.id, next)}
                onRemove={() => spaces.removeUnit(unit.id)}
              />
            );
          })}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1 space-y-2">
            <Label htmlFor="unit-name">Nova unidade</Label>
            <Input
              id="unit-name"
              value={name}
              placeholder="Ex.: Unidade Centro"
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button type="button" onClick={() => void create()} disabled={busy || spaces.isLoading}>
            Criar unidade
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function UnitNameRow({
  unit,
  roomLabel,
  onRename,
  onRemove,
}: {
  unit: ClinicUnit;
  roomLabel: string;
  onRename: (name: string) => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const [name, setName] = useState(unit.name);
  const [busy, setBusy] = useState(false);
  useEffect(() => setName(unit.name), [unit.name]);

  return (
    <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
      <div className="min-w-[220px] flex-1 space-y-2">
        <Label htmlFor={`unit-name-${unit.id}`}>Nome</Label>
        <Input
          id={`unit-name-${unit.id}`}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onBlur={() => {
            if (name.trim() && name.trim() !== unit.name) {
              setBusy(true);
              void onRename(name).finally(() => setBusy(false));
            }
          }}
          disabled={busy}
        />
        <p className="text-xs text-muted-foreground">{roomLabel}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void onRemove().finally(() => setBusy(false));
        }}
      >
        Remover
      </Button>
    </div>
  );
}
