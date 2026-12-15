import { PrismaClient } from '@prisma/client';

export type Db = PrismaClient;

export function createPrisma(url?: string): PrismaClient {
  return new PrismaClient(url ? { datasources: { db: { url } } } : undefined);
}

/**
 * SQLite'ı eşzamanlı kullanıma hazırlar: WAL kipi okuyucuların yazıcıyı beklememesini sağlar,
 * busy_timeout da kilit çakışmasında hemen hata vermek yerine bekletir.
 */
export async function tuneSqlite(prisma: PrismaClient): Promise<void> {
  await prisma.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  await prisma.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
}
