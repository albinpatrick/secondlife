import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { all, get, run, tx, now, plusMinutes, json, audit, notify } from '../db.ts';
import { GET, POST, route, bad, conflict, forbidden, notFound, requireUser, intParam, rateLimit, str, HttpError, UAE_CITIES, type Ctx } from '../http.ts';
import { aed, config, sweep, sysMessage, releaseOrder } from '../lib.ts';
import { config as cfg, stripeActive } from '../config.ts';
import { reserveOrder, canSeeOrder, orderJson, moveHandover, tryComplete, cancelOrder, HANDOVER_FLOW } from '../orderlib.ts';
import { openConversation } from './chat.ts';

/** Party-only access. Non-parties get 404 (existence not revealed); admins may view. */
export function orderFor(c: Ctx, id: number, need: 'party' | 'buyer' | 'seller' = 'party') {
  const u = requireUser(c);
  const o = get<any>('SELECT * FROM orders WHERE id = ?', id);
  const role = o && canSeeOrder(o, u);
  if (!o || !role) throw notFound('Order not found.');
  if (need === 'buyer' && role !== 'buyer') throw forbidden('Only the buyer / recipient can do this.');
  if (need === 'seller' && role !== 'seller') throw forbidden('Only the seller / donor can do this.');
  if (need === 'party' && role === 'admin') throw forbidden('Admins use the admin queue to act on orders.');
  return { u, o, role: role as 'buyer' | 'seller' };
}

POST('/api/listings/:id/buy', (c) => {
  sweep();
  const u = requireUser(c);
  const l = get<any>("SELECT * FROM listings WHERE id = ? AND status IN ('active','reserved')", intParam(c, 'id'));
  if (!l) throw notFound('Listing not found.');
  if (l.route !== 'sell') throw bad('This item is free. Use "Request item" instead.');
  rateLimit(`buy:${u.id}`, 10, 60_000);
  const conv = openConversation({ listingId: l.id, initiator: u.id, owner: l.owner_id });
  const r = reserveOrder({ listingId: l.id, buyer: u, conversationId: conv });
  return { order_id: r.order.id, created: r.created, price_minor: r.order.item_minor };
});

GET('/api/orders', (c) => {
  sweep();
  const u = requireUser(c);
  return all<any>('SELECT * FROM orders WHERE buyer_id = ? OR seller_id = ? ORDER BY id DESC', u.id, u.id).map((o) => orderJson(o, o.buyer_id === u.id ? 'buyer' : 'seller'));
});
GET('/api/orders/:id', (c) => {
  sweep();
  const u = requireUser(c);
  const o = get<any>('SELECT * FROM orders WHERE id = ?', intParam(c, 'id'));
  const role = o && canSeeOrder(o, u);
  if (!o || !role) throw notFound('Order not found.');
  return orderJson(o, role);
});

const DEMO_ADDRESS = 'Demo Test Address, Flat 12, Example Tower, Sample Street (fake)';
POST('/api/orders/:id/handover', (c) => {
  sweep();
  const { u, o } = orderFor(c, intParam(c, 'id'), 'buyer');
  const b = c.body || {};
  return tx(() => {
    const cur = get<any>('SELECT * FROM orders WHERE id = ?', o.id);
    if (cur.status !== 'reserved') throw conflict('This reservation is no longer active.');
    if (['test_paid', 'cash_received', 'processing'].includes(cur.payment_status)) throw conflict('Payment has started, so the handover method can no longer be changed. Contact support if needed.');
    const l = get<any>('SELECT * FROM listings WHERE id = ?', cur.listing_id);
    const method = String(b.method || '');
    if (!['meeting', 'locker', 'delivery'].includes(method)) throw bad('Choose a handover method.', 'method');
    if (!json<string[]>(l.handover_methods, []).includes(method) || (method === 'delivery' && !l.delivery_enabled)) throw bad('The seller does not offer that handover method for this item.', 'method');
    if (l.route === 'donate' && method === 'delivery') throw bad('Donations use free collection (meeting or locker).', 'method');
    let fee = 0, pm: 'online' | 'cod' | 'none' = cur.route === 'donate' ? 'none' : 'online';
    let delivery: { area: string; address: string } | null = null;
    if (method === 'delivery') {
      const area = String(b.area || u.delivery_area || '');
      if (!json<string[]>(l.delivery_areas, []).includes(area)) throw bad(`The seller delivers to: ${json<string[]>(l.delivery_areas, []).join(', ') || 'no areas'}. Pick an eligible area.`, 'area');
      let address = u.delivery_address;
      if (!address) { if (!b.use_demo_address) throw bad('Add a delivery address to your profile, or use the demo test address.', 'address'); address = DEMO_ADDRESS; }
      fee = l.delivery_fee_minor; delivery = { area, address };
      if (b.payment_method === 'cod') {
        if (!l.cod_enabled || l.route !== 'sell') throw bad('Cash on delivery is not available for this item.', 'payment_method');
        pm = 'cod';
      }
    } else if (b.payment_method === 'cod') throw bad('Cash on delivery is only for simulated merchant delivery.', 'payment_method');
    const pay = cur.route === 'donate' ? 'not_required' : pm === 'cod' ? 'cash_due' : 'awaiting_payment';
    // Switching away from a previous method releases its simulated resources.
    run("UPDATE locker_reservations SET status = 'cancelled' WHERE order_id = ? AND status = 'reserved'", o.id);
    run("UPDATE meetings SET status = 'cancelled' WHERE order_id = ? AND status IN ('proposed','accepted')", o.id);
    run("DELETE FROM deliveries WHERE order_id = ? AND status = 'booked'", o.id);
    if (get("SELECT 1 FROM locker_reservations WHERE order_id = ? AND status IN ('deposited','exception')", o.id)) throw conflict('An item is already in a locker.');
    const t = now();
    run('UPDATE orders SET handover_method = ?, delivery_fee_minor = ?, total_minor = ?, payment_method = ?, payment_status = ?, updated_at = ? WHERE id = ?', method, fee, cur.item_minor + fee, pm, pay, t, o.id);
    const first = method === 'meeting' ? 'pending_arrangement' : method === 'locker' ? 'pending_slot' : 'booked';
    run('INSERT INTO handovers(order_id, method, status, updated_at) VALUES (?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET method = excluded.method, status = excluded.status, meeting_at = NULL, meeting_place = NULL, giver_confirmed_at = NULL, receiver_confirmed_at = NULL, updated_at = excluded.updated_at', o.id, method, first, t);
    if (delivery) {
      const tracking = `SL-SIM-${randomInt(100000, 999999)}`;
      const d = run('INSERT INTO deliveries(order_id, status, tracking_id, area, address_snapshot, fee_minor, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', o.id, 'booked', tracking, delivery.area, delivery.address, fee, t, t);
      run("INSERT INTO delivery_events(delivery_id, status, note, actor_id, created_at) VALUES (?,?,?,?,?)", d.id, 'booked', 'Delivery booked (simulated)', u.id, t);
    }
    if (cur.conversation_id) sysMessage(cur.conversation_id, `Handover: ${method}${fee ? `, delivery fee ${aed(fee)}` : ''}. Total ${aed(cur.item_minor + fee)}${pm === 'cod' ? ' (cash on delivery)' : ''}.`);
    notify(cur.seller_id, `Handover chosen for "${cur.listing_title}": ${method}.`, `/order/${o.id}`);
    audit(u.id, 'order.handover_chosen', 'order', o.id, method);
    return orderJson(get<any>('SELECT * FROM orders WHERE id = ?', o.id), 'buyer');
  });
});

POST('/api/orders/:id/cancel', (c) => {
  sweep();
  const { u, o } = orderFor(c, intParam(c, 'id'));
  const res = cancelOrder(o, u, str(c.body?.reason, 'reason', 200) || 'Cancelled by a participant');
  return orderJson(res, canSeeOrder(res, u)!);
});

// ---- checkout (local demo default; Stripe sandbox when configured)
POST('/api/orders/:id/checkout', async (c) => {
  sweep();
  const { u, o } = orderFor(c, intParam(c, 'id'), 'buyer');
  rateLimit(`checkout:${u.id}`, 10, 60_000);
  const cur = get<any>('SELECT * FROM orders WHERE id = ?', o.id);
  if (cur.status !== 'reserved') throw conflict('This reservation is no longer active.');
  if (cur.route === 'donate' || cur.payment_method !== 'online') throw bad('This order does not need online payment.');
  if (!cur.handover_method) throw bad('Choose a handover method and review fees first.');
  if (!['awaiting_payment', 'failed', 'cancelled'].includes(cur.payment_status) && cur.payment_status !== 'processing') throw conflict('This order is already paid or settled.');
  const existing = get<any>("SELECT * FROM payment_attempts WHERE order_id = ? AND status = 'processing' ORDER BY id DESC", cur.id);
  if (existing) return { attempt_id: existing.id, provider: existing.provider, url: existing.provider === 'local' ? `/checkout/local/${existing.id}` : null, resumed: true };
  const t = now();
  const useStripe = stripeActive();
  const a = tx(() => {
    const id = run('INSERT INTO payment_attempts(order_id, provider, amount_minor, currency, created_at, updated_at) VALUES (?,?,?,?,?,?)', cur.id, useStripe ? 'stripe' : 'local', cur.total_minor, cur.currency, t, t).id;
    run("UPDATE orders SET payment_status = 'processing', reserved_until = MAX(reserved_until, ?), updated_at = ? WHERE id = ?", plusMinutes(cfg.reservationMinutes), t, cur.id);
    return id;
  });
  if (!useStripe) return { attempt_id: a, provider: 'local', url: `/checkout/local/${a}` };
  try {
    const form = new URLSearchParams();
    form.set('mode', 'payment'); form.set('client_reference_id', String(cur.id));
    form.set('success_url', `${cfg.baseUrl}/order/${cur.id}?checkout=return`); form.set('cancel_url', `${cfg.baseUrl}/order/${cur.id}?checkout=cancelled`);
    form.set('metadata[order_id]', String(cur.id)); form.set('metadata[attempt_id]', String(a));
    const lines: [string, number][] = [[`${cur.listing_title} (test purchase)`, cur.item_minor]]; if (cur.delivery_fee_minor) lines.push(['Delivery fee (simulated)', cur.delivery_fee_minor]);
    lines.forEach(([name, amt], i) => { form.set(`line_items[${i}][quantity]`, '1'); form.set(`line_items[${i}][price_data][currency]`, 'aed'); form.set(`line_items[${i}][price_data][unit_amount]`, String(amt)); form.set(`line_items[${i}][price_data][product_data][name]`, name); });
    const r = await fetch(`${cfg.stripeApiBase}/checkout/sessions`, { method: 'POST', headers: { Authorization: `Bearer ${cfg.stripeKey}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: form, signal: AbortSignal.timeout(10_000) });
    const s: any = await r.json();
    if (!r.ok || !s.url) throw new Error(s?.error?.message || `Stripe returned ${r.status}`);
    run('UPDATE payment_attempts SET provider_ref = ?, updated_at = ? WHERE id = ?', s.id, now(), a);
    return { attempt_id: a, provider: 'stripe', url: s.url };
  } catch (e: any) {
    settle(a, 'failed', 'stripe session could not be created');
    throw new HttpError(502, 'Stripe Checkout could not be started. Please try again, or ask the demo admin to switch to local test checkout.');
  }
});

/** Single place where payment outcomes are applied. Idempotent: only 'processing' attempts change. */
export function settle(attemptId: number, outcome: 'test_paid' | 'failed' | 'cancelled', note = ''): { changed: boolean } {
  return tx(() => {
    const a = get<any>('SELECT * FROM payment_attempts WHERE id = ?', attemptId);
    if (!a || a.status !== 'processing') return { changed: false };
    const o = get<any>('SELECT * FROM orders WHERE id = ?', a.order_id);
    run('UPDATE payment_attempts SET status = ?, updated_at = ? WHERE id = ?', outcome, now(), a.id);
    if (outcome === 'test_paid') {
      if (o.status === 'reserved') run("UPDATE orders SET payment_status = 'test_paid', updated_at = ? WHERE id = ?", now(), o.id);
      else { // late event after release/cancellation: keep the order closed, flag a test refund for admin.
        run("UPDATE orders SET refund_status = 'test_refund_due', updated_at = ? WHERE id = ?", now(), o.id);
        audit(null, 'payment.late_success', 'order', o.id, `Payment arrived after order was ${o.status}`);
      }
    } else if (o.status === 'reserved' && o.payment_status === 'processing') {
      // Retry grace: a failed or cancelled attempt keeps the reservation for at least 10 more minutes.
      run("UPDATE orders SET payment_status = ?, reserved_until = MAX(reserved_until, ?), updated_at = ? WHERE id = ?", outcome, plusMinutes(10), now(), o.id);
    }
    audit(null, `payment.${outcome}`, 'order', o.id, `${a.provider} attempt ${a.id} ${note}`);
    if (o.conversation_id) sysMessage(o.conversation_id, outcome === 'test_paid' ? `Test payment received: ${aed(a.amount_minor)} (no real money moved).` : `Payment ${outcome}. The item stays reserved until the reservation ends.`);
    if (outcome === 'test_paid') { notify(o.seller_id, `Test payment received for "${o.listing_title}".`, `/order/${o.id}`); tryComplete(o.id); }
    return { changed: true };
  });
}

GET('/api/checkout/local/:id', (c) => {
  const u = requireUser(c);
  const a = get<any>("SELECT * FROM payment_attempts WHERE id = ? AND provider = 'local'", intParam(c, 'id'));
  const o = a && get<any>('SELECT * FROM orders WHERE id = ?', a.order_id);
  if (!a || o.buyer_id !== u.id) throw notFound('Checkout not found.');
  return { attempt: { id: a.id, status: a.status, amount_minor: a.amount_minor, currency: a.currency }, order: orderJson(o, 'buyer'), local_test: true };
});
POST('/api/checkout/local/:id/outcome', (c) => {
  const u = requireUser(c);
  if (!cfg.demoMode) throw forbidden('Local test checkout is only available in demo mode.');
  const a = get<any>("SELECT * FROM payment_attempts WHERE id = ? AND provider = 'local'", intParam(c, 'id'));
  const o = a && get<any>('SELECT * FROM orders WHERE id = ?', a.order_id);
  if (!a || o.buyer_id !== u.id) throw notFound('Checkout not found.');
  const map: Record<string, 'test_paid' | 'failed' | 'cancelled'> = { success: 'test_paid', declined: 'failed', cancelled: 'cancelled' };
  const outcome = map[String(c.body?.outcome)];
  if (!outcome) throw bad('Choose Success, Declined or Cancelled.', 'outcome');
  const r = settle(a.id, outcome, 'local demo');
  return { changed: r.changed, order: orderJson(get<any>('SELECT * FROM orders WHERE id = ?', o.id), 'buyer') };
});

// ---- Stripe webhook (signed; idempotent; verifies mode, order, currency, amount)
export function verifyStripeSignature(raw: Buffer, header: string, secret: string, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)): boolean {
  const parts = Object.fromEntries(header.split(',').map((p) => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; }));
  const t = Number(parts.t); if (!Number.isFinite(t) || Math.abs(nowSec - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${parts.t}.`).update(raw).digest('hex');
  const got = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  return got.some((g) => g.length === expected.length && timingSafeEqual(Buffer.from(g), Buffer.from(expected)));
}
route('POST', '/api/webhooks/stripe', (c) => {
  if (!cfg.stripeWebhookSecret) throw new HttpError(503, 'Stripe webhooks are not configured.');
  if (!verifyStripeSignature(c.raw, String(c.headers['stripe-signature'] || ''), cfg.stripeWebhookSecret)) throw bad('Invalid signature.');
  let ev: any; try { ev = JSON.parse(c.raw.toString('utf8')); } catch { throw bad('Invalid payload.'); }
  if (!ev?.id || !ev?.type) throw bad('Invalid event.');
  return tx(() => {
    if (get('SELECT 1 FROM webhook_events WHERE event_id = ?', ev.id)) return { received: true, duplicate: true };
    const s = ev.data?.object || {};
    const a = s.id ? get<any>("SELECT * FROM payment_attempts WHERE provider = 'stripe' AND provider_ref = ?", s.id) : null;
    let outcome = 'ignored';
    if (a && ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(ev.type) && s.payment_status === 'paid') {
      const o = get<any>('SELECT * FROM orders WHERE id = ?', a.order_id);
      const ok = ev.livemode === false && String(s.metadata?.order_id) === String(o.id) && String(s.currency).toLowerCase() === o.currency.toLowerCase() && s.amount_total === o.total_minor && a.amount_minor === o.total_minor;
      if (ok) { settle(a.id, 'test_paid', `stripe event ${ev.id}`); outcome = 'test_paid'; }
      else { outcome = 'mismatch'; audit(null, 'payment.mismatch', 'order', o.id, `event ${ev.id}: mode/order/currency/amount did not match`); }
    } else if (a && ev.type === 'checkout.session.expired') { settle(a.id, 'cancelled', `stripe event ${ev.id}`); outcome = 'cancelled'; }
    else if (a && ev.type === 'checkout.session.async_payment_failed') { settle(a.id, 'failed', `stripe event ${ev.id}`); outcome = 'failed'; }
    run('INSERT INTO webhook_events(event_id, type, received_at, outcome) VALUES (?,?,?,?)', ev.id, ev.type, now(), outcome);
    return { received: true, outcome };
  });
});

// ---- scheduled public meetings
const meetingOrder = (c: Ctx, id: number) => {
  const r = orderFor(c, id);
  const h = get<any>('SELECT * FROM handovers WHERE order_id = ?', id);
  if (!h || h.method !== 'meeting') throw bad('This order does not use a scheduled meeting.');
  if (r.o.status !== 'reserved') throw conflict('This order is no longer active.');
  return { ...r, h };
};
function propose(o: any, u: any, at: string, place: string): number {
  const d = new Date(at);
  if (isNaN(d.getTime())) throw bad('Choose a valid date and time.', 'at');
  if (d.getTime() < Date.now() + 15 * 60_000) throw bad('Choose a time at least 15 minutes from now.', 'at');
  if (d.getTime() > Date.now() + 30 * 864e5) throw bad('Choose a date within the next 30 days.', 'at');
  if (!get('SELECT 1 FROM meeting_points WHERE name = ? AND active = 1', place)) throw bad('Choose one of the listed public meeting points.', 'place');
  run("UPDATE meetings SET status = 'superseded' WHERE order_id = ? AND status = 'proposed'", o.id);
  const m = run('INSERT INTO meetings(order_id, proposer_id, at, place, created_at) VALUES (?,?,?,?,?)', o.id, u.id, d.toISOString(), place, now());
  if (o.conversation_id) sysMessage(o.conversation_id, `Meeting proposed`, 'meeting', m.id, u.id);
  notify(u.id === o.buyer_id ? o.seller_id : o.buyer_id, `${u.display_name} proposed a meeting for "${o.listing_title}".`, `/order/${o.id}`);
  return m.id;
}
POST('/api/orders/:id/meetings', (c) => {
  const { u, o } = meetingOrder(c, intParam(c, 'id'));
  return tx(() => ({ meeting_id: propose(o, u, String(c.body?.at || ''), String(c.body?.place || '')) }));
});
POST('/api/meetings/:id/respond', (c) => {
  const u = requireUser(c);
  const m = get<any>('SELECT * FROM meetings WHERE id = ?', intParam(c, 'id'));
  if (!m) throw notFound('Meeting not found.');
  const { o, h } = meetingOrder(c, m.order_id);
  const action = String(c.body?.action || '');
  return tx(() => {
    const cur = get<any>('SELECT * FROM meetings WHERE id = ?', m.id);
    if (action === 'accept') {
      if (cur.status !== 'proposed') throw conflict(`This proposal is no longer open (${cur.status}).`);
      if (cur.proposer_id === u.id) throw forbidden('The other person needs to accept your proposal.');
      if (new Date(cur.at).getTime() < Date.now()) throw conflict('That time has passed. Propose a new one.');
      run("UPDATE meetings SET status = 'superseded' WHERE order_id = ? AND status = 'accepted'", o.id);
      run("UPDATE meetings SET status = 'accepted' WHERE id = ?", cur.id);
      moveHandover(o.id, 'scheduled', { meeting_at: cur.at, meeting_place: cur.place, giver_confirmed_at: null, receiver_confirmed_at: null });
      if (o.conversation_id) sysMessage(o.conversation_id, `Meeting confirmed at ${cur.place}.`);
      notify(cur.proposer_id, `${u.display_name} accepted your meeting proposal.`, `/order/${o.id}`);
      return { status: 'accepted' };
    }
    if (action === 'decline') {
      if (cur.status !== 'proposed' || cur.proposer_id === u.id) throw conflict('Nothing to decline.');
      run("UPDATE meetings SET status = 'declined' WHERE id = ?", cur.id);
      if (o.conversation_id) sysMessage(o.conversation_id, `${u.display_name} declined the proposed meeting.`);
      return { status: 'declined' };
    }
    if (action === 'reschedule') {
      if (!['proposed', 'accepted'].includes(cur.status)) throw conflict('This meeting can no longer be rescheduled.');
      return { meeting_id: propose(o, u, String(c.body?.at || ''), String(c.body?.place || cur.place)), status: 'proposed' };
    }
    if (action === 'cancel') {
      if (cur.status === 'accepted') { run("UPDATE meetings SET status = 'cancelled' WHERE id = ?", cur.id); moveHandover(o.id, 'pending_arrangement', { meeting_at: null, meeting_place: null, giver_confirmed_at: null, receiver_confirmed_at: null }); }
      else if (cur.status === 'proposed') run("UPDATE meetings SET status = 'cancelled' WHERE id = ?", cur.id);
      else throw conflict('This meeting is already closed.');
      if (o.conversation_id) sysMessage(o.conversation_id, `${u.display_name} cancelled the meeting.`);
      return { status: 'cancelled' };
    }
    throw bad('Choose accept, decline, reschedule or cancel.', 'action');
  });
});
POST('/api/orders/:id/confirm', (c) => {
  const { u, o, role } = meetingOrder(c, intParam(c, 'id'));
  return tx(() => {
    const h = get<any>('SELECT * FROM handovers WHERE order_id = ?', o.id);
    if (h.status !== 'scheduled') throw conflict('Agree a meeting time before confirming the handover.');
    if (!cfg.demoMode && Date.now() < new Date(h.meeting_at).getTime() - 30 * 60_000) throw conflict('You can confirm once the meeting time has arrived.');
    const col = role === 'seller' ? 'giver_confirmed_at' : 'receiver_confirmed_at';
    run(`UPDATE handovers SET ${col} = COALESCE(${col}, ?), updated_at = ? WHERE order_id = ?`, now(), now(), o.id);
    audit(u.id, 'handover.confirmed', 'order', o.id, role);
    if (o.conversation_id) sysMessage(o.conversation_id, `${u.display_name} confirmed the handover happened.`);
    const done = tryComplete(o.id);
    const cur = get<any>('SELECT * FROM orders WHERE id = ?', o.id);
    return { completed: done, waiting_for_payment: !done && !['test_paid', 'cash_received', 'not_required'].includes(cur.payment_status), order: orderJson(cur, role) };
  });
});
POST('/api/orders/:id/dispute', (c) => {
  const { u, o } = orderFor(c, intParam(c, 'id'));
  const kind = c.body?.kind === 'no_show' ? 'no_show' : 'dispute';
  const reason = str(c.body?.reason, 'reason', 400, { required: true, min: 5 });
  return tx(() => {
    const cur = get<any>('SELECT * FROM orders WHERE id = ?', o.id);
    if (cur.status !== 'reserved') throw conflict('Only active exchanges can be reported as a problem.');
    run("UPDATE orders SET status = 'disputed', cancel_reason = ?, updated_at = ? WHERE id = ?", `${kind}: ${reason}`, now(), o.id);
    run("UPDATE handovers SET status = CASE WHEN method = 'meeting' THEN 'disputed' ELSE status END, updated_at = ? WHERE order_id = ?", now(), o.id);
    audit(u.id, `order.${kind}`, 'order', o.id, reason);
    if (cur.conversation_id) sysMessage(cur.conversation_id, `${u.display_name} reported a ${kind === 'no_show' ? 'no-show' : 'problem'}. Support will review.`);
    for (const a of all<any>('SELECT id FROM users WHERE is_admin = 1')) notify(a.id, `Handover dispute on order #${o.id}.`, '/admin');
    return { status: 'disputed' };
  });
});

// ---- simulated lockers (clearly labelled demo stations)
GET('/api/lockers', (c) => {
  sweep();
  return all<any>('SELECT * FROM locker_stations WHERE active = 1 ORDER BY city, name').map((s) => ({ ...s, slots: all('SELECT sl.id, sl.label, sl.size, (SELECT COUNT(*) FROM locker_reservations r WHERE r.slot_id = sl.id AND r.status IN (\'reserved\',\'deposited\',\'exception\')) = 0 AS available FROM locker_slots sl WHERE sl.station_id = ? ORDER BY sl.label', s.id), simulated: true }));
});
const lockerOrder = (c: Ctx, id: number) => {
  sweep();
  const r = orderFor(c, id);
  const h = get<any>('SELECT * FROM handovers WHERE order_id = ?', id);
  if (!h || h.method !== 'locker') throw bad('This order does not use a locker.');
  if (r.o.status !== 'reserved') throw conflict('This order is no longer active.');
  return { ...r, h };
};
POST('/api/orders/:id/locker/reserve', (c) => {
  const { u, o, h } = lockerOrder(c, intParam(c, 'id'));
  return tx(() => {
    const slot = get<any>('SELECT * FROM locker_slots WHERE id = ?', Number(c.body?.slot_id));
    if (!slot) throw bad('Choose a locker slot.', 'slot_id');
    if (h.status === 'deposited' || h.status === 'exception') throw conflict('The item is already in the locker.');
    run("UPDATE locker_reservations SET status = 'cancelled' WHERE order_id = ? AND status = 'reserved'", o.id);
    try {
      run('INSERT INTO locker_reservations(slot_id, order_id, giver_id, receiver_id, expires_at, created_at) VALUES (?,?,?,?,?,?)', slot.id, o.id, o.seller_id, o.buyer_id, plusMinutes(cfg.lockerHours * 60), now());
    } catch (e: any) { if (/UNIQUE/i.test(String(e.message))) throw conflict('That slot was just taken. Pick another slot.'); throw e; }
    const cur = get<any>('SELECT status FROM handovers WHERE order_id = ?', o.id).status;
    if (cur === 'slot_reserved') run("UPDATE handovers SET updated_at = ? WHERE order_id = ?", now(), o.id); else moveHandover(o.id, 'slot_reserved');
    if (o.conversation_id) sysMessage(o.conversation_id, `Locker slot ${slot.label} reserved (simulated station).`);
    audit(u.id, 'locker.reserved', 'order', o.id, slot.label);
    return orderJson(get<any>('SELECT * FROM orders WHERE id = ?', o.id), u.id === o.buyer_id ? 'buyer' : 'seller');
  });
});
POST('/api/orders/:id/locker/deposit', (c) => {
  const { u, o } = lockerOrder(c, intParam(c, 'id'));
  if (u.id !== o.seller_id) throw forbidden('Only the giver can deposit the item.');
  return tx(() => {
    const r = get<any>("SELECT * FROM locker_reservations WHERE order_id = ? AND status = 'reserved'", o.id);
    if (!r || r.giver_id !== u.id) throw conflict('Reserve a locker slot first.');
    if (r.expires_at < now()) throw conflict('This reservation expired. Reserve a new slot.');
    const code = String(randomInt(100000, 999999));
    run("UPDATE locker_reservations SET status = 'deposited', code = ?, deposited_at = ? WHERE id = ?", code, now(), r.id);
    moveHandover(o.id, 'deposited', { giver_confirmed_at: now() });
    if (o.conversation_id) sysMessage(o.conversation_id, 'Item deposited in the locker (simulated). The recipient can now collect it.');
    notify(o.buyer_id, `Your item "${o.listing_title}" is in the locker. Open the order for your access code.`, `/order/${o.id}`);
    return { ok: true };
  });
});
POST('/api/orders/:id/locker/collect', (c) => {
  const { u, o } = lockerOrder(c, intParam(c, 'id'));
  if (u.id !== o.buyer_id) throw forbidden('Only the intended recipient can collect the item.');
  return tx(() => {
    const r = get<any>("SELECT * FROM locker_reservations WHERE order_id = ? AND status = 'deposited'", o.id);
    if (!r || r.receiver_id !== u.id) throw conflict('Nothing has been deposited yet.');
    if (r.expires_at < now()) throw conflict('The collection window has expired. Support will contact you.');
    if (!['test_paid', 'cash_received', 'not_required'].includes(o.payment_status)) throw conflict('Complete payment first, then collect the item.');
    if (String(c.body?.code || '') !== r.code) throw bad('That access code is not correct.', 'code');
    run("UPDATE locker_reservations SET status = 'collected', code = NULL, collected_at = ? WHERE id = ?", now(), r.id);
    moveHandover(o.id, 'collected', { receiver_confirmed_at: now() });
    if (o.conversation_id) sysMessage(o.conversation_id, 'Item collected from the locker. Access is now closed.');
    tryComplete(o.id);
    return orderJson(get<any>('SELECT * FROM orders WHERE id = ?', o.id), 'buyer');
  });
});

// ---- simulated merchant delivery
POST('/api/orders/:id/delivery/advance', (c) => {
  const { u, o } = orderFor(c, intParam(c, 'id'), 'seller');
  const to = String(c.body?.to || '');
  return tx(() => {
    const cur = get<any>('SELECT * FROM orders WHERE id = ?', o.id);
    const d = get<any>('SELECT * FROM deliveries WHERE order_id = ?', o.id);
    if (!d || cur.handover_method !== 'delivery') throw bad('This order has no delivery.');
    if (cur.status !== 'reserved') throw conflict('This order is no longer active.');
    if (to === 'dispatched' && !['test_paid', 'cash_due'].includes(cur.payment_status)) throw conflict('Wait for the buyer\'s payment (or choose cash on delivery) before dispatching.');
    if (!HANDOVER_FLOW.delivery[d.status]?.includes(to)) throw conflict(`Cannot move from ${d.status} to ${to}.`);
    const t = now();
    run('UPDATE deliveries SET status = ?, updated_at = ? WHERE id = ?', to, t, d.id);
    run('INSERT INTO delivery_events(delivery_id, status, note, actor_id, created_at) VALUES (?,?,?,?,?)', d.id, to, str(c.body?.note, 'note', 200) || `Status: ${to.replace(/_/g, ' ')} (simulated)`, u.id, t);
    moveHandover(o.id, to);
    if (cur.conversation_id) sysMessage(cur.conversation_id, `Delivery update (simulated): ${to.replace(/_/g, ' ')}. Tracking ${d.tracking_id}.`);
    notify(cur.buyer_id, `Delivery ${to.replace(/_/g, ' ')} for "${cur.listing_title}".`, `/order/${o.id}`);
    if (to === 'cancelled') releaseOrder(cur, 'cancelled', u.id, 'Delivery cancelled by seller');
    tryComplete(o.id);
    return orderJson(get<any>('SELECT * FROM orders WHERE id = ?', o.id), 'seller');
  });
});
POST('/api/orders/:id/cod/confirm', (c) => {
  const { u, o } = orderFor(c, intParam(c, 'id'), 'seller');
  return tx(() => {
    const cur = get<any>('SELECT * FROM orders WHERE id = ?', o.id);
    const d = get<any>('SELECT * FROM deliveries WHERE order_id = ?', o.id);
    if (cur.payment_method !== 'cod' || cur.payment_status !== 'cash_due') throw conflict('There is no cash due on this order.');
    if (!d || d.status !== 'delivered') throw conflict('Confirm cash only after the (simulated) delivery is delivered.');
    run("UPDATE orders SET payment_status = 'cash_received', updated_at = ? WHERE id = ?", now(), o.id);
    audit(u.id, 'cod.cash_confirmed', 'order', o.id, aed(cur.total_minor));
    if (cur.conversation_id) sysMessage(cur.conversation_id, `Cash on delivery confirmed (simulated): ${aed(cur.total_minor)}.`);
    tryComplete(o.id);
    return orderJson(get<any>('SELECT * FROM orders WHERE id = ?', o.id), 'seller');
  });
});

// ---- reviews: one per reviewer per completed exchange
POST('/api/orders/:id/reviews', (c) => {
  const { u, o } = orderFor(c, intParam(c, 'id'));
  rateLimit(`review:${u.id}`, 10, 60_000);
  if (o.status !== 'completed') throw conflict('You can review once the exchange is completed.');
  const rating = Number(c.body?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad('Choose a rating from 1 to 5.', 'rating');
  const comment = str(c.body?.comment, 'comment', 300);
  if (/(\+?\d[\d\s().-]{8,}\d)|([\w.+-]+@[\w-]+\.[\w.-]+)/.test(comment)) throw bad('Please keep reviews about the exchange. Remove phone numbers or emails.', 'comment');
  const other = u.id === o.buyer_id ? o.seller_id : o.buyer_id;
  try { run('INSERT INTO reviews(order_id, reviewer_id, reviewee_id, rating, comment, created_at) VALUES (?,?,?,?,?,?)', o.id, u.id, other, rating, comment, now()); }
  catch (e: any) { if (/UNIQUE/i.test(String(e.message))) throw conflict('You have already reviewed this exchange.'); throw e; }
  notify(other, `${u.display_name} left you a review.`, `/profile/${other}`);
  return { ok: true };
});
