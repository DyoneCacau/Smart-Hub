import { addDays, format, startOfDay } from 'date-fns';
import { WEEKDAY_SHORT_LABELS, type BusinessHours, type CondoShiftConfig } from '@/lib/clinicSettings';
import type { Appointment, CondoFeeStatus, CondoOccupancy, Patient, PatientInput } from '@/types/scheduling';

/** Janela máxima: hoje e os 30 dias seguintes. */
export const CONDO_HORIZON_DAYS = 30;

export const CONDO_SPACE_NAME = 'Deck (churrasqueira e piscina)';

/** Profissional interno só para satisfazer o agendamento. Não aparece no menu. */
export const CONDO_SPACE_HOLDER_NAME = 'Deck do condomínio';

/** Sugestão ao escolher o ambiente. O cliente pode mudar dias, nomes e horários. */
export const DEFAULT_CONDO_SHIFTS: CondoShiftConfig[] = [
  { id: 'A', label: 'Turno A', start: '08:00', end: '14:00' },
  { id: 'B', label: 'Turno B', start: '16:00', end: '22:00' },
];

export const DEFAULT_CONDO_DAYS = [1, 2, 3, 4, 5, 6];

export type CondoShift = CondoShiftConfig;

export const CONDO_FEE_LABELS: Record<CondoFeeStatus, string> = {
  unknown: 'Não informado',
  paid: 'Pago',
  open: 'Em aberto',
  exempt: 'Isento',
};

export const CONDO_OCCUPANCY_LABELS: Record<CondoOccupancy, string> = {
  owner: 'Proprietário',
  tenant: 'Inquilino',
};

export const CONDO_COMPANION_RELATIONS = ['Esposa', 'Esposo', 'Filho', 'Filha', 'Pai', 'Mãe', 'Outro'] as const;

/** Texto que o morador precisa marcar antes de concluir a reserva do espaço. */
export const CONDO_SPACE_RULES_TEXT =
  'Estou ciente de que devo usar o espaço com cuidado e deixá-lo limpo, organizado e nas mesmas condições em que o encontrei, inclusive deck, churrasqueira e piscina, para que o próximo morador possa utilizá-lo. O descumprimento pode resultar em advertência e multa, conforme o regimento interno do condomínio.';

const NOTE_PREFIX = 'CONDO1\n';

export interface CondoProfile {
  phone2: string | null;
  block: string | null;
  apartment: string | null;
  floor: string | null;
  occupancy: CondoOccupancy | null;
  companionRelation: string | null;
  companionName: string | null;
  companionPhone: string | null;
  condoFeeStatus: CondoFeeStatus;
  condoFeeDue: string | null;
  condoFeeAmount: number | null;
  notes: string | null;
}

export function isCondoSegment(segmentId: string | null | undefined): boolean {
  return segmentId === 'condominio';
}

/** O que a reserva do espaço inclui. Fica gravado na descrição, sem coluna nova. */
export interface CondoSpaceUse {
  deck: boolean;
  grill: boolean;
  pool: boolean;
}

export const DEFAULT_CONDO_SPACE: CondoSpaceUse = { deck: true, grill: false, pool: false };

const AREA_PREFIX = 'AREA1\n';

export const CONDO_AREA_FIELDS: Array<{ key: keyof CondoSpaceUse; label: string }> = [
  { key: 'deck', label: 'Deck' },
  { key: 'grill', label: 'Churrasqueira' },
  { key: 'pool', label: 'Piscina' },
];

export function encodeCondoSpace(use: CondoSpaceUse, notes: string | null): string {
  const body = JSON.stringify({
    deck: use.deck === true,
    grill: use.grill === true,
    pool: use.pool === true,
  });
  const text = notes?.trim() || '';
  return text ? `${AREA_PREFIX}${body}\n${text}` : `${AREA_PREFIX}${body}`;
}

export function decodeCondoSpace(description: string | null | undefined): {
  use: CondoSpaceUse | null;
  notes: string | null;
} {
  if (!description?.startsWith(AREA_PREFIX)) {
    return { use: null, notes: description?.trim() || null };
  }
  const rest = description.slice(AREA_PREFIX.length);
  const breakAt = rest.indexOf('\n');
  const jsonText = breakAt === -1 ? rest : rest.slice(0, breakAt);
  const notes = breakAt === -1 ? '' : rest.slice(breakAt + 1);
  try {
    const raw = JSON.parse(jsonText) as Partial<CondoSpaceUse>;
    return {
      use: {
        deck: raw.deck === true,
        grill: raw.grill === true,
        pool: raw.pool === true,
      },
      notes: notes.trim() || null,
    };
  } catch {
    return { use: null, notes: description };
  }
}

export function condoSpaceLabel(use: CondoSpaceUse | null): string {
  if (!use) return '—';
  const parts = CONDO_AREA_FIELDS.filter((field) => use[field.key]).map((field) => field.label);
  return parts.length > 0 ? parts.join(', ') : '—';
}

export function condoDateBounds(today = new Date()): { min: Date; max: Date } {
  const min = startOfDay(today);
  return { min, max: addDays(min, CONDO_HORIZON_DAYS) };
}

function clock(value: string | null | undefined): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value?.trim() || '');
  if (!match) return '';
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}

/** Turnos salvos do cliente. Sem configuração, usa o padrão A e B. */
export function resolveCondoShifts(hours: BusinessHours | null | undefined): CondoShift[] {
  const source = hours?.shifts?.length ? hours.shifts : DEFAULT_CONDO_SHIFTS;
  const shifts: CondoShift[] = [];
  source.forEach((shift, index) => {
    const start = clock(shift.start);
    const end = clock(shift.end);
    if (!start || !end || end <= start) return;
    const id = shift.id?.trim() || String.fromCharCode(65 + index);
    shifts.push({
      id,
      label: shift.label?.trim() || `Turno ${id}`,
      start,
      end,
    });
  });
  return shifts.length > 0 ? shifts : DEFAULT_CONDO_SHIFTS.map((shift) => ({ ...shift }));
}

export function resolveCondoDays(hours: BusinessHours | null | undefined): number[] {
  const days = (hours?.days ?? DEFAULT_CONDO_DAYS).filter((day) => day >= 0 && day <= 6);
  return days.length > 0 ? [...new Set(days)].sort((a, b) => a - b) : [...DEFAULT_CONDO_DAYS];
}

export function isCondoDateOpen(
  date: Date,
  today = new Date(),
  days: number[] = DEFAULT_CONDO_DAYS,
): boolean {
  const { min, max } = condoDateBounds(today);
  const day = startOfDay(date);
  return days.includes(day.getDay()) && day >= min && day <= max;
}

export function shiftById(id: string | null | undefined, shifts: CondoShift[] = DEFAULT_CONDO_SHIFTS) {
  return shifts.find((shift) => shift.id === id) ?? null;
}

export function shiftFromTimes(start: string, end: string, shifts: CondoShift[] = DEFAULT_CONDO_SHIFTS) {
  const startKey = clock(start);
  const endKey = clock(end);
  return shifts.find((shift) => shift.start === startKey && shift.end === endKey) ?? null;
}

export function shiftHint(shift: Pick<CondoShift, 'start' | 'end'>): string {
  return `${shift.start} às ${shift.end}`;
}

export function shiftLabel(start: string, end: string, shifts: CondoShift[] = DEFAULT_CONDO_SHIFTS): string {
  const shift = shiftFromTimes(start, end, shifts);
  if (!shift) return `${clock(start)}–${clock(end)}`;
  return `${shift.label} · ${shiftHint(shift)}`;
}

export function describeCondoRules(hours: BusinessHours | null | undefined): string {
  const shifts = resolveCondoShifts(hours);
  const days = resolveCondoDays(hours)
    .map((day) => WEEKDAY_SHORT_LABELS[day])
    .join(', ');
  const turnos = shifts.map((shift) => `${shift.label} das ${shiftHint(shift)}`).join('; ');
  return `${turnos}. Dias: ${days}. Reserva de hoje até ${CONDO_HORIZON_DAYS} dias à frente.`;
}

/** Turno que já terminou no dia de hoje não entra mais na reserva. */
export function isShiftStillOpen(shift: Pick<CondoShift, 'end'>, date: Date, now = new Date()): boolean {
  if (format(date, 'yyyy-MM-dd') !== format(now, 'yyyy-MM-dd')) return true;
  const [hour, minute] = shift.end.split(':').map(Number);
  const end = new Date(now);
  end.setHours(hour, minute, 0, 0);
  return now < end;
}

export function shiftsOverlap(shifts: Pick<CondoShift, 'start' | 'end'>[]): boolean {
  const ordered = [...shifts].sort((a, b) => a.start.localeCompare(b.start));
  return ordered.some((shift, index) => index > 0 && shift.start < ordered[index - 1].end);
}

export function shiftTaken(
  appointments: Pick<Appointment, 'id' | 'date' | 'startTime' | 'endTime' | 'status'>[],
  date: string,
  start: string,
  end: string,
  ignoreId?: string,
): boolean {
  return appointments.some(
    (apt) =>
      apt.id !== ignoreId &&
      apt.date === date &&
      apt.status !== 'cancelled' &&
      apt.status !== 'no_show' &&
      start < apt.endTime &&
      end > apt.startTime,
  );
}

export function residentUnitLabel(person: {
  block?: string | null;
  apartment?: string | null;
  floor?: string | null;
}): string {
  const parts = [
    person.block?.trim() ? `Bloco ${person.block.trim()}` : null,
    person.apartment?.trim() ? `Apto ${person.apartment.trim()}` : null,
    person.floor?.trim() ? `${person.floor.trim()}º andar` : null,
  ].filter(Boolean);
  return parts.join(' · ');
}

function blankProfile(notes: string | null): CondoProfile {
  return {
    phone2: null,
    block: null,
    apartment: null,
    floor: null,
    occupancy: null,
    companionRelation: null,
    companionName: null,
    companionPhone: null,
    condoFeeStatus: 'unknown',
    condoFeeDue: null,
    condoFeeAmount: null,
    notes,
  };
}

export function encodeCondoNotes(profile: CondoProfile): string {
  const payload = {
    phone2: profile.phone2,
    block: profile.block,
    apartment: profile.apartment,
    floor: profile.floor,
    occupancy: profile.occupancy,
    companionRelation: profile.companionRelation,
    companionName: profile.companionName,
    companionPhone: profile.companionPhone,
    condoFeeStatus: profile.condoFeeStatus,
    condoFeeDue: profile.condoFeeDue,
    condoFeeAmount: profile.condoFeeAmount,
  };
  const notes = profile.notes?.trim() || '';
  return `${NOTE_PREFIX}${JSON.stringify(payload)}${notes ? `\n---\n${notes}` : ''}`;
}

export function decodeCondoNotes(value: string | null | undefined): CondoProfile | null {
  if (!value?.startsWith(NOTE_PREFIX)) return null;
  const body = value.slice(NOTE_PREFIX.length);
  const splitAt = body.indexOf('\n---\n');
  const jsonText = splitAt === -1 ? body : body.slice(0, splitAt);
  const notes = splitAt === -1 ? null : body.slice(splitAt + 5);
  try {
    const raw = JSON.parse(jsonText) as Partial<CondoProfile>;
    const status = raw.condoFeeStatus;
    const occupancy = raw.occupancy === 'owner' || raw.occupancy === 'tenant' ? raw.occupancy : null;
    const feeStatus: CondoFeeStatus =
      status === 'paid' || status === 'open' || status === 'exempt' || status === 'unknown' ? status : 'unknown';
    const amount = raw.condoFeeAmount;
    return {
      phone2: raw.phone2?.trim() || null,
      block: raw.block?.trim() || null,
      apartment: raw.apartment?.trim() || null,
      floor: raw.floor?.trim() || null,
      occupancy,
      companionRelation: raw.companionRelation?.trim() || null,
      companionName: raw.companionName?.trim() || null,
      companionPhone: raw.companionPhone?.trim() || null,
      condoFeeStatus: feeStatus,
      condoFeeDue: raw.condoFeeDue || null,
      condoFeeAmount: typeof amount === 'number' && Number.isFinite(amount) ? amount : null,
      notes: notes?.trim() || null,
    };
  } catch {
    return null;
  }
}

function carriesCondoFields(input: Partial<PatientInput>): boolean {
  return (
    input.phone2 !== undefined ||
    input.block !== undefined ||
    input.apartment !== undefined ||
    input.floor !== undefined ||
    input.occupancy !== undefined ||
    input.companionName !== undefined ||
    input.condoFeeStatus !== undefined
  );
}

/** Grava bloco, telefones e taxa dentro das observações, sem coluna nova no banco. */
export function packPatient(input: PatientInput): PatientInput {
  if (!carriesCondoFields(input)) return input;
  const profile: CondoProfile = {
    phone2: input.phone2?.trim() || null,
    block: input.block?.trim() || null,
    apartment: input.apartment?.trim() || null,
    floor: input.floor?.trim() || null,
    occupancy: input.occupancy === 'owner' || input.occupancy === 'tenant' ? input.occupancy : null,
    companionRelation: input.companionRelation?.trim() || null,
    companionName: input.companionName?.trim() || null,
    companionPhone: input.companionPhone?.trim() || null,
    condoFeeStatus: input.condoFeeStatus || 'unknown',
    condoFeeDue: input.condoFeeDue || null,
    condoFeeAmount: input.condoFeeAmount ?? null,
    notes: input.clinical_notes?.trim() || null,
  };
  return { ...input, clinical_notes: encodeCondoNotes(profile) };
}

export function presentPatient(patient: Patient): Patient {
  const decoded = decodeCondoNotes(patient.clinical_notes);
  if (!decoded) return patient;
  return {
    ...patient,
    phone2: decoded.phone2,
    block: decoded.block,
    apartment: decoded.apartment,
    floor: decoded.floor,
    occupancy: decoded.occupancy,
    companionRelation: decoded.companionRelation,
    companionName: decoded.companionName,
    companionPhone: decoded.companionPhone,
    condoFeeStatus: decoded.condoFeeStatus,
    condoFeeDue: decoded.condoFeeDue,
    condoFeeAmount: decoded.condoFeeAmount,
    clinical_notes: decoded.notes,
  };
}
