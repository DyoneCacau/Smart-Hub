import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { SmartHubLayout } from '@/components/smart-hub';
import { useSmartHub } from '@/hooks/useSmartHub';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { buildPublicHubUrl, normalizeSlug, validateSlug } from '@/services/smartHub';

export default function SmartHubDomain() {
  const { hub, isLoading, publicUrl, updateHub, checkSlug } = useSmartHub();
  const [slug, setSlug] = useState('');

  useEffect(() => {
    if (hub?.slug) setSlug(hub.slug);
  }, [hub?.slug]);

  if (isLoading) {
    return (
      <SmartHubLayout title="Domínio" description="Endereço público da página">
        <div className="flex justify-center py-16">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-primary" />
        </div>
      </SmartHubLayout>
    );
  }

  if (!hub) {
    return (
      <SmartHubLayout title="Domínio">
        <div className="rounded-lg border border-dashed p-10 text-center text-muted-foreground">
          Crie um Smart Hub no Dashboard para definir o endereço da página.
        </div>
      </SmartHubLayout>
    );
  }

  const normalized = normalizeSlug(slug);
  const preview = normalized ? buildPublicHubUrl(normalized) : publicUrl;
  const changed = normalized !== hub.slug;

  const save = async () => {
    const check = validateSlug(normalized);
    if (!check.valid) {
      toast.error(check.error || 'Endereço inválido.');
      return;
    }
    if (!changed) {
      toast.success('Este já é o endereço da página.');
      return;
    }
    try {
      const available = await checkSlug.mutateAsync(normalized);
      if (!available) {
        toast.error('Esse endereço já está em outra conta. Escolha outro nome.');
        return;
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Não foi possível validar o endereço.');
      return;
    }
    try {
      await updateHub.mutateAsync({ slug: normalized });
    } catch {
      // O aviso de erro já é exibido pela atualização do hub.
    }
  };

  return (
    <SmartHubLayout title="Domínio" description="Troque o endereço público desta conta">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="space-y-4 rounded-lg border bg-card p-4">
          <div className="space-y-2">
            <Label htmlFor="hub-slug">Endereço da página</Label>
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-sm text-muted-foreground">/hub/</span>
              <Input
                id="hub-slug"
                value={slug}
                onChange={(event) => setSlug(event.target.value)}
                placeholder="ironct"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </div>
            <p className="break-all text-xs text-muted-foreground">{preview}</p>
          </div>
          <p className="text-sm text-muted-foreground">
            Cada endereço só pode existir em uma conta. Se este nome foi criado aqui por engano, troque para outro.
            O nome antigo fica livre para o cliente usar no Smart Hub dele.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => void save()}
              disabled={updateHub.isPending || checkSlug.isPending || !normalized}
            >
              {updateHub.isPending ? 'Salvando…' : 'Salvar endereço'}
            </Button>
            <Button
              variant="outline"
              onClick={async () => {
                if (!preview) return;
                await navigator.clipboard.writeText(preview);
                toast.success('Link copiado.');
              }}
            >
              <Copy className="mr-2 h-4 w-4" />
              Copiar link
            </Button>
          </div>
        </div>
        <div className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
          O link acima é o endereço do SmartHub. Um domínio próprio, como links.suaclinica.com.br, ainda não está
          disponível.
        </div>
      </div>
    </SmartHubLayout>
  );
}
