import { useEffect, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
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
import { isSupabaseConfigured, supabase, supabasePublicKey, supabasePublicUrl } from '@/integrations/supabase/client';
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

const isolatedAuthStorage = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

function missingPasswordCheck(error: { code?: string; message?: string } | null): boolean {
  const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
  return /PGRST202|42883|verify_my_password|schema cache/i.test(text);
}

/** Confere a senha da conta logada ou a senha do superadmin. */
export async function verifyAccountPassword(email: string | undefined, password: string): Promise<string | null> {
  if (!password) return 'Informe sua senha.';

  if (!isSupabaseConfigured) {
    // Modo local (sem Supabase): só exige digitar algo para confirmar a intenção.
    return password.length >= 4 ? null : 'Digite pelo menos 4 caracteres para confirmar.';
  }

  const { data, error } = await supabase.rpc('verify_my_password' as never, { p_password: password } as never);
  if (!error && data === true) return null;
  if (error && !missingPasswordCheck(error)) return 'Senha incorreta.';

  if (!email) return 'Sessão inválida. Entre de novo e tente outra vez.';

  // Reserva, se a conferência no banco ainda não existir: login isolado da conta atual.
  const checker = createClient(supabasePublicUrl, supabasePublicKey, {
    auth: {
      storage: isolatedAuthStorage,
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  const { error: loginError } = await checker.auth.signInWithPassword({ email, password });
  if (loginError) return 'Senha incorreta.';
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
  const { user, isSuperAdmin } = useAuth();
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
            {description ||
              (isSuperAdmin
                ? 'Confirme com a senha do superadmin, a mesma com que você entra no painel.'
                : 'Por segurança, confirme com a senha da sua conta para continuar.')}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-1">
          <Label htmlFor="password-confirm">Senha do administrador</Label>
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
          <p className="text-xs text-muted-foreground">A senha do administrador vale em todas as confirmações.</p>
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
