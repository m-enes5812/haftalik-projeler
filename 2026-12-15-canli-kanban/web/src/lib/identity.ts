/**
 * Kullanıcı kimliği: adı kalıcı (localStorage), istemci kimliği sekmeye özel (sessionStorage).
 * Böylece aynı kişi iki sekme açtığında sunucu bunları ayrı bağlantı olarak görür.
 */
export interface Identity {
  clientId: string;
  name: string;
}

const NAME_KEY = 'kanban.name';
const CLIENT_KEY = 'kanban.clientId';

function clientId(): string {
  let id = sessionStorage.getItem(CLIENT_KEY);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(CLIENT_KEY, id);
  }
  return id;
}

export function loadIdentity(): Identity | null {
  const name = localStorage.getItem(NAME_KEY)?.trim();
  return name ? { clientId: clientId(), name } : null;
}

export function saveName(name: string): Identity {
  const trimmed = name.trim().slice(0, 40);
  localStorage.setItem(NAME_KEY, trimmed);
  return { clientId: clientId(), name: trimmed };
}
