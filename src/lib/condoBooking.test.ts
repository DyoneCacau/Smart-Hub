import { addDays, format } from 'date-fns';
import { describe, expect, it } from 'vitest';
import {
  CONDO_HORIZON_DAYS,
  DEFAULT_CONDO_SHIFTS,
  condoDateBounds,
  condoSpaceLabel,
  decodeCondoNotes,
  decodeCondoSpace,
  encodeCondoNotes,
  encodeCondoSpace,
  isCondoDateOpen,
  isShiftStillOpen,
  presentPatient,
  resolveCondoShifts,
  shiftTaken,
  shiftsOverlap,
} from './condoBooking';
import type { Patient } from '@/types/scheduling';

describe('reserva do deck', () => {
  const monday = new Date(2026, 11, 7, 10, 0, 0);

  it('abre de hoje até 30 dias, de segunda a sábado', () => {
    const { min, max } = condoDateBounds(monday);
    expect(format(max, 'yyyy-MM-dd')).toBe(format(addDays(min, CONDO_HORIZON_DAYS), 'yyyy-MM-dd'));
    expect(isCondoDateOpen(monday, monday)).toBe(true);
    expect(isCondoDateOpen(addDays(monday, 6), monday)).toBe(false);
    expect(isCondoDateOpen(addDays(monday, 31), monday)).toBe(false);
    expect(isCondoDateOpen(addDays(monday, -1), monday)).toBe(false);
  });

  it('bloqueia o turno que já terminou hoje e o turno ocupado', () => {
    const afternoon = new Date(2026, 11, 7, 15, 0, 0);
    expect(isShiftStillOpen(DEFAULT_CONDO_SHIFTS[0], afternoon, afternoon)).toBe(false);
    expect(isShiftStillOpen(DEFAULT_CONDO_SHIFTS[1], afternoon, afternoon)).toBe(true);
    const taken = shiftTaken(
      [{ id: '1', date: '2026-12-07', startTime: '08:00', endTime: '14:00', status: 'confirmed' }],
      '2026-12-07',
      '08:00',
      '14:00',
    );
    expect(taken).toBe(true);
    expect(
      shiftTaken(
        [{ id: '1', date: '2026-12-07', startTime: '08:00', endTime: '14:00', status: 'cancelled' }],
        '2026-12-07',
        '08:00',
        '14:00',
      ),
    ).toBe(false);
  });

  it('guarda bloco, telefones e taxa e devolve no cadastro', () => {
    const notes = encodeCondoNotes({
      phone2: '(11) 98888-7777',
      block: 'B',
      apartment: '42',
      floor: '4',
      occupancy: 'owner',
      companionRelation: 'Esposa',
      companionName: 'Marina Souza',
      companionPhone: '(11) 97777-6666',
      condoFeeStatus: 'paid',
      condoFeeDue: '2026-12-10',
      condoFeeAmount: 450,
      notes: 'Leva a churrasqueira limpa.',
    });
    const patient = presentPatient({
      id: '1',
      name: 'Ana Souza',
      cpf: null,
      phone: '(11) 99999-0000',
      email: null,
      birth_date: null,
      address: null,
      clinical_notes: notes,
      allergies: [],
      status: 'active',
      created_at: '2026-12-09',
    } satisfies Patient);
    expect(patient.block).toBe('B');
    expect(patient.apartment).toBe('42');
    expect(patient.occupancy).toBe('owner');
    expect(patient.companionRelation).toBe('Esposa');
    expect(patient.companionName).toBe('Marina Souza');
    expect(patient.condoFeeStatus).toBe('paid');
    expect(patient.clinical_notes).toBe('Leva a churrasqueira limpa.');
    expect(decodeCondoNotes(patient.clinical_notes)).toBeNull();
  });

  it('guarda se o espaço usa deck, churrasqueira ou piscina', () => {
    const stored = encodeCondoSpace({ deck: true, grill: false, pool: true }, 'Levar o controle do portão.');
    const decoded = decodeCondoSpace(stored);
    expect(decoded.use).toEqual({ deck: true, grill: false, pool: true });
    expect(decoded.notes).toBe('Levar o controle do portão.');
    expect(condoSpaceLabel(decoded.use)).toBe('Deck, Piscina');
    expect(decodeCondoSpace('Observação antiga').use).toBeNull();
  });

  it('usa os turnos configurados do cliente e recusa sobreposição', () => {
    const custom = resolveCondoShifts({
      days: [0, 6],
      start: '09:00',
      end: '21:00',
      breakStart: null,
      breakEnd: null,
      shifts: [{ id: 'manha', label: 'Manhã', start: '09:00', end: '13:00' }],
    });
    expect(custom).toEqual([{ id: 'manha', label: 'Manhã', start: '09:00', end: '13:00' }]);
    expect(isCondoDateOpen(addDays(monday, 6), monday, [0, 6])).toBe(true);
    expect(shiftsOverlap(custom)).toBe(false);
    expect(
      shiftsOverlap([
        { start: '08:00', end: '14:00' },
        { start: '13:00', end: '18:00' },
      ]),
    ).toBe(true);
  });
});
