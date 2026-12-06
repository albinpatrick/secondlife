import { all, get, run, tx, now, json, audit, notify } from '../db.ts';
import { GET, POST, PUT, bad, conflict, forbidden, notFound, requireUser, requireAdmin, intParam, rateLimit, str, UAE_CITIES, type Ctx } from '../http.ts';
import { aed, listingJson, publicUser, releaseOrder, sweep, sysMessage } from '../lib.ts';
import { cancelOrder, orderJson, tryComplete, moveHandover } from '../orderlib.ts';
import { settle } from './orders.ts';

// ---- reports (user-facing). Reason and linked reference are kept; admins only see the necessary context.
POST('/api/reports', (c) => {
  const u = requireUser(c);
  rateLimit(`report:${u.id}`, 10, 60_000);
  const t = String(c.body?.ref_type || ''); const id = Number(c.body?.ref_id);
  if (!['listing', 'user', 'review', 'conversation', 'wanted'].includes(t) || !Number.isInteger(id)) throw bad('Choose what you are reporting.');
  const reason = str(c.body?.reason, 'reason', 500, { required: true, min: 5 });
  let listingId: number | null = null;
  if (t === 'listing') { if (!get('SELECT 1 FROM listings WHERE id = ?', id)) throw notFound(); listingId = id; }
  if (t === 'wanted' && !get('SELECT 1 FROM wanted_posts WHERE id = ?', id)) throw notFound();
  if (t === 'user') { if (id === u.id) throw bad('You cannot report yourself.'); if (!get('SELECT 1 FROM users WHERE id = ?', id)) throw notFound(); }
  if (t === 'review') { const r = get<any>('SELECT o.listing_id FROM reviews r JOIN orders o ON o.id = r.order_id WHERE r.id = ?', id); if (!r) throw notFound(); listingId = r.listing_id; }
  if (t === 'conversation') { const cv = get<any>('SELECT * FROM conversations WHERE id = ?', id); if (!cv || (cv.initiator_id !== u.id && cv.owner_id !== u.id)) throw notFound('Conversation not found.'); listingId = cv.listing_id; }
  const r = run('INSERT INTO reports(reporter_id, ref_type, ref_id, listing_id, reason, created_at) VALUES (?,?,?,?,?,?)', u.id, t, id, listingId, reason, now());
  audit(u.id, 'report.created', 'report', r.id, `${t}:${id}`);
  for (const a of all<any>('SELECT id FROM users WHERE is_admin = 1')) notify(a.id, `New report (${t}).`, '/admin');
  return { id: r.id };
});

const reportContext = (r: any) => {
  if (r.ref_type === 'listing') { const l = get<any>('SELECT * FROM listings WHERE id = ?', r.ref_id); return l && listingJson(l, null, { detail: true }); }
  if (r.ref_type === 'user') return publicUser(r.ref_id);
  if (r.ref_type === 'wanted') return get('SELECT id, title, description, status FROM wanted_posts WHERE id = ?', r.ref_id);
  if (r.ref_type === 'review') return get('SELECT r.id, r.rating, r.comment, r.status, u.display_name AS reviewer FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.id = ?', r.ref_id);
  // Conversation: only the thread the reporter flagged, nothing else about the participants.
  return { messages: all('SELECT m.id, u.display_name AS sender, m.kind, m.body, m.created_at FROM messages m LEFT JOIN users u ON u.id = m.sender_id WHERE m.conversation_id = ? ORDER BY m.id DESC LIMIT 30', r.ref_id).reverse() };
};
GET('/api/admin/overview', (c) => {
  requireAdmin(c); sweep();
  const reports = all<any>("SELECT r.*, u.display_name AS reporter FROM reports r JOIN users u ON u.id = r.reporter_id WHERE r.status = 'open' ORDER BY r.id").map((r) => ({ ...r, context: reportContext(r) }));
  const applications = all('SELECT a.id, a.role, a.org_name, a.note, a.status, a.created_at, u.id AS user_id, u.display_name, u.email_verified FROM role_applications a JOIN users u ON u.id = a.user_id WHERE a.status IN (\'pending\') ORDER BY a.id');
  const approved = all('SELECT a.id, a.role, a.org_name, a.status, u.display_name FROM role_applications a JOIN users u ON u.id = a.user_id WHERE a.status = \'approved\' ORDER BY a.id DESC LIMIT 30');
  const orders = all<any>(`SELECT * FROM orders WHERE status = 'disputed' OR refund_status = 'test_refund_due'
    OR (status = 'reserved' AND id IN (SELECT order_id FROM payment_attempts WHERE status = 'processing' AND created_at < ?)) ORDER BY id`, new Date(Date.now() - 10 * 60_000).toISOString()).map((o) => orderJson(o, 'admin'));
  const lockers = all<any>("SELECT r.id, r.order_id, r.status, r.deposited_at, r.expires_at, s.label, st.name AS station FROM locker_reservations r JOIN locker_slots s ON s.id = r.slot_id JOIN locker_stations st ON st.id = s.station_id WHERE r.status = 'exception'");
  return { reports, applications, approved, orders, lockers,
    counts: { users: get<any>('SELECT COUNT(*) AS n FROM users').n, listings: get<any>("SELECT COUNT(*) AS n FROM listings WHERE status IN ('active','reserved')").n, orders: get<any>('SELECT COUNT(*) AS n FROM orders').n } };
});
GET('/api/admin/data', (c) => {
  requireAdmin(c);
  return {
    categories: all('SELECT * FROM categories ORDER BY sort, name'), item_types: all('SELECT * FROM item_types ORDER BY grp, name'),
    sites: all<any>('SELECT * FROM recycler_sites ORDER BY city, name').map((s) => ({ ...s, hours: json(s.hours, {}), accepts: all<any>('SELECT t.slug FROM site_accepts a JOIN item_types t ON t.id = a.item_type_id WHERE a.site_id = ?', s.id).map((x) => x.slug) })),
    orgs: all('SELECT o.*, (SELECT display_name FROM users u JOIN org_members m ON m.user_id = u.id WHERE m.org_id = o.id LIMIT 1) AS contact FROM organisations o ORDER BY approved, name'),
    allowed_domains: json<string[]>(get<any>("SELECT value FROM settings WHERE key = 'allowed_domains'")?.value, []),
    users: all('SELECT id, display_name, email, is_admin, is_technician, status, uni_confirmed FROM users ORDER BY id'),
    audit: all('SELECT a.id, a.action, a.entity, a.entity_id, a.detail, a.created_at, u.display_name AS actor FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id ORDER BY a.id DESC LIMIT 60'),
  };
});

POST('/api/admin/reports/:id/resolve', (c) => {
  const a = requireAdmin(c);
  return tx(() => {
    const r = get<any>('SELECT * FROM reports WHERE id = ?', intParam(c, 'id'));
    if (!r) throw notFound(); if (r.status !== 'open') throw conflict('This report is already closed.');
    const action = String(c.body?.action || ''); const note = str(c.body?.note, 'note', 300);
    if (!['dismiss', 'remove_content', 'suspend_user', 'resolve'].includes(action)) throw bad('Choose an action.', 'action');
    if (action === 'remove_content') {
      if (r.ref_type === 'listing') { const l = get<any>('SELECT * FROM listings WHERE id = ?', r.ref_id); const live = get<any>("SELECT * FROM orders WHERE listing_id = ? AND status IN ('reserved','disputed')", r.ref_id); if (live) releaseOrder(live, 'cancelled', a.id, 'Listing removed by moderator'); run("UPDATE listings SET status = 'removed', updated_at = ? WHERE id = ?", now(), r.ref_id); if (l) notify(l.owner_id, `Your listing "${l.title}" was removed by a moderator.`, '/my/listings'); }
      else if (r.ref_type === 'wanted') run("UPDATE wanted_posts SET status = 'removed' WHERE id = ?", r.ref_id);
      else if (r.ref_type === 'review') run("UPDATE reviews SET status = 'removed' WHERE id = ?", r.ref_id);
      else throw bad('This kind of report has no removable content. Use Resolve or Suspend user.');
    }
    if (action === 'suspend_user') {
      const uid = r.ref_type === 'user' ? r.ref_id : r.ref_type === 'listing' ? get<any>('SELECT owner_id AS x FROM listings WHERE id = ?', r.ref_id)?.x : null;
      if (!uid) throw bad('This report does not point to a user.'); if (uid === a.id) throw bad('You cannot suspend yourself.');
      run("UPDATE users SET status = 'suspended' WHERE id = ?", uid); run('DELETE FROM sessions WHERE user_id = ?', uid); audit(a.id, 'user.suspended', 'user', uid, note);
    }
    run("UPDATE reports SET status = ?, resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?", action === 'dismiss' ? 'dismissed' : 'resolved', `${action}${note ? ': ' + note : ''}`, a.id, now(), r.id);
    audit(a.id, `report.${action}`, 'report', r.id, `${r.ref_type}:${r.ref_id} ${note}`);
    notify(r.reporter_id, 'Thanks for your report. A moderator has reviewed it.', '');
    return { ok: true };
  });
});

POST('/api/admin/applications/:id/decide', (c) => {
  const a = requireAdmin(c);
  return tx(() => {
    const ap = get<any>('SELECT * FROM role_applications WHERE id = ?', intParam(c, 'id'));
    if (!ap) throw notFound(); const action = String(c.body?.action || '');
    if (action === 'revoke') {
      if (ap.status !== 'approved') throw conflict('Only approved roles can be revoked.');
      if (ap.role === 'technician') run('UPDATE users SET is_technician = 0 WHERE id = ?', ap.user_id);
      else run('UPDATE organisations SET approved = 0 WHERE name = ? AND id IN (SELECT org_id FROM org_members WHERE user_id = ?)', ap.org_name, ap.user_id);
      run("UPDATE role_applications SET status = 'revoked', decided_by = ?, decided_at = ? WHERE id = ?", a.id, now(), ap.id);
      // pending assessments for a revoked technician can no longer proceed
      if (ap.role === 'technician') run("UPDATE assessments SET status = 'withdrawn', updated_at = ? WHERE technician_id = ? AND status IN ('requested','accepted')", now(), ap.user_id);
    } else {
      if (ap.status !== 'pending') throw conflict('This application was already decided.');
      if (!['approve', 'reject'].includes(action)) throw bad('Choose approve, reject or revoke.', 'action');
      const ok = action === 'approve';
      if (ok && ap.role === 'technician') run('UPDATE users SET is_technician = 1 WHERE id = ?', ap.user_id);
      if (ok && ap.role === 'organisation') run('UPDATE organisations SET approved = 1, approved_by = ? WHERE name = ? AND id IN (SELECT org_id FROM org_members WHERE user_id = ?)', a.id, ap.org_name, ap.user_id);
      run('UPDATE role_applications SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?', ok ? 'approved' : 'rejected', a.id, now(), ap.id);
    }
    audit(a.id, `role.${action}`, 'role_application', ap.id, `${ap.role} for user ${ap.user_id}`);
    notify(ap.user_id, `Your ${ap.role} application was ${action === 'approve' ? 'approved' : action === 'revoke' ? 'revoked' : 'not approved'}.`, '/account');
    return { ok: true };
  });
});

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
POST('/api/admin/categories', (c) => {
  const a = requireAdmin(c); const name = str(c.body?.name, 'name', 40, { required: true, min: 2 }); const slug = slugify(str(c.body?.slug || name, 'slug', 40, { required: true }));
  if (get('SELECT 1 FROM categories WHERE slug = ?', slug)) throw conflict('A category with this name already exists.');
  const id = run('INSERT INTO categories(slug, name, kind, sort) VALUES (?,?,?,?)', slug, name, c.body?.kind === 'part' ? 'part' : 'device', Number(c.body?.sort) || 50).id;
  audit(a.id, 'category.created', 'category', id, name); return { id, slug };
});
PUT('/api/admin/categories/:id', (c) => {
  const a = requireAdmin(c); const id = intParam(c, 'id'); const cur = get<any>('SELECT * FROM categories WHERE id = ?', id); if (!cur) throw notFound();
  run('UPDATE categories SET name = ?, kind = ?, active = ?, sort = ? WHERE id = ?', str(c.body?.name ?? cur.name, 'name', 40, { required: true, min: 2 }), c.body?.kind === 'part' ? 'part' : c.body?.kind === 'device' ? 'device' : cur.kind, c.body?.active === false ? 0 : 1, Number(c.body?.sort ?? cur.sort), id);
  audit(a.id, 'category.updated', 'category', id, JSON.stringify(c.body).slice(0, 200)); return { ok: true };
});
POST('/api/admin/item-types', (c) => {
  const a = requireAdmin(c); const name = str(c.body?.name, 'name', 60, { required: true, min: 2 }); const slug = slugify(name);
  if (get('SELECT 1 FROM item_types WHERE slug = ?', slug)) throw conflict('That item type already exists.');
  const id = run('INSERT INTO item_types(slug, name, grp, guidance, specialist) VALUES (?,?,?,?,?)', slug, name, str(c.body?.grp, 'grp', 30) || 'Other', str(c.body?.guidance, 'guidance', 400), c.body?.specialist ? 1 : 0).id;
  audit(a.id, 'item_type.created', 'item_type', id, name); return { id, slug };
});
PUT('/api/admin/item-types/:id', (c) => {
  const a = requireAdmin(c); const id = intParam(c, 'id'); const cur = get<any>('SELECT * FROM item_types WHERE id = ?', id); if (!cur) throw notFound();
  run('UPDATE item_types SET name = ?, grp = ?, guidance = ?, specialist = ?, active = ? WHERE id = ?', str(c.body?.name ?? cur.name, 'name', 60, { required: true }), str(c.body?.grp ?? cur.grp, 'grp', 30), str(c.body?.guidance ?? cur.guidance, 'guidance', 400), c.body?.specialist ? 1 : 0, c.body?.active === false ? 0 : 1, id);
  audit(a.id, 'item_type.updated', 'item_type', id, 'item information edited'); return { ok: true };
});

function parseSite(b: any) {
  const city = String(b?.city || ''); if (!UAE_CITIES.includes(city)) throw bad('Choose a city.', 'city');
  const lat = Number(b?.lat), lng = Number(b?.lng);
  if (!(lat >= 22 && lat <= 26.5 && lng >= 51 && lng <= 57)) throw bad('Latitude/longitude must be inside the UAE (lat 22-26.5, lng 51-57).', 'lat');
  const hours = typeof b?.hours === 'object' && b.hours ? b.hours : {};
  for (const [k, v] of Object.entries(hours)) if (typeof v !== 'string' || !/^(closed|\d{1,2}:\d{2}-\d{1,2}:\d{2}(, ?\d{1,2}:\d{2}-\d{1,2}:\d{2})?)$/i.test(v)) throw bad(`Hours for "${k}" must look like 09:00-17:00 or Closed.`, 'hours');
  const real = !b?.is_example; const source = str(b?.source, 'source', 200); const verified = b?.verified_at ? String(b.verified_at).slice(0, 10) : null;
  if (real && (!source || !verified)) throw bad('A real (non-example) location needs a source and a verification date.', 'source');
  return { name: str(b?.name, 'name', 80, { required: true, min: 3 }), provider: str(b?.provider, 'provider', 80, { required: true, min: 2 }), city, address: str(b?.address, 'address', 200, { required: true, min: 5 }), lat, lng, hours: JSON.stringify(hours),
    contact: str(b?.contact, 'contact', 120), restrictions: str(b?.restrictions, 'restrictions', 400), prep_notes: str(b?.prep_notes, 'prep_notes', 400), source, verified, is_example: real ? 0 : 1, active: b?.active === false ? 0 : 1 };
}
function setAccepts(siteId: number, slugs: unknown) {
  run('DELETE FROM site_accepts WHERE site_id = ?', siteId);
  for (const s of Array.isArray(slugs) ? slugs : []) { const t = get<any>('SELECT id FROM item_types WHERE slug = ?', String(s)); if (t) run('INSERT OR IGNORE INTO site_accepts(site_id, item_type_id) VALUES (?,?)', siteId, t.id); }
}
POST('/api/admin/sites', (c) => {
  const a = requireAdmin(c); const p = parseSite(c.body);
  return tx(() => {
    const id = run('INSERT INTO recycler_sites(name, provider, city, address, lat, lng, hours, contact, restrictions, prep_notes, source, verified_at, is_example, active, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', p.name, p.provider, p.city, p.address, p.lat, p.lng, p.hours, p.contact, p.restrictions, p.prep_notes, p.source, p.verified, p.is_example, p.active, now()).id;
    setAccepts(id, c.body?.accepts); audit(a.id, 'site.created', 'site', id, p.name); return { id };
  });
});
PUT('/api/admin/sites/:id', (c) => {
  const a = requireAdmin(c); const id = intParam(c, 'id'); const cur = get<any>('SELECT * FROM recycler_sites WHERE id = ?', id); if (!cur) throw notFound(); const p = parseSite({ ...cur, hours: json(cur.hours, {}), ...c.body, is_example: c.body?.is_example ?? !!cur.is_example, verified_at: c.body?.verified_at ?? cur.verified_at });
  return tx(() => {
    run('UPDATE recycler_sites SET name=?, provider=?, city=?, address=?, lat=?, lng=?, hours=?, contact=?, restrictions=?, prep_notes=?, source=?, verified_at=?, is_example=?, active=?, updated_at=? WHERE id=?', p.name, p.provider, p.city, p.address, p.lat, p.lng, p.hours, p.contact, p.restrictions, p.prep_notes, p.source, p.verified, p.is_example, p.active, now(), id);
    if (c.body?.accepts) setAccepts(id, c.body.accepts);
    const changed = ['hours', 'accepts', 'restrictions', 'contact'].filter((k) => c.body?.[k] !== undefined).join(', ');
    audit(a.id, 'site.updated', 'site', id, `${p.name}: ${changed || 'details'}`); return { ok: true };
  });
});
PUT('/api/admin/orgs/:id', (c) => {
  const a = requireAdmin(c); const id = intParam(c, 'id'); const o = get<any>('SELECT * FROM organisations WHERE id = ?', id); if (!o) throw notFound();
  const approved = c.body?.approved ? 1 : 0;
  run('UPDATE organisations SET approved = ?, approved_by = ?, description = ? WHERE id = ?', approved, approved ? a.id : null, str(c.body?.description ?? o.description, 'description', 600), id);
  audit(a.id, approved ? 'org.approved' : 'org.unapproved', 'organisation', id, o.name);
  for (const m of all<any>('SELECT user_id FROM org_members WHERE org_id = ?', id)) notify(m.user_id, `${o.name} was ${approved ? 'approved' : 'set to unapproved'}.`, `/org/${id}`);
  return { ok: true };
});
PUT('/api/admin/settings', (c) => {
  const a = requireAdmin(c);
  const d = (Array.isArray(c.body?.allowed_domains) ? c.body.allowed_domains : String(c.body?.allowed_domains || '').split(',')).map((x: string) => x.trim().toLowerCase()).filter((x: string) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x));
  run("INSERT INTO settings(key, value) VALUES ('allowed_domains', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(d));
  audit(a.id, 'settings.allowed_domains', 'settings', null, d.join(',')); return { allowed_domains: d };
});
POST('/api/admin/users/:id/status', (c) => {
  const a = requireAdmin(c); const id = intParam(c, 'id'); if (id === a.id) throw bad('You cannot change your own status.');
  const s = c.body?.status === 'suspended' ? 'suspended' : 'active'; run('UPDATE users SET status = ? WHERE id = ?', s, id); if (s === 'suspended') run('DELETE FROM sessions WHERE user_id = ?', id);
  audit(a.id, `user.${s}`, 'user', id); return { ok: true };
});

// ---- handover exception handling (orders, lockers)
POST('/api/admin/orders/:id/resolve', (c) => {
  const a = requireAdmin(c); const note = str(c.body?.note, 'note', 300, { required: true, min: 3 });
  return tx(() => {
    const o = get<any>('SELECT * FROM orders WHERE id = ?', intParam(c, 'id')); if (!o) throw notFound();
    const action = String(c.body?.action || '');
    if (action === 'mark_test_paid') {
      if (o.status !== 'reserved') throw conflict('Only reserved orders can be marked paid.');
      const att = get<any>("SELECT id FROM payment_attempts WHERE order_id = ? AND status = 'processing' ORDER BY id DESC", o.id);
      if (att) settle(att.id, 'test_paid', `admin ${a.id}: ${note}`); else run("UPDATE orders SET payment_status = 'test_paid', updated_at = ? WHERE id = ?", now(), o.id);
      tryComplete(o.id);
    } else if (action === 'release') {
      cancelOrder(o, a, `Admin: ${note}`);
      run("UPDATE locker_reservations SET status = 'resolved' WHERE order_id = ? AND status IN ('exception','deposited')", o.id);
    } else if (action === 'refund_test') {
      if (o.refund_status !== 'test_refund_due') throw conflict('No test refund is due on this order.');
      run("UPDATE orders SET refund_status = 'test_refunded', updated_at = ? WHERE id = ?", now(), o.id);
    } else if (action === 'complete') {
      if (!['reserved', 'disputed'].includes(o.status)) throw conflict('This order is already closed.');
      const t = now(); run("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", t, t, o.id); run("UPDATE handovers SET status = 'completed', updated_at = ? WHERE order_id = ?", t, o.id); run("UPDATE listings SET status = 'completed', updated_at = ? WHERE id = ?", t, o.listing_id);
    } else throw bad('Choose mark_test_paid, release, refund_test or complete.', 'action');
    audit(a.id, `admin.order.${action}`, 'order', o.id, note);
    if (o.conversation_id) sysMessage(o.conversation_id, `Support action on this order: ${action.replace(/_/g, ' ')}. ${note}`);
    for (const uid of [o.buyer_id, o.seller_id]) notify(uid, `Support updated order #${o.id}: ${action.replace(/_/g, ' ')}.`, `/order/${o.id}`);
    return orderJson(get<any>('SELECT * FROM orders WHERE id = ?', o.id), 'admin');
  });
});
POST('/api/admin/lockers/:id/resolve', (c) => {
  const a = requireAdmin(c); const note = str(c.body?.note, 'note', 300, { required: true, min: 3 });
  return tx(() => {
    const r = get<any>('SELECT * FROM locker_reservations WHERE id = ?', intParam(c, 'id')); if (!r) throw notFound();
    if (r.status !== 'exception') throw conflict('This reservation is not in the exception queue.');
    const o = get<any>('SELECT * FROM orders WHERE id = ?', r.order_id); const action = String(c.body?.action || '');
    run("UPDATE locker_reservations SET status = 'resolved', code = NULL WHERE id = ?", r.id);   // slot becomes reusable only now
    if (action === 'release') { cancelOrder(o, a, `Locker exception resolved: ${note}`); }
    else if (action === 'complete') { const t = now(); run("UPDATE handovers SET status = 'completed', updated_at = ? WHERE order_id = ?", t, o.id); run("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ? AND status = 'reserved'", t, t, o.id); run("UPDATE listings SET status = 'completed' WHERE id = ?", o.listing_id); }
    else throw bad('Choose release or complete.', 'action');
    audit(a.id, `admin.locker.${action}`, 'locker_reservation', r.id, note); return { ok: true };
  });
});
