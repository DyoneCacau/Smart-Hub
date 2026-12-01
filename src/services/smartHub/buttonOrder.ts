export function moveListItem<T>(items: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) {
    return items;
  }
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function orderIndexPayload(items: { id: string }[]): { id: string; order_index: number }[] {
  return items.map((item, index) => ({ id: item.id, order_index: index }));
}
