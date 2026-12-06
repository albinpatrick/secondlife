import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { all, get, run, now, json, audit, notify, tx } from '../db.ts';
import { GET, POST, PUT, DELETE, HttpError, bad, forbidden, notFound, conflict, requireUser, intParam, hashPassword, checkPassword, createSession, rateLimit, sha, str, UAE_CITIES } from '../http.ts';
import { publicUser, privateUser, listingJson } from '../lib.ts';
import { config, publicConfig, geminiEnabled } from '../config.ts';

const COOKIE = 'sl_session';
const cookie = (token: string, maxAge: number) => `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}`;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function sharpLib(): any {
  const req = createRequire(import.meta.url);
  for (const p of ['sharp', '/opt/npm-tools/node_modules/sharp']) { try { return req(p); } catch { /* optional */ } }
  return null;
}

GET('/api/config', () => ({
  ...publicConfig(), cities: UAE_CITIES,
  categories: all('SELECT id, slug, name, kind FROM categories WHERE active = 1 ORDER BY sort, name'),
  item_types: all('SELECT id, slug, name, guidance, specialist FROM item_types WHERE active = 1 ORDER BY name'),
  meeting_points: all('SELECT id, name, city, note FROM meeting_points WHERE active = 1 ORDER BY city, name'),
}));

POST('/api/auth/register', (c) => {
  rateLimit(`reg:${c.ip}`, 10, 60_000);
  const b = c.body || {};
  const email = str(b.email, 'email', 120, { required: true });
  if (!EMAIL.test(email)) throw bad('Enter a valid email address.', 'email');
  const password = String(b.password || '');
  if (password.length < 8) throw bad('Use at least 8 characters.', 'password');
  const display_name = str(b.display_name, 'display_name', 40, { required: true, min: 2 });
  const city = b.city ? String(b.city) : null;
  if (city && !UAE_CITIES.includes(city)) throw bad('Choose a city from the list.', 'city');
  if (get('SELECT 1 FROM users WHERE email = ?', email)) throw conflict('An account with this email already exists. Try signing in.');
  const r = run('INSERT INTO users(email, pw_hash, display_name, city, school, club, created_at) VALUES (?,?,?,?,?,?,?)', email, hashPassword(password), display_name, city, str(b.school, 'school', 80) || null, str(b.club, 'club', 80) || null, now());
  const token = createSession(r.id);
  c.setCookie(cookie(token, 14 * 86400));
  return { user: privateUser(get<any>('SELECT * FROM users WHERE id = ?', r.id)) };
});

POST('/api/auth/login', (c) => {
  rateLimit(`login:${c.ip}`, 15, 60_000);
  const b = c.body || {};
  const u = get<any>('SELECT * FROM users WHERE email = ?', String(b.email || '').trim());
  if (!u || !checkPassword(String(b.password || ''), u.pw_hash)) throw new HttpError(401, 'Email or password is not correct.', 'password');
  if (u.status !== 'active') throw forbidden('This account is suspended.');
  c.setCookie(cookie(createSession(u.id), 14 * 86400));
  return { user: privateUser(u) };
});
POST('/api/auth/logout', (c) => {
  const m = /sl_session=([^;]+)/.exec(String(c.headers.cookie || ''));
  if (m) run('DELETE FROM sessions WHERE token_hash = ?', sha(decodeURIComponent(m[1])));
  c.setCookie(cookie('', 0));
  return { ok: true };
});
GET('/api/me', (c) => ({ user: c.user ? privateUser(c.user) : null }));

PUT('/api/me', (c) => {
  const u = requireUser(c);
  const b = c.body || {};
  const city = b.city ? String(b.city) : null;
  if (city && !UAE_CITIES.includes(city)) throw bad('Choose a city from the list.', 'city');
  const slugs = new Set(all<any>('SELECT slug FROM categories').map((x) => x.slug));
  const interests = Array.isArray(b.interests) ? b.interests.filter((s: string) => slugs.has(s)).slice(0, 8) : json<string[]>(u.interests, []);
  const area = b.delivery_area ? String(b.delivery_area) : null;
  if (area && !UAE_CITIES.includes(area)) throw bad('Choose an emirate from the list.', 'delivery_area');
  run('UPDATE users SET display_name=?, city=?, bio=?, phone=?, delivery_address=?, delivery_area=?, school=?, club=?, interests=? WHERE id=?',
    str(b.display_name ?? u.display_name, 'display_name', 40, { required: true, min: 2 }), city, str(b.bio, 'bio', 300), str(b.phone, 'phone', 30) || null,
    str(b.delivery_address, 'delivery_address', 200) || null, area, str(b.school, 'school', 80) || null, str(b.club, 'club', 80) || null, JSON.stringify(interests), u.id);
  return { user: privateUser(get<any>('SELECT * FROM users WHERE id = ?', u.id)) };
});

// Email verification: proves control of an address. Demo mode returns the token directly because no mail server is configured.
POST('/api/me/verify-email', (c) => {
  const u = requireUser(c);
  rateLimit(`verify:${u.id}`, 5, 60_000);
  const token = randomBytes(16).toString('hex');
  run('INSERT INTO email_tokens(token_hash, user_id, expires_at) VALUES (?,?,?)', sha(token), u.id, new Date(Date.now() + 3600e3).toISOString());
  if (!config.demoMode) throw new HttpError(501, 'Email delivery is not configured on this server.');
  return { demo_token: token, note: 'Demo mode: no email is sent, so the token is shown here.' };
});
POST('/api/me/verify-email/confirm', (c) => {
  const u = requireUser(c);
  const t = get<any>('SELECT * FROM email_tokens WHERE token_hash = ? AND user_id = ?', sha(String(c.body?.token || '')), u.id);
  if (!t || t.expires_at < now()) throw bad('That verification code is invalid or expired.', 'token');
  const domains = json<string[]>(get<any>("SELECT value FROM settings WHERE key = 'allowed_domains'")?.value, []);
  const domain = u.email.split('@')[1].toLowerCase();
  const uni = domains.includes(domain) ? 1 : 0;
  run('UPDATE users SET email_verified = 1, uni_confirmed = ? WHERE id = ?', uni, u.id);
  run('DELETE FROM email_tokens WHERE user_id = ?', u.id);
  audit(u.id, 'email.verified', 'user', u.id, uni ? 'institutional domain' : '');
  return { email_verified: true, uni_confirmed: !!uni };
});

POST('/api/me/apply', (c) => {
  const u = requireUser(c);
  const b = c.body || {};
  const role = b.role;
  if (role !== 'technician' && role !== 'organisation') throw bad('Choose a role to apply for.', 'role');
  if (get("SELECT 1 FROM role_applications WHERE user_id = ? AND role = ? AND status = 'pending'", u.id, role)) throw conflict('You already have a pending application for this role.');
  if (role === 'technician' && u.is_technician) throw conflict('You are already an approved technician.');
  const note = str(b.note, 'note', 500, { required: true, min: 10 });
  return tx(() => {
    let orgName: string | null = null;
    if (role === 'organisation') {
      orgName = str(b.org_name, 'org_name', 80, { required: true, min: 3 });
      const o = run('INSERT INTO organisations(name, kind, description, city, approved, created_at) VALUES (?,?,?,?,0,?)', orgName, str(b.kind, 'kind', 20) || 'club', note, u.city, now());
      run("INSERT INTO org_members(org_id, user_id, role) VALUES (?,?, 'owner')", o.id, u.id);
    }
    const r = run('INSERT INTO role_applications(user_id, role, org_name, note, created_at) VALUES (?,?,?,?,?)', u.id, role, orgName, note, now());
    audit(u.id, 'role.applied', 'role_application', r.id, role);
    for (const a of all<any>('SELECT id FROM users WHERE is_admin = 1')) notify(a.id, `New ${role} application from ${u.display_name}.`, '/admin');
    return { id: r.id, status: 'pending' };
  });
});
GET('/api/me/applications', (c) => all('SELECT id, role, org_name, status, created_at FROM role_applications WHERE user_id = ? ORDER BY id DESC', requireUser(c).id));

GET('/api/users/:id', (c) => {
  const id = intParam(c, 'id');
  const p = publicUser(id);
  if (!p || get<any>('SELECT status FROM users WHERE id = ?', id).status !== 'active') throw notFound('Profile not found.');
  const reviews = all('SELECT r.id, r.rating, r.comment, r.created_at, u.display_name AS reviewer FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.reviewee_id = ? AND r.status = \'visible\' ORDER BY r.id DESC LIMIT 20', id);
  const listings = all<any>("SELECT * FROM listings WHERE owner_id = ? AND status IN ('active','reserved') ORDER BY id DESC LIMIT 24", id).map((l) => listingJson(l, c.user));
  return { profile: p, reviews, listings };
});

POST('/api/users/:id/block', (c) => {
  const u = requireUser(c); const id = intParam(c, 'id');
  if (id === u.id) throw bad('You cannot block yourself.');
  if (!get('SELECT 1 FROM users WHERE id = ?', id)) throw notFound();
  run('INSERT OR IGNORE INTO blocks(blocker_id, blocked_id, created_at) VALUES (?,?,?)', u.id, id, now());
  audit(u.id, 'user.blocked', 'user', id);
  return { ok: true };
});
DELETE('/api/users/:id/block', (c) => { run('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?', requireUser(c).id, intParam(c, 'id')); return { ok: true }; });
GET('/api/me/blocks', (c) => all('SELECT u.id, u.display_name FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ?', requireUser(c).id));

// ---- notifications
GET('/api/notifications', (c) => {
  const u = requireUser(c);
  return { items: all('SELECT id, text, link, read, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 40', u.id), unread: get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', u.id).n };
});
POST('/api/notifications/read', (c) => { run('UPDATE notifications SET read = 1 WHERE user_id = ?', requireUser(c).id); return { ok: true }; });

// ---- uploads: image only, 2 MB, metadata stripped by re-encoding when sharp is available
const MIME: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
function sniff(b: Buffer): string | null {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return null;
}
POST('/api/uploads', async (c) => {
  const u = requireUser(c);
  rateLimit(`upload:${u.id}`, 12, 60_000);
  const declared = String(c.headers['content-type'] || '').split(';')[0];
  if (!MIME[declared]) throw bad('Upload a JPEG, PNG or WebP image.', 'photo');
  if (!c.raw.length) throw bad('The file was empty.', 'photo');
  if (c.raw.length > 2 * 1024 * 1024) throw new HttpError(413, 'Photos must be 2 MB or smaller.', 'photo');
  const real = sniff(c.raw);
  if (!real || real !== declared) throw bad('That file is not a valid image of the declared type.', 'photo');
  let data = c.raw; let stripped = 0;
  const sharp = sharpLib();
  if (sharp) {
    try { data = await sharp(c.raw).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).toBuffer(); stripped = 1; }
    catch { throw bad('That image could not be processed.', 'photo'); }
  }
  const id = randomUUID();
  mkdirSync(config.uploadDir, { recursive: true });
  writeFileSync(join(config.uploadDir, `${id}.${MIME[real]}`), data);
  run('INSERT INTO uploads(id, owner_id, mime, bytes, stripped, created_at) VALUES (?,?,?,?,?,?)', id, u.id, real, data.length, stripped, now());
  return { id, src: `/uploads/${id}`, metadata_stripped: !!stripped };
});
export const uploadPath = (id: string) => {
  const u = get<any>('SELECT mime FROM uploads WHERE id = ?', id);
  return u ? { file: join(config.uploadDir, `${id}.${MIME[u.mime]}`), mime: u.mime as string } : null;
};

// ---- organisations (light self-management)
GET('/api/orgs/:id', (c) => {
  const id = intParam(c, 'id');
  const o = get<any>('SELECT * FROM organisations WHERE id = ?', id);
  const member = c.user && get('SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ?', id, c.user.id);
  if (!o || (!o.approved && !member)) throw notFound('Organisation not found.');
  return {
    org: { id: o.id, name: o.name, kind: o.kind, description: o.description, city: o.city, approved: !!o.approved, is_member: !!member },
    listings: all<any>("SELECT * FROM listings WHERE org_id = ? AND status IN ('active','reserved') ORDER BY id DESC", id).map((l) => listingJson(l, c.user)),
    wanted: all("SELECT id, title, city, status FROM wanted_posts WHERE org_id = ? AND status = 'open' ORDER BY id DESC", id),
  };
});
PUT('/api/orgs/:id', (c) => {
  const u = requireUser(c); const id = intParam(c, 'id');
  const o = get<any>('SELECT * FROM organisations WHERE id = ?', id);
  if (!o || !get('SELECT 1 FROM org_members WHERE org_id = ? AND user_id = ?', id, u.id)) throw forbidden('Only members of this organisation can edit it.');
  if (!o.approved) throw forbidden('This organisation is awaiting admin approval.');
  run('UPDATE organisations SET description = ? WHERE id = ?', str(c.body?.description, 'description', 600, { required: true, min: 5 }), id);
  audit(u.id, 'org.edited', 'organisation', id);
  return { ok: true };
});
