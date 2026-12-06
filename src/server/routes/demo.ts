// Demo-only controls. Every route refuses to run unless DEMO_MODE is on; nothing here exists in production configuration.
import { all, get, run, now, audit } from '../db.ts';
import { GET, POST, forbidden, notFound, bad, requireUser, intParam, createSession, resetRateLimits } from '../http.ts';
import { config } from '../config.ts';
import { sweep } from '../lib.ts';
import { canSeeOrder } from '../orderlib.ts';

const demoOnly = () => { if (!config.demoMode) throw forbidden('Demo controls are disabled.'); };
GET('/api/demo/accounts', () => { demoOnly(); return all('SELECT id, email, display_name, is_admin, is_technician FROM users WHERE is_demo = 1 ORDER BY id'); });
POST('/api/demo/login', (c) => {
  demoOnly();
  const u = get<any>('SELECT id FROM users WHERE id = ? AND is_demo = 1', Number(c.body?.user_id));
  if (!u) throw notFound('Demo account not found.');
  c.setCookie(`sl_session=${createSession(u.id)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${14 * 86400}`);
  return { ok: true };
});
// Sandbox event controls for the walkthrough: force a reservation or locker window to end now.
POST('/api/demo/orders/:id/expire-reservation', (c) => {
  demoOnly(); const u = requireUser(c); const o = get<any>('SELECT * FROM orders WHERE id = ?', intParam(c, 'id'));
  if (!o || !canSeeOrder(o, u)) throw notFound('Order not found.');
  run('UPDATE orders SET reserved_until = ? WHERE id = ?', new Date(Date.now() - 1000).toISOString(), o.id);
  sweep(); audit(u.id, 'demo.expire_reservation', 'order', o.id);
  return { status: get<any>('SELECT status FROM orders WHERE id = ?', o.id).status };
});
POST('/api/demo/orders/:id/expire-locker', (c) => {
  demoOnly(); const u = requireUser(c); const o = get<any>('SELECT * FROM orders WHERE id = ?', intParam(c, 'id'));
  if (!o || !canSeeOrder(o, u)) throw notFound('Order not found.');
  run("UPDATE locker_reservations SET expires_at = ? WHERE order_id = ? AND status IN ('reserved','deposited')", new Date(Date.now() - 1000).toISOString(), o.id);
  sweep(); audit(u.id, 'demo.expire_locker', 'order', o.id);
  return { ok: true };
});
POST('/api/demo/reset-rate-limits', () => { demoOnly(); resetRateLimits(); return { ok: true }; });
