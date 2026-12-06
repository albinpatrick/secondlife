import { all, get, run, now, json, audit, tx } from '../db.ts';
import { GET, POST, PUT, DELETE, bad, forbidden, notFound, conflict, requireUser, intParam, str, UAE_CITIES, CONDITIONS, aedToMinor, type Ctx, type User } from '../http.ts';
import { listingJson, parseListing, isBlocked, type ListingInput } from '../lib.ts';
import { openConversation } from './chat.ts';

const own = (c: Ctx, id: number) => {
  const u = requireUser(c);
  const l = get<any>('SELECT * FROM listings WHERE id = ?', id);
  if (!l) throw notFound('Listing not found.');
  if (l.owner_id !== u.id) throw forbidden('Only the owner can change this listing.');
  return { u, l };
};
const rowToInput = (l: any) => ({ ...l, handover_methods: json(l.handover_methods, []), delivery_areas: json(l.delivery_areas, []), price_minor: l.price_minor });
const COLS = ['route','kind','title','description','category_id','manufacturer','model','memory','storage','compatibility','condition','known_issues','accessories','city','area','price_minor','battery_issue','delivery_enabled','delivery_fee_minor','cod_enabled','org_id'] as const;
function save(id: number | null, owner: number, p: ListingInput, status: string): number {
  const t = now();
  const vals: any[] = COLS.map((k) => (p as any)[k]);
  const extra = [JSON.stringify(p.handover_methods), JSON.stringify(p.delivery_areas)];
  if (id === null) {
    return run(`INSERT INTO listings(${COLS.join(',')}, handover_methods, delivery_areas, owner_id, status, created_at, updated_at) VALUES (${[...COLS, 'a', 'b', 'c', 'd', 'e', 'f'].map(() => '?').join(',')})`, ...vals, ...extra, owner, status, t, t).id;
  }
  run(`UPDATE listings SET ${COLS.map((k) => k + '=?').join(',')}, handover_methods=?, delivery_areas=?, updated_at=? WHERE id=?`, ...vals, ...extra, t, id);
  return id;
}

GET('/api/listings', (c) => {
  const q = c.query;
  const where = ["l.status IN ('active','reserved')"]; const p: any[] = [];
  const route = q.get('route'); if (route === 'sell' || route === 'donate') { where.push('l.route = ?'); p.push(route); }
  const text = (q.get('q') || '').trim().slice(0, 80);
  if (text) { where.push('(l.title LIKE ? OR l.description LIKE ? OR l.model LIKE ? OR l.manufacturer LIKE ?)'); p.push(...Array(4).fill(`%${text}%`)); }
  const city = q.get('city'); if (city && UAE_CITIES.includes(city)) { where.push('l.city = ?'); p.push(city); }
  const cats = (q.get('category') || '').split(',').filter(Boolean).slice(0, 10);
  if (cats.length) { where.push(`l.category_id IN (SELECT id FROM categories WHERE slug IN (${cats.map(() => '?').join(',')}))`); p.push(...cats); }
  if (q.get('saved') === '1' && c.user) { where.push('l.id IN (SELECT listing_id FROM saves WHERE user_id = ?)'); p.push(c.user.id); }
  const kind = q.get('kind'); if (kind === 'device' || kind === 'part') { where.push('l.kind = ?'); p.push(kind); }
  const conds = (q.get('condition') || '').split(',').filter((x) => (CONDITIONS as readonly string[]).includes(x));
  if (conds.length) { where.push(`l.condition IN (${conds.map(() => '?').join(',')})`); p.push(...conds); }
  if (route !== 'donate') {
    const min = q.get('min'), max = q.get('max');
    if (min && !isNaN(Number(min))) { where.push('l.price_minor >= ?'); p.push(aedToMinor(min)); }
    if (max && !isNaN(Number(max))) { where.push('l.price_minor <= ?'); p.push(aedToMinor(max)); }
  }
  const savedFirst = q.get('sort') === 'saved_first' && c.user ? `(l.id IN (SELECT listing_id FROM saves WHERE user_id = ${Number(c.user.id)})) DESC, ` : '';
  const order = savedFirst + (({ price_low: 'l.price_minor ASC, l.id DESC', price_high: 'l.price_minor DESC, l.id DESC', oldest: 'l.id ASC', newest: 'l.id DESC' } as Record<string, string>)[q.get('sort') || 'newest'] || 'l.id DESC');
  const limit = Math.min(48, Math.max(1, Number(q.get('limit')) || 24)); const page = Math.max(1, Number(q.get('page')) || 1);
  const total = get<any>(`SELECT COUNT(*) AS n FROM listings l WHERE ${where.join(' AND ')}`, ...p).n;
  const rows = all<any>(`SELECT l.* FROM listings l WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ? OFFSET ?`, ...p, limit, (page - 1) * limit);
  return { total, page, limit, items: rows.map((l) => listingJson(l, c.user)) };
});

GET('/api/listings/:id', (c) => {
  const id = intParam(c, 'id');
  const l = get<any>('SELECT * FROM listings WHERE id = ?', id);
  if (!l) throw notFound('Listing not found.');
  const isOwner = !!c.user && c.user.id === l.owner_id;
  if (!['active', 'reserved'].includes(l.status) && !isOwner && !c.user?.is_admin) {
    if (l.status === 'completed') throw notFound('This item has found a new owner and is no longer listed.');
    throw notFound('Listing not found.');
  }
  return listingJson(l, c.user, { detail: true });
});

POST('/api/listings', (c) => {
  const u = requireUser(c);
  const p = parseListing(c.body, u, false);
  const id = save(null, u.id, p, 'draft');
  audit(u.id, 'listing.draft_created', 'listing', id);
  return { id, status: 'draft' };
});
PUT('/api/listings/:id', (c) => {
  const { u, l } = own(c, intParam(c, 'id'));
  const live = ['active', 'reserved'].includes(l.status);
  const p = parseListing({ ...c.body, route: l.status === 'draft' ? c.body?.route : l.route }, u, live);
  if (l.status === 'reserved' && p.price_minor !== l.price_minor) throw conflict('The price cannot change while the item is reserved. Agreed prices on existing orders never change.');
  save(l.id, u.id, p, l.status);
  return { id: l.id, status: l.status };
});
POST('/api/listings/:id/publish', (c) => {
  const { u, l } = own(c, intParam(c, 'id'));
  if (!['draft', 'archived'].includes(l.status)) throw conflict('This listing is already published or finished.');
  const p = parseListing(rowToInput(l), u, true);
  if (p.battery_issue) throw bad('Damaged or swollen batteries cannot be sold, donated or handed over through Second Life. Please use specialist recycling guidance.', 'battery_issue');
  if (!get('SELECT 1 FROM listing_photos WHERE listing_id = ?', l.id) && !c.body?.allow_no_photo) throw bad('Add at least one photo so buyers can see the item. You can mark it as having no photo if needed.', 'photos');
  run("UPDATE listings SET status = 'active', published_at = ?, updated_at = ? WHERE id = ?", now(), now(), l.id);
  audit(u.id, 'listing.published', 'listing', l.id);
  return { id: l.id, status: 'active' };
});
POST('/api/listings/:id/archive', (c) => {
  const { u, l } = own(c, intParam(c, 'id'));
  if (l.status === 'reserved') throw conflict('This item is reserved. Cancel or complete the handover first.');
  if (['completed', 'removed'].includes(l.status)) throw conflict('This listing is finished.');
  run("UPDATE listings SET status = 'archived', updated_at = ? WHERE id = ?", now(), l.id);
  audit(u.id, 'listing.archived', 'listing', l.id);
  return { id: l.id, status: 'archived' };
});
POST('/api/listings/:id/photos', (c) => {
  const { u, l } = own(c, intParam(c, 'id'));
  const up = get<any>('SELECT id FROM uploads WHERE id = ? AND owner_id = ?', String(c.body?.upload_id || ''), u.id);
  if (!up) throw bad('That upload was not found.', 'photos');
  if (get<any>('SELECT COUNT(*) AS n FROM listing_photos WHERE listing_id = ?', l.id).n >= 6) throw bad('You can add up to 6 photos.', 'photos');
  const r = run('INSERT INTO listing_photos(listing_id, src, alt, kind, position) VALUES (?,?,?,?,?)', l.id, `/uploads/${up.id}`, str(c.body?.alt, 'alt', 120) || l.title, 'owner_photo', 50);
  return { id: r.id, src: `/uploads/${up.id}` };
});
DELETE('/api/listings/:id/photos/:pid', (c) => {
  const { l } = own(c, intParam(c, 'id'));
  run('DELETE FROM listing_photos WHERE id = ? AND listing_id = ?', Number(c.params.pid), l.id);
  return { ok: true };
});

// ---- saved listings
POST('/api/listings/:id/save', (c) => {
  const u = requireUser(c); const id = intParam(c, 'id');
  const l = get<any>('SELECT status FROM listings WHERE id = ?', id);
  if (!l || !['active', 'reserved'].includes(l.status)) throw notFound('Listing not found.');
  run('INSERT OR IGNORE INTO saves(user_id, listing_id, created_at) VALUES (?,?,?)', u.id, id, now());
  return { saved: true };
});
DELETE('/api/listings/:id/save', (c) => { run('DELETE FROM saves WHERE user_id = ? AND listing_id = ?', requireUser(c).id, intParam(c, 'id')); return { saved: false }; });
GET('/api/me/saved', (c) => {
  const u = requireUser(c);
  return all<any>("SELECT l.* FROM saves s JOIN listings l ON l.id = s.listing_id WHERE s.user_id = ? AND l.status IN ('active','reserved') ORDER BY s.created_at DESC", u.id).map((l) => listingJson(l, u));
});
GET('/api/me/listings', (c) => {
  const u = requireUser(c);
  return all<any>("SELECT * FROM listings WHERE owner_id = ? AND status <> 'removed' ORDER BY id DESC", u.id).map((l) => {
    const j = listingJson(l, u, { detail: true });
    j.open_conversations = get<any>('SELECT COUNT(*) AS n FROM conversations WHERE listing_id = ?', l.id).n;
    return j;
  });
});

GET('/api/recommendations', (c) => {
  const u = requireUser(c);
  const picks = json<string[]>(u.interests, []);
  const saved = all<any>('SELECT DISTINCT c.slug, c.name FROM saves s JOIN listings l ON l.id = s.listing_id JOIN categories c ON c.id = l.category_id WHERE s.user_id = ?', u.id);
  const slugs = [...new Set([...picks, ...saved.map((s) => s.slug)])];
  if (!slugs.length) return { reason: null, items: [] };
  const rows = all<any>(`SELECT l.* FROM listings l JOIN categories c ON c.id = l.category_id WHERE l.status = 'active' AND l.owner_id <> ? AND c.slug IN (${slugs.map(() => '?').join(',')}) ORDER BY l.id DESC LIMIT 6`, u.id, ...slugs);
  return { reason: picks.length ? 'Based on the categories you selected' : 'Based on categories you saved', items: rows.map((l) => listingJson(l, u)) };
});

// ---- wanted posts
const wantedJson = (w: any, viewer: User | null) => ({
  id: w.id, title: w.title, description: w.description, acceptable_conditions: json<string[]>(w.acceptable_conditions, []),
  compatibility: w.compatibility, city: w.city, budget_minor: w.budget_minor, status: w.status, created_at: w.created_at,
  owner_id: w.owner_id, is_owner: !!viewer && viewer.id === w.owner_id, is_demo: !!w.is_demo,
  owner: get('SELECT id, display_name FROM users WHERE id = ?', w.owner_id),
  org: w.org_id ? get('SELECT id, name FROM organisations WHERE id = ? AND approved = 1', w.org_id) : null,
});
function parseWanted(b: any, u: User) {
  b = b || {};
  const city = String(b.city || '');
  if (!UAE_CITIES.includes(city)) throw bad('Choose an emirate or city.', 'city');
  let budget: number | null = null;
  if (b.budget !== undefined && b.budget !== '' && b.budget !== null) { budget = aedToMinor(b.budget); if (!Number.isInteger(budget) || budget < 0 || budget > 5_000_000) throw bad('Enter a valid budget in AED, or leave it blank.', 'budget'); }
  const conds = Array.isArray(b.acceptable_conditions) ? b.acceptable_conditions.filter((x: string) => (CONDITIONS as readonly string[]).includes(x)) : [];
  if (!conds.length) throw bad('Choose at least one acceptable condition.', 'acceptable_conditions');
  let org_id: number | null = null;
  if (b.org_id) { if (!get('SELECT 1 FROM org_members m JOIN organisations o ON o.id = m.org_id WHERE m.org_id = ? AND m.user_id = ? AND o.approved = 1', Number(b.org_id), u.id)) throw bad('You can only post as an approved organisation you belong to.', 'org_id'); org_id = Number(b.org_id); }
  const title = str(b.title, 'title', 100, { required: true, min: 3 }); const description = str(b.description, 'description', 1000), compatibility = str(b.compatibility, 'compatibility', 300);
  if (/(\+?\d[\d\s().-]{8,}\d)|([\w.+-]+@[\w-]+\.[\w.-]+)/.test(`${title} ${description} ${compatibility}`)) throw bad('Remove phone numbers and emails. People can reply privately in-app.', 'description');
  return { title, description, compatibility, city, budget, conds, org_id };
}
GET('/api/wanted', (c) => {
  const where = ["w.status IN ('open')"]; const p: any[] = [];
  const text = (c.query.get('q') || '').trim().slice(0, 80); if (text) { where.push('(w.title LIKE ? OR w.description LIKE ? OR w.compatibility LIKE ?)'); p.push(...Array(3).fill(`%${text}%`)); }
  const city = c.query.get('city'); if (city && UAE_CITIES.includes(city)) { where.push('w.city = ?'); p.push(city); }
  return all<any>(`SELECT w.* FROM wanted_posts w WHERE ${where.join(' AND ')} ORDER BY w.id DESC LIMIT 60`, ...p).map((w) => wantedJson(w, c.user));
});
GET('/api/wanted/:id', (c) => {
  const w = get<any>('SELECT * FROM wanted_posts WHERE id = ?', intParam(c, 'id'));
  if (!w || (w.status === 'removed') || (w.status !== 'open' && c.user?.id !== w.owner_id && !c.user?.is_admin)) throw notFound('Wanted post not found.');
  const mine = c.user ? all<any>("SELECT * FROM listings WHERE owner_id = ? AND status = 'active' ORDER BY id DESC", c.user.id).map((l) => ({ id: l.id, title: l.title, route: l.route })) : [];
  return { ...wantedJson(w, c.user), my_listings: mine };
});
POST('/api/wanted', (c) => {
  const u = requireUser(c); const p = parseWanted(c.body, u); const t = now();
  const id = run('INSERT INTO wanted_posts(owner_id, org_id, title, description, acceptable_conditions, compatibility, city, budget_minor, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)', u.id, p.org_id, p.title, p.description, JSON.stringify(p.conds), p.compatibility, p.city, p.budget, t, t).id;
  audit(u.id, 'wanted.created', 'wanted', id);
  return { id };
});
PUT('/api/wanted/:id', (c) => {
  const u = requireUser(c); const w = get<any>('SELECT * FROM wanted_posts WHERE id = ?', intParam(c, 'id'));
  if (!w) throw notFound(); if (w.owner_id !== u.id) throw forbidden('Only the owner can edit this post.');
  const p = parseWanted(c.body, u);
  run('UPDATE wanted_posts SET org_id=?, title=?, description=?, acceptable_conditions=?, compatibility=?, city=?, budget_minor=?, updated_at=? WHERE id=?', p.org_id, p.title, p.description, JSON.stringify(p.conds), p.compatibility, p.city, p.budget, now(), w.id);
  return { id: w.id };
});
POST('/api/wanted/:id/status', (c) => {
  const u = requireUser(c); const w = get<any>('SELECT * FROM wanted_posts WHERE id = ?', intParam(c, 'id'));
  if (!w) throw notFound(); if (w.owner_id !== u.id) throw forbidden('Only the owner can change this post.');
  const s = c.body?.status; if (!['open', 'fulfilled', 'closed'].includes(s)) throw bad('Choose open, fulfilled or closed.', 'status');
  run('UPDATE wanted_posts SET status = ?, updated_at = ? WHERE id = ?', s, now(), w.id);
  audit(u.id, `wanted.${s}`, 'wanted', w.id);
  return { status: s };
});
GET('/api/me/wanted', (c) => all<any>("SELECT * FROM wanted_posts WHERE owner_id = ? AND status <> 'removed' ORDER BY id DESC", requireUser(c).id).map((w) => ({ ...wantedJson(w, c.user), replies: get<any>('SELECT COUNT(*) AS n FROM conversations WHERE wanted_id = ?', w.id).n })));
POST('/api/wanted/:id/reply', (c) => {
  const u = requireUser(c); const w = get<any>('SELECT * FROM wanted_posts WHERE id = ?', intParam(c, 'id'));
  if (!w || w.status !== 'open') throw notFound('This wanted post is no longer open.');
  if (w.owner_id === u.id) throw bad('You cannot reply to your own post.');
  const msg = str(c.body?.message, 'message', 1000, { required: true, min: 2 });
  let lid: number | null = null;
  if (c.body?.listing_id) {
    const l = get<any>("SELECT id FROM listings WHERE id = ? AND owner_id = ? AND status = 'active'", Number(c.body.listing_id), u.id);
    if (!l) throw bad('You can only attach one of your own active listings.', 'listing_id'); lid = l.id;
  }
  return { conversation_id: openConversation({ wantedId: w.id, initiator: u.id, owner: w.owner_id, firstMessage: msg, attachListingId: lid }) };
});
