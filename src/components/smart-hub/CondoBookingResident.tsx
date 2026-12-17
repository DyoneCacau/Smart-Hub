import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CONDO_COMPANION_RELATIONS, CONDO_OCCUPANCY_LABELS, residentUnitLabel } from '@/lib/condoBooking';
import { formatCPF, isValidCPF } from '@/lib/patientFormat';
import {
  BookingService,
  formatPhoneMaskBr,
  isPhoneVisuallyValid,
  todayYmdLocal,
  type CondoResidentOption,
} from '@/services/smartHub';
import { cn } from '@/lib/utils';

type OccupancyLabel = (typeof CONDO_OCCUPANCY_LABELS)[keyof typeof CONDO_OCCUPANCY_LABELS];

export function CondoBookingResident({
  slug,
  selectedId,
  onSelect,
}: {
  slug: string;
  selectedId: string | null;
  onSelect: (resident: CondoResidentOption) => void;
}) {
  const [residents, setResidents] = useState<CondoResidentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [registering, setRegistering] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [phone2, setPhone2] = useState('');
  const [cpf, setCpf] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [block, setBlock] = useState('');
  const [apartment, setApartment] = useState('');
  const [floor, setFloor] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [occupancy, setOccupancy] = useState<OccupancyLabel | ''>('');
  const [companion, setCompanion] = useState(false);
  const [relation, setRelation] = useState('');
  const [companionName, setCompanionName] = useState('');
  const [companionPhone, setCompanionPhone] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void BookingService.listCondoResidents(slug).then((result) => {
      if (cancelled) return;
      setLoading(false);
      if (result.ok) {
        setResidents(result.residents);
        return;
      }
      setLoadError('error' in result ? result.error : 'Não foi possível carregar os moradores.');
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('pt-BR');
    if (!term) return residents;
    return residents.filter((resident) =>
      [resident.name, resident.block, resident.apartment].join(' ').toLocaleLowerCase('pt-BR').includes(term),
    );
  }, [query, residents]);

  const save = async () => {
    if (name.trim().split(/\s+/).filter(Boolean).length < 2) {
      setFormError('Informe o nome completo.');
      return;
    }
    if (!isPhoneVisuallyValid(phone)) {
      setFormError('Informe um telefone válido com DDD.');
      return;
    }
    if (phone2.trim() && !isPhoneVisuallyValid(phone2)) {
      setFormError('O segundo telefone precisa ter DDD.');
      return;
    }
    if (cpf.trim() && !isValidCPF(cpf)) {
      setFormError('O CPF informado não é válido.');
      return;
    }
    if (!block.trim() || !apartment.trim()) {
      setFormError('Informe o bloco e o apartamento.');
      return;
    }
    if (occupancy !== 'Proprietário' && occupancy !== 'Inquilino') {
      setFormError('Informe se é proprietário ou inquilino.');
      return;
    }
    if (companion && companionName.trim().split(/\s+/).filter(Boolean).length < 2) {
      setFormError('Informe o nome completo da outra pessoa ou deixe essa parte em branco.');
      return;
    }
    if (companion && companionPhone.trim() && !isPhoneVisuallyValid(companionPhone)) {
      setFormError('O telefone da outra pessoa precisa ter DDD.');
      return;
    }
    setFormError(null);
    setSaving(true);
    const result = await BookingService.registerCondoResident({
      slug,
      name: name.trim(),
      phone,
      email: email.trim() || undefined,
      cpf: cpf.trim() || undefined,
      birth_date: birthDate || undefined,
      block: block.trim(),
      apartment: apartment.trim(),
      floor: floor.trim() || undefined,
      address: address.trim() || undefined,
      occupancy,
      phone2: phone2.trim() || undefined,
      companion_relation: companion ? relation || undefined : undefined,
      companion_name: companion ? companionName.trim() || undefined : undefined,
      companion_phone: companion ? companionPhone.trim() || undefined : undefined,
    });
    setSaving(false);
    if (!result.ok) {
      setFormError('error' in result ? result.error : 'Não foi possível salvar o cadastro.');
      return;
    }
    const saved = result.resident;
    setResidents((current) => {
      const without = current.filter((item) => item.id !== saved.id);
      return [...without, saved].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    });
    setRegistering(false);
    onSelect(saved);
  };

  if (registering) {
    return (
      <div className="space-y-4 rounded-lg border p-3">
        <div className="space-y-1">
          <p className="text-sm font-medium">Cadastro de morador</p>
          <p className="text-xs text-muted-foreground">
            Esse cadastro entra em Moradores e os dados voltam para esta reserva.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="resident-name">Nome completo</Label>
          <Input id="resident-name" value={name} maxLength={120} onChange={(event) => setName(event.target.value)} className="h-11" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="resident-phone">Telefone / WhatsApp</Label>
            <Input
              id="resident-phone"
              value={phone}
              inputMode="tel"
              placeholder="(11) 99999-9999"
              onChange={(event) => setPhone(formatPhoneMaskBr(event.target.value))}
              className="h-11"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="resident-phone2">Telefone 2</Label>
            <Input
              id="resident-phone2"
              value={phone2}
              inputMode="tel"
              onChange={(event) => setPhone2(formatPhoneMaskBr(event.target.value))}
              className="h-11"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="resident-cpf">CPF (opcional)</Label>
            <Input id="resident-cpf" value={cpf} onChange={(event) => setCpf(formatCPF(event.target.value))} className="h-11" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="resident-birth">Data de nascimento</Label>
            <Input
              id="resident-birth"
              type="date"
              min="1900-01-01"
              max={todayYmdLocal()}
              value={birthDate}
              onChange={(event) => setBirthDate(event.target.value)}
              className="h-11"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="resident-block">Bloco</Label>
            <Input id="resident-block" value={block} maxLength={40} onChange={(event) => setBlock(event.target.value)} className="h-11" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="resident-apartment">Apartamento</Label>
            <Input
              id="resident-apartment"
              value={apartment}
              maxLength={40}
              onChange={(event) => setApartment(event.target.value)}
              className="h-11"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="resident-floor">Andar</Label>
            <Input id="resident-floor" value={floor} maxLength={20} onChange={(event) => setFloor(event.target.value)} className="h-11" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="resident-email">E-mail (opcional)</Label>
            <Input id="resident-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} className="h-11" />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="resident-address">Endereço</Label>
          <Input id="resident-address" value={address} maxLength={200} onChange={(event) => setAddress(event.target.value)} className="h-11" />
        </div>
        <div className="space-y-2">
          <Label>Você é</Label>
          <div className="grid grid-cols-2 gap-2">
            {([CONDO_OCCUPANCY_LABELS.owner, CONDO_OCCUPANCY_LABELS.tenant] as const).map((label) => (
              <Button
                key={label}
                type="button"
                variant={occupancy === label ? 'default' : 'outline'}
                className="h-11"
                onClick={() => setOccupancy(label)}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={companion} onChange={(event) => setCompanion(event.target.checked)} />
          Cadastrar outra pessoa neste mesmo imóvel
        </label>
        {companion ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="resident-relation">Parentesco</Label>
              <select
                id="resident-relation"
                value={relation}
                onChange={(event) => setRelation(event.target.value)}
                className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Selecione</option>
                {CONDO_COMPANION_RELATIONS.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="resident-companion-name">Nome da outra pessoa</Label>
              <Input
                id="resident-companion-name"
                value={companionName}
                maxLength={120}
                onChange={(event) => setCompanionName(event.target.value)}
                className="h-11"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="resident-companion-phone">Telefone da outra pessoa</Label>
              <Input
                id="resident-companion-phone"
                value={companionPhone}
                inputMode="tel"
                onChange={(event) => setCompanionPhone(formatPhoneMaskBr(event.target.value))}
                className="h-11"
              />
            </div>
          </div>
        ) : null}
        {formError ? (
          <p className="text-sm text-destructive" role="alert">
            {formError}
          </p>
        ) : null}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" variant="outline" className="h-11" disabled={saving} onClick={() => setRegistering(false)}>
            Voltar para a lista
          </Button>
          <Button type="button" className="h-11" disabled={saving} onClick={() => void save()}>
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Cadastrar e preencher a reserva
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor="resident-search">Morador</Label>
      <p className="text-xs text-muted-foreground">
        Escolha o cadastro. Nome, telefone, bloco e apartamento entram sozinhos na reserva.
      </p>
      <Input
        id="resident-search"
        value={query}
        placeholder="Buscar por nome, bloco ou apartamento"
        onChange={(event) => setQuery(event.target.value)}
        className="h-11"
      />
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando moradores…
        </p>
      ) : null}
      {loadError ? (
        <p className="text-sm text-destructive" role="alert">
          {loadError}
        </p>
      ) : null}
      {!loading ? (
        <div className="max-h-64 overflow-y-auto rounded-lg border" role="listbox" aria-label="Moradores cadastrados">
          {visible.map((resident) => {
            const unit = residentUnitLabel(resident);
            const active = resident.id === selectedId;
            return (
              <button
                key={resident.id}
                type="button"
                role="option"
                aria-selected={active}
                className={cn(
                  'flex w-full flex-col items-start gap-0.5 border-b px-3 py-2.5 text-left text-sm last:border-b-0',
                  active ? 'bg-primary text-primary-foreground' : 'hover:bg-muted',
                )}
                onClick={() => onSelect(resident)}
              >
                <span className="font-medium">{resident.name}</span>
                {unit ? <span className={cn('text-xs', active ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{unit}</span> : null}
              </button>
            );
          })}
          {visible.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted-foreground">Nenhum morador encontrado com essa busca.</p>
          ) : null}
          <button
            type="button"
            className="sticky bottom-0 w-full border-t bg-background px-3 py-3 text-left text-sm font-medium text-primary"
            onClick={() => {
              setFormError(null);
              setRegistering(true);
            }}
          >
            Não estou cadastrado
          </button>
        </div>
      ) : null}
    </div>
  );
}
