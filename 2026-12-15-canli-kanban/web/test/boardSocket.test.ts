import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoardSocket, defaultSocketUrl, type SocketStatus } from '../src/realtime/boardSocket';
import { FakeSocket } from './fakeSocket';

describe('BoardSocket', () => {
  let statuses: SocketStatus[];
  let messages: unknown[];
  let socket: BoardSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.instances = [];
    statuses = [];
    messages = [];
    socket = new BoardSocket({
      url: 'ws://test/ws',
      createSocket: FakeSocket.create,
      subscribe: () => ({ type: 'subscribe', boardId: 'b1', clientId: 'c1', name: 'Ali' }),
      onMessage: (m) => messages.push(m),
      onStatus: (s) => statuses.push(s),
      baseDelayMs: 100,
      maxDelayMs: 400,
    });
  });
  afterEach(() => {
    socket.stop();
    vi.useRealTimers();
  });

  it('açılınca abone olur ve gelen mesajları iletir, bozuk JSONu atlar', () => {
    socket.start();
    const ws = FakeSocket.last();
    expect(socket.send({ type: 'ping' })).toBe(false);
    ws.open();
    expect(ws.sent).toEqual([{ type: 'subscribe', boardId: 'b1', clientId: 'c1', name: 'Ali' }]);
    expect(socket.send({ type: 'resync' })).toBe(true);

    ws.receive('{bozuk');
    ws.receive({ type: 'pong' });
    expect(messages).toEqual([{ type: 'pong' }]);
    expect(statuses).toEqual(['connecting', 'online']);
  });

  it('kopunca üstel beklemeyle yeniden bağlanır ve tekrar abone olur', () => {
    socket.start();
    FakeSocket.last().drop();
    expect(statuses.at(-1)).toBe('offline');

    vi.advanceTimersByTime(99);
    expect(FakeSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances).toHaveLength(2);

    FakeSocket.last().drop();
    expect(socket.nextDelay()).toBe(400);
    vi.advanceTimersByTime(200);
    expect(FakeSocket.instances).toHaveLength(3);
    FakeSocket.last().drop();
    expect(socket.nextDelay()).toBe(400); // üst sınır

    vi.advanceTimersByTime(400);
    const ws = FakeSocket.last();
    ws.open();
    expect(ws.sent[0]).toMatchObject({ type: 'subscribe' });
    expect(socket.nextDelay()).toBe(100); // başarılı bağlantı sayacı sıfırlar
  });

  it('durdurulunca yeniden bağlanmaz', () => {
    socket.start();
    socket.stop();
    vi.advanceTimersByTime(10_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(statuses).toEqual(['connecting']);
  });
});

describe('defaultSocketUrl', () => {
  it('sayfanın protokolüne göre ws/wss seçer', () => {
    expect(defaultSocketUrl({ protocol: 'http:', host: 'localhost:5173' })).toBe(
      'ws://localhost:5173/ws',
    );
    expect(defaultSocketUrl({ protocol: 'https:', host: 'pano.example' })).toBe(
      'wss://pano.example/ws',
    );
  });
});
