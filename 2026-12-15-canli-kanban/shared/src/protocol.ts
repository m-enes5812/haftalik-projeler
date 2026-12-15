import { z } from 'zod';
import type { BoardEvent, BoardSnapshot, PresenceUser } from './types';

/** WebSocket protokolü. İstemciden gelen her mesaj sunucuda bu şemayla doğrulanır. */

export const clientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('subscribe'),
    boardId: z.string().min(1),
    clientId: z.string().min(1).max(64),
    name: z.string().trim().min(1).max(40),
  }),
  /** İstemci olay sırasında boşluk görürse tam anlık görüntü ister. */
  z.object({ type: z.literal('resync') }),
  z.object({ type: z.literal('ping') }),
]);

export type ClientMessage = z.infer<typeof clientMessageSchema>;

export type ServerMessage =
  | { type: 'snapshot'; board: BoardSnapshot }
  | { type: 'event'; event: BoardEvent }
  | { type: 'presence'; users: PresenceUser[] }
  | { type: 'pong' }
  | { type: 'error'; code: 'BAD_MESSAGE' | 'NOT_FOUND' | 'NOT_SUBSCRIBED'; message: string };
