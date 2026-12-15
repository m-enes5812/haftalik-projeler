import { describe, expect, it } from 'vitest';
import {
  clientMessageSchema,
  createCardSchema,
  moveCardSchema,
  updateCardSchema,
  updateColumnSchema,
} from '../src';

describe('şemalar', () => {
  it('kart başlığını kırpar ve açıklamaya varsayılan verir', () => {
    expect(createCardSchema.parse({ columnId: 'c1', title: '  Görev  ' })).toEqual({
      columnId: 'c1',
      title: 'Görev',
      description: '',
    });
  });

  it('boş ya da çok uzun başlığı reddeder', () => {
    expect(createCardSchema.safeParse({ columnId: 'c', title: '   ' }).success).toBe(false);
    expect(createCardSchema.safeParse({ columnId: 'c', title: 'x'.repeat(201) }).success).toBe(
      false,
    );
  });

  it('güncellemede en az bir alan ister', () => {
    expect(updateCardSchema.safeParse({ expectedVersion: 1 }).success).toBe(false);
    expect(updateColumnSchema.safeParse({}).success).toBe(false);
    expect(updateColumnSchema.safeParse({ wipLimit: null }).success).toBe(true);
  });

  it('taşımada sürüm zorunlu, referans null olabilir', () => {
    expect(moveCardSchema.safeParse({ toColumnId: 'c', afterCardId: null }).success).toBe(false);
    expect(
      moveCardSchema.safeParse({ toColumnId: 'c', afterCardId: null, expectedVersion: 3 }).success,
    ).toBe(true);
  });

  it('bilinmeyen WebSocket mesajını reddeder', () => {
    expect(clientMessageSchema.safeParse({ type: 'drop-table' }).success).toBe(false);
    expect(
      clientMessageSchema.safeParse({ type: 'subscribe', boardId: 'b', clientId: 'c', name: 'Ali' })
        .success,
    ).toBe(true);
  });
});
