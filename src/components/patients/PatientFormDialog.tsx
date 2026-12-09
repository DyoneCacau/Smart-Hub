import { useEffect, useMemo, useState } from 'react';
import { Plus, UserRound, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateInput } from '@/components/ui/date-input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { CONDO_COMPANION_RELATIONS, CONDO_FEE_LABELS, CONDO_OCCUPANCY_LABELS, isCondoSegment } from '@/lib/condoBooking';
import { formatCPF, formatPhone, isValidCPF } from '@/lib/patientFormat';
import type { CondoFeeStatus, CondoOccupancy, Patient, PatientInput, PatientStatus } from '@/types/scheduling';

const EMPTY_FORM: PatientInput = {
  name: '',
  cpf: null,
  phone: '',
  phone2: null,
  email: null,
  birth_date: null,
  address: null,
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
  insurance: null,
  clinical_notes: null,
  allergies: [],
  status: 'active',
};

interface PatientFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patient?: Patient | null;
  existingPatients: Patient[];
  onSave: (data: PatientInput, id?: string) => void;
}

export function PatientFormDialog({ open, onOpenChange, patient, existingPatients, onSave }: PatientFormDialogProps) {
  const { segment } = useClinicSettings();
  const isGym = segment.id === 'academia';
  const isCondo = isCondoSegment(segment.id);
  const person = (segment.client?.singular ?? 'Paciente').toLowerCase();
  const [form, setForm] = useState<PatientInput>(EMPTY_FORM);
  const [extraPerson, setExtraPerson] = useState(false);
  const [newAllergy, setNewAllergy] = useState('');

  const insuranceOptions = useMemo(
    () =>
      Array.from(new Set(existingPatients.map((p) => p.insurance?.trim()).filter((i): i is string => !!i))).sort(),
    [existingPatients],
  );

  useEffect(() => {
    if (!open) return;
    if (patient) {
      const { id: _id, created_at: _createdAt, ...rest } = patient;
      setForm(rest);
    } else {
      setForm(EMPTY_FORM);
    }
    setExtraPerson(Boolean(patient?.companionName?.trim()));
    setNewAllergy('');
  }, [open, patient]);

  const addAllergy = () => {
    const allergy = newAllergy.trim();
    if (allergy && !form.allergies.includes(allergy)) {
      setForm({ ...form, allergies: [...form.allergies, allergy] });
    }
    setNewAllergy('');
  };

  const removeAllergy = (allergy: string) => {
    setForm({ ...form, allergies: form.allergies.filter((a) => a !== allergy) });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cpf = form.cpf?.trim() || null;

    if (!form.name.trim()) {
      toast.error('Nome é obrigatório');
      return;
    }
    if (form.phone.replace(/\D/g, '').length < 10) {
      toast.error('Informe um telefone com DDD');
      return;
    }
    const phone2 = form.phone2?.trim() || '';
    if (phone2 && phone2.replace(/\D/g, '').length < 10) {
      toast.error('O segundo telefone precisa ter DDD');
      return;
    }
    if (isCondo && !form.block?.trim()) {
      toast.error('Informe o bloco');
      return;
    }
    if (isCondo && !form.apartment?.trim()) {
      toast.error('Informe o apartamento');
      return;
    }
    const companionPhone = form.companionPhone?.trim() || '';
    if (isCondo && extraPerson && !form.companionName?.trim()) {
      toast.error('Informe o nome da outra pessoa');
      return;
    }
    if (isCondo && extraPerson && companionPhone && companionPhone.replace(/\D/g, '').length < 10) {
      toast.error('O telefone da outra pessoa precisa ter DDD');
      return;
    }
    if (cpf && !isValidCPF(cpf)) {
      toast.error('CPF inválido. Verifique o número informado.');
      return;
    }
    if (cpf && existingPatients.some((p) => p.id !== patient?.id && p.cpf === cpf)) {
      toast.error(`Já existe um ${person} cadastrado com este CPF`);
      return;
    }

    const payload: PatientInput = {
      ...form,
      name: form.name.trim(),
      cpf,
      phone: form.phone.trim(),
      email: form.email?.trim() || null,
      birth_date: form.birth_date || null,
      address: form.address?.trim() || null,
      insurance: form.insurance?.trim() || null,
      clinical_notes: form.clinical_notes?.trim() || null,
    };
    if (isCondo) {
      payload.phone2 = phone2 || null;
      payload.block = form.block?.trim() || null;
      payload.apartment = form.apartment?.trim() || null;
      payload.floor = form.floor?.trim() || null;
      payload.occupancy = form.occupancy === 'owner' || form.occupancy === 'tenant' ? form.occupancy : null;
      payload.companionRelation = extraPerson ? form.companionRelation?.trim() || null : null;
      payload.companionName = extraPerson ? form.companionName?.trim() || null : null;
      payload.companionPhone = extraPerson ? companionPhone || null : null;
      payload.condoFeeStatus = form.condoFeeStatus || 'unknown';
      payload.condoFeeDue = form.condoFeeDue || null;
      payload.condoFeeAmount = form.condoFeeAmount ?? null;
    } else {
      delete payload.phone2;
      delete payload.block;
      delete payload.apartment;
      delete payload.floor;
      delete payload.occupancy;
      delete payload.companionRelation;
      delete payload.companionName;
      delete payload.companionPhone;
      delete payload.condoFeeStatus;
      delete payload.condoFeeDue;
      delete payload.condoFeeAmount;
    }

    onSave(payload, patient?.id);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserRound className="h-5 w-5 text-primary" />
            {patient ? `Editar ${person}` : `Novo ${person}`}
          </DialogTitle>
          <DialogDescription>
            {patient ? `Atualize os dados do ${person}` : `Cadastre um novo ${person} ${segment.establishmentOf}`}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="patient-name">Nome completo *</Label>
              <Input
                id="patient-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder={`Nome completo do ${person}`}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="patient-phone">{isCondo ? 'Telefone 1 / WhatsApp *' : 'Telefone / WhatsApp *'}</Label>
              <Input
                id="patient-phone"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: formatPhone(e.target.value) })}
                placeholder="(11) 99999-9999"
                inputMode="tel"
              />
            </div>

            {isCondo ? (
              <div className="space-y-2">
                <Label htmlFor="patient-phone-2">Telefone 2</Label>
                <Input
                  id="patient-phone-2"
                  value={form.phone2 ?? ''}
                  onChange={(e) => setForm({ ...form, phone2: formatPhone(e.target.value) })}
                  placeholder="(11) 98888-8888"
                  inputMode="tel"
                />
              </div>
            ) : null}

            <div className="space-y-2">
              <Label htmlFor="patient-cpf">{isCondo ? 'CPF (opcional)' : 'CPF'}</Label>
              <Input
                id="patient-cpf"
                value={form.cpf ?? ''}
                onChange={(e) => setForm({ ...form, cpf: formatCPF(e.target.value) })}
                placeholder="000.000.000-00"
                inputMode="numeric"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="patient-email">E-mail</Label>
              <Input
                id="patient-email"
                type="email"
                value={form.email ?? ''}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="email@exemplo.com"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="patient-birth-date">Data de nascimento</Label>
              <DateInput
                id="patient-birth-date"
                value={form.birth_date ?? ''}
                onChange={(v) => setForm({ ...form, birth_date: v })}
                showCalendar
              />
            </div>

            {isCondo ? (
              <>
                <div className="space-y-2">
                  <Label htmlFor="patient-block">Bloco *</Label>
                  <Input
                    id="patient-block"
                    value={form.block ?? ''}
                    onChange={(e) => setForm({ ...form, block: e.target.value })}
                    placeholder="Ex.: A, Torre 2"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="patient-apartment">Apartamento *</Label>
                  <Input
                    id="patient-apartment"
                    value={form.apartment ?? ''}
                    onChange={(e) => setForm({ ...form, apartment: e.target.value })}
                    placeholder="Ex.: 101"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="patient-floor">Andar</Label>
                  <Input
                    id="patient-floor"
                    value={form.floor ?? ''}
                    onChange={(e) => setForm({ ...form, floor: e.target.value })}
                    placeholder="Se precisar, ex.: 3"
                  />
                </div>
              </>
            ) : null}

            {isCondo ? (
              <div className="space-y-4 sm:col-span-2">
                <div className="space-y-2">
                  <Label>Você é</Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {(Object.keys(CONDO_OCCUPANCY_LABELS) as CondoOccupancy[]).map((value) => (
                      <Button
                        key={value}
                        type="button"
                        variant={form.occupancy === value ? 'default' : 'outline'}
                        onClick={() => setForm({ ...form, occupancy: value })}
                      >
                        {CONDO_OCCUPANCY_LABELS[value]}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="space-y-4 rounded-lg border p-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium">Outra pessoa no apartamento</p>
                      <p className="text-xs text-muted-foreground">Esposa, esposo, filho ou outro morador da mesma unidade.</p>
                    </div>
                    <Switch
                      checked={extraPerson}
                      onCheckedChange={setExtraPerson}
                      aria-label="Cadastrar outra pessoa"
                    />
                  </div>
                  {extraPerson ? (
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-2">
                        <Label>Parentesco</Label>
                        <Select
                          value={form.companionRelation || undefined}
                          onValueChange={(value) => setForm({ ...form, companionRelation: value })}
                        >
                          <SelectTrigger>
                            <SelectValue placeholder="Escolha" />
                          </SelectTrigger>
                          <SelectContent>
                            {CONDO_COMPANION_RELATIONS.map((relation) => (
                              <SelectItem key={relation} value={relation}>
                                {relation}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="patient-companion-name">Nome *</Label>
                        <Input
                          id="patient-companion-name"
                          value={form.companionName ?? ''}
                          onChange={(e) => setForm({ ...form, companionName: e.target.value })}
                          placeholder="Nome da outra pessoa"
                        />
                      </div>
                      <div className="space-y-2 sm:col-span-2">
                        <Label htmlFor="patient-companion-phone">Telefone</Label>
                        <Input
                          id="patient-companion-phone"
                          value={form.companionPhone ?? ''}
                          onChange={(e) => setForm({ ...form, companionPhone: formatPhone(e.target.value) })}
                          placeholder="(11) 97777-7777"
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="patient-address">Endereço</Label>
              <Input
                id="patient-address"
                value={form.address ?? ''}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Rua, número, bairro, cidade - UF"
              />
            </div>

            {isGym || isCondo ? null : (
            <div className="space-y-2">
              <Label htmlFor="patient-insurance">Convênio</Label>
              <Input
                id="patient-insurance"
                list="patient-insurances"
                value={form.insurance ?? ''}
                onChange={(e) => setForm({ ...form, insurance: e.target.value })}
                placeholder="Particular ou nome do convênio"
              />
              <datalist id="patient-insurances">
                {Array.from(new Set(['Particular', ...insuranceOptions])).map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </div>
            )}

            <div className="space-y-2">
              <Label>Status</Label>
              <Select value={form.status} onValueChange={(v) => setForm({ ...form, status: v as PatientStatus })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">Ativo</SelectItem>
                  <SelectItem value="inactive">Inativo</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {isGym || isCondo ? null : (
          <div className="space-y-2">
            <Label htmlFor="patient-allergy">Alergias</Label>
            <div className="flex gap-2">
              <Input
                id="patient-allergy"
                value={newAllergy}
                onChange={(e) => setNewAllergy(e.target.value)}
                placeholder="Digite uma alergia e pressione Enter"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addAllergy();
                  }
                }}
              />
              <Button type="button" variant="outline" onClick={addAllergy} aria-label="Adicionar alergia">
                <Plus className="h-4 w-4" />
              </Button>
            </div>
            {form.allergies.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {form.allergies.map((allergy) => (
                  <Badge key={allergy} variant="destructive" className="gap-1">
                    {allergy}
                    <button type="button" onClick={() => removeAllergy(allergy)} aria-label={`Remover ${allergy}`}>
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
          </div>
          )}

          {isCondo ? (
            <div className="space-y-4 rounded-lg border border-dashed p-4">
              <div>
                <p className="text-sm font-medium">Taxa de condomínio</p>
                <p className="text-xs text-muted-foreground">
                  Registro para uso futuro. A cobrança ainda não é feita por aqui.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label>Situação</Label>
                  <Select
                    value={form.condoFeeStatus || 'unknown'}
                    onValueChange={(value) => setForm({ ...form, condoFeeStatus: value as CondoFeeStatus })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(CONDO_FEE_LABELS) as CondoFeeStatus[]).map((status) => (
                        <SelectItem key={status} value={status}>
                          {CONDO_FEE_LABELS[status]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="patient-fee-due">Vencimento</Label>
                  <DateInput
                    id="patient-fee-due"
                    value={form.condoFeeDue ?? ''}
                    onChange={(value) => setForm({ ...form, condoFeeDue: value })}
                    showCalendar
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="patient-fee-amount">Valor (R$)</Label>
                  <Input
                    id="patient-fee-amount"
                    inputMode="decimal"
                    value={form.condoFeeAmount ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        setForm({ ...form, condoFeeAmount: null });
                        return;
                      }
                      const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw;
                      const amount = Number(normalized);
                      setForm({ ...form, condoFeeAmount: Number.isFinite(amount) ? amount : form.condoFeeAmount });
                    }}
                    placeholder="0,00"
                  />
                </div>
              </div>
            </div>
          ) : null}

          {isGym || isCondo ? (
          <div className="space-y-2">
            <Label htmlFor="patient-notes">Observações</Label>
            <Textarea
              id="patient-notes"
              value={form.clinical_notes ?? ''}
              onChange={(e) => setForm({ ...form, clinical_notes: e.target.value })}
              placeholder={
                isCondo
                  ? 'Anotações sobre o morador ou sobre o uso do deck.'
                  : 'Anotações sobre o aluno, objetivo ou restrição de treino.'
              }
              rows={4}
            />
          </div>
          ) : (
          <div className="space-y-2">
            <Label htmlFor="patient-notes">Observações clínicas</Label>
            <Textarea
              id="patient-notes"
              value={form.clinical_notes ?? ''}
              onChange={(e) => setForm({ ...form, clinical_notes: e.target.value })}
              placeholder="Informações clínicas relevantes sobre o paciente..."
              rows={4}
            />
          </div>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit">{patient ? 'Salvar alterações' : `Cadastrar ${person}`}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
