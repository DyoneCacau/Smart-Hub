import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isSupabaseConfigured } from '@/integrations/supabase/client';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import { createLocalId, readLocal, writeLocal } from '@/lib/localStore';
import { useClinic } from './useClinic';

export const UNIT_COLORS = ['#0F766E', '#2563EB', '#D97706', '#7C3AED', '#DB2777', '#0891B2'];

export function unitColor(saved: string | null | undefined, sortOrder: number): string {
  return saved && /^#[0-9A-Fa-f]{6}$/.test(saved) ? saved : UNIT_COLORS[Math.abs(sortOrder) % UNIT_COLORS.length];
}

export interface ClinicUnit {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
}

export interface ClinicRoom {
  id: string;
  unitId: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
}

interface Spaces {
  units: ClinicUnit[];
  rooms: ClinicRoom[];
}

const SPACES_KEY = 'scheduling:spaces';
const EMPTY: Spaces = { units: [], rooms: [] };

function readLocalSpaces(): Spaces {
  return readLocal<Spaces>(SPACES_KEY) ?? EMPTY;
}

function errorText(error: unknown): string | null {
  if (!error) return null;
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'object' && 'message' in error && error.message) return String(error.message);
  return 'Não foi possível carregar as salas.';
}

function isMissingRelation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String(error.code) : '';
  const message = 'message' in error ? String(error.message) : '';
  return code === '42P01' || code === 'PGRST205' || /schema cache|does not exist|não existe/i.test(message);
}

function mapUnit(row: Record<string, unknown>): ClinicUnit {
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    color: unitColor(typeof row.color === 'string' ? row.color : null, Number(row.sort_order ?? 0)),
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function mapRoom(row: Record<string, unknown>): ClinicRoom {
  return {
    id: String(row.id),
    unitId: String(row.unit_id),
    name: String(row.name ?? ''),
    isActive: row.is_active !== false,
    sortOrder: Number(row.sort_order ?? 0),
  };
}

function roomsForCount(unitId: string, count: number, existing: ClinicRoom[]): ClinicRoom[] {
  const active = existing.filter((room) => room.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  const inactive = existing.filter((room) => !room.isActive).sort((a, b) => a.sortOrder - b.sortOrder);
  if (count > active.length) {
    const revived = inactive.slice(0, count - active.length).map((room) => ({ ...room, isActive: true }));
    const createN = count - active.length - revived.length;
    const created = Array.from({ length: createN }, (_, index) => {
      const sortOrder = existing.length + index;
      return {
        id: createLocalId(),
        unitId,
        name: `Sala ${sortOrder + 1}`,
        isActive: true,
        sortOrder,
      };
    });
    const revivedIds = new Set(revived.map((room) => room.id));
    const kept = existing.map((room) => (revivedIds.has(room.id) ? { ...room, isActive: true } : room));
    return [...kept, ...created];
  }
  const dropIds = new Set(active.slice(count).map((room) => room.id));
  return existing.map((room) => (dropIds.has(room.id) ? { ...room, isActive: false } : room));
}

export function useClinicSpaces() {
  const { clinicId } = useClinic();
  const queryClient = useQueryClient();
  const queryKey = ['clinic-spaces', clinicId, isSupabaseConfigured] as const;

  const query = useQuery({
    queryKey,
    enabled: !!clinicId,
    retry: false,
    queryFn: async (): Promise<Spaces> => {
      if (!isSupabaseConfigured) return readLocalSpaces();
      const unitsRes = await remoteDb.from('clinic_units').select('*').eq('clinic_id', clinicId).order('sort_order');
      if (unitsRes.error) throw unitsRes.error;
      const roomsRes = await remoteDb.from('clinic_rooms').select('*').eq('clinic_id', clinicId).order('sort_order');
      if (roomsRes.error) throw roomsRes.error;
      return {
        units: (unitsRes.data ?? []).map((row) => mapUnit(row as Record<string, unknown>)),
        rooms: (roomsRes.data ?? []).map((row) => mapRoom(row as Record<string, unknown>)),
      };
    },
  });

  const current = (): Spaces => queryClient.getQueryData<Spaces>(queryKey) ?? query.data ?? EMPTY;

  const refresh = () => queryClient.invalidateQueries({ queryKey });

  const applyLocal = (unitId: string, count: number) => {
    const spaces = current();
    const others = spaces.rooms.filter((room) => room.unitId !== unitId);
    const next = roomsForCount(unitId, count, spaces.rooms.filter((room) => room.unitId === unitId));
    writeLocal(SPACES_KEY, { units: spaces.units, rooms: [...others, ...next] });
  };

  const applyRemote = async (unitId: string, count: number) => {
    const existing = current().rooms.filter((room) => room.unitId === unitId);
    const next = roomsForCount(unitId, count, existing);
    const byId = new Map(existing.map((room) => [room.id, room]));
    const created = next.filter((room) => !byId.has(room.id));
    const changed = next.filter((room) => {
      const prev = byId.get(room.id);
      return prev && prev.isActive !== room.isActive;
    });
    if (created.length > 0) {
      const { error } = await remoteDb.from('clinic_rooms').insert(
        created.map((room) => ({
          id: room.id,
          clinic_id: clinicId,
          unit_id: unitId,
          name: room.name,
          is_active: true,
          sort_order: room.sortOrder,
        })),
      );
      if (error) throw error;
    }
    for (const room of changed) {
      const { error } = await remoteDb.from('clinic_rooms').update({ is_active: room.isActive }).eq('id', room.id);
      if (error) throw error;
    }
  };

  const createUnit = async (name: string, roomCount: number) => {
    const spaces = current();
    const unitName = name.trim() || `Unidade ${spaces.units.length + 1}`;
    const count = Math.max(0, Math.min(30, Math.round(roomCount) || 0));
    if (!isSupabaseConfigured) {
      const unit: ClinicUnit = {
        id: createLocalId(),
        name: unitName,
        color: unitColor(null, spaces.units.length),
        sortOrder: spaces.units.length,
      };
      const rooms = roomsForCount(unit.id, count, []);
      writeLocal(SPACES_KEY, { units: [...spaces.units, unit], rooms: [...spaces.rooms, ...rooms] });
      await refresh();
      return;
    }
    const color = unitColor(null, spaces.units.length);
    const { data, error } = await remoteDb
      .from('clinic_units')
      .insert({ clinic_id: clinicId, name: unitName, sort_order: spaces.units.length, color })
      .select('id')
      .single();
    if (error) throw error;
    queryClient.setQueryData<Spaces>(queryKey, {
      units: [...spaces.units, { id: data.id as string, name: unitName, color, sortOrder: spaces.units.length }],
      rooms: spaces.rooms,
    });
    await applyRemote(data.id as string, count);
    await refresh();
  };

  const setRoomCount = async (unitId: string, roomCount: number) => {
    const count = Math.max(0, Math.min(30, Math.round(roomCount) || 0));
    if (!isSupabaseConfigured) {
      applyLocal(unitId, count);
      await refresh();
      return;
    }
    await applyRemote(unitId, count);
    await refresh();
  };

  const renameUnit = async (unitId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!isSupabaseConfigured) {
      const spaces = current();
      writeLocal(SPACES_KEY, {
        ...spaces,
        units: spaces.units.map((unit) => (unit.id === unitId ? { ...unit, name: trimmed } : unit)),
      });
      await refresh();
      return;
    }
    const { error } = await remoteDb.from('clinic_units').update({ name: trimmed }).eq('id', unitId);
    if (error) throw error;
    await refresh();
  };

  const setUnitColor = async (unitId: string, color: string) => {
    if (!UNIT_COLORS.includes(color)) return;
    if (!isSupabaseConfigured) {
      const spaces = current();
      writeLocal(SPACES_KEY, {
        ...spaces,
        units: spaces.units.map((unit) => (unit.id === unitId ? { ...unit, color } : unit)),
      });
      await refresh();
      return;
    }
    const { error } = await remoteDb.from('clinic_units').update({ color }).eq('id', unitId);
    if (error) throw error;
    await refresh();
  };

  const renameRoom = async (roomId: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!isSupabaseConfigured) {
      const spaces = current();
      writeLocal(SPACES_KEY, {
        ...spaces,
        rooms: spaces.rooms.map((room) => (room.id === roomId ? { ...room, name: trimmed } : room)),
      });
      await refresh();
      return;
    }
    const { error } = await remoteDb.from('clinic_rooms').update({ name: trimmed }).eq('id', roomId);
    if (error) throw error;
    await refresh();
  };

  const removeUnit = async (unitId: string) => {
    if (!isSupabaseConfigured) {
      const spaces = current();
      writeLocal(SPACES_KEY, {
        units: spaces.units.filter((unit) => unit.id !== unitId),
        rooms: spaces.rooms.filter((room) => room.unitId !== unitId),
      });
      await refresh();
      return;
    }
    const { error } = await remoteDb.from('clinic_units').delete().eq('id', unitId);
    if (error) throw error;
    await refresh();
  };

  return {
    units: query.data?.units ?? [],
    rooms: query.data?.rooms ?? [],
    isLoading: query.isLoading,
    missingSchema: isMissingRelation(query.error),
    errorMessage: errorText(query.error),
    createUnit,
    setRoomCount,
    renameUnit,
    setUnitColor,
    renameRoom,
    removeUnit,
  };
}
