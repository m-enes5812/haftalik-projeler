import type { CardDto } from '@kanban/shared';
import { LIMITS } from '@kanban/shared';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type Announcements,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import { useState } from 'react';
import { COLUMN_DROP_PREFIX, resolveDrop } from '../dnd/resolveDrop';
import type { Api } from '../lib/api';
import type { Identity } from '../lib/identity';
import { cardsInColumn, sortedColumns } from '../state/boardState';
import { useBoard, type BoardOptions } from '../state/useBoard';
import { CardDialog } from './CardDialog';
import { CardFace } from './CardItem';
import { ColumnView, parseWip } from './ColumnView';
import { PresenceBar } from './PresenceBar';
import { Toast } from './Toast';

/** İmlecin altındaki kart, aynı noktadaki sütun alanından önceliklidir. */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const cardHits = hits.filter((h) => !String(h.id).startsWith(COLUMN_DROP_PREFIX));
  if (cardHits.length > 0) return cardHits;
  return hits.length > 0 ? hits : closestCorners(args);
};

interface Props {
  boardId: string;
  identity: Identity;
  api: Api;
  options?: BoardOptions;
}

export function BoardView({ boardId, identity, api, options }: Props) {
  const live = useBoard(boardId, identity, api, options);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [openCardId, setOpenCardId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [boardName, setBoardName] = useState('');
  const [columnName, setColumnName] = useState('');
  const [columnWip, setColumnWip] = useState('');
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Enter kartı açmak için ayrıldı; taşıma boşluk tuşuyla yapılır.
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space'] },
    }),
  );

  const { board } = live;
  if (live.notFound) {
    return (
      <div className="panel">
        <h1>Pano bulunamadı</h1>
        <a href="#/">Panolara dön</a>
      </div>
    );
  }
  if (!board) return <p className="muted">Pano yükleniyor…</p>;

  const columns = sortedColumns(board);
  const titleOf = (id: string | number) => board.cards.find((c) => c.id === id)?.title ?? 'Kart';
  const columnTitle = (id: string) => board.columns.find((c) => c.id === id)?.name ?? '';
  const announcements: Announcements = {
    onDragStart: ({ active }) => `${titleOf(active.id)} kartı tutuldu.`,
    onDragOver: ({ active, over }) =>
      over ? `${titleOf(active.id)} kartı bir hedefin üzerinde.` : undefined,
    onDragEnd: ({ active, over }) =>
      over ? `${titleOf(active.id)} kartı bırakıldı.` : `${titleOf(active.id)} kartı yerine döndü.`,
    onDragCancel: ({ active }) => `${titleOf(active.id)} kartı taşıma iptal edildi.`,
  };

  function onDragEnd(event: DragEndEvent) {
    setActiveId(null);
    if (!board || !event.over) return;
    const activeCard = board.cards.find((c) => c.id === event.active.id);
    const translated = event.active.rect.current.translated;
    const placeBelow = translated
      ? translated.top + translated.height / 2 > event.over.rect.top + event.over.rect.height / 2
      : false;
    const drop = resolveDrop(board, String(event.active.id), String(event.over.id), placeBelow);
    if (activeCard && drop) void live.moveCard(activeCard, drop);
  }

  const activeCard = board.cards.find((c) => c.id === activeId);
  const openCard: CardDto | null = board.cards.find((c) => c.id === openCardId) ?? null;

  return (
    <div className="board">
      <div className="board-header">
        {renaming ? (
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault();
              void live.renameBoard(boardName.trim()).then(() => setRenaming(false));
            }}
          >
            <input
              aria-label="Pano adı"
              value={boardName}
              maxLength={LIMITS.boardName}
              onChange={(e) => setBoardName(e.target.value)}
              autoFocus
            />
            <button type="submit" className="primary" disabled={!boardName.trim()}>
              Kaydet
            </button>
            <button type="button" onClick={() => setRenaming(false)}>
              Vazgeç
            </button>
          </form>
        ) : (
          <h1>
            {board.name}
            <button
              type="button"
              className="icon"
              aria-label="Pano adını değiştir"
              onClick={() => {
                setBoardName(board.name);
                setRenaming(true);
              }}
            >
              ✎
            </button>
          </h1>
        )}
        <PresenceBar users={live.presence} status={live.status} selfId={identity.clientId} />
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              'Kartı tutmak için boşluk tuşuna basın, ok tuşlarıyla taşıyın, bırakmak için yine boşluk, iptal için Escape.',
          },
        }}
        onDragStart={(e) => setActiveId(String(e.active.id))}
        onDragCancel={() => setActiveId(null)}
        onDragEnd={onDragEnd}
      >
        <div className="columns">
          {columns.map((column) => (
            <ColumnView
              key={column.id}
              column={column}
              cards={cardsInColumn(board, column.id)}
              onOpenCard={(card) => setOpenCardId(card.id)}
              onCreateCard={live.createCard}
              onUpdate={live.updateColumn}
              onDelete={live.deleteColumn}
            />
          ))}
          <form
            className="column add-column"
            onSubmit={(e) => {
              e.preventDefault();
              void live.createColumn(columnName.trim(), parseWip(columnWip));
              setColumnName('');
              setColumnWip('');
            }}
          >
            <h2>Yeni sütun</h2>
            <input
              aria-label="Yeni sütun adı"
              placeholder="Sütun adı"
              value={columnName}
              maxLength={LIMITS.columnName}
              onChange={(e) => setColumnName(e.target.value)}
            />
            <input
              aria-label="Yeni sütun WIP sınırı"
              placeholder="WIP sınırı (isteğe bağlı)"
              inputMode="numeric"
              value={columnWip}
              onChange={(e) => setColumnWip(e.target.value)}
            />
            <button type="submit" disabled={!columnName.trim()}>
              Sütun ekle
            </button>
          </form>
        </div>
        <DragOverlay>
          {activeCard ? (
            <div className="card overlay">
              <CardFace card={activeCard} />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {openCardId && (
        <CardDialog
          card={openCard}
          columnName={openCard ? columnTitle(openCard.columnId) : ''}
          onSave={live.updateCard}
          onDelete={live.deleteCard}
          onClose={() => setOpenCardId(null)}
        />
      )}
      <Toast message={live.error} onDismiss={live.dismissError} />
    </div>
  );
}
