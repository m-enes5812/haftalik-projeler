import type { CardDto, ColumnDto, UpdateColumnInput } from '@kanban/shared';
import { LIMITS } from '@kanban/shared';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useState } from 'react';
import { columnDropId } from '../dnd/resolveDrop';
import { CardItem } from './CardItem';

interface Props {
  column: ColumnDto;
  cards: CardDto[];
  onOpenCard: (card: CardDto) => void;
  onCreateCard: (columnId: string, title: string) => Promise<unknown>;
  onUpdate: (columnId: string, input: UpdateColumnInput) => Promise<unknown>;
  onDelete: (columnId: string) => Promise<unknown>;
}

export function parseWip(raw: string): number | null {
  const n = Number(raw);
  return raw.trim() === '' || !Number.isInteger(n) || n < 1
    ? null
    : Math.min(n, LIMITS.wipLimitMax);
}

export function ColumnView({ column, cards, onOpenCard, onCreateCard, onUpdate, onDelete }: Props) {
  const { setNodeRef, isOver } = useDroppable({ id: columnDropId(column.id) });
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(column.name);
  const [wip, setWip] = useState(column.wipLimit?.toString() ?? '');
  const full = column.wipLimit !== null && cards.length >= column.wipLimit;

  async function addCard(e: React.FormEvent) {
    e.preventDefault();
    const value = title.trim();
    if (!value) return;
    setTitle('');
    await onCreateCard(column.id, value);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    await onUpdate(column.id, { name: name.trim(), wipLimit: parseWip(wip) });
    setEditing(false);
  }

  return (
    <section
      className={`column${isOver ? ' over' : ''}${full ? ' full' : ''}`}
      aria-label={`${column.name} sütunu`}
      data-testid="column"
    >
      <header className="column-header">
        {editing ? (
          <form className="column-edit" onSubmit={save}>
            <input
              aria-label="Sütun adı"
              value={name}
              maxLength={LIMITS.columnName}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              aria-label="WIP sınırı"
              placeholder="WIP sınırı yok"
              inputMode="numeric"
              value={wip}
              onChange={(e) => setWip(e.target.value)}
            />
            <div className="row">
              <button type="submit" className="primary" disabled={!name.trim()}>
                Kaydet
              </button>
              <button type="button" onClick={() => setEditing(false)}>
                Vazgeç
              </button>
              <button
                type="button"
                className="danger"
                disabled={cards.length > 0}
                title={cards.length > 0 ? 'Önce kartları taşıyın' : undefined}
                onClick={() => void onDelete(column.id)}
              >
                Sil
              </button>
            </div>
          </form>
        ) : (
          <>
            <h2>{column.name}</h2>
            <span className="count" data-testid="column-count">
              {column.wipLimit === null ? cards.length : `${cards.length} / ${column.wipLimit}`}
            </span>
            <button
              type="button"
              className="icon"
              aria-label={`${column.name} sütununu düzenle`}
              onClick={() => {
                setName(column.name);
                setWip(column.wipLimit?.toString() ?? '');
                setEditing(true);
              }}
            >
              ⋯
            </button>
          </>
        )}
      </header>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul ref={setNodeRef} className="card-list">
          {cards.map((card) => (
            <CardItem key={card.id} card={card} onOpen={onOpenCard} />
          ))}
          {cards.length === 0 && <li className="empty">Kartı buraya bırak</li>}
        </ul>
      </SortableContext>
      <form className="add-card" onSubmit={addCard}>
        <input
          aria-label={`${column.name} sütununa kart ekle`}
          placeholder={full ? 'WIP sınırı dolu' : 'Kart başlığı'}
          value={title}
          maxLength={LIMITS.cardTitle}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button type="submit" disabled={!title.trim()}>
          Ekle
        </button>
      </form>
    </section>
  );
}
