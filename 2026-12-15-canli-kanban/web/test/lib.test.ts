import { describe, expect, it } from 'vitest';
import { parseWip } from '../src/components/ColumnView';
import { loadIdentity, saveName } from '../src/lib/identity';
import { boardHref, parseHash } from '../src/lib/router';

describe('router', () => {
  it('hash adresini çözer', () => {
    expect(parseHash('')).toEqual({ name: 'home' });
    expect(parseHash('#/')).toEqual({ name: 'home' });
    expect(parseHash(boardHref('abc 1'))).toEqual({ name: 'board', boardId: 'abc 1' });
    expect(parseHash('#/boards/a/b')).toEqual({ name: 'home' });
  });
});

describe('identity', () => {
  it('ad yoksa kimlik yoktur; ad kaydedilince sekmeye özel istemci kimliği üretilir', () => {
    expect(loadIdentity()).toBeNull();
    const saved = saveName('  Ayşe  ');
    expect(saved.name).toBe('Ayşe');
    expect(loadIdentity()).toEqual(saved);
    expect(sessionStorage.getItem('kanban.clientId')).toBe(saved.clientId);
  });
});

describe('parseWip', () => {
  it('boş veya geçersiz değeri sınırsız sayar, üst sınırı uygular', () => {
    expect(parseWip('')).toBeNull();
    expect(parseWip('0')).toBeNull();
    expect(parseWip('2.5')).toBeNull();
    expect(parseWip('abc')).toBeNull();
    expect(parseWip('3')).toBe(3);
    expect(parseWip('500')).toBe(99);
  });
});
