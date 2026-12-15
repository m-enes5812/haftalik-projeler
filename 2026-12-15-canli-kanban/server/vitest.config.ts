import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/globalSetup.ts'],
    env: { DATABASE_URL: 'file:./test.db' },
    // Entegrasyon testleri tek bir SQLite dosyasını paylaşır.
    fileParallelism: false,
    coverage: {
      include: ['src/**'],
      exclude: ['src/index.ts'],
      reporter: ['text', 'lcov'],
    },
  },
});
