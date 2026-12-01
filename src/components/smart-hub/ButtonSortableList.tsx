import { useEffect, useRef, useState, type ReactNode } from 'react';
import { GripVertical } from 'lucide-react';
import type { SmartHubButton } from '@/types/smartHub';
import { moveListItem, orderIndexPayload } from '@/services/smartHub/buttonOrder';
import { cn } from '@/lib/utils';

interface ButtonSortableListProps {
  buttons: SmartHubButton[];
  disabled?: boolean;
  onReorder: (items: { id: string; order_index: number }[]) => void;
  children: (button: SmartHubButton) => ReactNode;
}

function indexFromPointer(list: HTMLDivElement | null, clientY: number, fallback: number): number {
  const rows = list?.querySelectorAll<HTMLElement>('[data-button-row]') ?? [];
  for (let index = 0; index < rows.length; index += 1) {
    const rect = rows[index].getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return index;
  }
  return rows.length > 0 ? rows.length - 1 : fallback;
}

export function ButtonSortableList({
  buttons,
  disabled = false,
  onReorder,
  children,
}: ButtonSortableListProps) {
  const [rows, setRows] = useState(buttons);
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef(buttons);
  const dragRef = useRef<{ id: string; pointerId: number } | null>(null);

  useEffect(() => {
    if (dragRef.current) return;
    rowsRef.current = buttons;
    setRows(buttons);
  }, [buttons]);

  const commit = (next: SmartHubButton[]) => {
    const changed = next.some((button, index) => buttons[index]?.id !== button.id);
    if (!changed) return;
    onReorder(orderIndexPayload(next));
  };

  const moveTo = (from: number, to: number) => {
    const next = moveListItem(rowsRef.current, from, to);
    rowsRef.current = next;
    setRows(next);
    return next;
  };

  return (
    <div ref={listRef} className="space-y-3">
      {rows.map((button, index) => (
        <div
          key={button.id}
          data-button-row
          className={cn(
            'flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3 sm:gap-3 sm:p-4',
            activeId === button.id && 'opacity-70 ring-2 ring-primary',
          )}
        >
          <button
            type="button"
            className="inline-flex h-11 w-8 shrink-0 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-muted active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-40"
            style={{ touchAction: 'none' }}
            aria-label={`Arrastar ${button.title}. Use as setas do teclado para mover.`}
            disabled={disabled}
            onPointerDown={(event) => {
              if (disabled || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              dragRef.current = { id: button.id, pointerId: event.pointerId };
              setActiveId(button.id);
            }}
            onPointerMove={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.pointerId !== event.pointerId) return;
              const from = rowsRef.current.findIndex((item) => item.id === drag.id);
              const to = indexFromPointer(listRef.current, event.clientY, from);
              if (from < 0 || from === to) return;
              moveTo(from, to);
            }}
            onPointerUp={(event) => {
              const drag = dragRef.current;
              if (!drag || drag.pointerId !== event.pointerId) return;
              dragRef.current = null;
              setActiveId(null);
              commit(rowsRef.current);
            }}
            onPointerCancel={() => {
              dragRef.current = null;
              setActiveId(null);
              rowsRef.current = buttons;
              setRows(buttons);
            }}
            onKeyDown={(event) => {
              if (disabled) return;
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
              event.preventDefault();
              const to = event.key === 'ArrowUp' ? index - 1 : index + 1;
              commit(moveTo(index, to));
            }}
          >
            <GripVertical className="h-4 w-4" aria-hidden />
          </button>
          {children(button)}
        </div>
      ))}
    </div>
  );
}
