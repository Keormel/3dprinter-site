import { z } from 'zod';

/**
 * Environment configuration, validated once at startup.
 * The process refuses to start with a clear message when something is missing or invalid.
 */

const duration = z
  .string()
  .regex(/^\d+[smhd]$/, 'Use a duration like 15m, 12h, 30d');

const boolFromString = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const csv = z
  .string()
  .optional()
  .transform((v) =>
    (v ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    API_BASE_URL: z.url().default('http://localhost:4000'),
    FRONTEND_URL: z.url().default('http://localhost:5173'),
    CORS_ORIGINS: csv,
    /** Number of reverse-proxy hops to trust for X-Forwarded-For (1 behind Caddy/Nginx). */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    /** Disable only for automated tests. */
    RATE_LIMIT_ENABLED: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().min(1).default('redis://localhost:6379/0'),

    JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'JWT_REFRESH_SECRET must be at least 32 characters'),
    JWT_ACCESS_EXPIRES_IN: duration.default('15m'),
    JWT_REFRESH_EXPIRES_IN: duration.default('30d'),

    COOKIE_SECURE: boolFromString,
    /** "none" is required when frontend and API live on different sites (e.g. *.vercel.app vs api.example.com). */
    COOKIE_SAMESITE: z.enum(['strict', 'lax', 'none']).default('lax'),
    COOKIE_DOMAIN: z.string().optional().transform((v) => v || undefined),

    TELEGRAM_BOT_TOKEN: z.string().optional().transform((v) => v || undefined),
    TELEGRAM_ADMIN_IDS: csv.pipe(z.array(z.string().regex(/^\d+$/, 'TELEGRAM_ADMIN_IDS must be numeric IDs'))),
    /** Public HTTPS URL of the Telegram Mini App (wallet linking, orders). Empty = Mini App buttons hidden. */
    MINIAPP_URL: z.url().optional().or(z.literal('').transform(() => undefined)),
    /** Maximum age of Telegram Mini App initData accepted by POST /telegram/auth/verify. */
    TELEGRAM_INIT_DATA_MAX_AGE_SECONDS: z.coerce.number().int().min(60).max(86_400).default(3600),
    MINIAPP_SESSION_TTL: duration.default('1h'),
    /** How long an unfinished order draft in the bot is kept. */
    TELEGRAM_SESSION_TTL: duration.default('6h'),

    /** EVM chains allowed for wallet linking (SIWE). 8453 = Base, 84532 = Base Sepolia. */
    WEB3_CHAIN_IDS: csv.pipe(z.array(z.enum(['8453', '84532'], { message: 'WEB3_CHAIN_IDS supports 8453 (Base) and 84532 (Base Sepolia)' })))
      .transform((ids) => (ids.length ? ids : ['8453']).map(Number)),
    /** SIWE domain (EIP-4361). Defaults to the host of MINIAPP_URL. */
    WEB3_SIWE_DOMAIN: z.string().optional().transform((v) => v || undefined),
    /** Optional RPC endpoints, needed only to verify smart-contract wallet signatures (ERC-1271/6492). */
    WEB3_RPC_URL_BASE: z.url().optional().or(z.literal('').transform(() => undefined)),
    WEB3_RPC_URL_BASE_SEPOLIA: z.url().optional().or(z.literal('').transform(() => undefined)),

    S3_ENDPOINT: z.string().optional().transform((v) => v || undefined),
    S3_REGION: z.string().default('auto'),
    S3_BUCKET: z.string().optional().transform((v) => v || undefined),
    S3_ACCESS_KEY: z.string().optional().transform((v) => v || undefined),
    S3_SECRET_KEY: z.string().optional().transform((v) => v || undefined),
    S3_FORCE_PATH_STYLE: boolFromString,
    UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),

    /** Swagger UI basic-auth credentials; docs are disabled in production when unset. */
    DOCS_USERNAME: z.string().optional().transform((v) => v || undefined),
    DOCS_PASSWORD: z.string().optional().transform((v) => v || undefined),

    SEED_SUPER_ADMIN_EMAIL: z.string().optional(),
    SEED_SUPER_ADMIN_PASSWORD: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (!env.COOKIE_SECURE) {
        ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must be true in production' });
      }
      if (env.CORS_ORIGINS.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'must list allowed frontend origins in production' });
      }
      if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
        ctx.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'must differ from JWT_ACCESS_SECRET' });
      }
    }
    if (env.NODE_ENV === 'production' && env.MINIAPP_URL && !env.MINIAPP_URL.startsWith('https://')) {
      ctx.addIssue({ code: 'custom', path: ['MINIAPP_URL'], message: 'must be an https:// URL (Telegram requirement)' });
    }
    if (env.COOKIE_SAMESITE === 'none' && !env.COOKIE_SECURE) {
      ctx.addIssue({ code: 'custom', path: ['COOKIE_SAMESITE'], message: 'SameSite=None requires COOKIE_SECURE=true' });
    }
  });

export type Env = z.infer<typeof schema>;

function load(): Env {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    // Logger is not available yet (it depends on env). Never print values, only names.
    console.error(`Invalid environment configuration:\n${lines.join('\n')}`);
    process.exit(1);
  }
  return parsed.data;
}

export const env: Env = load();

export const isProduction = env.NODE_ENV === 'production';
export const isTest = env.NODE_ENV === 'test';

/** All origins allowed by CORS / Socket.IO / CSRF origin checks. */
export const allowedOrigins: string[] = Array.from(
  new Set([
    ...env.CORS_ORIGINS,
    ...(isProduction ? [] : [env.FRONTEND_URL]),
    // The Mini App calls the API from its own origin.
    ...(env.MINIAPP_URL ? [new URL(env.MINIAPP_URL).origin] : []),
  ]),
);

export const storageConfigured = Boolean(env.S3_BUCKET && env.S3_ACCESS_KEY && env.S3_SECRET_KEY);
export const telegramConfigured = Boolean(env.TELEGRAM_BOT_TOKEN);
export const telegramAdminIds: bigint[] = env.TELEGRAM_ADMIN_IDS.map((id) => BigInt(id));
export const miniAppUrl: string | undefined = env.MINIAPP_URL?.replace(/\/$/, '');
/** EIP-4361 domain the wallet signature must be bound to. */
export const siweDomain: string | undefined = env.WEB3_SIWE_DOMAIN ?? (env.MINIAPP_URL ? new URL(env.MINIAPP_URL).host : undefined);

export function durationToMs(value: string): number {
  const match = /^(\d+)([smhd])$/.exec(value);
  if (!match) throw new Error(`Invalid duration ${value}`);
  const n = Number(match[1]);
  const unit = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2] as 's' | 'm' | 'h' | 'd'];
  return n * unit;
}
