import { describe, expect, it } from 'vitest';
import {
  AnchorNotFoundError,
  positionAfter,
  positionAtEnd,
  sortByPosition,
  type Positioned,
} from '../src/ordering';

function build(ids: string[]): Positioned[] {
  const out: Positioned[] = [];
  for (const id of ids) out.push({ id, position: positionAtEnd(out) });
  return out;
}

const order = (items: Positioned[]) => sortByPosition(items).map((i) => i.id);

describe('positionAtEnd', () => {
  it('boş listede geçerli bir anahtar üretir', () => {
    expect(positionAtEnd([])).toBe('a0');
  });

  it('art arda eklenenler eklenme sırasını korur', () => {
    expect(order(build(['a', 'b', 'c', 'd']))).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('positionAfter', () => {
  it('null referansla en başa koyar', () => {
    const items = build(['a', 'b']);
    items.push({ id: 'x', position: positionAfter(items, null) });
    expect(order(items)).toEqual(['x', 'a', 'b']);
  });

  it('iki kartın arasına koyar ve komşuların anahtarını değiştirmez', () => {
    const items = build(['a', 'b', 'c']);
    const before = items.map((i) => i.position);
    items.push({ id: 'x', position: positionAfter(items, 'a') });
    expect(order(items)).toEqual(['a', 'x', 'b', 'c']);
    expect(items.slice(0, 3).map((i) => i.position)).toEqual(before);
  });

  it('aynı sütunda taşınan kartı komşu saymaz', () => {
    const items = build(['a', 'b', 'c']);
    // c'yi a'nın arkasına taşı
    const c = items.find((i) => i.id === 'c')!;
    c.position = positionAfter(items, 'a', 'c');
    expect(order(items)).toEqual(['a', 'c', 'b']);
  });

  it('kart kendisinin arkasına taşınamaz (referans bulunamaz)', () => {
    const items = build(['a', 'b']);
    expect(() => positionAfter(items, 'a', 'a')).toThrow(AnchorNotFoundError);
  });

  it('olmayan referansta AnchorNotFoundError fırlatır', () => {
    expect(() => positionAfter(build(['a']), 'yok')).toThrow(AnchorNotFoundError);
  });

  it('aynı aralığa yüzlerce kez ekleme yapılsa da sıra bozulmaz', () => {
    const items = build(['ilk', 'son']);
    // Hep "ilk"in hemen arkasına ekle: en son eklenen en önde olmalı.
    const inserted: string[] = [];
    for (let i = 0; i < 300; i++) {
      const id = `k${i}`;
      items.push({ id, position: positionAfter(items, 'ilk') });
      inserted.unshift(id);
    }
    expect(order(items)).toEqual(['ilk', ...inserted, 'son']);
  });

  it('karşılaştırma bayt sırasıyla yapılır (büyük harf küçükten önce)', () => {
    const items: Positioned[] = [
      { id: '1', position: 'a1' },
      { id: '2', position: 'Zz' },
      { id: '3', position: 'a0V' },
    ];
    expect(order(items)).toEqual(['2', '3', '1']);
  });
});
