import type { BoardSnapshot } from '@kanban/shared';
import type { FastifyInstance } from 'fastify';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type BuiltApp } from '../src/app';
import { useTestDb } from './helpers';

const prisma = useTestDb();
let built: BuiltApp;
let app: FastifyInstance;

beforeEach(async () => {
  built = await buildApp({ config: { WS_HEARTBEAT_MS: 60_000, STATIC_DIR: undefined }, prisma });
  app = built.app;
});
afterEach(async () => {
  await app.close();
});

async function createBoard(name = 'Pano'): Promise<BoardSnapshot> {
  const res = await app.inject({ method: 'POST', url: '/api/boards', payload: { name } });
  expect(res.statusCode).toBe(201);
  return res.json<BoardSnapshot>();
}

describe('REST API', () => {
  it('sağlık kontrolü', async () => {
    const res = await app.inject('/api/health');
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('pano oluşturur, listeler ve getirir', async () => {
    const board = await createBoard('Sprint');
    const list = await app.inject('/api/boards');
    expect(list.json()).toEqual([
      expect.objectContaining({ id: board.id, name: 'Sprint', cardCount: 0 }),
    ]);
    const one = await app.inject(`/api/boards/${board.id}`);
    expect(one.json<BoardSnapshot>().columns).toHaveLength(3);
  });

  it('geçersiz gövdeye alan bazlı 400 döner', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/boards', payload: { name: '' } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { code: 'VALIDATION', details: [{ path: 'name', message: 'Boş olamaz' }] },
    });
  });

  it('bozuk JSON gövdesine 400 döner', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/boards',
      headers: { 'content-type': 'application/json' },
      payload: '{"name":',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION');
  });

  it('olmayan panoya 404 döner', async () => {
    const res = await app.inject('/api/boards/yok');
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('kart yaşam döngüsü: oluştur, düzenle, taşı, çakışma, sil', async () => {
    const board = await createBoard();
    const [todo, doing] = board.columns;
    const headers = { 'x-client-id': 'tarayici-1' };

    const created = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/cards`,
      headers,
      payload: { columnId: todo!.id, title: 'Giriş sayfası' },
    });
    expect(created.statusCode).toBe(201);
    const card = created.json().value;
    expect(created.json().revision).toBe(1);

    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/cards/${card.id}`,
      headers,
      payload: { description: 'Form doğrulaması da olsun', expectedVersion: 1 },
    });
    expect(patched.json().value).toMatchObject({
      version: 2,
      description: 'Form doğrulaması da olsun',
    });

    const moved = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/move`,
      headers,
      payload: { toColumnId: doing!.id, afterCardId: null, expectedVersion: 2 },
    });
    expect(moved.json().value).toMatchObject({ columnId: doing!.id, version: 3 });

    const stale = await app.inject({
      method: 'POST',
      url: `/api/cards/${card.id}/move`,
      payload: { toColumnId: todo!.id, afterCardId: null, expectedVersion: 2 },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.details.current.version).toBe(3);

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/cards/${card.id}?expectedVersion=3`,
    });
    expect(del.statusCode).toBe(200);
    expect(del.json().revision).toBe(4);
  });

  it('WIP sınırı aşımına 422 döner', async () => {
    const board = await createBoard();
    const doing = board.columns[1]!;
    for (let i = 0; i < 3; i++) {
      await app.inject({
        method: 'POST',
        url: `/api/boards/${board.id}/cards`,
        payload: { columnId: doing.id, title: `İş ${i}` },
      });
    }
    const res = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/cards`,
      payload: { columnId: doing.id, title: 'Fazla' },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatchObject({ code: 'WIP_LIMIT', details: { limit: 3 } });
  });

  it('sütun ekleme, güncelleme, silme ve pano adı değiştirme', async () => {
    const board = await createBoard();
    const col = await app.inject({
      method: 'POST',
      url: `/api/boards/${board.id}/columns`,
      payload: { name: 'Test', wipLimit: 2 },
    });
    expect(col.statusCode).toBe(201);
    const id = col.json().value.id;

    const upd = await app.inject({
      method: 'PATCH',
      url: `/api/columns/${id}`,
      payload: { name: 'QA' },
    });
    expect(upd.json().value).toMatchObject({ name: 'QA', wipLimit: 2 });

    expect((await app.inject({ method: 'DELETE', url: `/api/columns/${id}` })).statusCode).toBe(
      200,
    );

    const renamed = await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      payload: { name: 'Yeni ad' },
    });
    expect(renamed.json().value).toEqual({ name: 'Yeni ad' });
  });

  it('X-Client-Id başlığını olayın sahibi olarak yayınlar', async () => {
    const board = await createBoard();
    const seen: unknown[] = [];
    const original = built.hub.publish.bind(built.hub);
    built.hub.publish = (e) => {
      seen.push(e);
      original(e);
    };
    await app.inject({
      method: 'PATCH',
      url: `/api/boards/${board.id}`,
      headers: { 'x-client-id': 'sekme-42' },
      payload: { name: 'X' },
    });
    expect(seen).toEqual([
      expect.objectContaining({ kind: 'board.renamed', actorId: 'sekme-42', revision: 1 }),
    ]);
  });
});

describe('statik arayüz', () => {
  let dir: string;
  let staticApp: FastifyInstance;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'kanban-web-'));
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Kanban</title>');
    staticApp = (await buildApp({ config: { WS_HEARTBEAT_MS: 60_000, STATIC_DIR: dir }, prisma }))
      .app;
  });
  afterEach(async () => {
    await staticApp.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('kökte index.html sunar, bilinmeyen API yoluna JSON 404 döner', async () => {
    const page = await staticApp.inject('/');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<title>Kanban</title>');

    const spa = await staticApp.inject('/herhangi/bir/yol');
    expect(spa.body).toContain('<title>Kanban</title>');

    const api = await staticApp.inject('/api/yok');
    expect(api.statusCode).toBe(404);
    expect(api.json().error.code).toBe('NOT_FOUND');
  });
});
