import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, createReadStream, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { config, validateConfig, stripeActive, geminiEnabled } from './config.ts';
import { migrate, get, all, run } from './db.ts';
import { HttpError, matchRoute, parseCookies, userFromToken, type Ctx } from './http.ts';
import { sweep } from './lib.ts';
import { illustration } from './illus.ts';
import './routes/auth.ts'; import './routes/listings.ts'; import './routes/chat.ts'; import './routes/orders.ts';
import './routes/recycle.ts'; import './routes/admin.ts'; import './routes/technician.ts'; import './routes/assistant.ts'; import './routes/demo.ts';
import { uploadPath } from './routes/auth.ts';

migrate();
const tileHost = (() => { try { return new URL(config.mapTileUrl.replace(/\{[sz]\}/g, 'a').replace(/\{[xy]\}/g, '0')).origin.replace('//a.', '//*.'); } catch { return 'https://tile.openstreetmap.org'; } })();
const SEC = {
  'Content-Security-Policy': `default-src 'self'; img-src 'self' data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org ${tileHost}; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'DENY',
};
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.map': 'application/json' };
const PUBLIC = join(process.cwd(), 'public');

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string | string[]> = {}) {
  const isBuf = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(status, { ...SEC, 'Content-Type': isBuf ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
  res.end(isBuf ? body : JSON.stringify(body));
}
async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let n = 0;
  for await (const ch of req) { n += (ch as Buffer).length; if (n > limit) throw new HttpError(413, 'That request is too large.'); chunks.push(ch as Buffer); }
  return Buffer.concat(chunks);
}

async function handleApi(req: IncomingMessage, res: ServerResponse, url: URL) {
  const method = req.method || 'GET';
  const m = matchRoute(method, url.pathname);
  if (!m) throw new HttpError(404, 'Unknown API route.');
  const isWebhook = url.pathname === '/api/webhooks/stripe';
  if (method !== 'GET' && !isWebhook) {
    if (req.headers['x-requested-with'] !== 'second-life') throw new HttpError(403, 'Missing request header.');
    const origin = req.headers.origin; if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked.');
  }
  const raw = method === 'GET' ? Buffer.alloc(0) : await readBody(req, 3 * 1024 * 1024);
  const ctype = String(req.headers['content-type'] || '');
  let body: any = null;
  if (raw.length && ctype.includes('application/json') && !isWebhook) { try { body = JSON.parse(raw.toString('utf8')); } catch { throw new HttpError(400, 'The request body is not valid JSON.'); } }
  const cookies: string[] = [];
  const ctx: Ctx = { req, res, user: userFromToken(parseCookies(req.headers.cookie).sl_session), params: m.params, query: url.searchParams, body, raw, headers: req.headers, ip: req.socket.remoteAddress || 'local', setCookie: (v) => cookies.push(v) };
  const out = await m.r.handler(ctx);
  send(res, 200, out ?? { ok: true }, cookies.length ? { 'Set-Cookie': cookies } : {});
}

function serveFile(res: ServerResponse, file: string, cache = false) {
  res.writeHead(200, { ...SEC, 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': cache ? 'public, max-age=3600' : 'no-cache' });
  createReadStream(file).pipe(res);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    const ill = /^\/img\/illus\/([a-z]+)\.svg$/.exec(url.pathname);
    if (ill) return send(res, 200, illustration(ill[1], Number(url.searchParams.get('v')) || 0), { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' });
    const up = /^\/uploads\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (up) { const f = uploadPath(up[1]); if (!f || !existsSync(f.file)) return send(res, 404, { error: 'Not found' }); res.writeHead(200, { ...SEC, 'Content-Type': f.mime, 'Cache-Control': 'public, max-age=86400' }); return createReadStream(f.file).pipe(res); }
    const p = normalize(join(PUBLIC, decodeURIComponent(url.pathname)));
    if (p.startsWith(PUBLIC) && existsSync(p) && statSync(p).isFile()) return serveFile(res, p);
    return serveFile(res, join(PUBLIC, 'index.html')); // SPA fallback
  } catch (e: any) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message, field: e.field, ...(e.extra || {}) });
    console.error('[error]', req.method, url.pathname, e?.message || e); // never log bodies, cookies or personal data
    return send(res, 500, { error: 'Something went wrong on our side. Please try again.' });
  }
});

export function start(port = config.port) {
  for (const p of validateConfig()) console.warn('[config]', p);
  setInterval(() => { try { sweep(); } catch (e: any) { console.error('[sweep]', e.message); } }, 30_000).unref();
  return new Promise<typeof server>((resolve) => server.listen(port, () => {
    console.log(`Second Life running at ${config.baseUrl.replace(/:\d+$/, '')}:${port}  (demo mode: ${config.demoMode}, stripe: ${stripeActive() ? 'sandbox' : 'local test checkout'}, gemini: ${geminiEnabled() ? 'on' : 'guided fallback'})`);
    resolve(server);
  }));
}
export { server };
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('index.ts')) {
  if (get<any>('SELECT COUNT(*) AS n FROM users').n === 0) console.warn('[setup] The database is empty. Run `npm run db:reset` to load the demo data.');
  start();
}
