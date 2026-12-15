import { positionAfter, type BoardSnapshot } from '@kanban/shared';
import { cardsInColumn } from '../state/boardState';

/** Sütunların bırakma alanı kimlikleri kart kimlikleriyle çakışmasın diye önek taşır. */
export const COLUMN_DROP_PREFIX = 'column:';

export const columnDropId = (columnId: string) => `${COLUMN_DROP_PREFIX}${columnId}`;

export interface DropTarget {
  toColumnId: string;
  afterCardId: string | null;
  /** İyimser güncelleme için yerelde hesaplanan sıralama anahtarı. */
  position: string;
}

/**
 * Sürükleme bittiğinde kartın nereye gideceğini hesaplar. Değişiklik yoksa null döner.
 * - Aynı sütunda bir kartın üstüne bırakma: liste sırası "arrayMove" mantığıyla değişir.
 * - Başka sütundaki kartın üstüne: imlecin yarısına göre öncesine ya da sonrasına.
 * - Sütunun boş alanına: sütunun sonuna.
 */
export function resolveDrop(
  board: BoardSnapshot,
  activeId: string,
  overId: string,
  placeBelow: boolean,
): DropTarget | null {
  const card = board.cards.find((c) => c.id === activeId);
  if (!card || overId === activeId) return null;

  let toColumnId: string;
  let afterCardId: string | null;

  if (overId.startsWith(COLUMN_DROP_PREFIX)) {
    toColumnId = overId.slice(COLUMN_DROP_PREFIX.length);
    if (!board.columns.some((c) => c.id === toColumnId)) return null;
    const others = cardsInColumn(board, toColumnId).filter((c) => c.id !== activeId);
    afterCardId = others.at(-1)?.id ?? null;
  } else {
    const over = board.cards.find((c) => c.id === overId);
    if (!over) return null;
    toColumnId = over.columnId;
    const list = cardsInColumn(board, toColumnId);
    if (over.columnId === card.columnId) {
      const to = list.findIndex((c) => c.id === overId);
      const reordered = list.filter((c) => c.id !== activeId);
      reordered.splice(to, 0, card);
      afterCardId = reordered[to - 1]?.id ?? null;
    } else {
      const index = list.findIndex((c) => c.id === overId);
      afterCardId = placeBelow ? overId : (list[index - 1]?.id ?? null);
    }
  }

  const siblings = cardsInColumn(board, toColumnId);
  if (toColumnId === card.columnId) {
    const index = siblings.findIndex((c) => c.id === activeId);
    const currentAfter = siblings[index - 1]?.id ?? null;
    if (currentAfter === afterCardId) return null;
  }
  return { toColumnId, afterCardId, position: positionAfter(siblings, afterCardId, activeId) };
}
