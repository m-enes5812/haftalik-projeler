import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';

const serverDir = path.resolve(import.meta.dirname, '..');
const dbFile = path.join(serverDir, 'prisma', 'test.db');

/** Her test koşusunda boş bir SQLite dosyasına gerçek migration'ları uygular. */
export default function setup(): () => void {
  const removeDb = () => {
    for (const f of [dbFile, `${dbFile}-journal`, `${dbFile}-wal`, `${dbFile}-shm`]) {
      rmSync(f, { force: true });
    }
  };
  removeDb();
  execSync('npx prisma migrate deploy', {
    cwd: serverDir,
    env: { ...process.env, DATABASE_URL: 'file:./test.db' },
    stdio: 'pipe',
  });
  return removeDb;
}
