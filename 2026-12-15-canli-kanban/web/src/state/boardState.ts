import {
  sortByPosition,
  type BoardChange,
  type BoardEvent,
  type BoardSnapshot,
  type CardDto,
  type ColumnDto,
} from '@kanban/shared';

export interface BoardState {
  board: BoardSnapshot | null;
  /** Olay sırasında boşluk görüldü; tam anlık görüntü beklenir, o zamana kadar olaylar yok sayılır. */
  stale: boolean;
}

export const initialBoardState: BoardState = { board: null, stale: false };

export type BoardAction =
  | { type: 'snapshot'; board: BoardSnapshot }
  | { type: 'event'; event: BoardEvent }
  | { type: 'optimisticMove'; cardId: string; toColumnId: string; position: string }
  | { type: 'cardConfirmed'; card: CardDto }
  | { type: 'stale' };

function upsert<T extends { id: string }>(items: T[], item: T): T[] {
  return items.some((i) => i.id === item.id)
    ? items.map((i) => (i.id === item.id ? item : i))
    : [...items, item];
}

export function applyChange(board: BoardSnapshot, change: BoardChange): BoardSnapshot {
  switch (change.kind) {
    case 'board.renamed':
      return { ...board, name: change.name };
    case 'column.created':
    case 'column.updated':
      return { ...board, columns: upsert(board.columns, change.column) };
    case 'column.deleted':
      return {
        ...board,
        columns: board.columns.filter((c) => c.id !== change.columnId),
        cards: board.cards.filter((c) => c.columnId !== change.columnId),
      };
    case 'card.created':
    case 'card.updated':
    case 'card.moved':
      return { ...board, cards: upsert(board.cards, change.card) };
    case 'card.deleted':
      return { ...board, cards: board.cards.filter((c) => c.id !== change.cardId) };
  }
}

/**
 * Pano durumunu yalnızca sunucu olaylarıyla ilerleten saf reducer.
 * Revizyon kuralı: r <= mevcut ise olay zaten uygulanmıştır (yok say);
 * r = mevcut + 1 ise uygula; daha büyükse arada olay kaçmıştır (stale -> resync).
 */
export function boardReducer(state: BoardState, action: BoardAction): BoardState {
  switch (action.type) {
    case 'snapshot':
      return { board: action.board, stale: false };
    case 'stale':
      return state.stale ? state : { ...state, stale: true };
    case 'event': {
      const { board } = state;
      const { event } = action;
      if (!board || state.stale || event.boardId !== board.id) return state;
      if (event.revision <= board.revision) return state;
      if (event.revision !== board.revision + 1) return { ...state, stale: true };
      return { ...state, board: { ...applyChange(board, event), revision: event.revision } };
    }
    case 'optimisticMove': {
      if (!state.board) return state;
      const cards = state.board.cards.map((c) =>
        c.id === action.cardId
          ? { ...c, columnId: action.toColumnId, position: action.position }
          : c,
      );
      return { ...state, board: { ...state.board, cards } };
    }
    case 'cardConfirmed': {
      // REST cevabı olaydan önce gelebilir; yalnızca daha yeni sürümse yerel kartı günceller.
      const current = state.board?.cards.find((c) => c.id === action.card.id);
      if (!state.board || !current || current.version >= action.card.version) return state;
      return { ...state, board: { ...state.board, cards: upsert(state.board.cards, action.card) } };
    }
  }
}

export function sortedColumns(board: BoardSnapshot): ColumnDto[] {
  return sortByPosition(board.columns);
}

export function cardsInColumn(board: BoardSnapshot, columnId: string): CardDto[] {
  return sortByPosition(board.cards.filter((c) => c.columnId === columnId));
}
