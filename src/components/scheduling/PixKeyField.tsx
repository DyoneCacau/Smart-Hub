import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { maskPixKey, normalizePixKey } from '@/lib/pixBrCode';

export function PixKeyField({
  value,
  revealed,
  disabled,
  onChange,
  onRequestEdit,
}: {
  value: string;
  revealed: boolean;
  disabled?: boolean;
  onChange: (value: string) => void;
  onRequestEdit: () => void;
}) {
  return (
    <div className="max-w-md space-y-2">
      <Label htmlFor="booking-pix-key">Chave Pix da academia</Label>
      {revealed ? (
        <Input
          id="booking-pix-key"
          autoComplete="off"
          spellCheck={false}
          placeholder="e-mail, telefone, CPF, CNPJ ou chave aleatória"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onBlur={(event) => onChange(normalizePixKey(event.target.value))}
          disabled={disabled}
        />
      ) : (
        <div className="flex gap-2">
          <Input
            id="booking-pix-key"
            readOnly
            tabIndex={-1}
            value={value ? maskPixKey(value) : ''}
            placeholder="Nenhuma chave cadastrada"
            className="font-mono"
          />
          <Button type="button" variant="outline" onClick={onRequestEdit} disabled={disabled}>
            {value ? 'Alterar' : 'Cadastrar'}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Parte da chave fica oculta. Para ver ou trocar, confirme a senha da conta. Quem reserva a sala continua
        vendo o QR para pagar.
      </p>
    </div>
  );
}
