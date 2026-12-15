import { sortByPosition, type BoardSnapshot } from '@kanban/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, NotFoundError, ValidationError, WipLimitError } from '../src/domain/errors';
import { BoardRepository } from '../src/repositories/boardRepository';
import { BoardService } from '../src/services/boardService';
import { CollectingPublisher } from '../src/services/eventPublisher';
import { useTestDb } from './helpers';

const prisma = useTestDb();

let publisher: CollectingPublisher;
let service: BoardService;
let board: BoardSnapshot;

const col = (name: string) => board.columns.find((c) => c.name === name)!;

async function titlesIn(columnName: string): Promise<string[]> {
  const snap = await service.getSnapshot(board.id);
  const column = snap.columns.find((c) => c.name === columnName)!;
  return sortByPosition(snap.cards.filter((c) => c.columnId === column.id)).map((c) => c.title);
}

async function addCards(columnName: string, titles: string[]) {
  const out = [];
  for (const title of titles) {
    out.push(
      (
        await service.createCard(
          board.id,
          { columnId: col(columnName).id, title, description: '' },
          'u1',
        )
      ).value,
    );
  }
  return out;
}

beforeEach(async () => {
  publisher = new CollectingPublisher();
  service = new BoardService(
    new BoardRepository(prisma),
    publisher,
    () => new Date('2026-12-15T09:00:00Z'),
  );
  board = await service.createBoard('Sprint 12');
});

describe('BoardService (SQLite üzerinde)', () => {
  it('yeni panoyu varsayılan üç sütunla ve 0 revizyonla oluşturur', () => {
    expect(board.revision).toBe(0);
    expect(board.columns.map((c) => [c.name, c.wipLimit])).toEqual([
      ['Yapılacak', null],
      ['Yapılıyor', 3],
      ['Tamamlandı', null],
    ]);
  });

  it('her değişiklikte revizyonu bir artırır ve olayı işlem bittikten sonra yayınlar', async () => {
    const [a] = await addCards('Yapılacak', ['A', 'B']);
    await service.updateCard(a!.id, { title: 'A2', expectedVersion: 1 }, 'u2');

    expect(publisher.events.map((e) => [e.kind, e.revision, e.actorId])).toEqual([
      ['card.created', 1, 'u1'],
      ['card.created', 2, 'u1'],
      ['card.updated', 3, 'u2'],
    ]);
    expect(publisher.events[0]).toMatchObject({
      boardId: board.id,
      at: '2026-12-15T09:00:00.000Z',
    });
    expect((await service.getSnapshot(board.id)).revision).toBe(3);
  });

  it('yeni kartı sütunun sonuna ekler', async () => {
    await addCards('Yapılacak', ['bir', 'iki', 'üç']);
    expect(await titlesIn('Yapılacak')).toEqual(['bir', 'iki', 'üç']);
  });

  it('kartı aynı sütun içinde yeniden sıralar', async () => {
    const [a, , c] = await addCards('Yapılacak', ['A', 'B', 'C']);
    await service.moveCard(
      c!.id,
      { toColumnId: col('Yapılacak').id, afterCardId: null, expectedVersion: 1 },
      'u1',
    );
    expect(await titlesIn('Yapılacak')).toEqual(['C', 'A', 'B']);

    await service.moveCard(
      c!.id,
      { toColumnId: col('Yapılacak').id, afterCardId: a!.id, expectedVersion: 2 },
      'u1',
    );
    expect(await titlesIn('Yapılacak')).toEqual(['A', 'C', 'B']);
  });

  it('kartı başka sütuna taşır, sürümü artırır ve kaynak sütunu olaya yazar', async () => {
    const [a] = await addCards('Yapılacak', ['A']);
    const [x] = await addCards('Tamamlandı', ['X']);
    const { value } = await service.moveCard(
      a!.id,
      { toColumnId: col('Tamamlandı').id, afterCardId: x!.id, expectedVersion: 1 },
      'u1',
    );

    expect(value).toMatchObject({ columnId: col('Tamamlandı').id, version: 2 });
    expect(await titlesIn('Tamamlandı')).toEqual(['X', 'A']);
    expect(publisher.events.at(-1)).toMatchObject({
      kind: 'card.moved',
      fromColumnId: col('Yapılacak').id,
    });
  });

  it('eski sürümle yapılan değişikliği 409 ile reddeder ve güncel kartı döner', async () => {
    const [a] = await addCards('Yapılacak', ['A']);
    await service.updateCard(a!.id, { title: 'Ali değiştirdi', expectedVersion: 1 }, 'ali');

    const err = await service
      .updateCard(a!.id, { title: 'Ayşe değiştirdi', expectedVersion: 1 }, 'ayse')
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as ConflictError).details).toMatchObject({
      current: { title: 'Ali değiştirdi', version: 2 },
    });

    const moveErr = await service
      .moveCard(
        a!.id,
        { toColumnId: col('Tamamlandı').id, afterCardId: null, expectedVersion: 1 },
        'ayse',
      )
      .catch((e: unknown) => e);
    expect(moveErr).toBeInstanceOf(ConflictError);
  });

  it('başarısız değişiklik revizyonu artırmaz ve olay yayınlamaz', async () => {
    const [a] = await addCards('Yapılacak', ['A']);
    const before = publisher.events.length;
    await expect(
      service.updateCard(a!.id, { title: 'x', expectedVersion: 99 }, 'u1'),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(publisher.events).toHaveLength(before);
    expect((await service.getSnapshot(board.id)).revision).toBe(1);
  });

  it('WIP sınırı dolu sütuna kart eklemeyi ve taşımayı engeller, sütun içi sıralamaya izin verir', async () => {
    const doing = await addCards('Yapılıyor', ['1', '2', '3']);
    await expect(addCards('Yapılıyor', ['4'])).rejects.toBeInstanceOf(WipLimitError);

    const [todo] = await addCards('Yapılacak', ['T']);
    await expect(
      service.moveCard(
        todo!.id,
        { toColumnId: col('Yapılıyor').id, afterCardId: null, expectedVersion: 1 },
        'u1',
      ),
    ).rejects.toBeInstanceOf(WipLimitError);

    await service.moveCard(
      doing[2]!.id,
      { toColumnId: col('Yapılıyor').id, afterCardId: null, expectedVersion: 1 },
      'u1',
    );
    expect(await titlesIn('Yapılıyor')).toEqual(['3', '1', '2']);
  });

  it('referans kart hedef sütunda değilse çakışma verir (eski ekran görüntüsü)', async () => {
    const [a] = await addCards('Yapılacak', ['A']);
    const [b] = await addCards('Tamamlandı', ['B']);
    await expect(
      service.moveCard(
        a!.id,
        { toColumnId: col('Yapılacak').id, afterCardId: b!.id, expectedVersion: 1 },
        'u1',
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT', details: { anchorId: b!.id } });
  });

  it('başka panonun sütununa kart koymayı reddeder', async () => {
    const other = await service.createBoard('Başka');
    await expect(
      service.createCard(
        board.id,
        { columnId: other.columns[0]!.id, title: 'x', description: '' },
        null,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('olmayan kayıtlar için NotFoundError verir', async () => {
    await expect(service.getSnapshot('yok')).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      service.updateCard('yok', { title: 'x', expectedVersion: 1 }, null),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(service.renameBoard('yok', 'x', null)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('sütun ekler, günceller; dolu sütunu silmez, boş sütunu siler', async () => {
    const { value: review } = await service.createColumn(
      board.id,
      { name: 'İnceleme', wipLimit: 2 },
      'u1',
    );
    expect((await service.getSnapshot(board.id)).columns.map((c) => c.name)).toEqual([
      'Yapılacak',
      'Yapılıyor',
      'Tamamlandı',
      'İnceleme',
    ]);

    const { value: updated } = await service.updateColumn(review.id, { wipLimit: null }, 'u1');
    expect(updated.wipLimit).toBeNull();

    await addCards('Yapılacak', ['A']);
    await expect(service.deleteColumn(col('Yapılacak').id, 'u1')).rejects.toBeInstanceOf(
      ConflictError,
    );
    await service.deleteColumn(review.id, 'u1');
    expect((await service.getSnapshot(board.id)).columns).toHaveLength(3);
  });

  it('kartı sürüm kontrolüyle siler', async () => {
    const [a] = await addCards('Yapılacak', ['A']);
    await expect(service.deleteCard(a!.id, 5, 'u1')).rejects.toBeInstanceOf(ConflictError);
    await service.deleteCard(a!.id, 1, 'u1');
    expect(publisher.events.at(-1)).toMatchObject({ kind: 'card.deleted', cardId: a!.id });
    expect(await titlesIn('Yapılacak')).toEqual([]);
  });

  it('aynı kartı aynı anda taşıyan iki kullanıcıdan yalnızca biri kazanır', async () => {
    const [a] = await addCards('Yapılacak', ['A']);
    const results = await Promise.allSettled([
      service.moveCard(
        a!.id,
        { toColumnId: col('Yapılıyor').id, afterCardId: null, expectedVersion: 1 },
        'ali',
      ),
      service.moveCard(
        a!.id,
        { toColumnId: col('Tamamlandı').id, afterCardId: null, expectedVersion: 1 },
        'ayse',
      ),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect((failed[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConflictError);
  });

  it('eşzamanlı yazmalarda revizyonlar boşluksuz ve tekildir', async () => {
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        service.createCard(
          board.id,
          { columnId: col('Yapılacak').id, title: `K${i}`, description: '' },
          null,
        ),
      ),
    );
    const revisions = publisher.events.map((e) => e.revision).sort((a, b) => a - b);
    expect(revisions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(await titlesIn('Yapılacak')).toHaveLength(10);
  });

  it('pano listesini kart sayısıyla döner', async () => {
    await addCards('Yapılacak', ['A', 'B']);
    const list = await service.listBoards();
    expect(list.find((b) => b.id === board.id)).toMatchObject({ name: 'Sprint 12', cardCount: 2 });
  });
});
