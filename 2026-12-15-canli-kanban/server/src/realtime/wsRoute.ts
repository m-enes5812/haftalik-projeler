import { clientMessageSchema, type ServerMessage } from '@kanban/shared';
import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { RealtimeHub } from './hub';

export const WS_MAX_PAYLOAD = 16 * 1024;

/** ws soketlerini hub'a bağlar; ölü bağlantıları ping/pong ile temizler. */
export function registerWsRoute(app: FastifyInstance, hub: RealtimeHub, heartbeatMs: number): void {
  const alive = new WeakMap<WebSocket, boolean>();
  const sockets = new Set<WebSocket>();

  const timer = setInterval(() => {
    for (const socket of sockets) {
      if (alive.get(socket) === false) {
        socket.terminate();
        continue;
      }
      alive.set(socket, false);
      socket.ping();
    }
  }, heartbeatMs);
  timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));

  app.get('/ws', { websocket: true }, (socket) => {
    sockets.add(socket);
    alive.set(socket, true);
    const session = hub.connect({
      send: (data) => {
        if (socket.readyState === socket.OPEN) socket.send(data);
      },
    });

    const reject = (message: string) => {
      const reply: ServerMessage = { type: 'error', code: 'BAD_MESSAGE', message };
      socket.send(JSON.stringify(reply));
    };

    socket.on('pong', () => alive.set(socket, true));
    socket.on('message', (raw, isBinary) => {
      alive.set(socket, true);
      if (isBinary) return reject('Yalnızca metin mesajı kabul edilir');
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        return reject('Geçersiz JSON');
      }
      const parsed = clientMessageSchema.safeParse(json);
      if (!parsed.success) return reject('Bilinmeyen ya da hatalı mesaj');
      hub.handle(session, parsed.data).catch((err: unknown) => {
        app.log.error({ err }, 'WebSocket mesajı işlenemedi');
      });
    });
    socket.on('close', () => {
      sockets.delete(socket);
      hub.disconnect(session);
    });
  });
}
