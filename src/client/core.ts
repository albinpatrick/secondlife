// Client core: safe HTML templating, API wrapper, router, event delegation, shared helpers.
export class Raw { constructor(public s: string) {} }
export const raw = (s: string) => new Raw(s);
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (v: unknown): string => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(esc).join('') : v == null || v === false ? '' : String(v).replace(/[&<>"']/g, (c) => ESC[c]);
/** Tagged template: every interpolation is HTML-escaped unless it is already Raw (from another html``). */
export function html(s: TemplateStringsArray, ...v: unknown[]): Raw { let o = s[0]; v.forEach((x, i) => (o += esc(x) + s[i + 1])); return new Raw(o); }

export class ApiError extends Error { constructor(public status: number, message: string, public field?: string, public body?: any) { super(message); } }
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(path, { method, headers: { 'x-requested-with': 'second-life', ...(body !== undefined && !(body instanceof Blob) ? { 'content-type': 'application/json' } : {}), ...(body instanceof Blob ? { 'content-type': body.type } : {}) }, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body), credentials: 'same-origin' }); }
  catch { throw new ApiError(0, 'You appear to be offline. Check your connection and try again.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || 'Something went wrong.', j.field, j);
  return j as T;
}
export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b: unknown = {}) => api<T>('POST', p, b);
export const put = <T = any>(p: string, b: unknown = {}) => api<T>('PUT', p, b);
export const del = <T = any>(p: string) => api<T>('DELETE', p);

export const state: { config: any; user: any } = { config: null, user: null };
export async function loadState() {
  state.config = await get('/api/config');
  state.user = (await get('/api/me')).user;
}

// ---- formatting (all times shown in Asia/Dubai; money is integer fils)
export const aed = (m: number | null | undefined) => m == null ? '' : `AED ${(m / 100).toLocaleString('en-US', { minimumFractionDigits: m % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const dt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const tm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hour12: false });
const dd = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', year: 'numeric' });
export const fmtDateTime = (iso?: string | null) => iso ? dt.format(new Date(iso)) + ' GST' : '';
export const fmtTime = (iso: string) => tm.format(new Date(iso));
export const fmtDate = (iso?: string | null) => iso ? dd.format(new Date(iso)) : '';
/** `datetime-local` values are entered as Dubai time (UTC+4, no DST). */
export const dubaiLocalToIso = (v: string) => new Date(`${v}:00+04:00`).toISOString();
export const COND: Record<string, string> = { working: 'Working', repairable: 'Needs repair', for_parts: 'For parts', untested: 'Untested', unknown: 'Unknown' };
export const condClass = (c: string) => `badge cond-${c}`;
export const condBadge = (c: string) => html`<span class="${condClass(c)}">${COND[c] || c}</span>`;
export const STATUS: Record<string, string> = { active: 'Available', reserved: 'Reserved', draft: 'Draft', archived: 'Archived', completed: 'Completed', removed: 'Removed' };

export const icons: Record<string, string> = {
  search: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/></svg>',
  chat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v11H9l-5 4V5Z"/></svg>',
  bell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15L6 17ZM10 21h4"/></svg>',
  locker: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M3 12h18"/><path d="M9 7.5v1M15 16.5v-1"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  flag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 21V4h11l-2 4 2 4H6"/></svg>',
  filter: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>',
  gear: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12 20 4l-4 16-4-6-8-2Z"/></svg>',
  tag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12V4h8l10 10-8 8L3 12Z"/><circle cx="7.5" cy="8.5" r="1.2"/></svg>',
  leaf: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19c0-8 5-13 14-14 0 9-5 14-13 14M5 19c3-4 6-6 10-8"/></svg>',
};
export const icon = (n: string) => raw(`<span class="ic">${icons[n] || ''}</span>`);
export const BRAND = raw('<svg class="brand-mark" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17" fill="none" stroke="#0f2e22" stroke-width="2.5" stroke-dasharray="70 12" transform="rotate(-30 20 20)"/><path d="M14 25c0-8 5-11 13-12-1 8-4 13-11 13" fill="#b76e79"/><path d="M14 27c3-5 6-8 10-10" stroke="#f8f4ec" stroke-width="1.6" fill="none"/></svg>');

// ---- toast + live region
export function toast(msg: string, kind: 'ok' | 'error' = 'ok') {
  const t = document.getElementById('toast'); if (!t) return;
  t.className = `toast ${kind}`; t.textContent = msg; t.hidden = false;
  clearTimeout((toast as any).t); (toast as any).t = setTimeout(() => (t.hidden = true), kind === 'error' ? 7000 : 3500);
}

// ---- router
type Out = Raw | { html: Raw; title?: string; after?: () => void };
type Handler = (p: Record<string, string>, q: URLSearchParams) => Promise<Out> | Out;
const routes: { re: RegExp; keys: string[]; h: Handler; auth?: boolean }[] = [];
export function page(path: string, h: Handler, opts: { auth?: boolean } = {}) {
  const keys: string[] = []; const re = new RegExp('^' + path.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  // Fixed paths (e.g. /listing/new) must win over parameter paths (e.g. /listing/:id), whatever order modules register them in.
  const entry = { re, keys, h, auth: opts.auth };
  if (keys.length) routes.push(entry); else routes.splice(routes.findIndex((r) => r.keys.length) < 0 ? routes.length : routes.findIndex((r) => r.keys.length), 0, entry);
}
let cleanup: (() => void) | null = null;
export const onLeave = (fn: () => void) => { cleanup = fn; };
let renderSeq = 0; let firstRender = true;
export function navigate(path: string, opts: { replace?: boolean } = {}) {
  if (opts.replace) history.replaceState({}, '', path); else if (path !== location.pathname + location.search) history.pushState({}, '', path);
  return render();
}
export const refresh = () => render(true);
export async function render(keepScroll = false) {
  const my = ++renderSeq; const main = document.getElementById('main')!;
  cleanup?.(); cleanup = null;
  const path = location.pathname; const q = new URLSearchParams(location.search);
  document.dispatchEvent(new CustomEvent('sl:route'));
  for (const r of routes) {
    const m = r.re.exec(path); if (!m) continue;
    const params: Record<string, string> = {}; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    if (r.auth && !state.user) { await navigate(`/login?next=${encodeURIComponent(path + location.search)}`, { replace: true }); return; }
    if (!keepScroll) main.innerHTML = '<div class="loading" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span> Loading…</div>';
    const y = scrollY;
    try {
      const res = await r.h(params, q); if (my !== renderSeq) return;
      const out = res instanceof Raw ? { html: res } : res;
      main.innerHTML = out.html.s; document.title = `${out.title || 'Second Life'} · Second Life`;
      if (keepScroll) scrollTo(0, y); else { scrollTo(0, 0); const h1 = main.querySelector('h1') as HTMLElement | null; h1?.setAttribute('tabindex', '-1'); if (!firstRender) h1?.focus({ preventScroll: true }); }
      firstRender = false;
      out.after?.();
    } catch (e: any) {
      if (my !== renderSeq) return;
      if (e instanceof ApiError && e.status === 401) { await loadState(); await navigate(`/login?next=${encodeURIComponent(path + location.search)}`, { replace: true }); return; }
      main.innerHTML = errorPage(e).s; document.title = 'Problem · Second Life';
    }
    return;
  }
  main.innerHTML = errorPage(new ApiError(404, 'This page does not exist.')).s;
}
export function errorPage(e: any): Raw {
  const s = e instanceof ApiError ? e.status : 0;
  const title = s === 404 ? 'Not found' : s === 403 ? 'You do not have access' : s === 0 ? 'You are offline' : 'Something went wrong';
  return html`<section class="panel narrow state-error" role="alert"><h1>${title}</h1><p>${e?.message || 'Please try again.'}</p><p><a class="btn" href="/sell" data-link>Back to Sell</a> <button class="btn ghost" data-act="reload" type="button">Try again</button></p></section>`;
}

// ---- event delegation
const acts: Record<string, (el: HTMLElement, e: Event) => unknown> = {};
const forms: Record<string, (f: HTMLFormElement, e: Event) => unknown> = {};
const changes: Record<string, (el: HTMLElement, e: Event) => unknown> = {};
export const on = (n: string, f: (el: HTMLElement, e: Event) => unknown) => { acts[n] = f; };
export const onForm = (n: string, f: (el: HTMLFormElement, e: Event) => unknown) => { forms[n] = f; };
export const onChange = (n: string, f: (el: HTMLElement, e: Event) => unknown) => { changes[n] = f; };
async function guarded(fn: () => unknown) { try { await fn(); } catch (e: any) { toast(e?.message || 'Something went wrong.', 'error'); } }
on('reload', () => render());
on('back', () => history.back());
export function initEvents() {
  document.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const a = t.closest('a[href]') as HTMLAnchorElement | null;
    if (a && a.origin === location.origin && !a.target && !a.hasAttribute('download') && !(e as MouseEvent).metaKey && !(e as MouseEvent).ctrlKey && (e as MouseEvent).button === 0 && !a.getAttribute('href')!.startsWith('/api/') && !a.getAttribute('href')!.startsWith('/img/') && !a.getAttribute('href')!.startsWith('/uploads/')) {
      e.preventDefault(); a.closest('details')?.removeAttribute('open'); navigate(a.pathname + a.search); return;
    }
    const el = t.closest('[data-act]') as HTMLElement | null;
    if (el && acts[el.dataset.act!]) { if (el.tagName === 'A') e.preventDefault(); guarded(() => acts[el.dataset.act!](el, e)); }
  });
  document.addEventListener('submit', (e) => {
    const f = e.target as HTMLFormElement; const h = f.dataset.form && forms[f.dataset.form];
    if (h) { e.preventDefault(); guarded(() => h(f, e)); }
  });
  document.addEventListener('change', (e) => { const el = (e.target as HTMLElement).closest('[data-change]') as HTMLElement | null; if (el && changes[el.dataset.change!]) guarded(() => changes[el.dataset.change!](el, e)); });
  window.addEventListener('popstate', () => render());
}

// ---- form helpers: errors point at the affected field and keep other input untouched
export function clearErrors(f: HTMLElement) { f.querySelectorAll('.field-error').forEach((n) => n.remove()); f.querySelectorAll('[aria-invalid]').forEach((n) => { n.removeAttribute('aria-invalid'); n.removeAttribute('aria-describedby'); }); f.querySelector('.form-error')?.remove(); }
export function showError(f: HTMLElement, e: any) {
  clearErrors(f);
  const field = e?.field && (f.querySelector(`[name="${e.field}"]`) as HTMLElement | null);
  if (field) {
    const id = `err-${e.field}`; const msg = document.createElement('p'); msg.className = 'field-error'; msg.id = id; msg.setAttribute('role', 'alert'); msg.textContent = e.message;
    (field.closest('.field') || field.parentElement)!.appendChild(msg); field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', id); (field as HTMLInputElement).focus();
  } else {
    const msg = document.createElement('p'); msg.className = 'form-error'; msg.setAttribute('role', 'alert'); msg.textContent = e?.message || 'Something went wrong.'; f.prepend(msg);
  }
}
export const formData = (f: HTMLFormElement) => Object.fromEntries(new FormData(f).entries()) as Record<string, string>;
export const opts = (items: [string, string][], sel?: string | null, blank?: string) => html`${blank !== undefined ? html`<option value="">${blank}</option>` : ''}${items.map(([v, l]) => html`<option value="${v}" ${v === sel ? raw('selected') : ''}>${l}</option>`)}`;
export const cityOpts = (sel?: string | null, blank = 'Choose emirate / city') => opts(state.config.cities.map((c: string) => [c, c] as [string, string]), sel, blank);
export const debounce = <F extends (...a: any[]) => void>(fn: F, ms = 250) => { let t: any; return (...a: Parameters<F>) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
