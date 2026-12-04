import { useEffect, useState } from 'react';
import { Stethoscope, User } from 'lucide-react';
import { toast } from 'sonner';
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
import { useClinicSettings } from '@/hooks/useClinicSettings';
import { useClinicSpaces } from '@/hooks/useClinicSpaces';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import { PROFESSIONAL_COUNCILS } from '@/lib/healthSegments';
import { formatCPF } from '@/lib/patientFormat';
import type { Professional, ProfessionalInput } from '@/types/scheduling';

const NO_COUNCIL = '__none__';

const today = () => new Date().toISOString().split('T')[0];

const EMPTY_FORM: ProfessionalInput = {
  name: '',
  specialty: '',
  council: null,
  registration: null,
  email: null,
  phone: null,
  is_active: true,
  hire_date: null,
  birth_date: null,
  cpf: null,
  employee_code: null,
  unit_id: null,
  staff_role: 'external',
};

interface ProfessionalFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  professional?: Professional | null;
  kind: 'employee' | 'external';
  onSave: (data: ProfessionalInput, id?: string) => void;
}

export function ProfessionalFormDialog({ open, onOpenChange, professional, kind, onSave }: ProfessionalFormDialogProps) {
  const { segment } = useClinicSettings();
  const { units } = useClinicSpaces();
  const isGym = segment.id === 'academia';
  const [form, setForm] = useState<ProfessionalInput>(EMPTY_FORM);
  const [jobRoles, setJobRoles] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    if (professional) {
      const { id: _id, ...rest } = professional;
      setForm(rest);
    } else {
      setForm({
        ...EMPTY_FORM,
        council: segment.defaultCouncil,
        hire_date: kind === 'employee' ? today() : null,
        staff_role: kind,
      });
    }
  }, [open, professional, segment.defaultCouncil, kind]);

  useEffect(() => {
    if (!open || kind !== 'employee') return;
    void remoteDb.rpc('list_clinic_team').then(({ data }) => {
      const payload = (data || {}) as { roles?: Array<{ name?: string }> };
      setJobRoles((payload.roles || []).map((role) => String(role.name || '')).filter(Boolean));
    });
  }, [open, kind]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim() || !form.specialty.trim()) {
      toast.error('Preencha nome e especialidade / função');
      return;
    }
    if (kind === 'employee' && !form.cpf?.replace(/\D/g, '') && !form.employee_code?.trim()) {
      toast.error('Informe o CPF ou a matrícula do funcionário.');
      return;
    }
    if (kind === 'external' && form.council && !form.registration?.trim()) {
      toast.error(`Informe o número do ${form.council} ou selecione "Sem registro"`);
      return;
    }
    onSave(
      {
        ...form,
        name: form.name.trim(),
        specialty: form.specialty.trim(),
        council: kind === 'employee' ? null : form.council,
        registration: kind === 'employee' ? null : form.council ? form.registration?.trim() || null : null,
        email: kind === 'external' ? form.email?.trim() || null : null,
        phone: form.phone?.trim() || null,
        hire_date: kind === 'employee' ? form.hire_date || null : null,
        birth_date: kind === 'employee' ? form.birth_date || null : null,
        cpf: kind === 'employee' ? form.cpf?.replace(/\D/g, '') || null : null,
        employee_code: kind === 'employee' ? form.employee_code?.trim() || null : null,
        unit_id: kind === 'employee' ? form.unit_id || null : null,
        staff_role: kind,
      },
      professional?.id,
    );
    onOpenChange(false);
  };

  const baseCouncils = isGym
    ? PROFESSIONAL_COUNCILS.filter((council) => ['CREF', 'CRN', 'CREFITO'].includes(council.value))
    : PROFESSIONAL_COUNCILS;
  const councilOptions =
    form.council && !baseCouncils.some((council) => council.value === form.council)
      ? [...baseCouncils, { value: form.council, label: form.council }]
      : baseCouncils;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isGym ? <User className="h-5 w-5 text-primary" /> : <Stethoscope className="h-5 w-5 text-primary" />}
            {professional
              ? kind === 'employee'
                ? 'Editar funcionário'
                : 'Editar profissional externo'
              : kind === 'employee'
                ? 'Novo funcionário'
                : 'Novo profissional externo'}
          </DialogTitle>
          <DialogDescription>
            {kind === 'employee'
              ? 'Quem trabalha na unidade. O CPF ou a matrícula libera a isenção na reserva.'
              : 'Quem só usa a sala para locação. Paga o valor normal.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="professional-name">Nome completo *</Label>
            <Input
              id="professional-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={isGym ? 'Ana Souza' : 'Dr. João Silva'}
            />
          </div>

          {kind === 'employee' ? (
            <div className="space-y-2">
              <Label>Função *</Label>
              <Select value={form.specialty || undefined} onValueChange={(value) => setForm({ ...form, specialty: value })}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione a função cadastrada" />
                </SelectTrigger>
                <SelectContent>
                  {jobRoles.map((role) => (
                    <SelectItem key={role} value={role}>
                      {role}
                    </SelectItem>
                  ))}
                  {form.specialty && !jobRoles.includes(form.specialty) ? (
                    <SelectItem value={form.specialty}>{form.specialty}</SelectItem>
                  ) : null}
                </SelectContent>
              </Select>
              {jobRoles.length === 0 ? (
                <p className="text-xs text-muted-foreground">Crie as funções em Configurações, aba Equipe.</p>
              ) : null}
            </div>
          ) : (
          <div className="space-y-2">
            <Label htmlFor="professional-specialty">Especialidade *</Label>
            <Input
              id="professional-specialty"
              list="professional-specialties"
              value={form.specialty}
              onChange={(e) => setForm({ ...form, specialty: e.target.value })}
              placeholder={`Ex.: ${segment.specialties[0]}`}
            />
            <datalist id="professional-specialties">
              {segment.specialties.map((spec) => (
                <option key={spec} value={spec} />
              ))}
            </datalist>
          </div>
          )}

          {kind === 'external' ? (
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Conselho</Label>
              <Select
                value={form.council ?? NO_COUNCIL}
                onValueChange={(v) => setForm({ ...form, council: v === NO_COUNCIL ? null : v })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_COUNCIL}>Sem registro</SelectItem>
                  {councilOptions.map((council) => (
                    <SelectItem key={council.value} value={council.value}>
                      {council.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="professional-registration">Número do registro{form.council ? ' *' : ''}</Label>
              <Input
                id="professional-registration"
                value={form.registration ?? ''}
                onChange={(e) => setForm({ ...form, registration: e.target.value })}
                placeholder={form.council ? '12345-SP' : 'Não se aplica'}
                disabled={!form.council}
              />
            </div>
          </div>
          ) : null}

          {kind === 'external' ? (
          <div className="space-y-2">
            <Label htmlFor="professional-email">E-mail</Label>
            <Input
              id="professional-email"
              type="email"
              value={form.email ?? ''}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="profissional@email.com"
            />
          </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="professional-phone">Telefone</Label>
            <Input
              id="professional-phone"
              value={form.phone ?? ''}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              placeholder="(11) 99999-9999"
            />
          </div>

          {kind === 'employee' ? (
          <>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="professional-cpf">CPF</Label>
              <Input
                id="professional-cpf"
                value={form.cpf ? formatCPF(form.cpf) : ''}
                onChange={(e) => setForm({ ...form, cpf: formatCPF(e.target.value) })}
                placeholder="000.000.000-00"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="professional-employee-code">Matrícula</Label>
              <Input
                id="professional-employee-code"
                value={form.employee_code ?? ''}
                onChange={(e) => setForm({ ...form, employee_code: e.target.value })}
                placeholder="Código interno"
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label>Unidade em que atua</Label>
            <Select
              value={form.unit_id ?? NO_COUNCIL}
              onValueChange={(value) => setForm({ ...form, unit_id: value === NO_COUNCIL ? null : value })}
            >
              <SelectTrigger>
                <SelectValue placeholder="Selecione" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_COUNCIL}>Não informada</SelectItem>
                {units.map((unit) => (
                  <SelectItem key={unit.id} value={unit.id}>
                    {unit.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="professional-birth-date">Data de nascimento</Label>
              <DateInput
                id="professional-birth-date"
                value={form.birth_date ?? ''}
                onChange={(value) => setForm({ ...form, birth_date: value })}
                showCalendar
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="professional-hire-date">Admissão</Label>
              <DateInput
                id="professional-hire-date"
                value={form.hire_date ?? ''}
                onChange={(v) => setForm({ ...form, hire_date: v })}
                showCalendar
              />
            </div>
          </div>
          </>
          ) : null}

          <div className="flex items-center justify-between">
            <Label htmlFor="professional-active">Profissional ativo</Label>
            <Switch
              id="professional-active"
              checked={form.is_active}
              onCheckedChange={(checked) => setForm({ ...form, is_active: checked })}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit">{professional ? 'Salvar alterações' : 'Cadastrar'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
