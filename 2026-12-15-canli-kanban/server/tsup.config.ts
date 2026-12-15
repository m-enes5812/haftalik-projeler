import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['cjs'],
  platform: 'node',
  target: 'node22',
  outExtension: () => ({ js: '.cjs' }),
  sourcemap: true,
  clean: true,
  // Ortak paket TypeScript kaynağı olarak gelir; derlemeye gömülür.
  noExternal: ['@kanban/shared', 'fractional-indexing'],
});
