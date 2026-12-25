import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// Loads .env from the app or the repository root; real environment variables always win.
for (const rel of ['../.env', '../../../.env']) {
  const p = fileURLToPath(new URL(rel, import.meta.url));
  if (existsSync(p)) process.loadEnvFile(p);
}

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');
const optional = z
  .string()
  .default('')
  .transform((v) => v.trim());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DATABASE_SSL: bool,
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  ADMIN_TOKEN: optional,
  DERIV_WS_URL: z.url().default('wss://api.derivws.com/trading/v1/options/ws/public'),
  DERIV_REQUESTS_PER_MINUTE: z.coerce.number().int().min(20).max(220).default(190),
  STALE_AFTER_SEC: z.coerce.number().min(2).max(60).default(5),
  MAX_TICK_DELAY_SEC: z.coerce.number().min(1).max(60).default(5),
  BACKFILL_DAYS: z.coerce.number().min(0).max(30).default(3),
  TICK_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(45),
  BACKTEST_MAX_TICK_DAYS: z.coerce.number().int().min(1).max(60).default(30),
  TELEGRAM_BOT_TOKEN: optional,
  TELEGRAM_API_BASE: z.url().default('https://api.telegram.org'),
  TRUST_PROXY: bool,
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}
export const config = parsed.data;
export const isProd = config.NODE_ENV === 'production';
