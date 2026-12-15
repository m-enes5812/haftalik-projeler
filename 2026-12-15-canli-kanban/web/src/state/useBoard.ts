import type { CardDto, PresenceUser, UpdateColumnInput } from '@kanban/shared';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { DropTarget } from '../dnd/resolveDrop';
import { errorMessage, type Api } from '../lib/api';
import type { Identity } from '../lib/identity';
import { BoardSocket, defaultSocketUrl, type SocketStatus } from '../realtime/boardSocket';
import { boardReducer, initialBoardState } from './boardState';

export interface BoardOptions {
  socketUrl?: string;
  createSocket?: ConstructorParameters<typeof BoardSocket>[0]['createSocket'];
}

/**
 * Panonun canlı durumu: anlık görüntü ve olaylar WebSocket'ten gelir, değişiklikler REST ile
 * gönderilir. Revizyonu yalnızca sunucu olayları ilerletir; böylece tüm istemciler aynı sırayı görür.
 */
export function useBoard(
  boardId: string,
  identity: Identity,
  api: Api,
  options: BoardOptions = {},
) {
  const [state, dispatch] = useReducer(boardReducer, initialBoardState);
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [status, setStatus] = useState<SocketStatus>('connecting');
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const socketRef = useRef<BoardSocket | null>(null);
  const { socketUrl, createSocket } = options;

  useEffect(() => {
    const socket = new BoardSocket({
      url: socketUrl ?? defaultSocketUrl(),
      createSocket,
      subscribe: () => ({
        type: 'subscribe',
        boardId,
        clientId: identity.clientId,
        name: identity.name,
      }),
      onStatus: setStatus,
      onMessage: (message) => {
        switch (message.type) {
          case 'snapshot':
            dispatch({ type: 'snapshot', board: message.board });
            break;
          case 'event':
            dispatch({ type: 'event', event: message.event });
            break;
          case 'presence':
            setPresence(message.users);
            break;
          case 'error':
            if (message.code === 'NOT_FOUND') setNotFound(true);
            break;
          case 'pong':
            break;
        }
      },
    });
    socketRef.current = socket;
    socket.start();
    return () => {
      socket.stop();
      socketRef.current = null;
    };
  }, [boardId, identity.clientId, identity.name, socketUrl, createSocket]);

  // Olay kaçırıldıysa tam anlık görüntü iste. Bağlantı yoksa yeniden bağlanma zaten getirir.
  useEffect(() => {
    if (state.stale) socketRef.current?.send({ type: 'resync' });
  }, [state.stale]);

  const attempt = useCallback(async <T>(work: () => Promise<T>, onFail?: () => void) => {
    try {
      return await work();
    } catch (err) {
      setError(errorMessage(err));
      onFail?.();
      return undefined;
    }
  }, []);

  const resync = useCallback(() => dispatch({ type: 'stale' }), []);
  const dismissError = useCallback(() => setError(null), []);

  const actions = {
    renameBoard: (name: string) => attempt(() => api.renameBoard(boardId, name)),
    createColumn: (name: string, wipLimit: number | null) =>
      attempt(() => api.createColumn(boardId, { name, wipLimit })),
    updateColumn: (columnId: string, input: UpdateColumnInput) =>
      attempt(() => api.updateColumn(columnId, input)),
    deleteColumn: (columnId: string) => attempt(() => api.deleteColumn(columnId)),
    createCard: (columnId: string, title: string) =>
      attempt(() => api.createCard(boardId, { columnId, title })),
    updateCard: async (card: CardDto, input: { title?: string; description?: string }) => {
      const result = await attempt(
        () => api.updateCard(card.id, { ...input, expectedVersion: card.version }),
        resync,
      );
      if (result) dispatch({ type: 'cardConfirmed', card: result.value });
      return result;
    },
    moveCard: async (card: CardDto, drop: DropTarget) => {
      dispatch({
        type: 'optimisticMove',
        cardId: card.id,
        toColumnId: drop.toColumnId,
        position: drop.position,
      });
      const result = await attempt(
        () =>
          api.moveCard(card.id, {
            toColumnId: drop.toColumnId,
            afterCardId: drop.afterCardId,
            expectedVersion: card.version,
          }),
        // Reddedilen taşıma: iyimser değişikliği geri almak için sunucudan güncel hâli iste.
        resync,
      );
      if (result) dispatch({ type: 'cardConfirmed', card: result.value });
      return result;
    },
    deleteCard: (card: CardDto) => attempt(() => api.deleteCard(card.id, card.version), resync),
    dismissError,
  };

  return { board: state.board, stale: state.stale, presence, status, notFound, error, ...actions };
}
