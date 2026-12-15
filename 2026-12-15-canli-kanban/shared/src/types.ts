/** Ağ üzerinden taşınan veri modelleri (tarih alanları ISO-8601 metin). */

export interface BoardSummary {
  id: string;
  name: string;
  cardCount: number;
  updatedAt: string;
}

export interface ColumnDto {
  id: string;
  boardId: string;
  name: string;
  /** Kesirli sıralama anahtarı; bayt sırasıyla karşılaştırılır. */
  position: string;
  wipLimit: number | null;
}

export interface CardDto {
  id: string;
  boardId: string;
  columnId: string;
  title: string;
  description: string;
  position: string;
  /** İyimser eşzamanlılık için; her değişiklikte bir artar. */
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface BoardSnapshot {
  id: string;
  name: string;
  /** Panodaki her değişiklikte bir artan sayaç. İstemci kaçırdığı olayı bununla fark eder. */
  revision: number;
  columns: ColumnDto[];
  cards: CardDto[];
}

export type BoardChange =
  | { kind: 'board.renamed'; name: string }
  | { kind: 'column.created'; column: ColumnDto }
  | { kind: 'column.updated'; column: ColumnDto }
  | { kind: 'column.deleted'; columnId: string }
  | { kind: 'card.created'; card: CardDto }
  | { kind: 'card.updated'; card: CardDto }
  | { kind: 'card.moved'; card: CardDto; fromColumnId: string }
  | { kind: 'card.deleted'; cardId: string; columnId: string };

export type BoardEvent = BoardChange & {
  boardId: string;
  revision: number;
  /** Değişikliği yapan istemcinin kimliği (X-Client-Id). Bilinmiyorsa null. */
  actorId: string | null;
  at: string;
};

export interface PresenceUser {
  clientId: string;
  name: string;
}

export interface ApiErrorBody {
  error: {
    code: 'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'WIP_LIMIT' | 'INTERNAL';
    message: string;
    details?: unknown;
  };
}
