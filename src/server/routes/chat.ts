import { all, get, run, tx, now, plusMinutes, audit, notify } from '../db.ts';
import { GET, POST, bad, conflict, forbidden, notFound, requireUser, intParam, rateLimit, str, type Ctx, type User } from '../http.ts';
import { aed, config, isBlocked, listingJson, publicUser, sweep, sysMessage } from '../lib.ts';
import { reserveOrder, canSeeOrder, orderJson } from '../orderlib.ts';

/** Create or reuse the conversation for (listing|wanted, initiator). Parties and context are server-controlled. */
export function openConversation(a: { listingId?: number; wantedId?: number; initiator: number; owner: number; firstMessage?: string; attachListingId?: number | null }): number {
  return tx(() => {
    if (a.initiator === a.owner) throw bad('You cannot message yourself.');
    if (isBlocked(a.initiator, a.owner)) throw forbidden('You cannot start a conversation with this user.');
    let conv = a.listingId
      ? get<any>('SELECT id FROM conversations WHERE listing_id = ? AND initiator_id = ?', a.listingId, a.initiator)
      : get<any>('SELECT id FROM conversations WHERE wanted_id = ? AND initiator_id = ?', a.wantedId, a.initiator);
    let id = conv?.id as number | undefined;
    if (!id) id = run('INSERT INTO conversations(listing_id, wanted_id, initiator_id, owner_id, created_at) VALUES (?,?,?,?,?)', a.listingId ?? null, a.wantedId ?? null, a.initiator, a.owner, now()).id;
    if (a.firstMessage) sysMessage(id, a.firstMessage, 'text', null, a.initiator);
    if (a.attachListingId) sysMessage(id, 'Offered this listing', 'listing', a.attachListingId, a.initiator);
    if (a.firstMessage || a.attachListingId) notify(a.owner, `New message about "${ctxTitle(id)}".`, `/messages/${id}`);
    return id;
  });
}
const ctxTitle = (convId: number): string => {
  const r = get<any>('SELECT COALESCE(l.title, w.title) AS t FROM conversations c LEFT JOIN listings l ON l.id = c.listing_id LEFT JOIN wanted_posts w ON w.id = c.wanted_id WHERE c.id = ?', convId);
  return r?.t || 'conversation';
};

/** Participants only. Everyone else receives 404 so thread existence is not revealed. */
export function convFor(c: Ctx, id: number): { u: User; conv: any; other: number } {
  const u = requireUser(c);
  const conv = get<any>('SELECT * FROM conversations WHERE id = ?', id);
  if (!conv || (conv.initiator_id !== u.id && conv.owner_id !== u.id)) throw notFound('Conversation not found.');
  return { u, conv, other: conv.initiator_id === u.id ? conv.owner_id : conv.initiator_id };
}

POST('/api/listings/:id/conversation', (c) => {
  const u = requireUser(c);
  const l = get<any>("SELECT * FROM listings WHERE id = ? AND status IN ('active','reserved')", intParam(c, 'id'));
  if (!l) throw notFound('Listing not found.');
  rateLimit(`conv:${u.id}`, 20, 60_000);
  const msg = c.body?.message ? str(c.body.message, 'message', 1000) : '';
  return { conversation_id: openConversation({ listingId: l.id, initiator: u.id, owner: l.owner_id, firstMessage: msg || undefined }) };
});

GET('/api/conversations', (c) => {
  const u = requireUser(c);
  const rows = all<any>(`SELECT c.*, (SELECT MAX(id) FROM messages WHERE conversation_id = c.id) AS last_id FROM conversations c
    WHERE (c.initiator_id = ? OR c.owner_id = ?) ORDER BY COALESCE(last_id, 0) DESC, c.id DESC`, u.id, u.id);
  return rows.map((cv) => {
    const other = cv.initiator_id === u.id ? cv.owner_id : cv.initiator_id;
    const last = cv.last_id ? get<any>('SELECT body, kind, created_at FROM messages WHERE id = ?', cv.last_id) : null;
    const rd = get<any>('SELECT last_read_id FROM conv_reads WHERE conversation_id = ? AND user_id = ?', cv.id, u.id)?.last_read_id || 0;
    const unread = get<any>('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ? AND id > ? AND (sender_id IS NULL OR sender_id <> ?)', cv.id, rd, u.id).n;
    const ctx = cv.listing_id ? get<any>('SELECT id, title, route, price_minor FROM listings WHERE id = ?', cv.listing_id) : get<any>('SELECT id, title FROM wanted_posts WHERE id = ?', cv.wanted_id);
    return { id: cv.id, other: get('SELECT id, display_name FROM users WHERE id = ?', other), context: { type: cv.listing_id ? 'listing' : 'wanted', ...ctx }, last, unread, blocked: isBlocked(u.id, other) };
  });
});
GET('/api/conversations/unread-count', (c) => {
  const u = requireUser(c);
  return { unread: get<any>(`SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id
    WHERE (c.initiator_id = ? OR c.owner_id = ?) AND (m.sender_id IS NULL OR m.sender_id <> ?)
    AND m.id > COALESCE((SELECT last_read_id FROM conv_reads WHERE conversation_id = c.id AND user_id = ?), 0)`, u.id, u.id, u.id, u.id).n };
});

GET('/api/conversations/:id', (c) => {
  sweep();
  const { u, conv, other } = convFor(c, intParam(c, 'id'));
  const after = Number(c.query.get('after')) || 0;
  const messages = all<any>('SELECT m.id, m.sender_id, m.kind, m.body, m.ref_id, m.created_at FROM messages m WHERE conversation_id = ? AND id > ? ORDER BY id', conv.id, after);
  const offers = all<any>('SELECT * FROM offers WHERE conversation_id = ? ORDER BY rev_no', conv.id).map((o) => ({ id: o.id, rev_no: o.rev_no, proposer_id: o.proposer_id, recipient_id: o.recipient_id, amount_minor: o.amount_minor, note: o.note, status: o.status, expires_at: o.expires_at, created_at: o.created_at, resolved_at: o.resolved_at }));
  const requests = all<any>('SELECT id, requester_id, owner_id, note, status, created_at FROM donation_requests WHERE conversation_id = ?', conv.id);
  const listing = conv.listing_id ? get<any>('SELECT * FROM listings WHERE id = ?', conv.listing_id) : null;
  const wanted = conv.wanted_id ? get<any>('SELECT id, title, status, city FROM wanted_posts WHERE id = ?', conv.wanted_id) : null;
  const order = listing ? get<any>("SELECT * FROM orders WHERE conversation_id = ? OR (listing_id = ? AND buyer_id = ?) ORDER BY id DESC", conv.id, listing.id, conv.initiator_id) : null;
  const attached = messages.filter((m) => m.kind === 'listing').map((m) => get<any>("SELECT * FROM listings WHERE id = ? AND status IN ('active','reserved')", m.ref_id)).filter(Boolean).map((l) => listingJson(l, u));
  const meetings = order ? all<any>('SELECT * FROM meetings WHERE order_id = ?', order.id) : [];
  const myOrder = order && canSeeOrder(order, u) ? orderJson(order, canSeeOrder(order, u)!) : null;
  return {
    id: conv.id, me: u.id, other: publicUser(other), initiator_id: conv.initiator_id, owner_id: conv.owner_id, blocked: isBlocked(u.id, other),
    blocked_by_me: !!get('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?', u.id, other),
    listing: listing ? listingJson(listing, u) : null, listing_price_minor: listing?.price_minor ?? null, wanted, messages, offers, requests, meetings, locker_requests: lockerRequestsJson(conv.id), locker_options: lockerOptions(), order: myOrder, attached,
    last_id: get<any>('SELECT MAX(id) AS m FROM messages WHERE conversation_id = ?', conv.id).m || 0,
  };
});
POST('/api/conversations/:id/read', (c) => {
  const { u, conv } = convFor(c, intParam(c, 'id'));
  const last = get<any>('SELECT MAX(id) AS m FROM messages WHERE conversation_id = ?', conv.id).m || 0;
  run('INSERT INTO conv_reads(conversation_id, user_id, last_read_id) VALUES (?,?,?) ON CONFLICT(conversation_id, user_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)', conv.id, u.id, last);
  return { ok: true };
});
POST('/api/conversations/:id/messages', (c) => {
  const { u, conv, other } = convFor(c, intParam(c, 'id'));
  rateLimit(`msg:${u.id}`, 30, 60_000);
  if (isBlocked(u.id, other)) throw forbidden('You cannot send messages in this conversation.');
  const body = str(c.body?.body, 'body', 1000, { required: true });
  const id = sysMessage(conv.id, body, 'text', null, u.id);
  notify(other, `New message from ${u.display_name} about "${ctxTitle(conv.id)}".`, `/messages/${conv.id}`);
  return { id };
});

// ---- offers & counteroffers (private negotiation; no public auction)
const parseAmount = (v: unknown, asking: number): number => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[, ]/g, ''));
  const minor = Math.round(n * 100);
  if (!Number.isFinite(n) || minor <= 0) throw bad('Enter an amount in AED greater than 0.', 'amount');
  if (minor > asking) throw bad(`Offers cannot be higher than the asking price (${aed(asking)}).`, 'amount');
  return minor;
};
POST('/api/conversations/:id/offers', (c) => {
  sweep();
  const { u, conv, other } = convFor(c, intParam(c, 'id'));
  if (!conv.listing_id) throw bad('Offers are only available on listings.');
  if (conv.initiator_id !== u.id) throw forbidden('Only the interested buyer can start an offer. As the seller, you can counter an offer you received.');
  const l = get<any>('SELECT * FROM listings WHERE id = ?', conv.listing_id);
  if (l.route !== 'sell') throw bad('This item is free. Use "Request item" instead.');
  if (l.status !== 'active') throw conflict('This item is not available for offers right now.');
  if (isBlocked(u.id, other)) throw forbidden('You cannot make an offer to this user.');
  rateLimit(`offer:${u.id}`, 15, 60_000);
  const amount = parseAmount(c.body?.amount, l.price_minor);
  return tx(() => {
    if (get("SELECT 1 FROM offers WHERE conversation_id = ? AND status = 'open'", conv.id)) throw conflict('There is already an open offer in this conversation. Withdraw it first.');
    const rev = (get<any>('SELECT MAX(rev_no) AS m FROM offers WHERE conversation_id = ?', conv.id).m || 0) + 1;
    const prev = get<any>('SELECT id FROM offers WHERE conversation_id = ? ORDER BY rev_no DESC', conv.id);
    const o = run('INSERT INTO offers(listing_id, conversation_id, rev_no, proposer_id, recipient_id, amount_minor, note, supersedes_id, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
      l.id, conv.id, rev, u.id, other, amount, str(c.body?.note, 'note', 300), prev?.id ?? null, plusMinutes(config.offerTtlHours * 60), now());
    sysMessage(conv.id, `Offer ${aed(amount)}`, 'offer', o.id, u.id);
    notify(other, `${u.display_name} offered ${aed(amount)} for "${l.title}".`, `/messages/${conv.id}`);
    audit(u.id, 'offer.made', 'offer', o.id, aed(amount));
    return { offer_id: o.id };
  });
});

POST('/api/offers/:id/respond', (c) => {
  sweep();
  const u = requireUser(c);
  const action = String(c.body?.action || '');
  return tx(() => {
    const o = get<any>('SELECT * FROM offers WHERE id = ?', intParam(c, 'id'));
    if (!o || (o.proposer_id !== u.id && o.recipient_id !== u.id)) throw notFound('Offer not found.');
    const conv = get<any>('SELECT * FROM conversations WHERE id = ?', o.conversation_id);
    const other = o.proposer_id === u.id ? o.recipient_id : o.proposer_id;
    if (o.status !== 'open') throw conflict(`This offer is no longer open (it was ${o.status}). Refresh to see the latest.`, { offer_status: o.status });
    const latest = get<any>('SELECT id FROM offers WHERE conversation_id = ? ORDER BY rev_no DESC', o.conversation_id);
    if (latest.id !== o.id) throw conflict('A newer revision exists. Refresh to see the latest.');
    const t = now();
    const l = get<any>('SELECT * FROM listings WHERE id = ?', o.listing_id);
    if (isBlocked(u.id, other)) throw forbidden('You cannot respond to this user.');
    if (action === 'withdraw') {
      if (o.proposer_id !== u.id) throw forbidden('Only the person who made this proposal can withdraw it.');
      run("UPDATE offers SET status = 'withdrawn', resolved_at = ? WHERE id = ?", t, o.id);
      sysMessage(conv.id, `${u.display_name} withdrew the offer of ${aed(o.amount_minor)}.`);
      return { status: 'withdrawn' };
    }
    if (o.recipient_id !== u.id) throw forbidden('Only the person this proposal was sent to can respond to it.');
    if (action === 'decline') {
      run("UPDATE offers SET status = 'declined', resolved_at = ? WHERE id = ?", t, o.id);
      sysMessage(conv.id, `${u.display_name} declined ${aed(o.amount_minor)}.`);
      notify(other, `${u.display_name} declined your ${aed(o.amount_minor)} proposal.`, `/messages/${conv.id}`);
      return { status: 'declined' };
    }
    if (action === 'counter') {
      if (l.status !== 'active') throw conflict('This item is not available any more.');
      const amount = parseAmount(c.body?.amount, l.price_minor);
      if (amount === o.amount_minor) throw bad('A counteroffer must differ from the current amount.', 'amount');
      run("UPDATE offers SET status = 'countered', resolved_at = ? WHERE id = ?", t, o.id);
      const n = run('INSERT INTO offers(listing_id, conversation_id, rev_no, proposer_id, recipient_id, amount_minor, note, supersedes_id, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        l.id, conv.id, o.rev_no + 1, u.id, other, amount, str(c.body?.note, 'note', 300), o.id, plusMinutes(config.offerTtlHours * 60), t);
      sysMessage(conv.id, `Counteroffer ${aed(amount)}`, 'offer', n.id, u.id);
      notify(other, `${u.display_name} countered with ${aed(amount)}.`, `/messages/${conv.id}`);
      audit(u.id, 'offer.countered', 'offer', n.id, aed(amount));
      return { status: 'countered', offer_id: n.id };
    }
    if (action === 'accept') {
      const buyer = get<any>('SELECT * FROM users WHERE id = ?', conv.initiator_id);
      const r = reserveOrder({ listingId: l.id, buyer, itemMinor: o.amount_minor, offerId: o.id, conversationId: conv.id });
      run("UPDATE offers SET status = 'accepted', resolved_at = ? WHERE id = ?", t, o.id);
      sysMessage(conv.id, `${u.display_name} accepted ${aed(o.amount_minor)}. Price locked.`);
      audit(u.id, 'offer.accepted', 'offer', o.id, aed(o.amount_minor));
      notify(other, `${u.display_name} accepted ${aed(o.amount_minor)} for "${l.title}".`, `/order/${r.order.id}`);
      return { status: 'accepted', order_id: r.order.id };
    }
    throw bad('Choose accept, decline, counter or withdraw.', 'action');
  });
});

// ---- donation requests (zero-price, owner acceptance)
POST('/api/conversations/:id/request', (c) => {
  sweep();
  const { u, conv, other } = convFor(c, intParam(c, 'id'));
  if (!conv.listing_id || conv.initiator_id !== u.id) throw forbidden('Only the person interested in the item can request it.');
  const l = get<any>('SELECT * FROM listings WHERE id = ?', conv.listing_id);
  if (l.route !== 'donate') throw bad('This item is for sale. Use Buy now or Make an offer.');
  if (l.status !== 'active') throw conflict('This item is not available right now.');
  if (isBlocked(u.id, other)) throw forbidden('You cannot request from this user.');
  return tx(() => {
    if (get("SELECT 1 FROM donation_requests WHERE conversation_id = ? AND status = 'pending'", conv.id)) throw conflict('You already have a pending request for this item.');
    const r = run('INSERT INTO donation_requests(listing_id, conversation_id, requester_id, owner_id, note, created_at) VALUES (?,?,?,?,?,?)', l.id, conv.id, u.id, other, str(c.body?.note, 'note', 300), now());
    sysMessage(conv.id, 'Requested this item', 'request', r.id, u.id);
    notify(other, `${u.display_name} requested "${l.title}".`, `/messages/${conv.id}`);
    return { request_id: r.id };
  });
});
POST('/api/requests/:id/respond', (c) => {
  sweep();
  const u = requireUser(c);
  return tx(() => {
    const r = get<any>('SELECT * FROM donation_requests WHERE id = ?', intParam(c, 'id'));
    if (!r || (r.requester_id !== u.id && r.owner_id !== u.id)) throw notFound('Request not found.');
    if (r.status !== 'pending') throw conflict(`This request is no longer pending (${r.status}).`);
    const action = String(c.body?.action || ''); const t = now(); const other = r.requester_id === u.id ? r.owner_id : r.requester_id;
    if (action === 'withdraw') {
      if (r.requester_id !== u.id) throw forbidden('Only the requester can withdraw.');
      run("UPDATE donation_requests SET status = 'withdrawn', resolved_at = ? WHERE id = ?", t, r.id); sysMessage(r.conversation_id, `${u.display_name} withdrew the request.`); return { status: 'withdrawn' };
    }
    if (r.owner_id !== u.id) throw forbidden('Only the donor can accept or decline.');
    if (action === 'decline') { run("UPDATE donation_requests SET status = 'declined', resolved_at = ? WHERE id = ?", t, r.id); sysMessage(r.conversation_id, `${u.display_name} declined the request.`); notify(other, `Your request was declined.`, `/messages/${r.conversation_id}`); return { status: 'declined' }; }
    if (action === 'accept') {
      const buyer = get<any>('SELECT * FROM users WHERE id = ?', r.requester_id);
      const res = reserveOrder({ listingId: r.listing_id, buyer, conversationId: r.conversation_id });
      run("UPDATE donation_requests SET status = 'accepted', resolved_at = ? WHERE id = ?", t, r.id);
      sysMessage(r.conversation_id, `${u.display_name} accepted the request. Free collection.`);
      return { status: 'accepted', order_id: res.order.id };
    }
    throw bad('Choose accept, decline or withdraw.', 'action');
  });
});

const fmtDubai = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) + ' GST';
// ---- locker pickup requests inside a conversation (simulated lockers; no hardware)
/** Three active stations plus fixed Dubai-time slots for the next three days. The server only accepts values from this list. */
export function lockerOptions(): { stations: any[]; slots: string[] } {
  const stations = all<any>('SELECT id, name, city, address FROM locker_stations WHERE active = 1 ORDER BY id LIMIT 3');
  const dubai = new Date(Date.now() + 4 * 3600e3); const slots: string[] = [];
  for (let d = 0; d < 3; d++) for (const h of [10, 14, 18]) {
    const t = Date.UTC(dubai.getUTCFullYear(), dubai.getUTCMonth(), dubai.getUTCDate() + d, h - 4, 0, 0);
    if (t > Date.now() + 2 * 3600e3) slots.push(new Date(t).toISOString());
  }
  return { stations, slots };
}
const lockerRequestsJson = (convId: number) => all<any>(`SELECT r.id, r.requester_id, r.responder_id, r.status, r.station_id, r.slot_at, r.note, r.created_at, r.updated_at, s.name AS station_name, s.city AS station_city, s.address AS station_address
  FROM locker_requests r LEFT JOIN locker_stations s ON s.id = r.station_id WHERE r.conversation_id = ? ORDER BY r.id`, convId);

POST('/api/conversations/:id/locker-requests', (c) => {
  const { u, conv, other } = convFor(c, intParam(c, 'id'));
  rateLimit(`lreq:${u.id}`, 10, 60_000);
  if (isBlocked(u.id, other)) throw forbidden('You cannot send requests in this conversation.');
  const note = c.body?.note ? str(c.body.note, 'note', 200) : '';
  return tx(() => {
    if (get("SELECT 1 FROM locker_requests WHERE conversation_id = ? AND status IN ('requested','proposed')", conv.id)) throw conflict('There is already an open locker request in this conversation.');
    const id = run("INSERT INTO locker_requests(conversation_id, requester_id, responder_id, status, note, created_at, updated_at) VALUES (?,?,?,'requested',?,?,?)", conv.id, u.id, other, note, now(), now()).id;
    sysMessage(conv.id, 'Requested a locker pickup', 'locker', id, u.id);
    notify(other, `${u.display_name} asked to use a locker for "${ctxTitle(conv.id)}".`, `/messages/${conv.id}`);
    return { id };
  });
});

POST('/api/locker-requests/:id/respond', (c) => {
  const u = requireUser(c);
  const r = get<any>('SELECT * FROM locker_requests WHERE id = ?', intParam(c, 'id'));
  if (!r || (r.requester_id !== u.id && r.responder_id !== u.id)) throw notFound('Locker request not found.');
  const other = r.requester_id === u.id ? r.responder_id : r.requester_id;
  const action = String(c.body?.action || '');
  if (isBlocked(u.id, other)) throw forbidden('You cannot respond in this conversation.');
  const open = r.status === 'requested' || r.status === 'proposed';
  const say = (t: string) => sysMessage(r.conversation_id, t, 'system', null, null);
  return tx(() => {
    if (action === 'propose') {
      if (r.responder_id !== u.id || r.status !== 'requested') throw conflict('Only the person asked can choose a locker and time, and only while the request is open.');
      const opt = lockerOptions(); const sid = Number(c.body?.station_id); const slot = String(c.body?.slot_at || '');
      const st = opt.stations.find((x) => x.id === sid); if (!st) throw bad('Choose one of the three lockers.', 'station_id');
      if (!opt.slots.includes(slot)) throw bad('Choose one of the available time slots.', 'slot_at');
      run("UPDATE locker_requests SET status = 'proposed', station_id = ?, slot_at = ?, updated_at = ? WHERE id = ?", st.id, slot, now(), r.id);
      say(`${u.display_name} chose ${st.name} (${st.city}), ${fmtDubai(slot)}. Waiting for confirmation.`);
      notify(other, `${u.display_name} picked a locker and time. Please confirm.`, `/messages/${r.conversation_id}`);
    } else if (action === 'accept') {
      if (r.requester_id !== u.id || r.status !== 'proposed') throw conflict('Only the person who asked can accept, after a locker and time were chosen.');
      run("UPDATE locker_requests SET status = 'accepted', updated_at = ? WHERE id = ?", now(), r.id);
      const st = get<any>('SELECT name, city FROM locker_stations WHERE id = ?', r.station_id);
      say(`Locker pickup confirmed: ${st.name} (${st.city}), ${fmtDubai(r.slot_at)}.`);
      notify(other, `${u.display_name} confirmed the locker pickup.`, `/messages/${r.conversation_id}`);
    } else if (action === 'decline') {
      if (!open || (r.status === 'requested' && r.responder_id !== u.id) || (r.status === 'proposed' && r.requester_id !== u.id)) throw conflict('This request cannot be declined by you right now.');
      run("UPDATE locker_requests SET status = 'declined', updated_at = ? WHERE id = ?", now(), r.id);
      say(`${u.display_name} declined the locker pickup. You can send a new request.`);
    } else if (action === 'cancel') {
      if (!(open || r.status === 'accepted')) throw conflict('Nothing to cancel.');
      if (r.status !== 'accepted' && r.requester_id !== u.id && r.status === 'requested') throw forbidden('Only the person who asked can cancel an open request.');
      run("UPDATE locker_requests SET status = 'cancelled', updated_at = ? WHERE id = ?", now(), r.id);
      say(`${u.display_name} cancelled the locker pickup.`);
    } else throw bad('Unknown action.', 'action');
    return { ok: true, request: lockerRequestsJson(r.conversation_id).find((x) => x.id === r.id) };
  });
});
