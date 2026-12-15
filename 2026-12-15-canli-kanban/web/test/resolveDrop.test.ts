import { applyChange, cardsInColumn } from '../src/state/boardState';
import { columnDropId, resolveDrop, type DropTarget } from '../src/dnd/resolveDrop';
import { describe, expect, it } from 'vitest';
import { sampleBoard } from './fixtures';

const board = sampleBoard();

/** Bırakmayı uygulayıp sütundaki yeni sırayı döner. */
function orderAfter(cardId: string, drop: DropTarget): string[] {
  const current = board.cards.find((c) => c.id === cardId)!;
  const next = applyChange(board, {
    kind: 'card.moved',
    card: { ...current, columnId: drop.toColumnId, position: drop.position },
    fromColumnId: current.columnId,
  });
  return cardsInColumn(next, drop.toColumnId).map((c) => c.id);
}

describe('resolveDrop', () => {
  it('aynı sütunda aşağı taşıma: hedef kartın arkasına koyar', () => {
    const drop = resolveDrop(board, 'a', 'c', false)!;
    expect(drop).toMatchObject({ toColumnId: 'todo', afterCardId: 'c' });
    expect(orderAfter('a', drop)).toEqual(['b', 'c', 'a']);
  });

  it('aynı sütunda yukarı taşıma: hedef kartın önüne koyar', () => {
    const drop = resolveDrop(board, 'c', 'a', true)!;
    expect(drop.afterCardId).toBeNull();
    expect(orderAfter('c', drop)).toEqual(['c', 'a', 'b']);

    const middle = resolveDrop(board, 'c', 'b', false)!;
    expect(middle.afterCardId).toBe('a');
    expect(orderAfter('c', middle)).toEqual(['a', 'c', 'b']);
  });

  it('başka sütundaki kartın üst yarısına bırakınca önüne, alt yarısına bırakınca arkasına koyar', () => {
    const before = resolveDrop(board, 'a', 'd', false)!;
    expect(before).toMatchObject({ toColumnId: 'doing', afterCardId: null });
    expect(orderAfter('a', before)).toEqual(['a', 'd']);

    const after = resolveDrop(board, 'a', 'd', true)!;
    expect(after.afterCardId).toBe('d');
    expect(orderAfter('a', after)).toEqual(['d', 'a']);
  });

  it('sütunun boş alanına bırakınca sona ekler', () => {
    const empty = resolveDrop(board, 'b', columnDropId('done'), false)!;
    expect(empty).toMatchObject({ toColumnId: 'done', afterCardId: null });

    const end = resolveDrop(board, 'd', columnDropId('todo'), false)!;
    expect(end.afterCardId).toBe('c');
    expect(orderAfter('d', end)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('konum değişmiyorsa null döner', () => {
    expect(resolveDrop(board, 'a', 'a', false)).toBeNull();
    expect(resolveDrop(board, 'c', columnDropId('todo'), false)).toBeNull();
    expect(resolveDrop(board, 'd', columnDropId('doing'), false)).toBeNull();
  });

  it('bilinmeyen kart veya hedef için null döner', () => {
    expect(resolveDrop(board, 'yok', 'a', false)).toBeNull();
    expect(resolveDrop(board, 'a', 'yok', false)).toBeNull();
    expect(resolveDrop(board, 'a', columnDropId('yok'), false)).toBeNull();
  });
});
