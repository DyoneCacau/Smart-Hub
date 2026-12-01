import { minutesToTime, timeToMinutes } from '@/lib/clinicSettings';

/** Blocos de aluguel da sala. O dia inteiro usa o horário comercial da unidade. */
export const RENTAL_PRESETS = [
  { id: '1', label: '1 hora', minutes: 60 },
  { id: '2', label: '2 horas', minutes: 120 },
  { id: '4', label: '4 horas', minutes: 240 },
  { id: '5', label: '5 horas', minutes: 300 },
  { id: '8', label: '8 horas', minutes: 480 },
] as const;

export const FULL_DAY_RENTAL_ID = 'day';

/** O preço cadastrado vale para a duração do serviço. Um bloco maior cobra na mesma proporção. */
export function rentalPrice(price: number, baseMinutes: number, start: string, end: string): number {
  const minutes = Math.max(0, timeToMinutes(end) - timeToMinutes(start));
  const base = baseMinutes > 0 ? baseMinutes : 60;
  return Math.round((price * minutes * 100) / base) / 100;
}

/** Horas cheias dentro do horário comercial. 08:00–18:00 vira 08:00, 09:00, …, 17:00. */
export function commercialHourStarts(open: string, close: string): string[] {
  const start = timeToMinutes(open);
  const end = timeToMinutes(close);
  const hours: string[] = [];
  for (let minute = start; minute + 60 <= end; minute += 60) {
    hours.push(minutesToTime(minute));
  }
  return hours;
}

/** Horas cobertas por um agendamento já salvo, de hora em hora. */
export function hoursCoveredByRange(start: string, end: string): string[] {
  const hours: string[] = [];
  for (let minute = timeToMinutes(start); minute + 60 <= timeToMinutes(end); minute += 60) {
    hours.push(minutesToTime(minute));
  }
  return hours;
}

/** Junta horários seguidos. 15:00, 16:00 e 17:00 viram um bloco até 18:00. */
export function groupConsecutiveHours(hours: string[]): Array<{ start: string; end: string }> {
  const sorted = [...new Set(hours)].sort((a, b) => timeToMinutes(a) - timeToMinutes(b));
  if (sorted.length === 0) return [];
  const ranges: Array<{ start: string; end: string }> = [];
  let start = sorted[0];
  let previous = sorted[0];
  for (let index = 1; index < sorted.length; index += 1) {
    const current = sorted[index];
    if (timeToMinutes(current) === timeToMinutes(previous) + 60) {
      previous = current;
      continue;
    }
    ranges.push({ start, end: minutesToTime(timeToMinutes(previous) + 60) });
    start = current;
    previous = current;
  }
  ranges.push({ start, end: minutesToTime(timeToMinutes(previous) + 60) });
  return ranges;
}

function addIsoDay(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return next.toISOString().slice(0, 10);
}

function weekday(ymd: string): number {
  const [year, month, day] = ymd.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/** Horários de 1 hora, nos dias de atendimento, para a reserva pública da sala. */
export function buildRoomHourSlots(
  from: string,
  to: string,
  hours: { start: string; end: string; days: number[] } | null | undefined
): Array<{ date: string; start_time: string; end_time: string }> {
  if (!hours?.start || !hours.end || !hours.days?.length || !from || !to || to < from) return [];
  const starts = commercialHourStarts(hours.start, hours.end);
  const slots: Array<{ date: string; start_time: string; end_time: string }> = [];
  let cursor = from;
  while (cursor <= to && slots.length < 400) {
    if (hours.days.includes(weekday(cursor))) {
      for (const start of starts) {
        slots.push({
          date: cursor,
          start_time: start,
          end_time: minutesToTime(timeToMinutes(start) + 60),
        });
      }
    }
    cursor = addIsoDay(cursor);
  }
  return slots;
}

export type BookingChargeMode = 'hour' | 'room' | 'fixed';

export function parseChargeAmount(value: string): number {
  const raw = value.trim();
  if (!raw) return 0;
  const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount < 0) return 0;
  return Math.round(amount * 100) / 100;
}

/** Por hora multiplica o valor da hora. Por sala usa o valor da hora daquela sala. Fixo cobra uma vez. */
export function bookingChargeAmount(input: {
  mode: BookingChargeMode | null | undefined;
  hourPrice?: number | null;
  roomHourPrice?: number | null;
  fixedPrice?: number | null;
  minutes: number;
}): number {
  const mode = input.mode || 'hour';
  if (mode === 'fixed') return Math.round((input.fixedPrice || 0) * 100) / 100;
  const rate = mode === 'room' ? input.roomHourPrice || 0 : input.hourPrice || 0;
  const hours = Math.max(0, input.minutes) / 60;
  return Math.round(rate * hours * 100) / 100;
}

export function formatMoney(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
