import { buildApp } from './app';
import { loadConfig } from './config/config';
import { createPrisma, tuneSqlite } from './db/prisma';

async function main(): Promise<void> {
  const config = loadConfig();
  const prisma = createPrisma(config.DATABASE_URL);
  await tuneSqlite(prisma);

  const { app } = await buildApp({
    config,
    prisma,
    logger: {
      level: config.LOG_LEVEL,
      transport: config.LOG_PRETTY ? { target: 'pino-pretty' } : undefined,
    },
  });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Kapatılıyor');
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: config.PORT, host: config.HOST });
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
