// Public projections and shared domain helpers. Anything returned to other users goes through here.
import { all, get, run, tx, now, json, audit, notify } from './db.ts';
import { aedToMinor, bad, CONDITIONS, str, UAE_CITIES, type User } from './http.ts';
import { config } from './config.ts';

export const CONDITION_LABEL: Record<string, string> = {
  working: 'Working', repairable: 'Needs repair', for_parts: 'For parts', untested: 'Untested', unknown: 'Unknown',
};

export function publicUser(id: number) {
  const u = get<any>('SELECT * FROM users WHERE id = ?', id);
  if (!u) return null;
  const badges: string[] = [];
  if (u.uni_confirmed) badges.push('University email confirmed');
  if (u.is_technician) badges.push('Approved technician');
  for (const o of all<any>('SELECT o.name FROM org_members m JOIN organisations o ON o.id = m.org_id WHERE m.user_id = ? AND o.approved = 1', id))
    badges.push(`Approved organisation: ${o.name}`);
  const ex = get<any>("SELECT COUNT(*) AS n FROM orders WHERE status = 'completed' AND (buyer_id = ? OR seller_id = ?)", id, id);
  const rv = get<any>("SELECT COUNT(*) AS n, AVG(rating) AS avg FROM reviews WHERE reviewee_id = ? AND status = 'visible'", id);
  return {
    id: u.id, display_name: u.display_name, city: u.city, bio: u.bio, badges,
    self_declared: [u.school && `School: ${u.school}`, u.club && `Club: ${u.club}`].filter(Boolean) as string[],
    completed_exchanges: ex.n, rating_count: rv.n, rating_avg: rv.n ? Math.round(rv.avg * 10) / 10 : null,
    joined: u.created_at,
  };
}
export function privateUser(u: User) {
  return {
    id: u.id, email: u.email, display_name: u.display_name, city: u.city, bio: u.bio, phone: u.phone,
    delivery_address: u.delivery_address, delivery_area: u.delivery_area, school: u.school, club: u.club,
    email_verified: !!u.email_verified, uni_confirmed: !!u.uni_confirmed, is_admin: !!u.is_admin, is_technician: !!u.is_technician,
    interests: json<string[]>(u.interests, []),
    orgs: all('SELECT o.id, o.name, o.approved, m.role FROM org_members m JOIN organisations o ON o.id = m.org_id WHERE m.user_id = ?', u.id),
    unread_notifications: get<any>('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0', u.id).n,
  };
}

const PUBLIC_STATUSES = "('active','reserved')";
export function listingJson(l: any, viewer: User | null, opts: { detail?: boolean } = {}) {
  const photos = all<any>('SELECT id, src, alt, kind FROM listing_photos WHERE listing_id = ? ORDER BY position, id', l.id);
  const cat = l.category_id ? get<any>('SELECT slug, name, kind FROM categories WHERE id = ?', l.category_id) : null;
  const isOwner = !!viewer && viewer.id === l.owner_id;
  const out: any = {
    id: l.id, route: l.route, kind: l.kind, title: l.title, condition: l.condition, condition_label: CONDITION_LABEL[l.condition],
    city: l.city, area: l.area, price_minor: l.price_minor, status: l.status, category: cat, photos,
    battery_issue: !!l.battery_issue, is_demo: !!l.is_demo, owner_id: l.owner_id, is_owner: isOwner,
    saved: viewer ? !!get('SELECT 1 FROM saves WHERE user_id = ? AND listing_id = ?', viewer.id, l.id) : false,
    memory: l.memory, storage: l.storage, created_at: l.created_at,
  };
  if (opts.detail) {
    Object.assign(out, {
      description: l.description, manufacturer: l.manufacturer, model: l.model, compatibility: l.compatibility,
      known_issues: l.known_issues, accessories: l.accessories, handover_methods: json<string[]>(l.handover_methods, []),
      delivery_enabled: !!l.delivery_enabled, delivery_fee_minor: l.delivery_fee_minor, delivery_areas: json<string[]>(l.delivery_areas, []),
      cod_enabled: !!l.cod_enabled && l.route === 'sell', owner: publicUser(l.owner_id), updated_at: l.updated_at,
      org: l.org_id ? get('SELECT id, name FROM organisations WHERE id = ? AND approved = 1', l.org_id) : null,
      assessment: publishedAssessment(l.id),
    });
    if (isOwner) {
      out.handover = (() => {
        const o = get<any>("SELECT o.id, o.status, o.payment_status, h.status AS handover_status, h.method FROM orders o LEFT JOIN handovers h ON h.order_id = o.id WHERE o.listing_id = ? AND o.status IN ('reserved','disputed','completed') ORDER BY o.id DESC", l.id);
        return o || null;
      })();
      out.assessments = all('SELECT a.id, a.status, a.share_consent, a.published, a.technician_id, u.display_name AS technician_name FROM assessments a JOIN users u ON u.id = a.technician_id WHERE a.listing_id = ? ORDER BY a.id DESC', l.id);
    }
  }
  return out;
}
export function publishedAssessment(listingId: number) {
  const a = get<any>("SELECT a.*, u.display_name FROM assessments a JOIN users u ON u.id = a.technician_id WHERE a.listing_id = ? AND a.status = 'completed' AND a.published = 1 AND a.share_consent = 1 ORDER BY a.completed_at DESC", listingId);
  if (!a) return null;
  return { id: a.id, technician: a.display_name, technician_id: a.technician_id, completed_at: a.completed_at, checklist: json(a.checklist, []), summary: a.summary };
}
export const isPublicListing = (l: any) => l && (l.status === 'active' || l.status === 'reserved');
export { PUBLIC_STATUSES };

// ---- listing input validation (shared by manual form, assistant draft and edits)
const SENSITIVE = /(\+?\d[\d\s().-]{8,}\d)|([\w.+-]+@[\w-]+\.[\w.-]+)|(iban|ae\d{2}[\s]?\d{4}|bank transfer|pay (me )?(to|via) account)/i;
const BATTERY_WORDS = /\b(swollen|bulging|puffed|leaking|burnt|burned|damaged)\b[^.]{0,30}\bbattery\b|\bbattery\b[^.]{0,30}\b(swollen|bulging|puffed|leaking|damaged)\b/i;

export interface ListingInput {
  route: 'sell' | 'donate'; kind: 'device' | 'part'; title: string; description: string; category_id: number | null;
  manufacturer: string; model: string; memory: string; storage: string; compatibility: string; condition: string;
  known_issues: string; accessories: string; city: string; area: string; price_minor: number; handover_methods: string[];
  battery_issue: number; delivery_enabled: number; delivery_fee_minor: number; delivery_areas: string[]; cod_enabled: number; org_id: number | null;
}
export function parseListing(b: any, user: User, publish: boolean): ListingInput {
  b = b || {};
  const route = b.route === 'donate' ? 'donate' : b.route === 'sell' ? 'sell' : null;
  if (!route) throw bad('Choose Sell or Donate / Give away.', 'route');
  const kind = b.kind === 'part' ? 'part' : 'device';
  const title = str(b.title, 'title', 100, { required: publish || !!b.title, min: 3 });
  const description = str(b.description, 'description', 2000, { required: publish, min: 10 });
  let category_id: number | null = null;
  if (b.category_id || b.category_slug) {
    const c = b.category_id ? get<any>('SELECT id FROM categories WHERE id = ? AND active = 1', Number(b.category_id)) : get<any>('SELECT id FROM categories WHERE slug = ? AND active = 1', String(b.category_slug));
    if (!c) throw bad('Choose a valid category.', 'category_id');
    category_id = c.id;
  } else if (publish) throw bad('Choose a category.', 'category_id');
  const condition = (CONDITIONS as readonly string[]).includes(b.condition) ? b.condition : publish ? '' : 'unknown';
  if (!condition) throw bad('Choose a condition (or Unknown).', 'condition');
  const city = b.city ? String(b.city) : '';
  if (city && !UAE_CITIES.includes(city)) throw bad('Choose an emirate or city from the list.', 'city');
  if (publish && !city) throw bad('Choose your emirate or city.', 'city');
  let price_minor = 0;
  if (route === 'sell') {
    price_minor = b.price_minor !== undefined ? Number(b.price_minor) : b.price !== undefined && b.price !== '' ? aedToMinor(b.price) : 0;
    if (!Number.isInteger(price_minor) || price_minor < 0 || price_minor > 5_000_000) throw bad('Enter a valid price in AED.', 'price');
    if (publish && price_minor <= 0) throw bad('Selling needs a price above AED 0. For free items choose Donate / Give away.', 'price');
  }
  const allowed = ['meeting', 'locker', 'delivery'];
  let handover_methods = Array.isArray(b.handover_methods) ? b.handover_methods.filter((m: string) => allowed.includes(m)) : ['meeting'];
  if (route === 'donate') handover_methods = handover_methods.filter((m: string) => m !== 'delivery');
  const text = [title, description, b.known_issues, b.accessories, b.compatibility].join(' \n');
  const battery_issue = b.battery_issue || BATTERY_WORDS.test(text) ? 1 : 0;
  if (publish && SENSITIVE.test(text)) throw bad('Remove phone numbers, emails, addresses or payment details from the listing. Use in-app messages instead.', 'description');
  let delivery_enabled = route === 'sell' && b.delivery_enabled ? 1 : 0;
  const delivery_fee_minor = delivery_enabled ? (b.delivery_fee_minor !== undefined ? Number(b.delivery_fee_minor) : aedToMinor(b.delivery_fee ?? 0)) : 0;
  if (!Number.isInteger(delivery_fee_minor) || delivery_fee_minor < 0 || delivery_fee_minor > 50_000) throw bad('Enter a delivery fee between AED 0 and AED 500.', 'delivery_fee');
  const delivery_areas = delivery_enabled && Array.isArray(b.delivery_areas) ? b.delivery_areas.filter((a: string) => UAE_CITIES.includes(a)) : [];
  if (delivery_enabled && !delivery_areas.length && publish) throw bad('Choose at least one area where you can deliver.', 'delivery_areas');
  if (delivery_enabled) { if (!handover_methods.includes('delivery')) handover_methods.push('delivery'); } else handover_methods = handover_methods.filter((m: string) => m !== 'delivery');
  if (publish && !battery_issue && !handover_methods.length) throw bad('Choose at least one handover method.', 'handover_methods');
  if (battery_issue) { delivery_enabled = 0; }
  let org_id: number | null = null;
  if (b.org_id) {
    const m = get('SELECT 1 FROM org_members m JOIN organisations o ON o.id = m.org_id WHERE m.org_id = ? AND m.user_id = ? AND o.approved = 1', Number(b.org_id), user.id);
    if (!m) throw bad('You can only post as an approved organisation you belong to.', 'org_id');
    org_id = Number(b.org_id);
  }
  return {
    route, kind, title, description, category_id, condition, city, area: str(b.area, 'area', 60),
    manufacturer: str(b.manufacturer, 'manufacturer', 60), model: str(b.model, 'model', 80), memory: str(b.memory, 'memory', 30), storage: str(b.storage, 'storage', 30),
    compatibility: str(b.compatibility, 'compatibility', 400), known_issues: str(b.known_issues, 'known_issues', 600), accessories: str(b.accessories, 'accessories', 300),
    price_minor, handover_methods: battery_issue ? [] : handover_methods, battery_issue, delivery_enabled: battery_issue ? 0 : delivery_enabled, delivery_fee_minor, delivery_areas,
    cod_enabled: route === 'sell' && delivery_enabled && b.cod_enabled ? 1 : 0, org_id,
  };
}

// ---- expiry / reservation sweeps (called on timers and before sensitive reads)
export function sweep(): void {
  tx(() => {
    const t = now();
    for (const o of all<any>("SELECT id FROM offers WHERE status = 'open' AND expires_at < ?", t)) {
      run("UPDATE offers SET status = 'expired', resolved_at = ? WHERE id = ?", t, o.id);
      const off = get<any>('SELECT * FROM offers WHERE id = ?', o.id);
      sysMessage(off.conversation_id, `Offer of ${aed(off.amount_minor)} expired.`);
    }
    // Reserved orders: release only if no payment outcome is outstanding.
    for (const o of all<any>("SELECT * FROM orders WHERE status = 'reserved' AND reserved_until < ?", t)) {
      const pending = get("SELECT 1 FROM payment_attempts WHERE order_id = ? AND status = 'processing'", o.id);
      const paid = o.payment_status === 'test_paid' || o.payment_status === 'cash_received' || o.payment_status === 'cash_due';
      const live = get("SELECT 1 FROM locker_reservations WHERE order_id = ? AND status IN ('deposited')", o.id);
      if (pending || paid || live) continue; // uncertain/paid: keep reserved, admin reconciles
      releaseOrder(o, 'expired', null, 'Reservation expired');
    }
    // Lockers
    for (const r of all<any>("SELECT * FROM locker_reservations WHERE status IN ('reserved','deposited') AND expires_at < ?", t)) {
      if (r.status === 'reserved') {
        run("UPDATE locker_reservations SET status = 'expired' WHERE id = ?", r.id);
        run("UPDATE handovers SET status = 'pending_slot', updated_at = ? WHERE order_id = ?", t, r.order_id);
      } else {
        run("UPDATE locker_reservations SET status = 'exception', code = NULL WHERE id = ?", r.id);
        run("UPDATE handovers SET status = 'exception', updated_at = ? WHERE order_id = ?", t, r.order_id);
        audit(null, 'locker.expired_deposit', 'locker_reservation', r.id, 'Deposited item expired; admin review needed');
        notify(r.giver_id, 'A locker reservation with a deposited item expired. Support will contact you.', `/order/${r.order_id}`);
        notify(r.receiver_id, 'Your locker collection window expired. Support will contact you.', `/order/${r.order_id}`);
      }
    }
  });
}
export function releaseOrder(o: any, status: 'expired' | 'cancelled', actor: number | null, reason: string): void {
  const t = now();
  run('UPDATE orders SET status = ?, cancelled_by = ?, cancel_reason = ?, updated_at = ? WHERE id = ?', status, actor, reason, t, o.id);
  run("UPDATE locker_reservations SET status = 'cancelled' WHERE order_id = ? AND status = 'reserved'", o.id);
  run("UPDATE meetings SET status = 'cancelled' WHERE order_id = ? AND status IN ('proposed','accepted')", o.id);
  run("UPDATE handovers SET status = 'cancelled', updated_at = ? WHERE order_id = ?", t, o.id);
  run("UPDATE deliveries SET status = 'cancelled', updated_at = ? WHERE order_id = ? AND status IN ('booked','dispatched','out_for_delivery')", t, o.id);
  run("UPDATE listings SET status = 'active', updated_at = ? WHERE id = ? AND status = 'reserved'", t, o.listing_id);
  audit(actor, `order.${status}`, 'order', o.id, reason);
  if (o.conversation_id) sysMessage(o.conversation_id, `Reservation ${status === 'expired' ? 'expired' : 'cancelled'}: ${reason}. The item is available again.`);
  for (const uid of [o.buyer_id, o.seller_id]) if (uid !== actor) notify(uid, `Reservation for "${o.listing_title}" ${status}.`, `/order/${o.id}`);
}

export const aed = (minor: number): string => `AED ${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: minor % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export function sysMessage(conversationId: number, body: string, kind: 'system' | 'text' | 'offer' | 'request' | 'meeting' | 'listing' | 'locker' = 'system', refId: number | null = null, sender: number | null = null): number {
  return run('INSERT INTO messages(conversation_id, sender_id, kind, body, ref_id, created_at) VALUES (?,?,?,?,?,?)', conversationId, sender, kind, body, refId, now()).id;
}
export const isBlocked = (a: number, b: number): boolean => !!get('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)', a, b, b, a);
export { config };
