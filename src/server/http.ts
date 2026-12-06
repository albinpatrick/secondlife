import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { get, run, now } from './db.ts';

export class HttpError extends Error {
  constructor(public status: number, message: string, public field?: string, public extra?: Record<string, unknown>) { super(message); }
}
export const bad = (msg: string, field?: string) => new HttpError(400, msg, field);
export const forbidden = (msg = 'You do not have permission to do that.') => new HttpError(403, msg);
export const notFound = (msg = 'Not found.') => new HttpError(404, msg);
export const conflict = (msg: string, extra?: Record<string, unknown>) => new HttpError(409, msg, undefined, extra);

export interface User {
  id: number; email: string; display_name: string; city: string | null; bio: string; phone: string | null;
  delivery_address: string | null; delivery_area: string | null; school: string | null; club: string | null;
  email_verified: number; uni_confirmed: number; is_admin: number; is_technician: number; interests: string; status: string; created_at: string;
}
export interface Ctx {
  req: IncomingMessage; res: ServerResponse; user: User | null; params: Record<string, string>;
  query: URLSearchParams; body: any; raw: Buffer; ip: string; headers: Record<string, string | string[] | undefined>;
  setCookie: (v: string) => void;
}
export type Handler = (c: Ctx) => unknown | Promise<unknown>;
interface Route { method: string; re: RegExp; keys: string[]; handler: Handler; raw?: boolean }
const routes: Route[] = [];

export function route(method: string, path: string, handler: Handler, opts: { raw?: boolean } = {}): void {
  const keys: string[] = [];
  const re = new RegExp('^' + path.replace(/:([a-z_]+)/gi, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, raw: opts.raw });
}
export const GET = (p: string, h: Handler) => route('GET', p, h);
export const POST = (p: string, h: Handler) => route('POST', p, h);
export const PUT = (p: string, h: Handler) => route('PUT', p, h);
export const DELETE = (p: string, h: Handler) => route('DELETE', p, h);

export function matchRoute(method: string, path: string): { r: Route; params: Record<string, string> } | null {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(path);
    if (m) {
      const params: Record<string, string> = {};
      r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
      return { r, params };
    }
  }
  return null;
}

export const requireUser = (c: Ctx): User => {
  if (!c.user) throw new HttpError(401, 'Please sign in to continue.');
  if (c.user.status !== 'active') throw forbidden('This account is suspended.');
  return c.user;
};
export const requireAdmin = (c: Ctx): User => {
  const u = requireUser(c);
  if (!u.is_admin) throw forbidden('Admin access required.');
  return u;
};
export const requireTech = (c: Ctx): User => {
  const u = requireUser(c);
  if (!u.is_technician) throw forbidden('An approved technician account is required.');
  return u;
};

export function intParam(c: Ctx, k: string): number {
  const n = Number(c.params[k]);
  if (!Number.isInteger(n) || n < 1) throw notFound();
  return n;
}

// ---- passwords & sessions
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `s1$${salt.toString('hex')}$${scryptSync(pw, salt, 64).toString('hex')}`;
}
export function checkPassword(pw: string, stored: string): boolean {
  const [v, salt, hash] = stored.split('$');
  if (v !== 's1' || !salt || !hash) return false;
  const h = scryptSync(pw, Buffer.from(salt, 'hex'), 64);
  const b = Buffer.from(hash, 'hex');
  return b.length === h.length && timingSafeEqual(b, h);
}
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export function createSession(userId: number): string {
  const token = randomBytes(32).toString('base64url');
  run('INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)', sha(token), userId, new Date(Date.now() + 14 * 864e5).toISOString(), now());
  return token;
}
export function userFromToken(token: string | undefined): User | null {
  if (!token) return null;
  const row = get<User & { exp: string }>('SELECT u.*, s.expires_at AS exp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', sha(token));
  if (!row || row.exp < now()) return null;
  return row;
}
export function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// ---- rate limiting (in-memory sliding window; adequate for a single demo process)
const hits = new Map<string, number[]>();
export function rateLimit(key: string, max: number, windowMs: number): void {
  const t = Date.now();
  const arr = (hits.get(key) || []).filter((x) => t - x < windowMs);
  if (arr.length >= max) throw new HttpError(429, 'Too many requests. Please wait a moment and try again.');
  arr.push(t);
  hits.set(key, arr);
}
export const resetRateLimits = () => hits.clear();

// ---- shared helpers
export const UAE_CITIES = ['Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah', 'Al Ain'];
export const CONDITIONS = ['working', 'repairable', 'for_parts', 'untested', 'unknown'] as const;
export const aedToMinor = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v.replace(/[, ]/g, '')) : Number(v);
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
};
export function str(v: unknown, field: string, max: number, opts: { min?: number; required?: boolean } = {}): string {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  if (opts.required && s.length < (opts.min ?? 1)) throw bad(`Please fill in this field${opts.min && opts.min > 1 ? ` (at least ${opts.min} characters)` : ''}.`, field);
  if (s.length > max) throw bad(`Please keep this under ${max} characters.`, field);
  return s;
}
