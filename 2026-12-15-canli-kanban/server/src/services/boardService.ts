import type { Card } from '@prisma/client';
import {
  AnchorNotFoundError,
  positionAfter,
  positionAtEnd,
  type BoardChange,
  type BoardSnapshot,
  type BoardSummary,
  type CardDto,
  type ColumnDto,
  type CreateColumnInput,
  type MoveCardInput,
  type UpdateCardInput,
  type UpdateColumnInput,
} from '@kanban/shared';
import { ConflictError, NotFoundError, ValidationError, WipLimitError } from '../domain/errors';
import { toCardDto, toColumnDto } from '../domain/mappers';
import type { BoardRepository, Tx } from '../repositories/boardRepository';
import type { EventPublisher } from './eventPublisher';

export const DEFAULT_COLUMNS: readonly { name: string; wipLimit: number | null }[] = [
  { name: 'Yapılacak', wipLimit: null },
  { name: 'Yapılıyor', wipLimit: 3 },
  { name: 'Tamamlandı', wipLimit: null },
];

export interface Mutation<T> {
  value: T;
  revision: number;
}

/**
 * İş kuralları: WIP sınırı, iyimser kilit (sürüm), sıralama ve olay üretimi.
 * Her değişiklik tek bir veritabanı işleminde yapılır; olay ancak işlem başarıyla
 * bittikten sonra yayınlanır (yarım kalan değişiklik hiçbir istemciye gitmez).
 */
export class BoardService {
  constructor(
    private readonly repo: BoardRepository,
    private readonly publisher: EventPublisher,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  listBoards(): Promise<BoardSummary[]> {
    return this.repo.listBoards();
  }

  async createBoard(name: string): Promise<BoardSnapshot> {
    const columns: { id: string; name: string; position: string; wipLimit: number | null }[] = [];
    for (const c of DEFAULT_COLUMNS) {
      columns.push({ ...c, id: c.name, position: positionAtEnd(columns) });
    }
    const id = await this.repo.transaction((tx) =>
      this.repo.createBoard(
        tx,
        name,
        columns.map(({ name, position, wipLimit }) => ({ name, position, wipLimit })),
      ),
    );
    return this.getSnapshot(id);
  }

  async getSnapshot(boardId: string): Promise<BoardSnapshot> {
    const snapshot = await this.repo.findSnapshot(boardId);
    if (!snapshot) throw new NotFoundError('Pano', boardId);
    return snapshot;
  }

  /** Gerçek zamanlı katman için: bulunamazsa hata yerine null. */
  findSnapshot(boardId: string): Promise<BoardSnapshot | null> {
    return this.repo.findSnapshot(boardId);
  }

  renameBoard(
    boardId: string,
    name: string,
    actorId: string | null,
  ): Promise<Mutation<{ name: string }>> {
    return this.mutate(boardId, actorId, async (tx) => {
      await this.repo.renameBoard(tx, boardId, name);
      return { value: { name }, change: { kind: 'board.renamed', name } };
    });
  }

  // ---------- Sütunlar ----------

  createColumn(
    boardId: string,
    input: CreateColumnInput,
    actorId: string | null,
  ): Promise<Mutation<ColumnDto>> {
    return this.mutate(boardId, actorId, async (tx) => {
      const existing = await this.repo.listColumns(tx, boardId);
      const column = toColumnDto(
        await this.repo.createColumn(tx, {
          boardId,
          name: input.name,
          wipLimit: input.wipLimit ?? null,
          position: positionAtEnd(existing),
        }),
      );
      return { value: column, change: { kind: 'column.created', column } };
    });
  }

  async updateColumn(
    columnId: string,
    input: UpdateColumnInput,
    actorId: string | null,
  ): Promise<Mutation<ColumnDto>> {
    const boardId = await this.boardIdOfColumn(columnId);
    return this.mutate(boardId, actorId, async (tx) => {
      await this.requireColumn(tx, columnId, boardId);
      const column = toColumnDto(await this.repo.updateColumn(tx, columnId, input));
      return { value: column, change: { kind: 'column.updated', column } };
    });
  }

  async deleteColumn(
    columnId: string,
    actorId: string | null,
  ): Promise<Mutation<{ columnId: string }>> {
    const boardId = await this.boardIdOfColumn(columnId);
    return this.mutate(boardId, actorId, async (tx) => {
      await this.requireColumn(tx, columnId, boardId);
      const count = await this.repo.countCardsInColumn(tx, columnId);
      if (count > 0) {
        throw new ConflictError(`Sütunda ${count} kart var; önce kartları taşıyın veya silin`);
      }
      await this.repo.deleteColumn(tx, columnId);
      return { value: { columnId }, change: { kind: 'column.deleted', columnId } };
    });
  }

  // ---------- Kartlar ----------

  createCard(
    boardId: string,
    input: { columnId: string; title: string; description: string },
    actorId: string | null,
  ): Promise<Mutation<CardDto>> {
    return this.mutate(boardId, actorId, async (tx) => {
      const column = await this.requireColumn(tx, input.columnId, boardId);
      const siblings = await this.repo.listCardsInColumn(tx, column.id);
      this.assertWip(column, siblings.length);
      const card = toCardDto(
        await this.repo.createCard(tx, {
          boardId,
          columnId: column.id,
          title: input.title,
          description: input.description,
          position: positionAtEnd(siblings),
        }),
      );
      return { value: card, change: { kind: 'card.created', card } };
    });
  }

  async updateCard(
    cardId: string,
    input: UpdateCardInput,
    actorId: string | null,
  ): Promise<Mutation<CardDto>> {
    const boardId = await this.boardIdOfCard(cardId);
    return this.mutate(boardId, actorId, async (tx) => {
      const { expectedVersion, ...data } = input;
      const updated = await this.repo.updateCardIfVersion(tx, cardId, expectedVersion, data);
      if (!updated) return this.throwStale(tx, cardId);
      const card = toCardDto(updated);
      return { value: card, change: { kind: 'card.updated', card } };
    });
  }

  async moveCard(
    cardId: string,
    input: MoveCardInput,
    actorId: string | null,
  ): Promise<Mutation<CardDto>> {
    const boardId = await this.boardIdOfCard(cardId);
    return this.mutate(boardId, actorId, async (tx) => {
      const current = await this.repo.findCard(cardId, tx);
      if (!current) throw new NotFoundError('Kart', cardId);
      if (current.version !== input.expectedVersion) await this.throwStale(tx, cardId);

      const target = await this.requireColumn(tx, input.toColumnId, boardId);
      const siblings = await this.repo.listCardsInColumn(tx, target.id);
      if (target.id !== current.columnId) this.assertWip(target, siblings.length);

      let position: string;
      try {
        position = positionAfter(siblings, input.afterCardId, cardId);
      } catch (e) {
        if (e instanceof AnchorNotFoundError) {
          throw new ConflictError('Referans kart artık hedef sütunda değil; pano yenilenmeli', {
            anchorId: e.anchorId,
          });
        }
        throw e;
      }

      const moved = await this.repo.updateCardIfVersion(tx, cardId, input.expectedVersion, {
        columnId: target.id,
        position,
      });
      if (!moved) return this.throwStale(tx, cardId);
      const card = toCardDto(moved);
      return { value: card, change: { kind: 'card.moved', card, fromColumnId: current.columnId } };
    });
  }

  async deleteCard(
    cardId: string,
    expectedVersion: number,
    actorId: string | null,
  ): Promise<Mutation<{ cardId: string }>> {
    const boardId = await this.boardIdOfCard(cardId);
    return this.mutate(boardId, actorId, async (tx) => {
      const current = await this.repo.findCard(cardId, tx);
      if (!current) throw new NotFoundError('Kart', cardId);
      const ok = await this.repo.deleteCardIfVersion(tx, cardId, expectedVersion);
      if (!ok) await this.throwStale(tx, cardId);
      return {
        value: { cardId },
        change: { kind: 'card.deleted', cardId, columnId: current.columnId },
      };
    });
  }

  // ---------- Yardımcılar ----------

  private async mutate<T>(
    boardId: string,
    actorId: string | null,
    work: (tx: Tx) => Promise<{ value: T; change: BoardChange }>,
  ): Promise<Mutation<T>> {
    const { value, change, revision } = await this.repo.transaction(async (tx) => {
      const revision = await this.repo.bumpRevision(tx, boardId);
      return { ...(await work(tx)), revision };
    });
    this.publisher.publish({
      ...change,
      boardId,
      revision,
      actorId,
      at: this.clock().toISOString(),
    });
    return { value, revision };
  }

  private assertWip(column: { name: string; wipLimit: number | null }, currentCount: number): void {
    if (column.wipLimit !== null && currentCount >= column.wipLimit) {
      throw new WipLimitError(column.name, column.wipLimit);
    }
  }

  private async requireColumn(tx: Tx, columnId: string, boardId: string) {
    const column = await this.repo.findColumn(columnId, tx);
    if (!column) throw new NotFoundError('Sütun', columnId);
    if (column.boardId !== boardId) {
      throw new ValidationError('Sütun bu panoya ait değil', { columnId, boardId });
    }
    return column;
  }

  private async throwStale(tx: Tx, cardId: string): Promise<never> {
    const fresh: Card | null = await this.repo.findCard(cardId, tx);
    if (!fresh) throw new NotFoundError('Kart', cardId);
    throw new ConflictError('Kart siz düzenlerken başka biri tarafından değiştirildi', {
      current: toCardDto(fresh),
    });
  }

  private async boardIdOfCard(cardId: string): Promise<string> {
    const card = await this.repo.findCard(cardId);
    if (!card) throw new NotFoundError('Kart', cardId);
    return card.boardId;
  }

  private async boardIdOfColumn(columnId: string): Promise<string> {
    const column = await this.repo.findColumn(columnId);
    if (!column) throw new NotFoundError('Sütun', columnId);
    return column.boardId;
  }
}
