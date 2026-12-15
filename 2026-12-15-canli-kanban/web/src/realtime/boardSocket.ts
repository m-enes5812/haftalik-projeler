import type { ClientMessage, ServerMessage } from '@kanban/shared';

export type SocketStatus = 'connecting' | 'online' | 'offline';

/** Tarayıcı WebSocket'inin kullandığımız kısmı; testlerde sahtesiyle değiştirilir. */
export interface SocketLike {
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface BoardSocketOptions {
  url: string;
  /** Her (yeniden) bağlanmada gönderilecek abonelik mesajı. */
  subscribe: () => ClientMessage;
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: SocketStatus) => void;
  createSocket?: (url: string) => SocketLike;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

const OPEN = 1;

/**
 * Kopan bağlantıyı üstel bekleme ile yeniden kurar. Yeniden bağlanınca abonelik tekrar
 * gönderilir ve sunucu tam anlık görüntü yollar; kaçırılan olaylar böylece telafi edilir.
 */
export class BoardSocket {
  private socket: SocketLike | null = null;
  private attempts = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(private readonly options: BoardSocketOptions) {}

  start(): void {
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  send(message: ClientMessage): boolean {
    if (this.socket?.readyState !== OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  /** Sıradaki yeniden bağlanma beklemesi (ms). */
  nextDelay(): number {
    const base = this.options.baseDelayMs ?? 500;
    const max = this.options.maxDelayMs ?? 10_000;
    return Math.min(max, base * 2 ** this.attempts);
  }

  private open(): void {
    const create = this.options.createSocket ?? ((url) => new WebSocket(url));
    this.options.onStatus('connecting');
    const socket = create(this.options.url);
    this.socket = socket;

    socket.onopen = () => {
      this.attempts = 0;
      this.options.onStatus('online');
      socket.send(JSON.stringify(this.options.subscribe()));
    };
    socket.onmessage = (event) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      this.options.onMessage(message);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.stopped) return;
      this.options.onStatus('offline');
      const delay = this.nextDelay();
      this.attempts += 1;
      this.timer = setTimeout(() => this.open(), delay);
    };
  }
}

export function defaultSocketUrl(location: Pick<Location, 'protocol' | 'host'> = window.location) {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}
