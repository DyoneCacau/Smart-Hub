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
  const [roleDrafts, setRoleDrafts] = useState<Record<string, string>>({});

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
    setRoleDrafts(Object.fromEntries(nextRoles.map((role) => [role.id, role.name])));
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

  const renameRole = async (role: JobRole) => {
    const name = (roleDrafts[role.id] || '').trim();
    if (name.length < 2) {
      toast.error('Informe o nome da função.');
      return;
    }
    if (name === role.name) return;
    const { error } = await remoteDb.rpc('update_clinic_job_role', { p_id: role.id, p_name: name });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success('Função atualizada');
    await load();
  };

  const removeRole = async (role: JobRole) => {
    const { error } = await remoteDb.rpc('delete_clinic_job_role', { p_id: role.id });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success('Função excluída');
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
        <CardHeader className="space-y-1 pb-3">
          <CardTitle className="text-lg">Funções</CardTitle>
          <CardDescription>
            O funcionário escolhe uma destas. O administrador total é criado pelo superadmin.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 lg:grid-cols-2">
            {roles.map((role) => (
              <div key={role.id} className="flex items-center gap-2">
                <Input
                  className="h-9 w-auto min-w-0 flex-1"
                  value={roleDrafts[role.id] ?? role.name}
                  onChange={(event) => setRoleDrafts((current) => ({ ...current, [role.id]: event.target.value }))}
                />
                <Button type="button" size="sm" variant="secondary" className="shrink-0" onClick={() => void renameRole(role)}>
                  Salvar
                </Button>
                <Button type="button" size="sm" variant="outline" className="shrink-0" onClick={() => void removeRole(role)}>
                  Excluir
                </Button>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Label htmlFor="job-role" className="shrink-0">Nova função</Label>
            <Input
              id="job-role"
              className="h-9 w-auto min-w-[12rem] max-w-xs flex-1"
              value={roleName}
              placeholder="Ex.: Gerente da academia"
              onChange={(event) => setRoleName(event.target.value)}
            />
            <Button type="button" size="sm" onClick={() => void createRole()} disabled={savingRole || Boolean(notice)}>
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
        <CardContent className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-2">
            {users.map((person) => (
              <div key={person.userId} className="rounded-md border px-3 py-2 text-sm">
                <span className="font-medium">{person.name || person.email}</span>
                <span className="text-muted-foreground">
                  {' · '}
                  {person.email}
                  {person.isOwner ? ' · Administrador' : person.roleName ? ` · ${person.roleName}` : ''}
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[10rem] flex-1 space-y-1">
              <Label htmlFor="team-name">Nome completo</Label>
              <Input id="team-name" className="h-9" value={personName} onChange={(event) => setPersonName(event.target.value)} />
            </div>
            <div className="min-w-[12rem] flex-1 space-y-1">
              <Label htmlFor="team-email">E-mail</Label>
              <Input id="team-email" className="h-9" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </div>
            <div className="w-36 space-y-1">
              <Label htmlFor="team-password">Senha inicial</Label>
              <Input
                id="team-password"
                className="h-9"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div className="w-40 space-y-1">
              <Label>Função</Label>
              <Select value={roleId} onValueChange={setRoleId}>
                <SelectTrigger className="h-9">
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
            <Button type="button" className="h-9" onClick={() => void createUser()} disabled={savingUser || Boolean(notice)}>
              Criar usuário
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
