import { describe, expect, it, vi } from 'vitest';
import { ApiError, createApi, errorMessage } from '../src/lib/api';

function jsonResponse(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('createApi', () => {
  it('istemci kimliğini başlığa ekler ve JSON gövde gönderir', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { value: {}, revision: 3 }));
    const api = createApi('sekme-1', fetchMock);
    await api.moveCard('c1', { toColumnId: 'k2', afterCardId: null, expectedVersion: 4 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/cards/c1/move');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'x-client-id': 'sekme-1', 'content-type': 'application/json' },
    });
    expect(JSON.parse(init.body as string)).toEqual({
      toColumnId: 'k2',
      afterCardId: null,
      expectedVersion: 4,
    });
  });

  it('gövdesiz isteklerde content-type göndermez; silmede sürümü sorguya koyar', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { value: null, revision: 1 }));
    await createApi('x', fetchMock).deleteCard('c1', 7);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('/api/cards/c1?expectedVersion=7');
    expect(init.headers).toEqual({ 'x-client-id': 'x' });
    expect(init.body).toBeUndefined();
  });

  it('sunucu hatasını kod, mesaj ve ayrıntılarla ApiError yapar', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(422, {
        error: { code: 'WIP_LIMIT', message: 'Sınır dolu', details: { limit: 3 } },
      }),
    );
    const err = await createApi('x', fetchMock)
      .createCard('b1', { columnId: 'k', title: 't' })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 422,
      code: 'WIP_LIMIT',
      message: 'Sınır dolu',
      details: { limit: 3 },
    });
  });

  it('gövdesiz hata ve ağ hatası için anlaşılır mesaj üretir', async () => {
    const empty = await createApi('x', vi.fn().mockResolvedValue(jsonResponse(502)))
      .listBoards()
      .catch((e: unknown) => e);
    expect(empty).toMatchObject({
      status: 502,
      code: 'INTERNAL',
      message: 'İstek başarısız (502)',
    });

    const network = await createApi('x', vi.fn().mockRejectedValue(new TypeError('failed')))
      .listBoards()
      .catch((e: unknown) => e);
    expect(network).toMatchObject({ status: 0, code: 'NETWORK', message: 'Sunucuya ulaşılamadı' });
  });

  it('errorMessage hata dışı değerler için genel mesaj döner', () => {
    expect(errorMessage(new Error('a'))).toBe('a');
    expect(errorMessage('x')).toBe('Beklenmeyen bir hata oluştu');
  });
});
