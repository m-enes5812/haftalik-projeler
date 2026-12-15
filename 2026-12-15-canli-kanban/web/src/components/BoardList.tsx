import type { BoardSummary } from '@kanban/shared';
import { useEffect, useState } from 'react';
import { errorMessage, type Api } from '../lib/api';
import { boardHref } from '../lib/router';

export function BoardList({ api }: { api: Api }) {
  const [boards, setBoards] = useState<BoardSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');

  useEffect(() => {
    let alive = true;
    api
      .listBoards()
      .then((list) => alive && setBoards(list))
      .catch((err: unknown) => alive && setError(errorMessage(err)));
    return () => {
      alive = false;
    };
  }, [api]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      const board = await api.createBoard(name.trim());
      window.location.hash = boardHref(board.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <section className="board-list">
      <h1>Panolar</h1>
      <form className="inline-form" onSubmit={create}>
        <input
          aria-label="Yeni pano adı"
          placeholder="Yeni pano adı"
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="primary" disabled={!name.trim()}>
          Pano oluştur
        </button>
      </form>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {boards === null && !error && <p className="muted">Yükleniyor…</p>}
      {boards?.length === 0 && <p className="muted">Henüz pano yok. İlkini oluştur.</p>}
      <ul className="cards-grid">
        {boards?.map((b) => (
          <li key={b.id}>
            <a className="board-tile" href={boardHref(b.id)}>
              <strong>{b.name}</strong>
              <span className="muted">{b.cardCount} kart</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
