import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { remoteDb } from '@/integrations/supabase/remoteDb';

interface JobRole {
  id: string;
  name: string;
}

interface TeamUser {
  userId: string;
  name: string;
  email: string;
  roleName: string;
  isOwner: boolean;
}

export function TeamSettingsCard() {
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [roles, setRoles] = useState<JobRole[]>([]);
  const [users, setUsers] = useState<TeamUser[]>([]);
  const [roleName, setRoleName] = useState('');
  const [personName, setPersonName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleId, setRoleId] = useState('');
  const [savingRole, setSavingRole] = useState(false);
  const [savingUser, setSavingUser] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data, error } = await remoteDb.rpc('list_clinic_team');
    if (error) {
      const missing = error.code === 'PGRST202' || error.code === '42883' || /list_clinic_team/i.test(error.message);
      setNotice(
        missing
          ? 'Rode o arquivo supabase/ATUALIZACAO_19_EQUIPE_E_ISENCAO.sql no SQL Editor para criar funções e usuários.'
          : error.message,
      );
      setLoading(false);
      return;
    }
    const payload = (data || {}) as {
      roles?: Array<{ id?: string; name?: string }>;
      users?: Array<{ user_id?: string; name?: string; email?: string; role_name?: string; is_owner?: boolean }>;
    };
    const nextRoles = (payload.roles || []).map((role) => ({
      id: String(role.id),
      name: String(role.name || ''),
    }));
    setNotice('');
    setRoles(nextRoles);
    setUsers(
      (payload.users || []).map((person) => ({
        userId: String(person.user_id),
        name: String(person.name || ''),
        email: String(person.email || ''),
        roleName: String(person.role_name || ''),
        isOwner: person.is_owner === true,
      })),
    );
    setRoleId((current) => current || nextRoles[0]?.id || '');
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const createRole = async () => {
    const name = roleName.trim();
    if (name.length < 2) {
      toast.error('Informe o nome da função.');
      return;
    }
    setSavingRole(true);
    const { error } = await remoteDb.rpc('create_clinic_job_role', { p_name: name });
    setSavingRole(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setRoleName('');
    toast.success('Função criada');
    await load();
  };

  const createUser = async () => {
    if (personName.trim().split(/\s+/).length < 2) {
      toast.error('Informe nome e sobrenome.');
      return;
    }
    if (!email.includes('@')) {
      toast.error('Informe um e-mail válido.');
      return;
    }
    if (password.length < 6) {
      toast.error('A senha precisa ter pelo menos 6 caracteres.');
      return;
    }
    if (!roleId) {
      toast.error('Crie uma função antes de criar o usuário.');
      return;
    }
    setSavingUser(true);
    const { error } = await remoteDb.rpc('create_clinic_login', {
      p_name: personName.trim(),
      p_email: email.trim(),
      p_password: password,
      p_role_id: roleId,
    });
    setSavingUser(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setPersonName('');
    setEmail('');
    setPassword('');
    toast.success('Usuário criado. Ele entra com esse e-mail e senha.');
    await load();
  };

  if (loading) {
    return (
      <Card>
        <CardContent className="flex justify-center py-12">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {notice ? <p className="text-sm text-amber-700">{notice}</p> : null}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Funções</CardTitle>
          <CardDescription>
            Recepcionista, gerente, professor, estagiário ou outro nome. O administrador com acesso total é criado pelo
            superadmin no primeiro acesso da conta.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {roles.map((role) => (
            <p key={role.id} className="rounded-lg border px-3 py-2 text-sm">
              {role.name}
            </p>
          ))}
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[220px] flex-1 space-y-2">
              <Label htmlFor="job-role">Nova função</Label>
              <Input
                id="job-role"
                value={roleName}
                placeholder="Ex.: Gerente da academia"
                onChange={(event) => setRoleName(event.target.value)}
              />
            </div>
            <Button type="button" onClick={() => void createRole()} disabled={savingRole || Boolean(notice)}>
              Criar função
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Usuários da plataforma</CardTitle>
          <CardDescription>Quem entra com e-mail e senha e usa o sistema nesta conta.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {users.map((person) => (
            <div key={person.userId} className="rounded-lg border px-3 py-2 text-sm">
              <p className="font-medium">{person.name || person.email}</p>
              <p className="text-muted-foreground">
                {person.email}
                {person.isOwner ? ' · Administrador' : person.roleName ? ` · ${person.roleName}` : ''}
              </p>
            </div>
          ))}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="team-name">Nome completo</Label>
              <Input id="team-name" value={personName} onChange={(event) => setPersonName(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="team-email">E-mail</Label>
              <Input id="team-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="team-password">Senha inicial</Label>
              <Input
                id="team-password"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label>Função</Label>
              <Select value={roleId} onValueChange={setRoleId}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione" />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button type="button" onClick={() => void createUser()} disabled={savingUser || Boolean(notice)}>
            Criar usuário
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
