import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Loader2, Lock, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuth } from '@/hooks/useAuth';
import { remoteDb } from '@/integrations/supabase/remoteDb';
import {
  ACCESS_TABS,
  EMPTY_FLAGS,
  FULL_FLAGS,
  PERMISSION_FLAG_OPTIONS,
  flagsOf,
  fullPermissionMap,
  type PermissionFlags,
} from '@/lib/accessTabs';

interface AccessUser {
  userId: string;
  name: string;
  email: string;
  isOwner: boolean;
  configured: boolean;
  permissions: Record<string, PermissionFlags>;
}

function PermFlagsPopover({
  flags,
  disabled,
  onChange,
}: {
  flags: PermissionFlags;
  disabled?: boolean;
  onChange: (next: PermissionFlags) => void;
}) {
  const allChecked = flags.can_view && flags.can_create && flags.can_edit && flags.can_delete;
  const count = [flags.can_view, flags.can_create, flags.can_edit, flags.can_delete].filter(Boolean).length;
  const label =
    count === 0 ? 'Nenhuma' : count === 4 ? 'Permissão total' : count === 1
      ? PERMISSION_FLAG_OPTIONS.find((option) => flags[option.id])?.label ?? '1 item'
      : `${count} itens`;

  if (disabled) {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
        <Lock className="h-4 w-4" />
        Permissão total
      </span>
    );
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="w-full max-w-[200px] justify-between font-normal">
          <span className="truncate">{label}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-2" align="start">
        <label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm font-medium hover:bg-muted/50">
          <Checkbox
            checked={allChecked}
            onCheckedChange={(checked) => onChange(checked === true ? { ...FULL_FLAGS } : { ...EMPTY_FLAGS })}
          />
          Permissão total
        </label>
        {PERMISSION_FLAG_OPTIONS.map((option) => (
          <label
            key={option.id}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/50"
          >
            <Checkbox
              checked={flags[option.id]}
              onCheckedChange={(checked) => onChange({ ...flags, [option.id]: checked === true })}
            />
            {option.label}
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}

export function PermissionsPanel({ labels }: { labels: Record<string, string> }) {
  const { user } = useAuth();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [users, setUsers] = useState<AccessUser[]>([]);
  const [draft, setDraft] = useState<Record<string, Record<string, PermissionFlags>>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [adding, setAdding] = useState(false);

  const load = async () => {
    setLoading(true);
    const { data, error } = await remoteDb.rpc('list_clinic_access');
    if (error) {
      const missing = error.code === 'PGRST202' || error.code === '42883' || /list_clinic_access/i.test(error.message);
      setNotice(
        missing
          ? 'A equipe ainda não pode ser salva: falta aplicar a atualização do banco.'
          : error.message,
      );
      const self: AccessUser = {
        userId: user?.id || 'local',
        name: 'Administrador',
        email: user?.email || '',
        isOwner: true,
        configured: false,
        permissions: fullPermissionMap(),
      };
      setUsers([self]);
      setDraft({ [self.userId]: fullPermissionMap() });
      setSelectedIds([self.userId]);
      setLoading(false);
      return;
    }

    const payload = (data || {}) as { users?: Array<Record<string, unknown>> };
    const nextUsers = (payload.users || []).map((row) => {
      const stored = (row.permissions || {}) as Record<string, Partial<PermissionFlags>>;
      const configured = row.configured === true;
      const permissions = Object.fromEntries(
        ACCESS_TABS.map((tab) => [tab.id, configured ? flagsOf(stored[tab.id]) : { ...FULL_FLAGS }]),
      );
      return {
        userId: String(row.user_id),
        name: String(row.name || ''),
        email: String(row.email || ''),
        isOwner: row.is_owner === true,
        configured,
        permissions,
      } satisfies AccessUser;
    });
    setNotice('');
    setUsers(nextUsers);
    setDraft(Object.fromEntries(nextUsers.map((person) => [person.userId, person.permissions])));
    setSelectedIds((current) => {
      const valid = current.filter((id) => nextUsers.some((person) => person.userId === id));
      if (valid.length > 0) return valid;
      const first = nextUsers.find((person) => !person.isOwner) || nextUsers[0];
      return first ? [first.userId] : [];
    });
    setLoading(false);
  };

  useEffect(() => {
    void load();
    // A lista é da clínica do administrador logado.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const primary = users.find((person) => person.userId === selectedIds[0]) || null;
  const selectionLocked = selectedIds.length > 0 && selectedIds.every((id) => users.find((person) => person.userId === id)?.isOwner);

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return ACCESS_TABS.filter((tab) => {
      const label = labels[tab.id] || tab.label;
      return !query || label.toLowerCase().includes(query);
    });
  }, [labels, search]);

  const flagsFor = (feature: string): PermissionFlags => {
    if (!primary) return { ...EMPTY_FLAGS };
    return draft[primary.userId]?.[feature] || { ...EMPTY_FLAGS };
  };

  const setFlags = (feature: string, next: PermissionFlags) => {
    const editable = selectedIds.filter((id) => !users.find((person) => person.userId === id)?.isOwner);
    if (editable.length === 0) return;
    setDraft((current) => {
      const copy = { ...current };
      editable.forEach((id) => {
        copy[id] = { ...(copy[id] || fullPermissionMap()), [feature]: next };
      });
      return copy;
    });
  };

  const save = async () => {
    const editable = selectedIds.filter((id) => !users.find((person) => person.userId === id)?.isOwner);
    if (editable.length === 0) {
      toast.error('O administrador da conta permanece com acesso total.');
      return;
    }
    setSaving(true);
    try {
      for (const userId of editable) {
        const permissions = ACCESS_TABS.map((tab) => ({
          feature: tab.id,
          ...(draft[userId]?.[tab.id] || EMPTY_FLAGS),
        }));
        const { error } = await remoteDb.rpc('save_user_tab_permissions', {
          p_user_id: userId,
          p_permissions: permissions,
        });
        if (error) throw error;
      }
      toast.success('Permissões salvas');
      await load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível salvar as permissões.');
    } finally {
      setSaving(false);
    }
  };

  const addUser = async () => {
    const clean = email.trim();
    if (!clean.includes('@')) {
      toast.error('Informe o e-mail de quem já tem login.');
      return;
    }
    setAdding(true);
    const { error } = await remoteDb.rpc('add_clinic_member', { p_email: clean });
    setAdding(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success('Pessoa adicionada. Marque as abas e salve.');
    setAddOpen(false);
    setEmail('');
    await load();
  };

  const removeUser = async () => {
    const target = users.find((person) => person.userId === selectedIds[0]);
    if (!target || target.isOwner) return;
    const { error } = await remoteDb.rpc('remove_clinic_member', { p_user_id: target.userId });
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success('Acesso removido');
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

  const selectedLabel =
    selectedIds.length === 0
      ? 'Selecione'
      : selectedIds.length === 1
        ? users.find((person) => person.userId === selectedIds[0])?.name ||
          users.find((person) => person.userId === selectedIds[0])?.email ||
          '1 pessoa'
        : `${selectedIds.length} selecionadas`;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Escolha a pessoa e marque o que ela pode ver, criar, editar ou excluir em cada aba. O administrador da conta
        não pode ser limitado. Quem entra com o próprio login só vê as abas liberadas.
      </p>
      {notice ? <p className="text-sm text-amber-700">{notice}</p> : null}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex items-center gap-2">
          <Label className="whitespace-nowrap text-sm">Pessoa:</Label>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="sm" className="w-[220px] justify-between font-normal">
                <span className="truncate">{selectedLabel}</span>
                <ChevronDown className="h-4 w-4 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-2" align="start">
              {users.map((person) => (
                <label key={person.userId} className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted/50">
                  <Checkbox
                    className="mt-0.5"
                    checked={selectedIds.includes(person.userId)}
                    onCheckedChange={(checked) =>
                      setSelectedIds((current) =>
                        checked === true
                          ? [...current, person.userId]
                          : current.filter((id) => id !== person.userId),
                      )
                    }
                  />
                  <span>
                    <span className="block">{person.name || person.email || 'Sem nome'}</span>
                    <span className="block text-xs text-muted-foreground">
                      {person.isOwner ? 'Administrador da conta' : person.email}
                    </span>
                  </span>
                </label>
              ))}
            </PopoverContent>
          </Popover>
        </div>
        <div className="relative min-w-[200px] flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Pesquisa por palavra-chave"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-9"
          />
        </div>
        <Button type="button" variant="outline" onClick={() => setAddOpen(true)}>
          Adicionar pessoa
        </Button>
        {primary && !primary.isOwner ? (
          <Button type="button" variant="ghost" onClick={() => void removeUser()}>
            Remover acesso
          </Button>
        ) : null}
        <Button type="button" onClick={() => void save()} disabled={saving || selectionLocked}>
          {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          Salvar alterações
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[200px] bg-muted/50 font-semibold">Tela / Módulo</TableHead>
                <TableHead className="min-w-[180px] bg-muted/50 font-semibold">Permissão</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((tab) => (
                <TableRow key={tab.id}>
                  <TableCell className="font-medium">{labels[tab.id] || tab.label}</TableCell>
                  <TableCell>
                    <PermFlagsPopover
                      flags={flagsFor(tab.id)}
                      disabled={selectionLocked || !primary}
                      onChange={(next) => setFlags(tab.id, next)}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Adicionar pessoa</DialogTitle>
            <DialogDescription>
              Use o e-mail de quem já criou a conta e entrou pelo menos uma vez. Essa pessoa passa a abrir esta conta, e
              não um acesso vazio separado.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="member-email">E-mail</Label>
            <Input
              id="member-email"
              type="email"
              autoComplete="off"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="nome@email.com"
            />
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => void addUser()} disabled={adding}>
              {adding ? 'Adicionando…' : 'Adicionar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
