import { Prisma, type Card, type Column, type PrismaClient } from '@prisma/client';
import type { BoardSnapshot, BoardSummary } from '@kanban/shared';
import { sortByPosition } from '@kanban/shared';
import { NotFoundError } from '../domain/errors';
import { toCardDto, toColumnDto } from '../domain/mappers';

export type Tx = Prisma.TransactionClient;

/** Veri erişim katmanı: yalnızca Prisma sorguları, iş kuralı yok. */
export class BoardRepository {
  /** Bir önceki yazma işleminin bitişi; yeni işlem bunun arkasına sıralanır. */
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: PrismaClient) {}

  /**
   * Yazma işlemlerini süreç içinde tek sıraya dizer. SQLite zaten tek yazıcıya izin verir;
   * işlemleri bağlantı havuzunda kilit için yarıştırmak yerine sıraya koymak, az çekirdekli
   * makinelerde busy_timeout'a takılan beklemeleri önler ve revizyon sırasını belirgin kılar.
   */
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    const run = this.writeQueue.then(() =>
      this.db.$transaction(work, { maxWait: 10_000, timeout: 10_000 }),
    );
    this.writeQueue = run.catch(() => undefined);
    return run;
  }

  async listBoards(): Promise<BoardSummary[]> {
    const rows = await this.db.board.findMany({
      orderBy: { updatedAt: 'desc' },
      select: { id: true, name: true, updatedAt: true, _count: { select: { cards: true } } },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      cardCount: r._count.cards,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async createBoard(
    tx: Tx,
    name: string,
    columns: { name: string; position: string; wipLimit: number | null }[],
  ): Promise<string> {
    const board = await tx.board.create({
      data: { name, columns: { create: columns } },
      select: { id: true },
    });
    return board.id;
  }

  async findSnapshot(
    boardId: string,
    db: Tx | PrismaClient = this.db,
  ): Promise<BoardSnapshot | null> {
    const board = await db.board.findUnique({
      where: { id: boardId },
      include: { columns: true, cards: true },
    });
    if (!board) return null;
    return {
      id: board.id,
      name: board.name,
      revision: board.revision,
      columns: sortByPosition(board.columns).map(toColumnDto),
      cards: sortByPosition(board.cards).map(toCardDto),
    };
  }

  /**
   * Panonun revizyonunu artırır ve yeni değeri döner. Her yazma işleminin İLK sorgusudur:
   * SQLite yazma kilidini en başta aldığı için işlem içindeki okumalar tutarlı kalır.
   */
  async bumpRevision(tx: Tx, boardId: string): Promise<number> {
    try {
      const b = await tx.board.update({
        where: { id: boardId },
        data: { revision: { increment: 1 } },
        select: { revision: true },
      });
      return b.revision;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') {
        throw new NotFoundError('Pano', boardId);
      }
      throw e;
    }
  }

  renameBoard(tx: Tx, boardId: string, name: string) {
    return tx.board.update({ where: { id: boardId }, data: { name } });
  }

  findColumn(columnId: string, db: Tx | PrismaClient = this.db): Promise<Column | null> {
    return db.column.findUnique({ where: { id: columnId } });
  }

  listColumns(tx: Tx, boardId: string): Promise<Column[]> {
    return tx.column.findMany({ where: { boardId } });
  }

  createColumn(
    tx: Tx,
    data: { boardId: string; name: string; position: string; wipLimit: number | null },
  ) {
    return tx.column.create({ data });
  }

  updateColumn(tx: Tx, columnId: string, data: { name?: string; wipLimit?: number | null }) {
    return tx.column.update({ where: { id: columnId }, data });
  }

  deleteColumn(tx: Tx, columnId: string) {
    return tx.column.delete({ where: { id: columnId } });
  }

  findCard(cardId: string, db: Tx | PrismaClient = this.db): Promise<Card | null> {
    return db.card.findUnique({ where: { id: cardId } });
  }

  listCardsInColumn(tx: Tx, columnId: string): Promise<Card[]> {
    return tx.card.findMany({ where: { columnId } });
  }

  countCardsInColumn(tx: Tx, columnId: string): Promise<number> {
    return tx.card.count({ where: { columnId } });
  }

  createCard(
    tx: Tx,
    data: {
      boardId: string;
      columnId: string;
      title: string;
      description: string;
      position: string;
    },
  ) {
    return tx.card.create({ data });
  }

  /** Sürüm koşullu güncelleme: başka biri araya girdiyse 0 satır etkilenir. */
  async updateCardIfVersion(
    tx: Tx,
    cardId: string,
    expectedVersion: number,
    data: Prisma.CardUncheckedUpdateManyInput,
  ): Promise<Card | null> {
    const { count } = await tx.card.updateMany({
      where: { id: cardId, version: expectedVersion },
      data: { ...data, version: { increment: 1 } },
    });
    return count === 0 ? null : tx.card.findUnique({ where: { id: cardId } });
  }

  async deleteCardIfVersion(tx: Tx, cardId: string, expectedVersion: number): Promise<boolean> {
    const { count } = await tx.card.deleteMany({ where: { id: cardId, version: expectedVersion } });
    return count === 1;
  }
}
