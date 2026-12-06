// Tiny test harness: separate cookie jars per persona, result collection, and an in-process server on a throw-away demo database.
import { rmSync, existsSync } from 'node:fs';
export const results: { name: string; ok: boolean; detail: string }[] = [];
export function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail: ok ? '' : detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : '  -> ' + detail}`);
}
export class Client {
  cookie = '';
  constructor(public base: string, public label: string) {}
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; json: any; headers: Headers }> {
    const isRaw = body instanceof Uint8Array || typeof body === 'string';
    const r = await fetch(this.base + path, { method, headers: { 'x-requested-with': 'second-life', ...(isRaw ? {} : body !== undefined ? { 'content-type': 'application/json' } : {}), ...(this.cookie ? { cookie: this.cookie } : {}), ...headers }, body: body === undefined ? undefined : isRaw ? (body as any) : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) { const m = /sl_session=([^;]*)/.exec(sc); if (m) this.cookie = m[1] ? `sl_session=${m[1]}` : ''; }
    const text = await r.text(); let json: any = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: r.status, json, headers: r.headers };
  }
  get = (p: string) => this.req('GET', p);
  post = (p: string, b: unknown = {}) => this.req('POST', p, b);
  put = (p: string, b: unknown = {}) => this.req('PUT', p, b);
  del = (p: string) => this.req('DELETE', p);
}
export function freshDb(path: string): void {
  process.env.DATABASE_PATH = path; process.env.DEMO_MODE = 'true'; process.env.UPLOAD_DIR = path.replace(/\.db$/, '-uploads');
  for (const f of [path, path + '-wal', path + '-shm']) if (existsSync(f)) rmSync(f);
}
export const PASSWORD = 'Demo-pass-2026!';
export async function login(base: string, email: string, label: string): Promise<Client> {
  const c = new Client(base, label);
  const r = await c.post('/api/auth/login', { email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.json)}`);
  return c;
}
export const future = (hours: number) => new Date(Date.now() + hours * 3600e3).toISOString();
