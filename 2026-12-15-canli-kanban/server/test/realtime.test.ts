import type { BoardSnapshot, ServerMessage } from '@kanban/shared';
import type { FastifyInstance } from 'fastify';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildApp } from '../src/app';
import { useTestDb } from './helpers';

const prisma = useTestDb();
let app: FastifyInstance;
let base: string;
const clients: WebSocket[] = [];

/** Gerçek bir ws istemcisi; gelen mesajları biriktirir ve koşula göre bekler. */
class TestClient {
  readonly messages: ServerMessage[] = [];
  private waiters: (() => void)[] = [];
  constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      this.messages.push(JSON.parse(raw.toString()) as ServerMessage);
      this.waiters.forEach((w) => w());
    });
  }
  static async open(): Promise<TestClient> {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    clients.push(ws);
    await new Promise<void>((res, rej) => {
      ws.once('open', () => res());
      ws.once('error', rej);
    });
    return new TestClient(ws);
  }
  send(msg: unknown) {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  waitFor<T extends ServerMessage>(
    pred: (m: ServerMessage) => m is T,
    timeoutMs = 3000,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const check = () => {
        const found = this.messages.find(pred);
        if (found) {
          clearTimeout(timer);
          this.waiters = this.waiters.filter((w) => w !== check);
          resolve(found);
        }
      };
      const timer = setTimeout(() => reject(new Error('Beklenen mesaj gelmedi')), timeoutMs);
      this.waiters.push(check);
      check();
    });
  }
}

const isType =
  <K extends ServerMessage['type']>(type: K) =>
  (m: ServerMessage): m is Extract<ServerMessage, { type: K }> =>
    m.type === type;

beforeEach(async () => {
  app = (await buildApp({ config: { WS_HEARTBEAT_MS: 60_000, STATIC_DIR: undefined }, prisma }))
    .app;
  await app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  clients.splice(0).forEach((c) => c.close());
  await app.close();
});

async function createBoard(): Promise<BoardSnapshot> {
  const res = await fetch(`${base}/api/boards`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Canlı' }),
  });
  return (await res.json()) as BoardSnapshot;
}

describe('WebSocket üzerinden canlı güncelleme', () => {
  it('iki istemci aynı panoda birbirinin değişikliğini anında görür', async () => {
    const board = await createBoard();
    const ali = await TestClient.open();
    const ayse = await TestClient.open();
    ali.send({ type: 'subscribe', boardId: board.id, clientId: 'ali', name: 'Ali' });
    ayse.send({ type: 'subscribe', boardId: board.id, clientId: 'ayse', name: 'Ayşe' });

    const snap = await ayse.waitFor(isType('snapshot'));
    expect(snap.board.id).toBe(board.id);
    await ali.waitFor(
      (m): m is Extract<ServerMessage, { type: 'presence' }> =>
        m.type === 'presence' && m.users.length === 2,
    );

    const res = await fetch(`${base}/api/boards/${board.id}/cards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client-id': 'ali' },
      body: JSON.stringify({ columnId: board.columns[0]!.id, title: 'Canlı kart' }),
    });
    expect(res.status).toBe(201);

    for (const client of [ali, ayse]) {
      const { event } = await client.waitFor(isType('event'));
      expect(event).toMatchObject({ kind: 'card.created', revision: 1, actorId: 'ali' });
      if (event.kind === 'card.created') expect(event.card.title).toBe('Canlı kart');
    }
  });

  it('ayrılan kullanıcıyı çevrimiçi listesinden düşürür', async () => {
    const board = await createBoard();
    const a = await TestClient.open();
    const b = await TestClient.open();
    a.send({ type: 'subscribe', boardId: board.id, clientId: 'a', name: 'A' });
    b.send({ type: 'subscribe', boardId: board.id, clientId: 'b', name: 'B' });
    await a.waitFor(
      (m): m is Extract<ServerMessage, { type: 'presence' }> =>
        m.type === 'presence' && m.users.length === 2,
    );
    const count = a.messages.length;
    b.ws.close();
    await a.waitFor(
      (m): m is Extract<ServerMessage, { type: 'presence' }> =>
        a.messages.indexOf(m) >= count && m.type === 'presence' && m.users.length === 1,
    );
  });

  it('hatalı mesajlara BAD_MESSAGE ile cevap verir, bağlantıyı koparmaz', async () => {
    const c = await TestClient.open();
    c.send('bu json değil');
    c.send({ type: 'subscribe' });
    c.send({ type: 'ping' });
    await c.waitFor(isType('pong'));
    expect(
      c.messages.filter((m) => m.type === 'error').map((m) => m.type === 'error' && m.code),
    ).toEqual(['BAD_MESSAGE', 'BAD_MESSAGE']);
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('olmayan panoya abonelikte NOT_FOUND gönderir', async () => {
    const c = await TestClient.open();
    c.send({ type: 'subscribe', boardId: 'yok', clientId: 'x', name: 'X' });
    const err = await c.waitFor(isType('error'));
    expect(err.code).toBe('NOT_FOUND');
  });
});
