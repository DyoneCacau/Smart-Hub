import { useCallback, useState, type ReactNode } from 'react';
import {
  PasswordConfirmDialog,
  type PasswordConfirmRequest,
} from '@/components/auth/PasswordConfirmDialog';

type Pending = PasswordConfirmRequest & {
  resolve: (ok: boolean) => void;
};

/**
 * Pede a senha da conta antes de editar/apagar.
 * Uso: const { confirmWithPassword, passwordGate } = usePasswordGate();
 * if (!(await confirmWithPassword({ title: 'Excluir…' }))) return;
 * return (<>…{passwordGate}</>);
 */
export function usePasswordGate() {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirmWithPassword = useCallback((request: PasswordConfirmRequest) => {
    return new Promise<boolean>((resolve) => {
      setPending({ ...request, resolve });
    });
  }, []);

  const passwordGate: ReactNode = (
    <PasswordConfirmDialog
      open={!!pending}
      title={pending?.title || 'Confirmar'}
      description={pending?.description}
      confirmLabel={pending?.confirmLabel}
      onOpenChange={(open) => {
        if (!open && pending) {
          pending.resolve(false);
          setPending(null);
        }
      }}
      onConfirmed={() => {
        pending?.resolve(true);
        setPending(null);
      }}
    />
  );

  return { confirmWithPassword, passwordGate };
}
