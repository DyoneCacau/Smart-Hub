export interface Professional {
  id: string;
  name: string;
  specialty: string;
  /** Sigla do conselho (CRM, CRO, CRBM...); null para quem não tem registro, como recepção ou coleta. */
  council: string | null;
  registration: string | null;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  hire_date: string | null;
  birth_date: string | null;
  cpf: string | null;
  /** Matrícula interna, diferente do registro do conselho. */
  employee_code: string | null;
  unit_id: string | null;
  /** Funcionário da casa ou profissional externo que só aluga a sala. */
  staff_role: 'employee' | 'external';
}

export type ProfessionalInput = Omit<Professional, 'id'>;

export type PatientStatus = 'active' | 'inactive';

/** Situação da taxa, guardada para uso futuro (cobrança ainda não automatizada). */
export type CondoFeeStatus = 'unknown' | 'paid' | 'open' | 'exempt';

export type CondoOccupancy = 'owner' | 'tenant';

export interface Patient {
  id: string;
  name: string;
  cpf: string | null;
  phone: string;
  /** Segundo telefone do morador. */
  phone2?: string | null;
  email: string | null;
  /** yyyy-MM-dd */
  birth_date: string | null;
  address: string | null;
  /** Bloco ou torre. */
  block?: string | null;
  apartment?: string | null;
  floor?: string | null;
  occupancy?: CondoOccupancy | null;
  companionRelation?: string | null;
  companionName?: string | null;
  companionPhone?: string | null;
  condoFeeStatus?: CondoFeeStatus | null;
  /** yyyy-MM-dd */
  condoFeeDue?: string | null;
  condoFeeAmount?: number | null;
  /** Convênio ou "Particular". */
  insurance?: string | null;
  clinical_notes: string | null;
  allergies: string[];
  status: PatientStatus;
  /** yyyy-MM-dd */
  created_at: string;
}

export type PatientInput = Omit<Patient, 'id' | 'created_at'>;

export type ProcedureBillingUnit = 'appointment' | 'session' | 'unit' | 'ml' | 'arch';

export const BILLING_UNIT_LABELS: Record<ProcedureBillingUnit, string> = {
  appointment: 'Atendimento',
  session: 'Sessão',
  unit: 'Unidade',
  ml: 'ml',
  arch: 'Arcada',
};

export interface Procedure {
  id: string;
  name: string;
  category: string;
  description: string | null;
  default_price: number;
  duration_minutes: number;
  billing_unit: ProcedureBillingUnit;
  default_commission: number | null;
  /** Orientação enviada ao paciente antes do atendimento (jejum, bexiga cheia...). */
  preparation?: string | null;
  is_active: boolean;
}

export type ProcedureInput = Omit<Procedure, 'id'>;

export type AppointmentStatus = 'pending' | 'confirmed' | 'return' | 'completed' | 'cancelled' | 'no_show';
export type PaymentStatus = 'pending' | 'paid' | 'partial' | 'refunded' | 'fiado' | 'monthly';

export interface Appointment {
  id: string;
  /** yyyy-MM-dd */
  date: string;
  /** HH:mm */
  startTime: string;
  /** HH:mm */
  endTime: string;
  patientName: string;
  patientPhone?: string;
  patientId?: string | null;
  professionalId: string;
  /** Sala alugada. Ausente enquanto a coluna ainda não existe no banco. */
  roomId?: string | null;
  procedure: string;
  procedureId?: string | null;
  procedurePrice?: number | null;
  status: AppointmentStatus;
  paymentStatus: PaymentStatus;
  notes?: string;
}

export type AppointmentInput = Omit<Appointment, 'id'>;

/** Agendamento com o profissional resolvido, pronto para exibição. */
export interface AgendaEntry extends Appointment {
  professionalName: string;
  roomName?: string;
  unitId?: string;
  unitName?: string;
  unitColor?: string;
}

export type AgendaView = 'day' | 'week' | 'month';
