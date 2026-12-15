import type { BoardEvent } from '@kanban/shared';

/** Servis katmanı, olayların nasıl dağıtıldığını bilmez (WebSocket, kuyruk, test sahtesi...). */
export interface EventPublisher {
  publish(event: BoardEvent): void;
}

export class CollectingPublisher implements EventPublisher {
  readonly events: BoardEvent[] = [];
  publish(event: BoardEvent): void {
    this.events.push(event);
  }
}
