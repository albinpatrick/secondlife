// Central configuration. All secrets stay server-side; nothing here is sent to the browser except `publicConfig()`.
import { existsSync, readFileSync } from 'node:fs';

function loadDotEnv(): void {
  for (const f of ['.env', '.env.local']) {
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  }
}
loadDotEnv();

const env = process.env;
const num = (v: string | undefined, d: number): number => {
  const n = Number(v);
  return v !== undefined && v !== '' && Number.isFinite(n) ? n : d;
};

export const config = {
  port: num(env.PORT, 3000),
  baseUrl: env.BASE_URL || `http://localhost:${num(env.PORT, 3000)}`,
  dbPath: env.DATABASE_PATH || 'data/secondlife-demo.db',
  uploadDir: env.UPLOAD_DIR || 'data/uploads',
  demoMode: (env.DEMO_MODE ?? 'true') !== 'false',
  offerTtlHours: num(env.OFFER_TTL_HOURS, 48),
  reservationMinutes: num(env.RESERVATION_MINUTES, 60),
  lockerHours: num(env.LOCKER_HOURS, 24),
  geminiKey: env.GEMINI_API_KEY || '',
  geminiModel: env.GEMINI_MODEL || '',
  geminiBase: env.GEMINI_API_BASE || 'https://generativelanguage.googleapis.com/v1beta',
  geminiTimeoutMs: num(env.GEMINI_TIMEOUT_MS, 8000),
  stripeKey: env.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
  stripeApiBase: env.STRIPE_API_BASE || 'https://api.stripe.com/v1',
  mapTileUrl: env.MAP_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  mapAttribution: env.MAP_ATTRIBUTION || '&copy; OpenStreetMap contributors',
};

export const stripeEnabled = (): boolean => !!config.stripeKey && config.stripeKey.startsWith('sk_test_');
export const geminiEnabled = (): boolean => !!config.geminiKey;

/** Returns human-readable setup problems. Server logs them; the app keeps running on local fallbacks. */
export function validateConfig(): string[] {
  const problems: string[] = [];
  if (config.stripeKey && !config.stripeKey.startsWith('sk_test_'))
    problems.push('STRIPE_SECRET_KEY must be a test-mode key (sk_test_...). Live keys are refused; local demo checkout is used instead.');
  if (config.stripeKey && !config.stripeWebhookSecret)
    problems.push('STRIPE_WEBHOOK_SECRET is missing: Stripe Checkout needs it to confirm payments. Local demo checkout is used instead.');
  if (config.stripeWebhookSecret && !config.stripeKey)
    problems.push('STRIPE_WEBHOOK_SECRET is set without STRIPE_SECRET_KEY. Webhooks are accepted but no Stripe sessions can be created.');
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) problems.push('PORT must be 1-65535.');
  if (!config.demoMode && !env.ADMIN_BOOTSTRAP_EMAIL) problems.push('DEMO_MODE=false: set ADMIN_BOOTSTRAP_EMAIL so an admin can be promoted.');
  return problems;
}

export const stripeActive = (): boolean => stripeEnabled() && !!config.stripeWebhookSecret;

export function publicConfig() {
  return {
    demoMode: config.demoMode,
    currency: 'AED',
    timezone: 'Asia/Dubai',
    stripe: stripeActive(),
    gemini: geminiEnabled(),
    mapTileUrl: config.mapTileUrl,
    mapAttribution: config.mapAttribution,
    offerTtlHours: config.offerTtlHours,
    reservationMinutes: config.reservationMinutes,
  };
}
