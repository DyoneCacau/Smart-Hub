import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ClipboardList, ExternalLink, KanbanSquare, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { SmartHubLayout } from '@/components/smart-hub';
import { FormEditorDialog } from '@/components/smart-hub/forms/FormEditorDialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { CopyField } from '@/components/whatsapp/CopyField';
import { publicFormPath, useHubForms } from '@/hooks/useHubForms';
import { usePasswordGate } from '@/hooks/usePasswordGate';
import { useSmartHub } from '@/hooks/useSmartHub';
import { CRM_STAGE_LABELS } from '@/types/crm';
import type { HubForm } from '@/types/forms';

export default function SmartHubForms() {
  const { hub, isLoading: hubLoading } = useSmartHub();
  const { forms, isLoading, notInstalled, saveForm, deleteForm } = useHubForms();
  const { confirmWithPassword, passwordGate } = usePasswordGate();
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<HubForm | null>(null);

  const openEditor = async (form: HubForm | null) => {
    if (form) {
      const ok = await confirmWithPassword({
        title: 'Editar formulário',
        description: `Para editar "${form.title}", confirme com a senha da sua conta.`,
        confirmLabel: 'Continuar',
      });
      if (!ok) return;
    }
    setEditing(form);
    setEditorOpen(true);
  };

  const remove = async (form: HubForm) => {
    const ok = await confirmWithPassword({
      title: 'Excluir formulário',
      description: `Para excluir "${form.title}", confirme com a senha da sua conta. Os cards que já estão no Kanban continuam lá.`,
      confirmLabel: 'Excluir',
    });
    if (!ok) return;
    try {
      await deleteForm(form.id);
      toast.success('Formulário excluído');
    } catch {
      toast.error('Não foi possível excluir o formulário.');
    }
  };

  return (
    <SmartHubLayout
      title="Formulários"
      description="Monte as perguntas que o seu cliente responde. Cada resposta vira um card no Kanban."
      actions={
        hub && !notInstalled ? (
          <Button onClick={() => void openEditor(null)}>
            <Plus className="mr-2 h-4 w-4" />
            Novo formulário
          </Button>
        ) : undefined
      }
    >
      {hubLoading || isLoading ? (
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
        </div>
      ) : notInstalled ? (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Falta atualizar o banco de dados</AlertTitle>
          <AlertDescription>
            Execute o arquivo <code>supabase/ATUALIZACAO_05_KANBAN_FORMULARIOS.sql</code> no SQL Editor do Supabase e
            recarregue a página.
          </AlertDescription>
        </Alert>
      ) : !hub ? (
        <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
          Crie o seu Smart Hub no Dashboard para ter o link dos formulários.
        </div>
      ) : (
        <div className="space-y-4">
          {hub.status !== 'published' && (
            <Alert>
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>
                O Smart Hub ainda não está publicado: o link do formulário só recebe respostas depois de publicar no
                Dashboard.
              </AlertDescription>
            </Alert>
          )}

          {forms.map((form) => {
            const path = publicFormPath(hub.slug, form.slug);
            return (
              <div key={form.id} className="space-y-3 rounded-lg border bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{form.title}</p>
                      <Badge variant={form.is_active ? 'default' : 'secondary'}>
                        {form.is_active ? 'Ativo' : 'Desativado'}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {form.questions.length} pergunta{form.questions.length === 1 ? '' : 's'} · entra no Kanban em “
                      {CRM_STAGE_LABELS[form.initial_stage]}”
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Button variant="outline" size="sm" asChild>
                      <a href={path} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="mr-2 h-4 w-4" />
                        Abrir
                      </a>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => void openEditor(form)}
                      aria-label="Editar"
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" onClick={() => void remove(form)} aria-label="Excluir">
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </div>
                </div>
                <CopyField label="Link para compartilhar" value={`${window.location.origin}${path}`} />
              </div>
            );
          })}

          {forms.length === 0 ? (
            <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
              <ClipboardList className="mx-auto h-8 w-8" />
              <p className="mt-2 font-medium text-foreground">Nenhum formulário ainda</p>
              <p className="mt-1 text-sm">
                Crie um formulário, escolha as perguntas e ligue ele a um botão do Smart Hub.
              </p>
              <Button className="mt-4" onClick={() => void openEditor(null)}>
                <Plus className="mr-2 h-4 w-4" />
                Criar formulário
              </Button>
            </div>
          ) : (
            <p className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
              As respostas aparecem no
              <Link to="/kanban" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
                <KanbanSquare className="h-4 w-4" />
                Kanban
              </Link>
              . Para colocar o formulário na sua página, crie um botão em Botões e escolha “Abrir formulário”.
            </p>
          )}
        </div>
      )}

      {editorOpen && (
        <FormEditorDialog
          key={editing?.id ?? 'new'}
          open={editorOpen}
          onOpenChange={setEditorOpen}
          form={editing}
          hubSlug={hub?.slug ?? null}
          onSave={saveForm}
        />
      )}
      {passwordGate}
    </SmartHubLayout>
  );
}
