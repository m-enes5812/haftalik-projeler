import { useSyncExternalStore } from 'react';

export type Route = { name: 'home' } | { name: 'board'; boardId: string };

export function parseHash(hash: string): Route {
  const match = /^#\/boards\/([^/?#]+)$/.exec(hash);
  const id = match?.[1];
  return id ? { name: 'board', boardId: decodeURIComponent(id) } : { name: 'home' };
}

export function boardHref(boardId: string): string {
  return `#/boards/${encodeURIComponent(boardId)}`;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

/** Basit hash yönlendirme: sunucu tarafında ek yapılandırma gerektirmez. */
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseHash(hash);
}
