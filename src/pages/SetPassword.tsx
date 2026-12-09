import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import { useAuth } from '@/hooks/useAuth';
import { isSupabaseConfigured, supabase } from '@/integrations/supabase/client';
import type { EmailOtpType } from '@supabase/supabase-js';
import { PASSWORD_RULES } from '@/lib/passwordRules';
import { cn } from '@/lib/utils';

function linkErrorFromUrl(): string | null {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  if (!params.get('error')) return null;
  return params.get('error_code') === 'otp_expired'
    ? 'Este link expirou ou já foi usado. Na tela de login, use Esqueci minha senha para receber outro.'
    : 'Este link não é válido. Na tela de login, use Esqueci minha senha para receber outro.';
}

/** Destino dos links de convite e de recuperação: o cliente define a própria senha. */
export default function SetPassword() {
  const { user, isLoading } = useAuth();
  const navigate = useNavigate();
  const [linkError, setLinkError] = useState(linkErrorFromUrl);
  const [checkingLink, setCheckingLink] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('token_hash') && params.get('type'));
  });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tokenHash = params.get('token_hash');
    const type = params.get('type');
    if (!tokenHash || !type) return;
    let cancelled = false;
    supabase.auth
      .verifyOtp({ token_hash: tokenHash, type: type as EmailOtpType })
      .then(({ error }) => {
        if (cancelled) return;
        if (error) {
          setLinkError(
            /expired|invalid/i.test(error.message)
              ? 'Este link expirou ou já foi usado. Na tela de login, use Esqueci minha senha para receber outro.'
              : 'Este link não é válido. Na tela de login, use Esqueci minha senha para receber outro.',
          );
        }
        window.history.replaceState({}, '', '/definir-senha');
        setCheckingLink(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!isSupabaseConfigured) return <Navigate to="/" replace />;

  const checks = PASSWORD_RULES.map((rule) => ({ ...rule, ok: rule.test(password) }));
  const strong = checks.every((rule) => rule.ok);
  const matches = password === confirm;
  const showMismatch = confirm.length > 0 && !matches;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!strong || !matches) return;
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) {
      toast.error(/different/i.test(error.message) ? 'Use uma senha diferente da anterior.' : 'Não foi possível salvar a senha.');
      return;
    }
    toast.success('Senha definida! Bem-vindo ao SmartHub.');
    navigate('/', { replace: true });
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <img src="/logo-192.png" alt="" className="mb-2 h-20 w-20" width={80} height={80} />
          <CardTitle className="text-2xl">Defina sua senha</CardTitle>
          <CardDescription>{user?.email ?? 'Crie a senha que você vai usar para entrar no SmartHub.'}</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading || checkingLink ? (
            <p className="text-center text-sm text-muted-foreground">Validando o link…</p>
          ) : !user ? (
            <div className="space-y-4 text-center text-sm">
              <p>{linkError ?? 'Abra esta página pelo link que você recebeu.'}</p>
              <Button asChild variant="outline">
                <Link to="/login">Ir para o login</Link>
              </Button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
              <div className="space-y-2">
                <Label htmlFor="new-password">Nova senha</Label>
                <PasswordInput
                  id="new-password"
                  autoComplete="new-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <ul className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 text-xs">
                  {checks.map((rule) => (
                    <li
                      key={rule.id}
                      className={cn('flex items-center gap-1.5', rule.ok ? 'text-emerald-600' : 'text-muted-foreground')}
                    >
                      {rule.ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                      {rule.label}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-password-confirm">Confirmar senha</Label>
                <PasswordInput
                  id="new-password-confirm"
                  autoComplete="new-password"
                  required
                  aria-invalid={showMismatch}
                  className={cn(showMismatch && 'border-destructive focus-visible:ring-destructive')}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  onPaste={(e) => e.preventDefault()}
                />
                {showMismatch && <p className="text-xs text-destructive">As senhas não coincidem.</p>}
              </div>
              <Button type="submit" className="w-full" disabled={busy || !strong || !matches}>
                {busy ? 'Salvando…' : 'Salvar senha e entrar'}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
