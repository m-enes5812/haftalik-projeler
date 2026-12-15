import { useMemo, useState } from 'react';
import { BoardList } from './components/BoardList';
import { BoardView } from './components/BoardView';
import { NamePrompt } from './components/NamePrompt';
import { createApi } from './lib/api';
import { loadIdentity, saveName, type Identity } from './lib/identity';
import { useRoute } from './lib/router';

export function App() {
  const [identity, setIdentity] = useState<Identity | null>(() => loadIdentity());
  const route = useRoute();
  const api = useMemo(() => (identity ? createApi(identity.clientId) : null), [identity]);

  if (!identity || !api) {
    return <NamePrompt onSubmit={(name) => setIdentity(saveName(name))} />;
  }

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/">
          <span className="brand-mark" aria-hidden="true" />
          Canlı Kanban
        </a>
        <span className="whoami">
          {identity.name}
          <button
            type="button"
            className="link"
            onClick={() => {
              localStorage.removeItem('kanban.name');
              setIdentity(null);
            }}
          >
            değiştir
          </button>
        </span>
      </header>
      <main className="content">
        {route.name === 'board' ? (
          <BoardView key={route.boardId} boardId={route.boardId} identity={identity} api={api} />
        ) : (
          <BoardList api={api} />
        )}
      </main>
    </div>
  );
}
