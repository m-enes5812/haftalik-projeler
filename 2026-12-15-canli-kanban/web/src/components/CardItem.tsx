import type { CardDto } from '@kanban/shared';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

export function CardFace({ card }: { card: CardDto }) {
  return (
    <>
      <span className="card-title">{card.title}</span>
      {card.description && (
        <span className="card-meta" aria-label="Açıklaması var">
          ≡
        </span>
      )}
    </>
  );
}

export function CardItem({ card, onOpen }: { card: CardDto; onOpen: (card: CardDto) => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: card.id,
  });
  return (
    <li
      ref={setNodeRef}
      className={`card${isDragging ? ' dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      data-testid="card"
      data-card-id={card.id}
      {...attributes}
      {...listeners}
      aria-roledescription="sürüklenebilir kart"
      onClick={() => onOpen(card)}
      onKeyDown={(e) => {
        listeners?.onKeyDown?.(e);
        if (e.key === 'Enter' && !isDragging) onOpen(card);
      }}
    >
      <CardFace card={card} />
    </li>
  );
}
