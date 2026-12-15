import type { BoardChange, BoardEvent, BoardSnapshot, CardDto, ColumnDto } from '@kanban/shared';

export function column(id: string, position: string, wipLimit: number | null = null): ColumnDto {
  return { id, boardId: 'b1', name: id.toUpperCase(), position, wipLimit };
}

export function card(id: string, columnId: string, position: string, version = 1): CardDto {
  return {
    id,
    boardId: 'b1',
    columnId,
    title: `Kart ${id}`,
    description: '',
    position,
    version,
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T09:00:00.000Z',
  };
}

/** todo: a, b, c · doing: d · done: boş */
export function sampleBoard(revision = 5): BoardSnapshot {
  return {
    id: 'b1',
    name: 'Sprint',
    revision,
    columns: [column('todo', 'a0'), column('doing', 'a1', 2), column('done', 'a2')],
    cards: [
      card('b', 'todo', 'a1'),
      card('a', 'todo', 'a0'),
      card('c', 'todo', 'a2'),
      card('d', 'doing', 'a0'),
    ],
  };
}

export function event(revision: number, change: BoardChange): BoardEvent {
  return {
    ...change,
    boardId: 'b1',
    revision,
    actorId: 'x',
    at: '2026-12-15T09:00:00.000Z',
  };
}
