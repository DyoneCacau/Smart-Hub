import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PasswordInput } from '@/components/ui/password-input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/hooks/useAuth';
import { isSupabaseConfigured, supabase } from '@/integrations/supabase/client';
import { passwordResetRedirect } from '@/lib/accessFormat';
import { PASSWORD_RULES } from '@/lib/passwordRules';
import { cn } from '@/lib/utils';

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  'Invalid login credentials': 'E-mail ou senha incorretos.',
  'Email not confirmed': 'Confirme seu e-mail pelo link que enviamos antes de entrar.',
  'User already registered': 'Este e-mail já está cadastrado. Use a aba Entrar.',
};

function authErrorMessage(error: Error): string {
  if (AUTH_ERROR_MESSAGES[error.message]) return AUTH_ERROR_MESSAGES[error.message];
  if (/password/i.test(error.message)) return 'A senha não atende aos requisitos de segurança.';
  if (/rate limit/i.test(error.message)) return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  return 'Não foi possível concluir. Verifique os dados e tente novamente.';
}

export default function Auth() {
  const { user, isLoading, signIn, signUp } = useAuth();
  const location = useLocation();
  const [busy, setBusy] = useState(false);
  const [confirmEmailFor, setConfirmEmailFor] = useState<string | null>(null);
  const [forgot, setForgot] = useState<'form' | 'sent' | null>(null);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');

  const from = (location.state as { from?: string } | null)?.from || '/';
  if (!isSupabaseConfigured) return <Navigate to="/" replace />;
  if (!isLoading && user) return <Navigate to={from} replace />;

  const passwordChecks = PASSWORD_RULES.map((rule) => ({ ...rule, ok: rule.test(password) }));
  const passwordStrong = passwordChecks.every((rule) => rule.ok);
  const passwordsMatch = password === passwordConfirm;
  const showMismatch = passwordConfirm.length > 0 && !passwordsMatch;
  const canSignUp =
    firstName.trim().length > 0 && lastName.trim().length > 0 && email.trim().length > 0 && passwordStrong && passwordsMatch;

  const handleTabChange = () => {
    setPassword('');
    setPasswordConfirm('');
  };

  const handleSignIn = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const { error } = await signIn(email.trim().toLowerCase(), password);
    setBusy(false);
    if (error) toast.error(authErrorMessage(error));
  };

  const handleSignUp = async (event: FormEvent) => {
    event.preventDefault();
    if (!passwordStrong) {
      toast.error('A senha não atende aos requisitos de segurança.');
      return;
    }
    if (!passwordsMatch) {
      toast.error('As senhas não coincidem.');
      return;
    }
    const normalizedEmail = email.trim().toLowerCase();
    setBusy(true);
    const { error } = await signUp(normalizedEmail, password, `${firstName.trim()} ${lastName.trim()}`);
    setBusy(false);
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    setPassword('');
    setPasswordConfirm('');
    // Com confirmação de e-mail ativa no Supabase não há sessão até o usuário clicar no link.
    setConfirmEmailFor(normalizedEmail);
  };

  const handleForgot = async (event: FormEvent) => {
    event.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: passwordResetRedirect(),
    });
    setBusy(false);
    if (error) {
      toast.error(authErrorMessage(error));
      return;
    }
    setForgot('sent');
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="items-center text-center">
          <img src="/logo-192.png" alt="" className="mb-2 h-20 w-20" width={80} height={80} />
          <CardTitle className="text-2xl">SmartHub</CardTitle>
          <CardDescription>Agenda, cadastros e página pública do seu estabelecimento</CardDescription>
        </CardHeader>
        <CardContent>
          {confirmEmailFor ? (
            <div className="space-y-4 text-center text-sm">
              <p>
                Enviamos um link de confirmação para <strong>{confirmEmailFor}</strong>. Abra o e-mail, confirme o
                cadastro e depois entre com sua senha.
              </p>
              <Button variant="outline" onClick={() => setConfirmEmailFor(null)}>
                Voltar para o login
              </Button>
            </div>
          ) : forgot === 'sent' ? (
            <div className="space-y-4 text-center text-sm">
              <p>
                Se <strong>{email.trim().toLowerCase()}</strong> estiver cadastrado, enviamos um link para criar uma nova
                senha. Abra o e-mail e siga as instruções.
              </p>
              <Button
                variant="outline"
                onClick={() => {
                  setForgot(null);
                  setPassword('');
                }}
              >
                Voltar para o login
              </Button>
            </div>
          ) : forgot === 'form' ? (
            <form className="space-y-4" onSubmit={(e) => void handleForgot(e)}>
              <p className="text-sm text-muted-foreground">
                Informe o e-mail da sua conta. Enviaremos um link para você criar uma nova senha.
              </p>
              <div className="space-y-2">
                <Label htmlFor="forgot-email">E-mail</Label>
                <Input
                  id="forgot-email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? 'Enviando…' : 'Enviar link'}
              </Button>
              <Button type="button" variant="ghost" className="w-full" onClick={() => setForgot(null)}>
                Voltar para o login
              </Button>
            </form>
          ) : (
            <Tabs defaultValue="signin" onValueChange={handleTabChange}>
              <TabsList className="mb-4 grid w-full grid-cols-2">
                <TabsTrigger value="signin">Entrar</TabsTrigger>
                <TabsTrigger value="signup">Criar conta</TabsTrigger>
              </TabsList>

              <TabsContent value="signin">
                <form className="space-y-4" onSubmit={(e) => void handleSignIn(e)}>
                  <div className="space-y-2">
                    <Label htmlFor="signin-email">E-mail</Label>
                    <Input
                      id="signin-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signin-password">Senha</Label>
                    <PasswordInput
                      id="signin-password"
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      className="text-sm text-primary underline-offset-4 hover:underline"
                      onClick={() => setForgot('form')}
                    >
                      Esqueci minha senha
                    </button>
                  </div>
                  <Button type="submit" className="w-full" disabled={busy}>
                    {busy ? 'Entrando…' : 'Entrar'}
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="signup">
                <form className="space-y-4" onSubmit={(e) => void handleSignUp(e)}>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-2">
                      <Label htmlFor="signup-first-name">Nome</Label>
                      <Input
                        id="signup-first-name"
                        autoComplete="given-name"
                        required
                        maxLength={60}
                        value={firstName}
                        onChange={(e) => setFirstName(e.target.value)}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="signup-last-name">Sobrenome</Label>
                      <Input
                        id="signup-last-name"
                        autoComplete="family-name"
                        required
                        maxLength={60}
                        value={lastName}
                        onChange={(e) => setLastName(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signup-email">E-mail</Label>
                    <Input
                      id="signup-email"
                      type="email"
                      autoComplete="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signup-password">Senha</Label>
                    <PasswordInput
                      id="signup-password"
                      autoComplete="new-password"
                      required
                      aria-describedby="signup-password-rules"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                    <ul id="signup-password-rules" className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 text-xs">
                      {passwordChecks.map((rule) => (
                        <li
                          key={rule.id}
                          className={cn(
                            'flex items-center gap-1.5',
                            rule.ok ? 'text-emerald-600' : 'text-muted-foreground'
                          )}
                        >
                          {rule.ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
                          {rule.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="signup-password-confirm">Confirmar senha</Label>
                    <PasswordInput
                      id="signup-password-confirm"
                      autoComplete="new-password"
                      required
                      aria-invalid={showMismatch}
                      aria-describedby="signup-password-confirm-hint"
                      className={cn(showMismatch && 'border-destructive focus-visible:ring-destructive')}
                      value={passwordConfirm}
                      onChange={(e) => setPasswordConfirm(e.target.value)}
                      onPaste={(e) => e.preventDefault()}
                    />
                    <p
                      id="signup-password-confirm-hint"
                      className={cn(
                        'text-xs',
                        showMismatch
                          ? 'text-destructive'
                          : passwordConfirm && passwordsMatch
                            ? 'text-emerald-600'
                            : 'text-muted-foreground'
                      )}
                    >
                      {showMismatch
                        ? 'As senhas não coincidem.'
                        : passwordConfirm && passwordsMatch
                          ? 'As senhas coincidem.'
                          : 'Digite a mesma senha novamente.'}
                    </p>
                  </div>
                  <Button type="submit" className="w-full" disabled={busy || !canSignUp}>
                    {busy ? 'Criando conta…' : 'Criar conta'}
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
