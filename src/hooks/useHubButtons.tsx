import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { useAuth } from '@/hooks/useAuth';
import { useClinic } from '@/hooks/useClinic';
import { ButtonService } from '@/services/smartHub';
import { orderIndexPayload } from '@/services/smartHub/buttonOrder';
import type { SmartHubButton, SmartHubButtonInsert, SmartHubButtonUpdate } from '@/types/smartHub';

type ButtonsPage = {
  data: SmartHubButton[];
  total: number;
  page: number;
  pageSize: number;
};

export function useHubButtons(hubId?: string | null) {
  const { clinicId } = useClinic();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const invalidateRelated = () => {
    queryClient.invalidateQueries({ queryKey: ['smart-hub-buttons', clinicId, hubId] });
    queryClient.invalidateQueries({ queryKey: ['smart-hub-preview', hubId] });
    queryClient.invalidateQueries({ queryKey: ['smart-hub', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['smart-hub-analytics-metrics', clinicId] });
    queryClient.invalidateQueries({ queryKey: ['public-smart-hub'] });
  };

  const query = useQuery({
    queryKey: ['smart-hub-buttons', clinicId, hubId],
    queryFn: async () => {
      if (!clinicId || !hubId) return { data: [], total: 0, page: 1, pageSize: 50 };
      return ButtonService.listByHub(hubId, clinicId);
    },
    enabled: !!clinicId && !!hubId,
  });

  const createButton = useMutation({
    mutationFn: async (payload: Omit<SmartHubButtonInsert, 'clinic_id' | 'hub_id'>) => {
      if (!clinicId || !hubId) throw new Error('Hub não encontrado.');
      return ButtonService.create(
        {
          ...payload,
          clinic_id: clinicId,
          hub_id: hubId,
          title: payload.title,
          visible: payload.visible ?? true,
          status: payload.status ?? 'active',
        },
        user?.id
      );
    },
    onSuccess: () => {
      invalidateRelated();
      toast.success('Botão criado.');
    },
    onError: (err: Error) => toast.error(err.message || 'Erro ao criar botão.'),
  });

  const updateButton = useMutation({
    mutationFn: async ({ id, ...payload }: SmartHubButtonUpdate & { id: string }) => {
      if (!clinicId) throw new Error('Clínica não selecionada.');
      return ButtonService.update(id, clinicId, payload, user?.id);
    },
    onSuccess: () => {
      invalidateRelated();
      toast.success('Botão atualizado.');
    },
    onError: (err: Error) => toast.error(err.message || 'Erro ao atualizar botão.'),
  });

  const duplicateButton = useMutation({
    mutationFn: async (button: SmartHubButton) => {
      if (!clinicId || !hubId) throw new Error('Hub não encontrado.');
      const created = await ButtonService.duplicate(button, user?.id);
      const key = ['smart-hub-buttons', clinicId, hubId] as const;
      const page = queryClient.getQueryData<ButtonsPage>(key);
      const current = (page?.data ?? []).filter((item) => item.id !== created.id);
      const index = current.findIndex((item) => item.id === button.id);
      const ordered = current.slice();
      ordered.splice(index < 0 ? ordered.length : index + 1, 0, created);
      await ButtonService.reorder(clinicId, orderIndexPayload(ordered));
      return created;
    },
    onSuccess: () => toast.success('Botão duplicado.'),
    onError: (err: Error) => toast.error(err.message || 'Erro ao duplicar botão.'),
    onSettled: () => invalidateRelated(),
  });

  const deleteButton = useMutation({
    mutationFn: async (id: string) => {
      if (!clinicId) throw new Error('Clínica não selecionada.');
      return ButtonService.softDelete(id, clinicId, user?.id);
    },
    onSuccess: () => {
      invalidateRelated();
      toast.success('Botão removido.');
    },
    onError: (err: Error) => toast.error(err.message || 'Erro ao remover botão.'),
  });

  const reorderButtons = useMutation({
    mutationFn: async (items: { id: string; order_index: number }[]) => {
      if (!clinicId) throw new Error('Clínica não selecionada.');
      return ButtonService.reorder(clinicId, items);
    },
    onMutate: async (items) => {
      const key = ['smart-hub-buttons', clinicId, hubId] as const;
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ButtonsPage>(key);
      const rank = new Map(items.map((item) => [item.id, item.order_index]));
      if (previous) {
        const data = previous.data
          .map((button) =>
            rank.has(button.id) ? { ...button, order_index: rank.get(button.id) ?? button.order_index } : button,
          )
          .sort((a, b) => a.order_index - b.order_index);
        queryClient.setQueryData(key, { ...previous, data });
      }
      return { previous, key };
    },
    onError: (err: Error, _items, context) => {
      if (context?.previous && context.key) {
        queryClient.setQueryData(context.key, context.previous);
      }
      toast.error(err.message || 'Erro ao reordenar botões.');
    },
    onSettled: () => {
      invalidateRelated();
    },
  });

  return {
    buttons: query.data?.data ?? [],
    total: query.data?.total ?? 0,
    isLoading: query.isLoading,
    createButton,
    updateButton,
    duplicateButton,
    deleteButton,
    reorderButtons,
    refetch: query.refetch,
  };
}
