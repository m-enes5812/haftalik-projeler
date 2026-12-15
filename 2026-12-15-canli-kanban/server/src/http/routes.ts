import {
  createBoardSchema,
  createCardSchema,
  createColumnSchema,
  deleteCardSchema,
  moveCardSchema,
  renameBoardSchema,
  updateCardSchema,
  updateColumnSchema,
} from '@kanban/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { BoardService } from '../services/boardService';

const idParams = z.object({ id: z.string().min(1).max(64) });
const clientIdHeader = z.string().min(1).max(64);

/** İstemci kimliği olaya eklenir; istemci kendi değişikliğini tanıyabilir. */
function actorOf(request: FastifyRequest): string | null {
  const parsed = clientIdHeader.safeParse(request.headers['x-client-id']);
  return parsed.success ? parsed.data : null;
}

export function registerRoutes(app: FastifyInstance, service: BoardService): void {
  app.get('/api/health', async () => ({ status: 'ok' }));

  app.get('/api/boards', async () => service.listBoards());

  app.post('/api/boards', async (request, reply) => {
    const { name } = createBoardSchema.parse(request.body);
    return reply.status(201).send(await service.createBoard(name));
  });

  app.get('/api/boards/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return service.getSnapshot(id);
  });

  app.patch('/api/boards/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const { name } = renameBoardSchema.parse(request.body);
    return service.renameBoard(id, name, actorOf(request));
  });

  app.post('/api/boards/:id/columns', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const input = createColumnSchema.parse(request.body);
    return reply.status(201).send(await service.createColumn(id, input, actorOf(request)));
  });

  app.patch('/api/columns/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return service.updateColumn(id, updateColumnSchema.parse(request.body), actorOf(request));
  });

  app.delete('/api/columns/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return service.deleteColumn(id, actorOf(request));
  });

  app.post('/api/boards/:id/cards', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const input = createCardSchema.parse(request.body);
    return reply.status(201).send(await service.createCard(id, input, actorOf(request)));
  });

  app.patch('/api/cards/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    return service.updateCard(id, updateCardSchema.parse(request.body), actorOf(request));
  });

  app.post('/api/cards/:id/move', async (request) => {
    const { id } = idParams.parse(request.params);
    return service.moveCard(id, moveCardSchema.parse(request.body), actorOf(request));
  });

  app.delete('/api/cards/:id', async (request) => {
    const { id } = idParams.parse(request.params);
    const query = request.query as Record<string, unknown>;
    const { expectedVersion } = deleteCardSchema.parse({
      expectedVersion: Number(query.expectedVersion),
    });
    return service.deleteCard(id, expectedVersion, actorOf(request));
  });
}
