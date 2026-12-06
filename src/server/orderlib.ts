// Order reservation, completion and projection. All exclusive state changes go through tx().
import { all, get, run, tx, now, plusMinutes, json, audit, notify } from './db.ts';
import { HttpError, bad, conflict, forbidden, notFound, type User } from './http.ts';
import { config, aed, isBlocked, sysMessage, releaseOrder, publicUser } from './lib.ts';

export const ORDER_LABEL: Record<string, string> = { reserved: 'Reserved', completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired', disputed: 'In dispute' };
export const PAY_LABEL: Record<string, string> = {
  not_required: 'No payment needed (free item)', none: 'Choose how to receive it', awaiting_payment: 'Awaiting payment', processing: 'Payment processing',
  test_paid: 'Test paid', failed: 'Payment failed', cancelled: 'Payment cancelled', cash_due: 'Cash due on delivery', cash_received: 'Cash received (simulated)',
};
export const HANDOVER_LABEL: Record<string, string> = {
  pending_arrangement: 'Arrange a meeting', scheduled: 'Meeting scheduled', pending_slot: 'Reserve a locker slot', slot_reserved: 'Locker slot reserved', deposited: 'Deposited in locker',
  collected: 'Collected', booked: 'Delivery booked', dispatched: 'Dispatched', out_for_delivery: 'Out for delivery', delivered: 'Delivered', failed: 'Delivery failed',
  cancelled: 'Cancelled', completed: 'Completed', disputed: 'In dispute', exception: 'Needs admin review', no_show: 'No-show reported',
};
// Valid handover steps per method (backend-validated).
export const HANDOVER_FLOW: Record<string, Record<string, string[]>> = {
  meeting: { pending_arrangement: ['scheduled', 'cancelled', 'disputed'], scheduled: ['scheduled', 'pending_arrangement', 'completed', 'disputed', 'cancelled'], disputed: ['completed', 'cancelled'] },
  locker: { pending_slot: ['slot_reserved', 'cancelled'], slot_reserved: ['deposited', 'pending_slot', 'cancelled'], deposited: ['collected', 'exception'], collected: ['completed'], exception: ['completed', 'cancelled'] },
  delivery: { booked: ['dispatched', 'cancelled', 'failed'], dispatched: ['out_for_delivery', 'failed'], out_for_delivery: ['delivered', 'failed'], delivered: ['completed'], failed: ['cancelled'] },
};
export function moveHandover(orderId: number, to: string, extra: Record<string, string | null> = {}): void {
  const h = get<any>('SELECT * FROM handovers WHERE order_id = ?', orderId);
  if (!h) throw bad('Choose a handover method first.');
  if (!HANDOVER_FLOW[h.method]?.[h.status]?.includes(to)) throw conflict(`That step is not valid right now (${HANDOVER_LABEL[h.status] || h.status}).`);
  const sets = Object.keys(extra).map((k) => `${k} = ?`);
  run(`UPDATE handovers SET status = ?, ${sets.length ? sets.join(', ') + ',' : ''} updated_at = ? WHERE order_id = ?`, to, ...Object.values(extra), now(), orderId);
}

export function reserveOrder(a: { listingId: number; buyer: User; itemMinor?: number; offerId?: number; conversationId?: number }) {
  return tx(() => {
    const l = get<any>('SELECT * FROM listings WHERE id = ?', a.listingId);
    if (!l) throw notFound('Listing not found.');
    if (l.owner_id === a.buyer.id) throw bad('You cannot buy or request your own listing.');
    if (isBlocked(l.owner_id, a.buyer.id)) throw forbidden('You cannot transact with this user.');
    if (l.battery_issue) throw bad('This item needs specialist battery handling and cannot be transferred through Second Life.');
    const existing = get<any>("SELECT * FROM orders WHERE listing_id = ? AND status IN ('reserved','disputed')", l.id);
    if (existing) {
      if (existing.buyer_id === a.buyer.id && (a.offerId ? existing.offer_id === a.offerId : !existing.offer_id)) return { order: existing, created: false };
      throw conflict('Someone else has already reserved this item.');
    }
    if (l.status !== 'active') throw conflict('This item is not available right now.');
    const item = l.route === 'donate' ? 0 : a.itemMinor ?? l.price_minor;
    if (l.route === 'sell' && item <= 0) throw bad('Invalid price.');
    const t = now();
    const until = plusMinutes(l.route === 'donate' ? 48 * 60 : config.reservationMinutes);
    const conv = a.conversationId ?? null;
    let id: number;
    try {
      id = run(`INSERT INTO orders(listing_id, buyer_id, seller_id, conversation_id, offer_id, route, listing_title, item_minor, total_minor, payment_status, reserved_until, created_at, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, l.id, a.buyer.id, l.owner_id, conv, a.offerId ?? null, l.route, l.title, item, item, l.route === 'donate' ? 'not_required' : 'none', until, t, t).id;
    } catch (e: any) {
      if (/UNIQUE/i.test(String(e.message))) throw conflict('Someone else has already reserved this item.');
      throw e;
    }
    run("UPDATE listings SET status = 'reserved', updated_at = ? WHERE id = ?", t, l.id);
    // Other open offers/requests on this listing can no longer be accepted.
    for (const o of all<any>("SELECT id, conversation_id FROM offers WHERE listing_id = ? AND status = 'open' AND id IS NOT ?", l.id, a.offerId ?? null)) {
      run("UPDATE offers SET status = 'expired', resolved_at = ? WHERE id = ?", t, o.id);
      sysMessage(o.conversation_id, 'This item was reserved by someone else, so this offer is closed.');
    }
    run("UPDATE donation_requests SET status = 'expired', resolved_at = ? WHERE listing_id = ? AND status = 'pending'", t, l.id);
    audit(a.buyer.id, 'order.reserved', 'order', id, `${l.route} ${aed(item)}`);
    if (conv) sysMessage(conv, `Reserved at ${item ? aed(item) : 'no cost'} for ${a.buyer.display_name}. Next: choose how to hand over the item.`);
    notify(l.owner_id, `"${l.title}" was reserved by ${a.buyer.display_name}.`, `/order/${id}`);
    notify(a.buyer.id, `You reserved "${l.title}". Choose a handover method before ${new Date(until).toLocaleTimeString('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit' })}.`, `/order/${id}`);
    return { order: get<any>('SELECT * FROM orders WHERE id = ?', id), created: true };
  });
}

const payOk = (o: any) => ['test_paid', 'cash_received', 'not_required'].includes(o.payment_status);
/** Completes an order if every requirement for its handover method is met. Safe to call repeatedly. */
export function tryComplete(orderId: number): boolean {
  return tx(() => {
    const o = get<any>('SELECT * FROM orders WHERE id = ?', orderId);
    if (!o || o.status !== 'reserved' || !payOk(o)) return false;
    const h = get<any>('SELECT * FROM handovers WHERE order_id = ?', orderId);
    if (!h) return false;
    let ready = false;
    if (h.method === 'meeting') ready = h.status === 'scheduled' && !!h.giver_confirmed_at && !!h.receiver_confirmed_at;
    if (h.method === 'locker') ready = h.status === 'collected';
    if (h.method === 'delivery') ready = h.status === 'delivered';
    if (!ready) return false;
    const t = now();
    run("UPDATE orders SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?", t, t, orderId);
    run("UPDATE handovers SET status = 'completed', updated_at = ? WHERE order_id = ?", t, orderId);
    run("UPDATE listings SET status = 'completed', updated_at = ? WHERE id = ?", t, o.listing_id);
    audit(null, 'order.completed', 'order', orderId, h.method);
    if (o.conversation_id) sysMessage(o.conversation_id, 'Exchange completed. You can now leave a review.');
    for (const uid of [o.buyer_id, o.seller_id]) notify(uid, `Exchange for "${o.listing_title}" is complete. Leave a review.`, `/order/${orderId}`);
    return true;
  });
}

export function cancelOrder(o: any, actor: User, reason: string) {
  return tx(() => {
    const cur = get<any>('SELECT * FROM orders WHERE id = ?', o.id);
    if (cur.status !== 'reserved' && cur.status !== 'disputed') throw conflict('This order can no longer be cancelled.');
    const dep = get("SELECT 1 FROM locker_reservations WHERE order_id = ? AND status = 'deposited'", cur.id);
    if (dep && !actor.is_admin) throw conflict('An item is already in the locker. Ask support to resolve this.');
    const dl = get<any>('SELECT status FROM deliveries WHERE order_id = ?', cur.id);
    if (dl && ['dispatched', 'out_for_delivery'].includes(dl.status) && !actor.is_admin) throw conflict('The delivery is already on its way. Report a problem instead.');
    const pending = get("SELECT 1 FROM payment_attempts WHERE order_id = ? AND status = 'processing'", cur.id);
    if (pending && !actor.is_admin) throw conflict('A payment is still being confirmed. Please wait for its outcome before cancelling.');
    releaseOrder(cur, 'cancelled', actor.id, reason);
    // Cancelling after a test payment is a separate path: the test payment needs a (simulated) refund.
    if (cur.payment_status === 'test_paid') {
      run("UPDATE orders SET refund_status = 'test_refund_due' WHERE id = ?", cur.id);
      audit(actor.id, 'order.cancelled_after_payment', 'order', cur.id, 'Test refund due');
    }
    return get<any>('SELECT * FROM orders WHERE id = ?', cur.id);
  });
}

// ---- projection for the parties (and admin) only
export function canSeeOrder(o: any, u: User | null): 'buyer' | 'seller' | 'admin' | null {
  if (!u) return null;
  if (o.buyer_id === u.id) return 'buyer';
  if (o.seller_id === u.id) return 'seller';
  if (u.is_admin) return 'admin';
  return null;
}
export function orderJson(o: any, role: 'buyer' | 'seller' | 'admin') {
  const l = get<any>('SELECT * FROM listings WHERE id = ?', o.listing_id);
  const photo = get<any>('SELECT src FROM listing_photos WHERE listing_id = ? ORDER BY position, id', o.listing_id);
  const h = get<any>('SELECT * FROM handovers WHERE order_id = ?', o.id);
  const meetings = all<any>('SELECT * FROM meetings WHERE order_id = ? ORDER BY id DESC', o.id);
  const lr = get<any>("SELECT r.*, s.label, st.name AS station, st.address AS station_address, st.city FROM locker_reservations r JOIN locker_slots s ON s.id = r.slot_id JOIN locker_stations st ON st.id = s.station_id WHERE r.order_id = ? ORDER BY r.id DESC", o.id);
  const d = get<any>('SELECT * FROM deliveries WHERE order_id = ?', o.id);
  const reviews = all<any>('SELECT id, reviewer_id, rating, comment, status, created_at FROM reviews WHERE order_id = ?', o.id);
  const attempts = all('SELECT id, provider, status, amount_minor, currency, created_at FROM payment_attempts WHERE order_id = ? ORDER BY id DESC', o.id);
  const out: any = {
    id: o.id, role, listing_id: o.listing_id, listing_title: o.listing_title, listing_route: o.route, photo: photo?.src || null, listing_status: l?.status,
    item_minor: o.item_minor, delivery_fee_minor: o.delivery_fee_minor, total_minor: o.total_minor, currency: o.currency,
    status: o.status, status_label: ORDER_LABEL[o.status], payment_status: o.payment_status, payment_label: PAY_LABEL[o.payment_status], payment_method: o.payment_method,
    refund_status: o.refund_status, handover_method: o.handover_method, reserved_until: o.reserved_until, created_at: o.created_at, completed_at: o.completed_at,
    cancel_reason: o.cancel_reason, conversation_id: o.conversation_id, offer_id: o.offer_id,
    buyer: publicUser(o.buyer_id), seller: publicUser(o.seller_id), payment_attempts: attempts,
    listing: l ? { delivery_enabled: !!l.delivery_enabled, delivery_fee_minor: l.delivery_fee_minor, delivery_areas: json(l.delivery_areas, []), cod_enabled: !!l.cod_enabled && l.route === 'sell', handover_methods: json(l.handover_methods, []) } : null,
    handover: h ? { method: h.method, status: h.status, status_label: HANDOVER_LABEL[h.status] || h.status, meeting_at: h.meeting_at, meeting_place: h.meeting_place, giver_confirmed_at: h.giver_confirmed_at, receiver_confirmed_at: h.receiver_confirmed_at } : null,
    meetings: meetings.map((m) => ({ id: m.id, at: m.at, place: m.place, status: m.status, proposer_id: m.proposer_id, created_at: m.created_at })),
    reviews,
  };
  if (lr) {
    out.locker = { id: lr.id, status: lr.status, station: lr.station, station_address: lr.station_address, city: lr.city, slot: lr.label, expires_at: lr.expires_at, deposited_at: lr.deposited_at, collected_at: lr.collected_at,
      // The collection credential is only ever shown to the intended receiver (and admin during exception handling).
      code: (role === 'buyer' || role === 'admin') && lr.status === 'deposited' ? lr.code : null };
  }
  if (d) {
    out.delivery = { status: d.status, tracking_id: d.tracking_id, area: d.area, fee_minor: d.fee_minor, address: d.address_snapshot, simulated: true,
      events: all('SELECT status, note, created_at FROM delivery_events WHERE delivery_id = ? ORDER BY id', d.id) };
  }
  return out;
}
export { HttpError };
