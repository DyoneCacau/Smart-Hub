import { useState } from 'react';
import { ArrowLeft, Eye } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useAccessStatus } from '@/hooks/useAccessStatus';
import { stopClientView } from '@/hooks/useSuperAdmin';

/** Faixa fixa enquanto o superadmin está dentro do painel de um cliente. */
export function ClientViewBanner() {
  const { viewingClinic } = useAccessStatus();
  const [leaving, setLeaving] = useState(false);
  if (!viewingClinic) return null;

  const leave = async () => {
    setLeaving(true);
    try {
      await stopClientView();
    } catch {
      toast.error('Não foi possível sair do painel do cliente.');
      setLeaving(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-violet-300 bg-violet-600 px-4 py-2 text-sm text-white sm:px-6">
      <Eye className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        Você está no painel de <strong>{viewingClinic.name}</strong> como superadmin. Tudo o que fizer altera os dados do
        cliente, e este acesso fica registrado.
      </span>
      <Button size="sm" variant="secondary" onClick={() => void leave()} disabled={leaving}>
        <ArrowLeft className="mr-2 h-4 w-4" />
        {leaving ? 'Saindo…' : 'Voltar ao superadmin'}
      </Button>
    </div>
  );
}
