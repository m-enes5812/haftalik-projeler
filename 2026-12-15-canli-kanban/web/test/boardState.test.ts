import { describe, expect, it } from 'vitest';
import {
  boardReducer,
  cardsInColumn,
  initialBoardState,
  sortedColumns,
} from '../src/state/boardState';
import { card, column, event, sampleBoard } from './fixtures';

const loaded = boardReducer(initialBoardState, { type: 'snapshot', board: sampleBoard(5) });
const ids = (s: typeof loaded, col: string) => cardsInColumn(s.board!, col).map((c) => c.id);

describe('boardReducer', () => {
  it('kartları ve sütunları sıralama anahtarına göre verir', () => {
    expect(ids(loaded, 'todo')).toEqual(['a', 'b', 'c']);
    expect(sortedColumns(loaded.board!).map((c) => c.id)).toEqual(['todo', 'doing', 'done']);
  });

  it('sıradaki revizyonlu olayı uygular ve revizyonu ilerletir', () => {
    const next = boardReducer(loaded, {
      type: 'event',
      event: event(6, { kind: 'card.created', card: card('e', 'done', 'a0') }),
    });
    expect(next.board!.revision).toBe(6);
    expect(ids(next, 'done')).toEqual(['e']);
  });

  it('eski ya da tekrar gelen olayı yok sayar', () => {
    const dup = boardReducer(loaded, {
      type: 'event',
      event: event(5, { kind: 'board.renamed', name: 'Eski' }),
    });
    expect(dup).toBe(loaded);
  });

  it('revizyon boşluğunda olayı uygulamaz, stale işaretler ve sonraki olayları bekletir', () => {
    const gap = boardReducer(loaded, {
      type: 'event',
      event: event(8, { kind: 'board.renamed', name: 'Atlandı' }),
    });
    expect(gap.stale).toBe(true);
    expect(gap.board!.name).toBe('Sprint');

    const ignored = boardReducer(gap, {
      type: 'event',
      event: event(6, { kind: 'board.renamed', name: 'X' }),
    });
    expect(ignored).toBe(gap);

    const fresh = boardReducer(gap, {
      type: 'snapshot',
      board: { ...sampleBoard(8), name: 'Güncel' },
    });
    expect(fresh).toMatchObject({ stale: false, board: { revision: 8, name: 'Güncel' } });
  });

  it('başka panonun olayını yok sayar', () => {
    const other = { ...event(6, { kind: 'board.renamed', name: 'X' }), boardId: 'b2' };
    expect(boardReducer(loaded, { type: 'event', event: other })).toBe(loaded);
  });

  it('tüm değişiklik türlerini uygular', () => {
    let s = loaded;
    const apply = (rev: number, change: Parameters<typeof event>[1]) =>
      (s = boardReducer(s, { type: 'event', event: event(rev, change) }));

    apply(6, { kind: 'board.renamed', name: 'Yeni' });
    apply(7, { kind: 'column.created', column: column('qa', 'a3', 1) });
    apply(8, { kind: 'column.updated', column: { ...column('qa', 'a3'), name: 'Test' } });
    apply(9, {
      kind: 'card.moved',
      card: { ...card('a', 'qa', 'a0'), version: 2 },
      fromColumnId: 'todo',
    });
    apply(10, {
      kind: 'card.updated',
      card: { ...card('b', 'todo', 'a1'), title: 'B2', version: 2 },
    });
    apply(11, { kind: 'card.deleted', cardId: 'c', columnId: 'todo' });

    expect(s.board!.name).toBe('Yeni');
    expect(s.board!.columns.find((c) => c.id === 'qa')).toMatchObject({
      name: 'Test',
      wipLimit: null,
    });
    expect(ids(s, 'qa')).toEqual(['a']);
    expect(ids(s, 'todo')).toEqual(['b']);
    expect(s.board!.cards.find((c) => c.id === 'b')!.title).toBe('B2');

    apply(12, { kind: 'column.deleted', columnId: 'qa' });
    expect(s.board!.columns).toHaveLength(3);
    expect(s.board!.cards.some((c) => c.id === 'a')).toBe(false);
    expect(s.board!.revision).toBe(12);
  });

  it('iyimser taşımada revizyonu değiştirmez, sunucu olayı kesin hâli yazar', () => {
    const moved = boardReducer(loaded, {
      type: 'optimisticMove',
      cardId: 'a',
      toColumnId: 'done',
      position: 'a0',
    });
    expect(ids(moved, 'done')).toEqual(['a']);
    expect(moved.board!.revision).toBe(5);

    const confirmed = boardReducer(moved, {
      type: 'event',
      event: event(6, {
        kind: 'card.moved',
        card: card('a', 'done', 'a0', 2),
        fromColumnId: 'todo',
      }),
    });
    expect(confirmed.board!.cards.find((c) => c.id === 'a')!.version).toBe(2);
  });

  it('REST onayını yalnızca daha yeni sürümse uygular', () => {
    const newer = boardReducer(loaded, {
      type: 'cardConfirmed',
      card: { ...card('a', 'todo', 'a0', 3), title: 'Yeni' },
    });
    expect(newer.board!.cards.find((c) => c.id === 'a')!.title).toBe('Yeni');

    const older = boardReducer(newer, { type: 'cardConfirmed', card: card('a', 'todo', 'a0', 2) });
    expect(older).toBe(newer);

    const unknown = boardReducer(loaded, {
      type: 'cardConfirmed',
      card: card('zz', 'todo', 'a0', 9),
    });
    expect(unknown).toBe(loaded);
  });

  it('pano yokken olayları ve iyimser işlemleri yok sayar', () => {
    expect(
      boardReducer(initialBoardState, {
        type: 'event',
        event: event(1, { kind: 'board.renamed', name: 'x' }),
      }),
    ).toBe(initialBoardState);
    expect(
      boardReducer(initialBoardState, {
        type: 'optimisticMove',
        cardId: 'a',
        toColumnId: 'b',
        position: 'a0',
      }),
    ).toBe(initialBoardState);
    const stale = boardReducer(initialBoardState, { type: 'stale' });
    expect(boardReducer(stale, { type: 'stale' })).toBe(stale);
  });
});
