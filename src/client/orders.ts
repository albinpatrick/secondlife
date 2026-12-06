import { html, raw, Raw, page, on, onForm, onChange, get, post, state, aed, esc, icon, toast, navigate, refresh, fmtDateTime, fmtDate, formData, showError, clearErrors, dubaiLocalToIso, opts, api } from './core.js';
import { photo } from './market.js';

const PAY_CLASS: Record<string, string> = { test_paid: 'good', cash_received: 'good', failed: 'bad', cancelled: 'bad', cash_due: 'warn', awaiting_payment: 'warn', processing: 'warn', not_required: '', none: '' };
const HSTEP: Record<string, string> = { pending_arrangement: 'Arrange a meeting', scheduled: 'Meeting scheduled', pending_slot: 'Reserve a locker slot', slot_reserved: 'Slot reserved', deposited: 'Deposited', collected: 'Collected', booked: 'Booked', dispatched: 'Dispatched', out_for_delivery: 'Out for delivery', delivered: 'Delivered', completed: 'Completed', cancelled: 'Cancelled', disputed: 'In dispute', failed: 'Failed', exception: 'Needs admin review' };
const chip = (t: string, cls = '') => html`<span class="chip ${cls}">${t}</span>`;
const breakdown = (o: any) => html`<table class="table breakdown"><caption class="sr-only">Price breakdown</caption><tbody><tr><th scope="row">Item${o.offer_id ? ' (agreed price, locked)' : ''}</th><td>${aed(o.item_minor) || 'AED 0'}</td></tr>${o.delivery_fee_minor ? html`<tr><th scope="row">Delivery fee (simulated)</th><td>${aed(o.delivery_fee_minor)}</td></tr>` : ''}<tr class="total"><th scope="row">Total</th><td>${o.total_minor ? aed(o.total_minor) : 'Free'} <span class="muted small">${o.currency}</span></td></tr></tbody></table>`;
const receipt = (o: any) => ['test_paid', 'cash_received'].includes(o.payment_status) ? html`<section class="panel receipt" aria-label="Receipt"><p class="stamp">${o.payment_status === 'test_paid' ? 'TEST RECEIPT · no real money moved' : 'SIMULATED CASH RECEIPT · no real money moved'}</p><p>Order #${o.id} · ${o.listing_title}</p>${breakdown(o)}<p class="muted small">${o.payment_status === 'test_paid' ? 'Paid with test checkout' : 'Cash collected on delivery (simulated)'} · ${fmtDateTime(o.completed_at || new Date().toISOString())}. This is a demonstration receipt, not a tax invoice.</p></section>` : '';

page('/orders', async () => {
  const list = await get('/api/orders'); const mine = (r: string) => list.filter((o: any) => o.role === r);
  const row = (o: any) => html`<article class="panel row-card"><img src="${o.photo || '/img/illus/accessories.svg'}" alt=""><div class="grow"><h3><a href="/order/${o.id}" data-link>${o.listing_title}</a></h3><p>${chip(o.status_label)} ${o.payment_status !== 'not_required' ? chip(o.payment_label, PAY_CLASS[o.payment_status]) : chip('Free')} ${o.handover ? chip(o.handover.status_label) : ''}</p><p class="muted small">${o.total_minor ? aed(o.total_minor) : 'Free'} · ${o.role === 'buyer' ? `from ${o.seller.display_name}` : `to ${o.buyer.display_name}`} · ${fmtDate(o.created_at)}</p></div><a class="btn" href="/order/${o.id}" data-link>Open</a></article>`;
  return { title: 'Orders & handovers', html: html`<section><h1>Offers, orders and handovers</h1><p class="lede">Reservations, payments and handovers for items you are buying, receiving, selling or donating. Negotiations live in <a href="/messages" data-link>Messages</a>.</p>
    <h2>Buying &amp; receiving</h2>${mine('buyer').length ? mine('buyer').map(row) : html`<p class="muted">Nothing yet.</p>`}<h2>Selling &amp; donating</h2>${mine('seller').length ? mine('seller').map(row) : html`<p class="muted">Nothing yet.</p>`}</section>` };
}, { auth: true });

let pollTimer: any = null;
page('/order/:id', async (p, q) => {
  const o = await get(`/api/orders/${p.id}`); const lockers = o.handover?.method === 'locker' && o.status === 'reserved' && !o.locker?.slot ? await get('/api/lockers') : null;
  const buyer = o.role === 'buyer'; const seller = o.role === 'seller'; const reserved = o.status === 'reserved'; const h = o.handover; const free = o.listing_route === 'donate';
  const paid = ['test_paid', 'cash_received', 'not_required'].includes(o.payment_status);
  const stepChoose = buyer && reserved && !['test_paid', 'cash_received', 'processing'].includes(o.payment_status) ? handoverForm(o) : '';
  const demo = state.config.demoMode && reserved ? html`<details class="panel presenter"><summary>Presenter controls</summary><p class="muted small">Simulates time passing.</p><button class="btn ghost" data-act="demo-expire" data-id="${o.id}">Expire reservation now</button> ${h?.method === 'locker' ? html`<button class="btn ghost" data-act="demo-expire-locker" data-id="${o.id}">Expire locker window now</button>` : ''}</details>` : '';
  const out = html`<section class="order">
  ${q.get('checkout') ? html`<p class="banner" role="status">${q.get('checkout') === 'return' ? 'You returned from checkout. Payment status below comes from our server and only changes after a verified payment confirmation.' : 'Checkout was cancelled. Your item stays reserved for a short time.'} <button class="link" data-act="reload">Refresh status</button></p>` : ''}
  <nav class="crumbs"><a href="/orders" data-link>Orders &amp; handovers</a> / <span>Order #${o.id}</span></nav>
  <div class="order-head panel"><img src="${o.photo || '/img/illus/accessories.svg'}" alt=""><div class="grow"><h1>${o.listing_title}</h1>
    <p>${chip(o.status_label, o.status === 'completed' ? 'good' : o.status === 'cancelled' || o.status === 'expired' ? 'bad' : o.status === 'disputed' ? 'warn' : '')} ${free ? chip('Free item') : chip(o.payment_label, PAY_CLASS[o.payment_status])}${h ? chip('Handover: ' + (HSTEP[h.status] || h.status)) : ''}${o.refund_status !== 'none' ? chip(o.refund_status === 'test_refund_due' ? 'Test refund due' : 'Test refunded', 'warn') : ''}</p>
    <p class="muted">${buyer ? `You are ${free ? 'receiving from' : 'buying from'} <a href="/profile/${o.seller.id}" data-link>${o.seller.display_name}</a>` : `${free ? 'Donating' : 'Selling'} to <a href="/profile/${o.buyer.id}" data-link>${o.buyer.display_name}</a>`}${o.status === 'completed' ? '' : html` · <a href="/listing/${o.listing_id}" data-link>View listing</a>`}${o.conversation_id ? html` · <a href="/messages/${o.conversation_id}" data-link>Open conversation</a>` : ''}</p>
    ${reserved && !paid ? html`<p class="timer">Reserved until <strong>${fmtDateTime(o.reserved_until)}</strong> unless a payment is in progress.</p>` : ''}${o.cancel_reason ? html`<p class="note">${o.cancel_reason}</p>` : ''}</div>${breakdown(o)}</div>
  ${stepChoose}
  ${reserved && h ? paymentPanel(o, buyer) : ''}${reserved && h?.method === 'meeting' ? meetingPanel(o) : ''}${reserved && h?.method === 'locker' ? lockerPanel(o, lockers) : ''}${h?.method === 'delivery' && o.delivery ? deliveryPanel(o, seller) : ''}
  ${o.status === 'completed' ? reviewPanel(o) : ''}${receipt(o)}${demo}
  ${(reserved || o.status === 'disputed') ? html`<div class="panel danger-zone"><h2>Problems?</h2><div class="row-actions"><button class="btn ghost" data-act="order-cancel" data-id="${o.id}">Cancel reservation</button>${reserved ? html`<button class="btn ghost" data-act="order-dispute" data-id="${o.id}" data-k="no_show">Report no-show</button><button class="btn ghost" data-act="order-dispute" data-id="${o.id}" data-k="dispute">Report a problem</button>` : ''}</div>${o.payment_status === 'test_paid' ? html`<p class="muted small">Cancelling after a test payment creates a (simulated) refund for admin to record.</p>` : ''}</div>` : ''}
  <dialog id="dlg" class="dialog"></dialog></section>`;
  return { title: `Order #${o.id}`, html: out, after: () => { clearInterval(pollTimer); if (q.get('checkout') === 'return' && o.payment_status === 'processing') { let n = 0; pollTimer = setInterval(async () => { if (++n > 6) return clearInterval(pollTimer); const x = await get(`/api/orders/${o.id}`); if (x.payment_status !== 'processing') { clearInterval(pollTimer); refresh(); } }, 3000); } } };
}, { auth: true });

function handoverForm(o: any): Raw {
  const l = o.listing; const free = o.listing_route === 'donate'; const m: string[] = l.handover_methods.filter((x: string) => !(free && x === 'delivery'));
  const cur = o.handover_method || m[0]; const u = state.user;
  const label: Record<string, string> = { meeting: 'Scheduled public meeting', locker: 'Simulated locker', delivery: `Simulated merchant delivery (+${aed(l.delivery_fee_minor)})` };
  return html`<form class="panel" data-form="handover" data-id="${o.id}" data-item="${o.item_minor}" data-fee="${l.delivery_fee_minor}"><h2>1. Choose how to receive it</h2><p class="muted">Review all fees before paying. Free handovers: meeting and locker.</p>
    <div class="options">${m.map((x) => html`<label class="option"><input type="radio" name="method" value="${x}" ${x === cur ? raw('checked') : ''}><span><strong>${label[x]}</strong></span></label>`)}</div>
    <div id="delivery-fields" ${cur === 'delivery' ? '' : raw('hidden')}>
      <div class="field"><label for="d-area">Delivery area</label><select id="d-area" name="area">${opts(l.delivery_areas.map((a: string) => [a, a] as [string, string]), u.delivery_area, 'Choose area')}</select><p class="hint">The seller delivers to: ${l.delivery_areas.join(', ')}.</p></div>
      <label class="check"><input type="checkbox" name="use_demo_address" ${u.delivery_address ? '' : raw('checked')}> Use the sample delivery address${u.delivery_address ? ' instead of my profile address' : ''} (fake address)</label>
      ${l.cod_enabled ? html`<label class="check"><input type="checkbox" name="cod"> Pay cash on delivery (simulated). Full amount due at the door.</label>` : ''}</div>
    <p class="total-preview" id="total-preview" aria-live="polite">Total: <strong>${o.total_minor ? aed(o.total_minor) : 'Free'}</strong></p>
    <button class="btn primary">${o.handover_method ? 'Update handover' : 'Confirm handover choice'}</button></form>`;
}
onChange('handover-change', () => {});
document.addEventListener('change', (e) => {
  const f = (e.target as HTMLElement).closest('form[data-form="handover"]') as HTMLFormElement | null; if (!f) return;
  const fd = new FormData(f); const m = fd.get('method'); (document.getElementById('delivery-fields') as HTMLElement).hidden = m !== 'delivery';
  const fee = m === 'delivery' ? Number(f.dataset.fee) : 0; document.getElementById('total-preview')!.innerHTML = `Total: <strong>${aed(Number(f.dataset.item) + fee) || 'Free'}</strong>${fee ? ` (item ${aed(Number(f.dataset.item))} + delivery ${aed(fee)})` : ''}${m === 'delivery' && fd.get('cod') ? ' · cash on delivery' : ''}`;
});
onForm('handover', async (f) => {
  clearErrors(f); const d = formData(f);
  try { await post(`/api/orders/${f.dataset.id}/handover`, { method: d.method, area: d.area || undefined, use_demo_address: !!d.use_demo_address, payment_method: d.cod ? 'cod' : 'online' }); toast('Handover choice saved'); refresh(); } catch (e) { showError(f, e); }
});

function paymentPanel(o: any, buyer: boolean): Raw {
  if (o.listing_route === 'donate') return html`<section class="panel"><h2>2. Payment</h2><p>No payment needed. Free collection.</p></section>`;
  const ps = o.payment_status;
  return html`<section class="panel"><h2>2. Payment</h2><p>${chip(o.payment_label, PAY_CLASS[ps])}</p>
  ${o.payment_method === 'cod' ? html`<p>Cash on delivery (simulated): <strong>${aed(o.total_minor)}</strong> is due at delivery. The order stays “cash due” until the seller confirms both delivery and cash collection.</p>`
  : buyer && ['awaiting_payment', 'failed', 'cancelled', 'processing'].includes(ps) ? html`<p class="muted">${state.config.stripe ? 'Stripe Checkout (test mode) opens in a hosted page.' : 'Test checkout: choose Success, Declined or Cancelled. No card details are ever requested.'}</p><button class="btn primary" data-act="pay" data-id="${o.id}">${ps === 'processing' ? 'Resume checkout' : ps === 'awaiting_payment' ? 'Pay with test checkout' : 'Try test checkout again'}</button>`
  : ps === 'test_paid' ? html`<p>Test payment received. No real money moved.</p>` : html`<p class="muted">Waiting for the buyer to pay.</p>`}</section>`;
}
on('pay', async (el) => { const r = await post(`/api/orders/${el.dataset.id}/checkout`); if (r.url?.startsWith('/')) navigate(r.url); else location.href = r.url; });

function meetingPanel(o: any): Raw {
  const h = o.handover; const me = state.user.id; const iGiver = o.role === 'seller';
  const next = state.config.meeting_points;
  const pend = o.meetings.filter((m: any) => m.status === 'proposed');
  return html`<section class="panel"><h2>3. Public meeting</h2>
  ${h.status === 'scheduled' ? html`<div class="scheduled"><p><strong>Scheduled:</strong> ${fmtDateTime(h.meeting_at)}<br>${h.meeting_place}</p><p class="muted small">Visible only to you, the other party and authorised support.</p>
     <p>Handover confirmations: giver ${h.giver_confirmed_at ? '✓ confirmed' : 'not yet'} · receiver ${h.receiver_confirmed_at ? '✓ confirmed' : 'not yet'}</p>
     <div class="row-actions"><button class="btn primary" data-act="confirm-meeting" data-id="${o.id}">${(iGiver ? h.giver_confirmed_at : h.receiver_confirmed_at) ? 'You confirmed' : 'Confirm the handover happened'}</button><button class="btn ghost" data-act="meeting-cancel" data-id="${o.meetings.find((m: any) => m.status === 'accepted')?.id}">Cancel meeting</button></div>
     ${['test_paid', 'cash_received', 'not_required'].includes(o.payment_status) ? '' : html`<p class="note">The exchange completes when both of you confirm and the test payment is done.</p>`}</div>` : ''}
  ${pend.map((m: any) => html`<div class="card-msg"><strong>Proposal:</strong> ${fmtDateTime(m.at)} · ${m.place}<br><span class="muted small">${m.proposer_id === me ? 'Waiting for the other person' : 'Proposed by the other person'}</span>${m.proposer_id !== me ? html`<div class="cm-actions"><button class="btn primary" data-act="meeting-accept" data-id="${m.id}">Accept</button><button class="btn" data-act="meeting-decline" data-id="${m.id}">Decline</button></div>` : html`<div class="cm-actions"><button class="btn ghost" data-act="meeting-cancel" data-id="${m.id}">Withdraw</button></div>`}</div>`)}
  <form data-form="meeting-propose" data-id="${o.id}"><h3>${h.status === 'scheduled' ? 'Propose a new time' : 'Propose a time and place'}</h3><div class="form-grid">
    <div class="field"><label for="m-at">Date and time (Dubai time)</label><input id="m-at" name="at" type="datetime-local" required></div>
    <div class="field"><label for="m-place">Public meeting point</label><select id="m-place" name="place" required>${opts(next.map((m: any) => [m.name, `${m.name} (${m.city})`] as [string, string]), null, 'Choose a place')}</select></div></div>
    <p class="hint">Meet in a public place and bring only what you need. Choose one of the listed public places.</p><button class="btn">Send proposal</button></form></section>`;
}
onForm('meeting-propose', async (f) => { clearErrors(f); const d = formData(f); try { await post(`/api/orders/${f.dataset.id}/meetings`, { at: d.at ? dubaiLocalToIso(d.at) : '', place: d.place }); toast('Proposal sent'); refresh(); } catch (e) { showError(f, e); } });
on('meeting-accept', async (el) => { await post(`/api/meetings/${el.dataset.id}/respond`, { action: 'accept' }); toast('Meeting confirmed'); refresh(); });
on('meeting-decline', async (el) => { await post(`/api/meetings/${el.dataset.id}/respond`, { action: 'decline' }); refresh(); });
on('meeting-cancel', async (el) => { await post(`/api/meetings/${el.dataset.id}/respond`, { action: 'cancel' }); toast('Cancelled'); refresh(); });
on('confirm-meeting', async (el) => { const r = await post(`/api/orders/${el.dataset.id}/confirm`); toast(r.completed ? 'Exchange completed' : r.waiting_for_payment ? 'Confirmed. Waiting for payment.' : 'Confirmed. Waiting for the other person.'); refresh(); });

function lockerPanel(o: any, stations: any[] | null): Raw {
  const l = o.locker; const giver = o.role === 'seller'; const h = o.handover;
  return html`<section class="panel sim"><h2>3. Locker handover <span class="chip warn">SIMULATION · no hardware</span></h2>
  ${!l || ['cancelled', 'expired'].includes(l.status) ? html`<p>Reserve an available slot at a locker station. ${giver ? 'You will deposit the item.' : 'The giver will deposit the item, then you collect it.'}</p>
    ${(stations || []).map((s: any) => html`<fieldset><legend>${s.name} · ${s.city}</legend><p class="muted small">${s.address}</p><div class="slots">${s.slots.map((sl: any) => html`<button class="btn ${sl.available ? '' : 'ghost'}" ${sl.available ? '' : raw('disabled')} data-act="locker-reserve" data-id="${o.id}" data-slot="${sl.id}">Slot ${sl.label}${sl.available ? '' : ' (taken)'}</button>`)}</div></fieldset>`)}`
  : html`<p><strong>${l.station}</strong> · slot <strong>${l.slot}</strong> · ${l.status === 'reserved' ? 'reserved' : l.status}<br><span class="muted small">${l.station_address}. Window ends ${fmtDateTime(l.expires_at)}.</span></p>
    ${l.status === 'reserved' ? (giver ? html`<button class="btn primary" data-act="locker-deposit" data-id="${o.id}">Deposit item</button>` : html`<p class="note">Waiting for the giver to deposit the item. Your access code appears here after that.</p>`) : ''}
    ${l.status === 'deposited' ? (giver ? html`<p class="note">Item deposited. Waiting for the recipient to collect it.</p>` : html`<p>Your one-time access code (valid until the window ends): <strong class="code" aria-label="Access code">${l.code}</strong></p>${['test_paid', 'cash_received', 'not_required'].includes(o.payment_status) ? '' : html`<p class="note">Complete payment first, then collect.</p>`}<form data-form="locker-collect" data-id="${o.id}" class="inline-form"><div class="field"><label for="lc">Enter code to open the locker</label><input id="lc" name="code" inputmode="numeric" maxlength="6" value="${l.code || ''}" required></div><button class="btn primary">Open locker and collect</button></form>`) : ''}
    ${l.status === 'exception' ? html`<p class="note">The window ended with an item inside. An admin will resolve this. The slot stays locked until then.</p>` : ''}
    ${l.status === 'reserved' && !giver ? '' : ''}${['reserved'].includes(l.status) ? html`<button class="link" data-act="locker-change" data-id="${o.id}">Choose a different slot</button>` : ''}`}
  <p class="muted small">Simulated station: no RFID or lockers exist. Actions are bound to this order, slot and your account.</p></section>`;
}
on('locker-reserve', async (el) => { await post(`/api/orders/${el.dataset.id}/locker/reserve`, { slot_id: Number(el.dataset.slot) }); toast('Slot reserved'); refresh(); });
on('locker-change', async (el) => { const s = await get('/api/lockers'); const d = document.createElement('dialog'); d.className = 'dialog'; d.innerHTML = `<h2>Choose a different slot</h2>${s.map((st: any) => `<p><strong>${esc(st.name)}</strong></p><p>${st.slots.filter((x: any) => x.available).map((x: any) => `<button class="btn" data-act="locker-reserve" data-id="${el.dataset.id}" data-slot="${x.id}">${esc(st.city)} · ${esc(x.label)}</button>`).join(' ')}</p>`).join('')}<p><button class="btn ghost" data-act="close-dialog">Close</button></p>`; document.body.appendChild(d); d.showModal(); });
on('locker-deposit', async (el) => { await post(`/api/orders/${el.dataset.id}/locker/deposit`); toast('Deposit recorded'); refresh(); });
onForm('locker-collect', async (f) => { clearErrors(f); try { const r = await post(`/api/orders/${f.dataset.id}/locker/collect`, { code: formData(f).code }); toast(r.status === 'completed' ? 'Collected. Exchange complete.' : 'Collected'); refresh(); } catch (e) { showError(f, e); } });

function deliveryPanel(o: any, seller: boolean): Raw {
  const d = o.delivery; const flow: Record<string, string[]> = { booked: ['dispatched'], dispatched: ['out_for_delivery'], out_for_delivery: ['delivered'] };
  const nextLabel: Record<string, string> = { dispatched: 'Record dispatch', out_for_delivery: 'Mark out for delivery', delivered: 'Mark delivered' };
  return html`<section class="panel sim"><h2>3. Merchant delivery <span class="chip warn">SIMULATION · no courier</span></h2>
  <p>Tracking ID: <strong class="code sm">${d.tracking_id}</strong> <span class="muted small">(synthetic)</span> · Status: ${chip(HSTEP[d.status] || d.status)}</p>
  <p class="small">Deliver to: ${d.area}<br>${d.address}<br><span class="muted">Address visible only to the buyer, the seller and authorised support.</span></p>
  <ol class="timeline">${d.events.map((e: any) => html`<li><strong>${e.status.replace(/_/g, ' ')}</strong> <span class="muted small">${fmtDateTime(e.created_at)} · ${e.note}</span></li>`)}</ol>
  ${seller && o.status === 'reserved' ? html`<div class="row-actions">${(flow[d.status] || []).map((n) => html`<button class="btn primary" data-act="delivery-advance" data-id="${o.id}" data-to="${n}">${nextLabel[n]}</button>`)}${['booked', 'dispatched', 'out_for_delivery'].includes(d.status) ? html`<button class="btn ghost" data-act="delivery-advance" data-id="${o.id}" data-to="failed">Mark failed</button>` : ''}
    ${o.payment_status === 'cash_due' && d.status === 'delivered' ? html`<button class="btn primary" data-act="cod-confirm" data-id="${o.id}">Confirm cash collected (${aed(o.total_minor)})</button>` : ''}</div>
    ${o.payment_status === 'cash_due' && d.status !== 'delivered' ? html`<p class="muted small">Cash on delivery: confirm cash only after delivery.</p>` : ''}` : ''}
  ${!seller && o.payment_status === 'cash_due' ? html`<p class="note">Cash due on delivery: ${aed(o.total_minor)}. The seller confirms cash and delivery separately.</p>` : ''}</section>`;
}
on('delivery-advance', async (el) => { await post(`/api/orders/${el.dataset.id}/delivery/advance`, { to: el.dataset.to }); toast('Status updated'); refresh(); });
on('cod-confirm', async (el) => { await post(`/api/orders/${el.dataset.id}/cod/confirm`); toast('Cash receipt recorded (simulated)'); refresh(); });

function reviewPanel(o: any): Raw {
  const me = state.user.id; const mine = o.reviews.find((r: any) => r.reviewer_id === me);
  return html`<section class="panel"><h2>Review this exchange</h2>${mine ? html`<p>You rated this exchange ${'★'.repeat(mine.rating)}${'☆'.repeat(5 - mine.rating)}. Thank you.</p>` : html`<form data-form="review" data-id="${o.id}"><fieldset><legend>Rating</legend>${[5, 4, 3, 2, 1].map((n) => html`<label class="radio"><input type="radio" name="rating" value="${n}" ${n === 5 ? raw('checked') : ''}> ${n}★</label>`)}</fieldset>
    <div class="field"><label for="rv-c">Short comment about the exchange</label><textarea id="rv-c" name="comment" rows="2" maxlength="300"></textarea><p class="hint">Keep it about the exchange. Do not share phone numbers or emails.</p></div><button class="btn primary">Submit review</button></form>`}</section>`;
}
onForm('review', async (f) => { clearErrors(f); const d = formData(f); try { await post(`/api/orders/${f.dataset.id}/reviews`, { rating: Number(d.rating), comment: d.comment }); toast('Review submitted'); refresh(); } catch (e) { showError(f, e); } });
on('order-cancel', async (el) => { const reason = prompt('Reason for cancelling (optional)') ?? null; if (reason === null) return; await post(`/api/orders/${el.dataset.id}/cancel`, { reason }); toast('Reservation cancelled'); refresh(); });
on('order-dispute', async (el) => { const reason = prompt(el.dataset.k === 'no_show' ? 'What happened? (the other person did not show up)' : 'Describe the problem'); if (!reason) return; await post(`/api/orders/${el.dataset.id}/dispute`, { kind: el.dataset.k, reason }); toast('Reported. Support will review.'); refresh(); });
on('demo-expire', async (el) => { const r = await post(`/api/demo/orders/${el.dataset.id}/expire-reservation`); toast(`Order is now ${r.status}`); refresh(); });
on('demo-expire-locker', async (el) => { await post(`/api/demo/orders/${el.dataset.id}/expire-locker`); toast('Locker window ended'); refresh(); });

// ---- local demo checkout (never asks for card details)
page('/checkout/local/:id', async (p) => {
  const r = await get(`/api/checkout/local/${p.id}`); const o = r.order; const settled = r.attempt.status !== 'processing';
  return { title: 'Test checkout', html: html`<section class="narrow"><div class="panel test-checkout"><p class="test-banner" role="note">TEST MODE · no real card is used and no money moves</p><h1>Test checkout</h1><p class="muted">Order #${o.id} · ${o.listing_title}</p>${breakdown(o)}
    ${settled ? html`<p class="note">This checkout attempt is ${r.attempt.status === 'test_paid' ? 'paid (test)' : r.attempt.status}.</p><a class="btn primary" href="/order/${o.id}" data-link>Back to order</a>` : html`<p>Choose a simulated outcome:</p>
    <div class="row-actions"><button class="btn primary" data-act="local-outcome" data-id="${r.attempt.id}" data-o="success">Success (test payment)</button><button class="btn" data-act="local-outcome" data-id="${r.attempt.id}" data-o="declined">Declined (test)</button><button class="btn ghost" data-act="local-outcome" data-id="${r.attempt.id}" data-o="cancelled">Cancel checkout</button></div>`}
    <p class="muted small">Stripe sandbox is used instead when the server has test credentials configured. Both update the same order record.</p></div></section>` };
}, { auth: true });
on('local-outcome', async (el) => { const r = await post(`/api/checkout/local/${el.dataset.id}/outcome`, { outcome: el.dataset.o }); toast({ success: 'Test payment succeeded', declined: 'Test payment declined', cancelled: 'Checkout cancelled' }[el.dataset.o!]!); navigate(`/order/${r.order.id}`); });
