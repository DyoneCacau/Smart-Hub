import { useEffect, useState } from 'react';
import { Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import { isSupabaseConfigured, supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';

export interface PasswordConfirmRequest {
  title: string;
  description?: string;
  confirmLabel?: string;
}

interface PasswordConfirmDialogProps extends PasswordConfirmRequest {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirmed: () => void;
}

/** Confere a senha da conta logada antes de editar ou apagar dados sensíveis. */
export async function verifyAccountPassword(email: string | undefined, password: string): Promise<string | null> {
  const trimmed = password.trim();
  if (!trimmed) return 'Informe sua senha.';

  if (!isSupabaseConfigured) {
    // Modo local (sem Supabase): só exige digitar algo para confirmar a intenção.
    return trimmed.length >= 4 ? null : 'Digite pelo menos 4 caracteres para confirmar.';
  }

  if (!email) return 'Sessão inválida. Entre de novo e tente outra vez.';

  const { error } = await supabase.auth.signInWithPassword({ email, password: trimmed });
  if (error) return 'Senha incorreta.';
  return null;
}

export function PasswordConfirmDialog({
  open,
  onOpenChange,
  onConfirmed,
  title,
  description,
  confirmLabel = 'Confirmar',
}: PasswordConfirmDialogProps) {
  const { user } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setError(null);
      setChecking(false);
    }
  }, [open]);

  const submit = async () => {
    setChecking(true);
    setError(null);
    const problem = await verifyAccountPassword(user?.email, password);
    setChecking(false);
    if (problem) {
      setError(problem);
      return;
    }
    onConfirmed();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-amber-600" />
            {title}
          </DialogTitle>
          <DialogDescription>
            {description || 'Por segurança, confirme com a senha da sua conta para continuar.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-1">
          <Label htmlFor="password-confirm">Senha da conta</Label>
          <PasswordInput
            id="password-confirm"
            autoFocus
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
            }}
          />
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {!isSupabaseConfigured ? (
            <p className="text-xs text-muted-foreground">
              App em modo local: digite qualquer confirmação com pelo menos 4 caracteres.
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={checking}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={checking || !password.trim()}>
            {checking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
