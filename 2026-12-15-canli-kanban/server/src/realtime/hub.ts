import type {
  BoardEvent,
  BoardSnapshot,
  ClientMessage,
  PresenceUser,
  ServerMessage,
} from '@kanban/shared';
import type { EventPublisher } from '../services/eventPublisher';

/** Taşıma katmanından bağımsız bağlantı soyutlaması (ws soketi ya da test sahtesi). */
export interface Peer {
  send(data: string): void;
}

export interface HubLogger {
  warn(obj: object, msg: string): void;
}

interface Session {
  readonly id: number;
  readonly peer: Peer;
  boardId: string | null;
  user: PresenceUser | null;
  /** Anlık görüntü hazırlanırken gelen olaylar burada bekler. null = doğrudan gönder. */
  buffer: BoardEvent[] | null;
  /** Üst üste gelen subscribe/resync isteklerinden yalnızca sonuncusu geçerli olsun diye. */
  syncToken: number;
}

export type SessionHandle = Pick<Session, 'id'>;

/**
 * Pano odaları, çevrimiçi kullanıcılar ve olay dağıtımı.
 *
 * Sıra garantisi: bir istemci abone olurken önce odaya eklenir, sonra anlık görüntü okunur.
 * Bu arada yayınlanan olaylar istemcinin tamponunda bekler; görüntü gönderildikten sonra
 * yalnızca görüntüden YENİ (revision > snapshot.revision) olanlar iletilir.
 * Böylece ne olay kaybolur ne de iki kez uygulanır.
 */
export class RealtimeHub implements EventPublisher {
  private readonly sessions = new Map<number, Session>();
  private readonly rooms = new Map<string, Set<Session>>();
  private nextId = 1;

  constructor(
    private readonly loadSnapshot: (boardId: string) => Promise<BoardSnapshot | null>,
    private readonly logger?: HubLogger,
  ) {}

  connect(peer: Peer): SessionHandle {
    const session: Session = {
      id: this.nextId++,
      peer,
      boardId: null,
      user: null,
      buffer: null,
      syncToken: 0,
    };
    this.sessions.set(session.id, session);
    return session;
  }

  disconnect(handle: SessionHandle): void {
    const session = this.sessions.get(handle.id);
    if (!session) return;
    this.leaveRoom(session);
    this.sessions.delete(handle.id);
  }

  async handle(handle: SessionHandle, message: ClientMessage): Promise<void> {
    const session = this.sessions.get(handle.id);
    if (!session) return;
    switch (message.type) {
      case 'ping':
        this.send(session, { type: 'pong' });
        return;
      case 'subscribe':
        this.leaveRoom(session);
        session.boardId = message.boardId;
        session.user = { clientId: message.clientId, name: message.name };
        this.room(message.boardId).add(session);
        await this.sync(session, true);
        return;
      case 'resync':
        if (!session.boardId) {
          this.send(session, {
            type: 'error',
            code: 'NOT_SUBSCRIBED',
            message: 'Önce bir panoya abone olun',
          });
          return;
        }
        await this.sync(session, false);
        return;
    }
  }

  publish(event: BoardEvent): void {
    const room = this.rooms.get(event.boardId);
    if (!room) return;
    for (const session of room) {
      if (session.buffer) session.buffer.push(event);
      else this.send(session, { type: 'event', event });
    }
  }

  /** Panodaki tekil kullanıcılar (aynı kişinin birden çok sekmesi tek sayılır). */
  presence(boardId: string): PresenceUser[] {
    const unique = new Map<string, PresenceUser>();
    for (const s of this.rooms.get(boardId) ?? []) {
      if (s.user) unique.set(s.user.clientId, s.user);
    }
    return [...unique.values()].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  }

  get connectionCount(): number {
    return this.sessions.size;
  }

  private async sync(session: Session, announce: boolean): Promise<void> {
    const boardId = session.boardId;
    if (!boardId) return;
    const token = ++session.syncToken;
    session.buffer = [];

    let snapshot: BoardSnapshot | null;
    try {
      snapshot = await this.loadSnapshot(boardId);
    } catch (err) {
      this.logger?.warn({ err, boardId }, 'Anlık görüntü okunamadı');
      snapshot = null;
    }
    // Beklerken bağlantı kapandıysa ya da yeni bir istek geldiyse bu sonucu at.
    if (!this.sessions.has(session.id) || session.syncToken !== token) return;

    if (!snapshot) {
      this.leaveRoom(session);
      this.send(session, { type: 'error', code: 'NOT_FOUND', message: 'Pano bulunamadı' });
      return;
    }

    const pending = session.buffer;
    session.buffer = null;
    this.send(session, { type: 'snapshot', board: snapshot });
    for (const event of pending) {
      if (event.revision > snapshot.revision) this.send(session, { type: 'event', event });
    }
    if (announce) this.broadcastPresence(boardId);
  }

  private leaveRoom(session: Session): void {
    const boardId = session.boardId;
    if (!boardId) return;
    const room = this.rooms.get(boardId);
    room?.delete(session);
    if (room?.size === 0) this.rooms.delete(boardId);
    session.boardId = null;
    session.buffer = null;
    session.syncToken++;
    this.broadcastPresence(boardId);
  }

  private broadcastPresence(boardId: string): void {
    const room = this.rooms.get(boardId);
    if (!room) return;
    const message: ServerMessage = { type: 'presence', users: this.presence(boardId) };
    for (const session of room) this.send(session, message);
  }

  private room(boardId: string): Set<Session> {
    let room = this.rooms.get(boardId);
    if (!room) {
      room = new Set();
      this.rooms.set(boardId, room);
    }
    return room;
  }

  private send(session: Session, message: ServerMessage): void {
    try {
      session.peer.send(JSON.stringify(message));
    } catch (err) {
      this.logger?.warn({ err, session: session.id }, 'Mesaj gönderilemedi');
    }
  }
}
