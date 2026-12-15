import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  HOST: z.string().default('0.0.0.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** Geliştirmede okunur log (pino-pretty yalnızca dev bağımlılığıdır). */
  LOG_PRETTY: z.stringbool().default(false),
  DATABASE_URL: z.string().startsWith('file:', 'Yalnızca SQLite (file:...) destekleniyor'),
  STATIC_DIR: z
    .string()
    .optional()
    .transform((v) => (v && v.trim() !== '' ? v : undefined)),
  /** Sessiz bağlantıları kapatmak için ping aralığı (ms). */
  WS_HEARTBEAT_MS: z.coerce.number().int().positive().default(30_000),
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Geçersiz ortam değişkenleri:\n${lines.join('\n')}`);
  }
  return parsed.data;
}
