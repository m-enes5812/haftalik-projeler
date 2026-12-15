import { generateKeyBetween } from 'fractional-indexing';

/**
 * Kesirli sıralama (fractional indexing): her kart bir metin anahtarı taşır.
 * Bir kartı iki kartın arasına koymak için yalnızca o kartın anahtarı değişir;
 * komşulara dokunulmaz. Anahtarlar bayt sırasıyla karşılaştırılır (localeCompare DEĞİL).
 */

export interface Positioned {
  id: string;
  position: string;
}

export function comparePositions(a: Positioned, b: Positioned): number {
  if (a.position < b.position) return -1;
  if (a.position > b.position) return 1;
  // Aynı anahtar normalde oluşmaz; yine de sıranın kararlı olması için id'ye bak.
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function sortByPosition<T extends Positioned>(items: readonly T[]): T[] {
  return [...items].sort(comparePositions);
}

export class AnchorNotFoundError extends Error {
  constructor(readonly anchorId: string) {
    super(`Referans kart hedef sütunda yok: ${anchorId}`);
    this.name = 'AnchorNotFoundError';
  }
}

/**
 * `siblings` içinde `afterId`'nin hemen arkasına gelecek anahtarı üretir.
 * `afterId === null` ise en başa yerleştirir. `movingId` verilirse o öğe hesaba katılmaz
 * (aynı sütun içinde taşırken kartın kendisi komşu sayılmamalı).
 */
export function positionAfter(
  siblings: readonly Positioned[],
  afterId: string | null,
  movingId?: string,
): string {
  const sorted = sortByPosition(siblings.filter((s) => s.id !== movingId));
  if (afterId === null) {
    return generateKeyBetween(null, sorted[0]?.position ?? null);
  }
  const index = sorted.findIndex((s) => s.id === afterId);
  const anchor = sorted[index];
  if (!anchor) throw new AnchorNotFoundError(afterId);
  return generateKeyBetween(anchor.position, sorted[index + 1]?.position ?? null);
}

/** Listenin sonuna eklenecek anahtar. */
export function positionAtEnd(siblings: readonly Positioned[]): string {
  const sorted = sortByPosition(siblings);
  return generateKeyBetween(sorted.at(-1)?.position ?? null, null);
}
