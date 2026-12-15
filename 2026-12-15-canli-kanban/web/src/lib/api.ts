import type {
  ApiErrorBody,
  BoardSnapshot,
  BoardSummary,
  CardDto,
  ColumnDto,
  CreateCardInput,
  CreateColumnInput,
  MoveCardInput,
  UpdateCardInput,
  UpdateColumnInput,
} from '@kanban/shared';

/** Sunucudaki her değişiklik, değeri ve panonun yeni revizyonunu döner. */
export interface Mutation<T> {
  value: T;
  revision: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorBody['error']['code'] | 'NETWORK',
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type Api = ReturnType<typeof createApi>;

/**
 * REST istemcisi. Her isteğe sekmenin kimliğini (X-Client-Id) ekler; sunucu bunu
 * WebSocket olayına "actorId" olarak yazar.
 */
export function createApi(clientId: string, fetchImpl: Fetch = (i, init) => fetch(i, init)) {
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(path, {
        method,
        headers: {
          'x-client-id': clientId,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Sunucuya ulaşılamadı');
    }
    const text = await res.text();
    const data: unknown = text ? JSON.parse(text) : undefined;
    if (!res.ok) {
      const err = (data as Partial<ApiErrorBody> | undefined)?.error;
      throw new ApiError(
        res.status,
        err?.code ?? 'INTERNAL',
        err?.message ?? `İstek başarısız (${res.status})`,
        err?.details,
      );
    }
    return data as T;
  }

  return {
    listBoards: () => request<BoardSummary[]>('GET', '/api/boards'),
    createBoard: (name: string) => request<BoardSnapshot>('POST', '/api/boards', { name }),
    renameBoard: (id: string, name: string) =>
      request<Mutation<{ name: string }>>('PATCH', `/api/boards/${id}`, { name }),
    createColumn: (boardId: string, input: CreateColumnInput) =>
      request<Mutation<ColumnDto>>('POST', `/api/boards/${boardId}/columns`, input),
    updateColumn: (id: string, input: UpdateColumnInput) =>
      request<Mutation<ColumnDto>>('PATCH', `/api/columns/${id}`, input),
    deleteColumn: (id: string) => request<Mutation<null>>('DELETE', `/api/columns/${id}`),
    createCard: (boardId: string, input: CreateCardInput) =>
      request<Mutation<CardDto>>('POST', `/api/boards/${boardId}/cards`, input),
    updateCard: (id: string, input: UpdateCardInput) =>
      request<Mutation<CardDto>>('PATCH', `/api/cards/${id}`, input),
    moveCard: (id: string, input: MoveCardInput) =>
      request<Mutation<CardDto>>('POST', `/api/cards/${id}/move`, input),
    deleteCard: (id: string, expectedVersion: number) =>
      request<Mutation<null>>('DELETE', `/api/cards/${id}?expectedVersion=${expectedVersion}`),
  };
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Beklenmeyen bir hata oluştu';
}
