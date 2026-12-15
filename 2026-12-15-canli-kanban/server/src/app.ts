import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AppConfig } from './config/config';
import type { Db } from './db/prisma';
import { registerErrorHandler } from './http/errorHandler';
import { registerRoutes } from './http/routes';
import { RealtimeHub } from './realtime/hub';
import { registerWsRoute, WS_MAX_PAYLOAD } from './realtime/wsRoute';
import { BoardRepository } from './repositories/boardRepository';
import { BoardService } from './services/boardService';

export interface AppDeps {
  config: Pick<AppConfig, 'STATIC_DIR' | 'WS_HEARTBEAT_MS'>;
  prisma: Db;
  logger?: FastifyServerOptions['logger'];
}

export interface BuiltApp {
  app: FastifyInstance;
  hub: RealtimeHub;
  service: BoardService;
}

/** Bağımlılıkları elle kurar (DI konteyneri yok): repository -> hub -> servis -> rotalar. */
export async function buildApp({ config, prisma, logger = false }: AppDeps): Promise<BuiltApp> {
  const app = Fastify({ logger, bodyLimit: 64 * 1024 });

  const repo = new BoardRepository(prisma);
  const hub = new RealtimeHub((id) => repo.findSnapshot(id), app.log);
  const service = new BoardService(repo, hub);

  registerErrorHandler(app);
  await app.register(fastifyWebsocket, { options: { maxPayload: WS_MAX_PAYLOAD } });
  registerWsRoute(app, hub, config.WS_HEARTBEAT_MS);
  registerRoutes(app, service);

  if (config.STATIC_DIR) {
    const root = path.resolve(config.STATIC_DIR);
    if (existsSync(path.join(root, 'index.html'))) {
      await app.register(fastifyStatic, { root, wildcard: false });
      app.setNotFoundHandler((request, reply) => {
        if (request.method === 'GET' && !request.url.startsWith('/api')) {
          return reply.sendFile('index.html');
        }
        return reply
          .status(404)
          .send({ error: { code: 'NOT_FOUND', message: `Yol bulunamadı: ${request.url}` } });
      });
    } else {
      app.log.warn({ root }, 'STATIC_DIR içinde index.html yok; arayüz sunulmayacak');
    }
  }

  return { app, hub, service };
}
