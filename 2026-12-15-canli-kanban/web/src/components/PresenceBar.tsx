import type { PresenceUser } from '@kanban/shared';
import type { SocketStatus } from '../realtime/boardSocket';

const STATUS_TEXT: Record<SocketStatus, string> = {
  connecting: 'Bağlanıyor',
  online: 'Canlı',
  offline: 'Bağlantı koptu, yeniden deneniyor',
};

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toLocaleUpperCase('tr'))
    .join('');
}

export function PresenceBar({
  users,
  status,
  selfId,
}: {
  users: PresenceUser[];
  status: SocketStatus;
  selfId: string;
}) {
  return (
    <div className="presence">
      <span className={`status status-${status}`} data-testid="connection">
        {STATUS_TEXT[status]}
      </span>
      <ul aria-label="Çevrimiçi kişiler" data-testid="presence">
        {users.map((u) => (
          <li key={u.clientId} title={u.clientId === selfId ? `${u.name} (sen)` : u.name}>
            <span className="avatar" aria-hidden="true">
              {initials(u.name)}
            </span>
            <span className="sr-only">{u.name}</span>
          </li>
        ))}
      </ul>
      <span className="muted presence-count">{users.length} kişi</span>
    </div>
  );
}
