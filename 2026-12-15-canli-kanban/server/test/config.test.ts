import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/config';

describe('loadConfig', () => {
  it('varsayılanları uygular', () => {
    const c = loadConfig({ DATABASE_URL: 'file:./x.db' });
    expect(c).toMatchObject({
      PORT: 3000,
      HOST: '0.0.0.0',
      LOG_LEVEL: 'info',
      WS_HEARTBEAT_MS: 30_000,
      LOG_PRETTY: false,
    });
    expect(c.STATIC_DIR).toBeUndefined();
  });

  it('SQLite dışı adresi ve geçersiz portu anlaşılır mesajla reddeder', () => {
    expect(() => loadConfig({ DATABASE_URL: 'postgres://x', PORT: '99999' })).toThrow(
      /DATABASE_URL[\s\S]*PORT|PORT[\s\S]*DATABASE_URL/,
    );
  });

  it('boş STATIC_DIR değerini "yok" sayar', () => {
    expect(loadConfig({ DATABASE_URL: 'file:a', STATIC_DIR: ' ' }).STATIC_DIR).toBeUndefined();
  });
});
