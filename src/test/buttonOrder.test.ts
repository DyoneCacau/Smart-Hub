import { describe, expect, it } from 'vitest';
import { moveListItem, orderIndexPayload } from '@/services/smartHub/buttonOrder';

describe('buttonOrder', () => {
  it('move um item na lista', () => {
    expect(moveListItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(moveListItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
  });

  it('não altera se o índice for inválido', () => {
    const items = ['a', 'b'];
    expect(moveListItem(items, 0, 0)).toBe(items);
    expect(moveListItem(items, -1, 1)).toBe(items);
  });

  it('gera order_index sequencial', () => {
    expect(orderIndexPayload([{ id: 'x' }, { id: 'y' }])).toEqual([
      { id: 'x', order_index: 0 },
      { id: 'y', order_index: 1 },
    ]);
  });
});
