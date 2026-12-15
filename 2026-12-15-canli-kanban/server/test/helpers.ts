import { afterAll, beforeEach } from 'vitest';
import { createPrisma, tuneSqlite } from '../src/db/prisma';

/** Testler arasında paylaşılan tek Prisma istemcisi; her testten önce tablolar boşaltılır. */
export function useTestDb() {
  const prisma = createPrisma(process.env.DATABASE_URL);
  let tuned = false;

  beforeEach(async () => {
    if (!tuned) {
      await tuneSqlite(prisma);
      tuned = true;
    }
    await prisma.card.deleteMany();
    await prisma.column.deleteMany();
    await prisma.board.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  return prisma;
}

export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
