import type { CardDto } from '@kanban/shared';
import { LIMITS } from '@kanban/shared';
import { useEffect, useState } from 'react';

interface Props {
  /** Panodaki güncel kart; başka biri silerse null gelir. */
  card: CardDto | null;
  columnName: string;
  onSave: (card: CardDto, input: { title: string; description: string }) => Promise<unknown>;
  onDelete: (card: CardDto) => Promise<unknown>;
  onClose: () => void;
}

export function CardDialog({ card, columnName, onSave, onDelete, onClose }: Props) {
  // Düzenlemeye başlanan sürüm saklanır; arada başka biri değiştirirse kullanıcı uyarılır.
  const [base] = useState(card);
  const [title, setTitle] = useState(card?.title ?? '');
  const [description, setDescription] = useState(card?.description ?? '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const changedRemotely = card !== null && base !== null && card.version !== base.version;

  return (
    <div className="backdrop" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="card-dialog-title"
        className="panel dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="card-dialog-title">Kart · {columnName}</h2>
        {card === null ? (
          <p role="alert">Bu kart başka biri tarafından silindi.</p>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void onSave(base ?? card, { title: title.trim(), description }).then((r) => {
                if (r) onClose();
              });
            }}
          >
            {changedRemotely && (
              <p role="alert" className="warning">
                Bu kart sen düzenlerken başka biri tarafından değiştirildi. Kaydedersen çakışma
                uyarısı alırsın; güncel hâli görmek için pencereyi kapatıp yeniden aç.
              </p>
            )}
            <label htmlFor="card-title">Başlık</label>
            <input
              id="card-title"
              value={title}
              maxLength={LIMITS.cardTitle}
              onChange={(e) => setTitle(e.target.value)}
            />
            <label htmlFor="card-description">Açıklama</label>
            <textarea
              id="card-description"
              rows={6}
              value={description}
              maxLength={LIMITS.cardDescription}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div className="row end">
              <button
                type="button"
                className="danger"
                onClick={() => void onDelete(card).then((r) => r && onClose())}
              >
                Sil
              </button>
              <button type="button" onClick={onClose}>
                Kapat
              </button>
              <button type="submit" className="primary" disabled={!title.trim()}>
                Kaydet
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
