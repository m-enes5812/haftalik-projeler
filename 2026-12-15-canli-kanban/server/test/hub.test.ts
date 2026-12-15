import type { BoardEvent, BoardSnapshot, ServerMessage } from '@kanban/shared';
import { describe, expect, it } from 'vitest';
import { RealtimeHub } from '../src/realtime/hub';
import { deferred } from './helpers';

class FakePeer {
  readonly messages: ServerMessage[] = [];
  send(data: string) {
    this.messages.push(JSON.parse(data) as ServerMessage);
  }
  ofType<T extends ServerMessage['type']>(type: T) {
    return this.messages.filter((m): m is Extract<ServerMessage, { type: T }> => m.type === type);
  }
}

const snapshot = (revision: number, id = 'b1'): BoardSnapshot => ({
  id,
  name: 'Pano',
  revision,
  columns: [],
  cards: [],
});

const event = (revision: number, boardId = 'b1'): BoardEvent => ({
  kind: 'board.renamed',
  name: `ad-${revision}`,
  boardId,
  revision,
  actorId: null,
  at: '2026-12-15T10:00:00.000Z',
});

const subscribe = (clientId: string, name = clientId, boardId = 'b1') =>
  ({ type: 'subscribe', boardId, clientId, name }) as const;

describe('RealtimeHub', () => {
  it('abone olana önce anlık görüntü, sonra olayları gönderir', async () => {
    const hub = new RealtimeHub(async () => snapshot(4));
    const peer = new FakePeer();
    const s = hub.connect(peer);
    await hub.handle(s, subscribe('c1'));
    hub.publish(event(5));

    expect(peer.messages.map((m) => m.type)).toEqual(['snapshot', 'presence', 'event']);
  });

  it('görüntü okunurken gelen olayları tamponlar; görüntüde olanları atar, yenileri sırayla iletir', async () => {
    const load = deferred<BoardSnapshot | null>();
    const hub = new RealtimeHub(() => load.promise);
    const peer = new FakePeer();
    const s = hub.connect(peer);

    const pending = hub.handle(s, subscribe('c1'));
    hub.publish(event(7)); // görüntüye dahil olacak
    hub.publish(event(8)); // görüntüden sonra
    hub.publish(event(9));
    expect(peer.messages).toEqual([]);

    load.resolve(snapshot(7));
    await pending;

    expect(peer.ofType('snapshot')[0]?.board.revision).toBe(7);
    expect(peer.ofType('event').map((m) => m.event.revision)).toEqual([8, 9]);
    const types = peer.messages.map((m) => m.type);
    expect(types.indexOf('snapshot')).toBeLessThan(types.indexOf('event'));
  });

  it('olayları yalnızca ilgili panonun odasına yollar', async () => {
    const hub = new RealtimeHub(async (id) => snapshot(0, id));
    const a = new FakePeer();
    const b = new FakePeer();
    await hub.handle(hub.connect(a), subscribe('c1', 'Ali', 'b1'));
    await hub.handle(hub.connect(b), subscribe('c2', 'Ayşe', 'b2'));

    hub.publish(event(1, 'b1'));
    expect(a.ofType('event')).toHaveLength(1);
    expect(b.ofType('event')).toHaveLength(0);
  });

  it('çevrimiçi listesini aynı kullanıcının sekmelerini birleştirerek yayınlar', async () => {
    const hub = new RealtimeHub(async () => snapshot(0));
    const tab1 = new FakePeer();
    const tab2 = new FakePeer();
    const other = new FakePeer();
    await hub.handle(hub.connect(tab1), subscribe('u1', 'Zeynep'));
    await hub.handle(hub.connect(tab2), subscribe('u1', 'Zeynep'));
    const so = hub.connect(other);
    await hub.handle(so, subscribe('u2', 'Çağla'));

    expect(hub.presence('b1').map((u) => u.name)).toEqual(['Çağla', 'Zeynep']);

    hub.disconnect(so);
    expect(
      tab1
        .ofType('presence')
        .at(-1)
        ?.users.map((u) => u.clientId),
    ).toEqual(['u1']);
  });

  it('olmayan pano için NOT_FOUND döner ve odaya almaz', async () => {
    const hub = new RealtimeHub(async () => null);
    const peer = new FakePeer();
    const s = hub.connect(peer);
    await hub.handle(s, subscribe('c1'));
    hub.publish(event(1));

    expect(peer.messages).toEqual([
      { type: 'error', code: 'NOT_FOUND', message: 'Pano bulunamadı' },
    ]);
    expect(hub.presence('b1')).toEqual([]);
  });

  it('resync yeni bir görüntü yollar; abone değilken hata verir', async () => {
    let revision = 1;
    const hub = new RealtimeHub(async () => snapshot(revision));
    const peer = new FakePeer();
    const s = hub.connect(peer);

    await hub.handle(s, { type: 'resync' });
    expect(peer.ofType('error')[0]?.code).toBe('NOT_SUBSCRIBED');

    await hub.handle(s, subscribe('c1'));
    revision = 6;
    await hub.handle(s, { type: 'resync' });
    expect(peer.ofType('snapshot').map((m) => m.board.revision)).toEqual([1, 6]);
  });

  it('üst üste iki istekte yalnızca sonuncunun görüntüsünü yollar', async () => {
    const first = deferred<BoardSnapshot | null>();
    const second = deferred<BoardSnapshot | null>();
    const loads = [first.promise, second.promise];
    const hub = new RealtimeHub(() => loads.shift()!);
    const peer = new FakePeer();
    const s = hub.connect(peer);

    const p1 = hub.handle(s, subscribe('c1', 'Ali', 'b1'));
    const p2 = hub.handle(s, subscribe('c1', 'Ali', 'b2'));
    second.resolve(snapshot(3, 'b2'));
    await p2;
    first.resolve(snapshot(9, 'b1'));
    await p1;

    expect(peer.ofType('snapshot').map((m) => m.board.id)).toEqual(['b2']);
  });

  it('kapanan bağlantı için bekleyen görüntüyü göndermez ve odadan çıkarır', async () => {
    const load = deferred<BoardSnapshot | null>();
    const hub = new RealtimeHub(() => load.promise);
    const peer = new FakePeer();
    const s = hub.connect(peer);
    const pending = hub.handle(s, subscribe('c1'));
    hub.disconnect(s);
    load.resolve(snapshot(1));
    await pending;

    expect(peer.ofType('snapshot')).toHaveLength(0);
    expect(hub.connectionCount).toBe(0);
  });

  it("ping mesajına pong ile cevap verir; gönderim hatası hub'ı durdurmaz", async () => {
    const hub = new RealtimeHub(async () => snapshot(0));
    const peer = new FakePeer();
    await hub.handle(hub.connect(peer), { type: 'ping' });
    expect(peer.messages).toEqual([{ type: 'pong' }]);

    const broken = {
      send: () => {
        throw new Error('soket kapalı');
      },
    };
    await hub.handle(hub.connect(broken), subscribe('x'));
    expect(() => hub.publish(event(1))).not.toThrow();
  });
});
