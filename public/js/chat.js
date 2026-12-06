import { html, raw, page, on, onForm, get, post, aed, icon, condBadge, toast, navigate, fmtTime, fmtDateTime, fmtDate, formData, showError, clearErrors, onLeave, api } from './core.js';
import { photo } from './market.js';
const OFFER_STATUS = { open: 'Waiting for response', accepted: 'Accepted', declined: 'Declined', countered: 'Countered', withdrawn: 'Withdrawn', expired: 'Expired' };
const dayLabel = (iso) => fmtDate(iso);
function offerCard(o, c) {
    const mine = o.proposer_id === c.me;
    const latestOpen = o.status === 'open';
    const who = mine ? 'You' : c.other.display_name;
    const nm = (id) => (id === c.me ? 'you' : c.other.display_name);
    return html `<div class="card-msg offer st-${o.status}"><div class="cm-head"><strong>${o.rev_no === 1 ? 'Offer' : 'Counteroffer'} · revision ${o.rev_no}</strong><span class="chip st-${o.status}">${OFFER_STATUS[o.status]}</span></div>
    <p class="cm-amount">${aed(o.amount_minor)}</p><p class="muted small">${who} proposed to ${nm(o.recipient_id)} · ${fmtDateTime(o.created_at)}${o.note ? html `<br>“${o.note}”` : ''}${latestOpen ? html `<br>Expires ${fmtDateTime(o.expires_at)}` : ''}${o.resolved_at && !latestOpen ? html `<br>${OFFER_STATUS[o.status]} ${fmtDateTime(o.resolved_at)}` : ''}</p>
    ${latestOpen && o.recipient_id === c.me ? html `<div class="cm-actions"><button class="btn primary" data-act="offer-respond" data-id="${o.id}" data-a="accept">Accept ${aed(o.amount_minor)}</button><button class="btn" data-act="offer-respond" data-id="${o.id}" data-a="decline">Decline</button></div>
      <form class="counter" data-form="counter" data-id="${o.id}"><label class="sr-only" for="ct-${o.id}">Counter amount in AED</label><input id="ct-${o.id}" name="amount" type="number" min="1" max="${(c.listing_price_minor || 0) / 100}" placeholder="Counter (AED)" required><button class="btn ghost">Counter</button></form>` : ''}
    ${latestOpen && mine ? html `<div class="cm-actions"><button class="btn ghost" data-act="offer-respond" data-id="${o.id}" data-a="withdraw">Withdraw</button></div><p class="muted small">Waiting for ${c.other.display_name} to respond.</p>` : ''}</div>`;
}
function requestCard(r, c) {
    const donor = r.owner_id === c.me;
    return html `<div class="card-msg st-${r.status}"><div class="cm-head"><strong>Request for this free item</strong><span class="chip st-${r.status}">${r.status === 'pending' ? 'Waiting for donor' : r.status[0].toUpperCase() + r.status.slice(1)}</span></div>${r.note ? html `<p>“${r.note}”</p>` : ''}
    ${r.status === 'pending' && donor ? html `<div class="cm-actions"><button class="btn primary" data-act="req-respond" data-id="${r.id}" data-a="accept">Accept request</button><button class="btn" data-act="req-respond" data-id="${r.id}" data-a="decline">Decline</button></div>` : ''}
    ${r.status === 'pending' && !donor ? html `<div class="cm-actions"><button class="btn ghost" data-act="req-respond" data-id="${r.id}" data-a="withdraw">Withdraw request</button></div>` : ''}</div>`;
}
function meetingCard(m, c) {
    const mine = m.proposer_id === c.me;
    return html `<div class="card-msg st-${m.status}"><div class="cm-head"><strong>Meeting proposal</strong><span class="chip st-${m.status}">${m.status[0].toUpperCase() + m.status.slice(1)}</span></div><p>${fmtDateTime(m.at)}<br>${m.place}</p><p class="muted small">${mine ? 'You' : c.other.display_name} proposed this.</p>
    ${m.status === 'proposed' && !mine ? html `<div class="cm-actions"><button class="btn primary" data-act="meeting-respond" data-id="${m.id}" data-a="accept">Accept</button><button class="btn" data-act="meeting-respond" data-id="${m.id}" data-a="decline">Decline</button></div>` : ''}
    ${c.order ? html `<p class="small"><a href="/order/${c.order.id}" data-link>Manage handover</a></p>` : ''}</div>`;
}
function lockerCard(r, c) {
    const mine = r.requester_id === c.me;
    const resp = r.responder_id === c.me;
    const o = c.locker_options;
    const label = { requested: 'Waiting for locker choice', proposed: 'Waiting for confirmation', accepted: 'Confirmed', declined: 'Declined', cancelled: 'Cancelled' };
    const when = r.slot_at ? fmtDateTime(r.slot_at) : '';
    return html `<div class="card-msg st-${r.status}"><div class="cm-head"><strong>Locker pickup</strong><span class="chip st-${r.status}">${label[r.status]}</span></div>
  ${r.status === 'requested' ? html `<p class="muted small">${mine ? 'You' : c.other.display_name} asked to hand over through a locker.${r.note ? ` “${r.note}”` : ''}</p>` : ''}
  ${r.status === 'requested' && resp ? html `<form data-form="locker-propose" data-id="${r.id}"><fieldset class="lockers"><legend>Choose a locker</legend>${o.stations.map((s, i) => html `<label class="option"><input type="radio" name="station_id" value="${s.id}" ${i === 0 ? raw('checked') : ''}><span><strong>${s.name}</strong><br><span class="muted small">${s.city} · ${s.address}</span></span></label>`)}</fieldset>
    <div class="field"><label for="ls-${r.id}">Time slot (Dubai time)</label><select id="ls-${r.id}" name="slot_at" required>${o.slots.map((t) => html `<option value="${t}">${fmtDateTime(t)}</option>`)}</select></div>
    <div class="cm-actions"><button class="btn primary">Send back to ${c.other.display_name}</button><button class="btn" type="button" data-act="locker-respond" data-id="${r.id}" data-a="decline">Decline</button></div></form>` : ''}
  ${r.status === 'requested' && mine ? html `<p>Waiting for ${c.other.display_name} to choose a locker and a time.</p><div class="cm-actions"><button class="btn ghost" data-act="locker-respond" data-id="${r.id}" data-a="cancel">Cancel request</button></div>` : ''}
  ${['proposed', 'accepted'].includes(r.status) ? html `<p><strong>${r.station_name}</strong><br>${r.station_city} · ${r.station_address}<br>${when}</p>` : ''}
  ${r.status === 'proposed' && mine ? html `<div class="cm-actions"><button class="btn primary" data-act="locker-respond" data-id="${r.id}" data-a="accept">Accept</button><button class="btn" data-act="locker-respond" data-id="${r.id}" data-a="decline">Decline</button></div>` : ''}
  ${r.status === 'proposed' && resp ? html `<p class="muted small">Waiting for ${c.other.display_name} to accept.</p><div class="cm-actions"><button class="btn ghost" data-act="locker-respond" data-id="${r.id}" data-a="cancel">Cancel</button></div>` : ''}
  ${r.status === 'accepted' ? html `<p class="muted small">Lockers are simulated: nothing is physically reserved.</p><div class="cm-actions"><button class="btn ghost" data-act="locker-respond" data-id="${r.id}" data-a="cancel">Cancel pickup</button></div>` : ''}</div>`;
}
function messages(c) {
    let lastDay = '';
    return html `${c.messages.map((m) => {
        const day = dayLabel(m.created_at);
        const sep = day !== lastDay ? (lastDay = day, html `<div class="day-sep"><span>${day}</span></div>`) : '';
        if (m.kind === 'system')
            return html `${sep}<p class="sys">${m.body}</p>`;
        let inner;
        if (m.kind === 'offer')
            inner = offerCard(c.offers.find((o) => o.id === m.ref_id) || { id: 0, status: 'withdrawn', proposer_id: m.sender_id, recipient_id: 0, amount_minor: 0, rev_no: 0 }, c);
        else if (m.kind === 'request')
            inner = requestCard(c.requests.find((r) => r.id === m.ref_id) || { status: 'expired' }, c);
        else if (m.kind === 'meeting')
            inner = meetingCard(c.meetings.find((x) => x.id === m.ref_id) || { status: 'superseded', at: m.created_at, place: '' }, c);
        else if (m.kind === 'locker')
            inner = lockerCard(c.locker_requests.find((x) => x.id === m.ref_id) || { status: 'cancelled', requester_id: m.sender_id, responder_id: 0 }, c);
        else if (m.kind === 'listing') {
            const l = c.attached.find((a) => a.id === m.ref_id);
            inner = l ? html `<a class="attach" href="/listing/${l.id}" data-link><img src="${photo(l)}" alt=""><span><strong>${l.title}</strong><br>${l.route === 'donate' ? 'Free' : aed(l.price_minor)} · ${l.city}</span></a>` : html `<span class="muted">Attached listing is no longer available.</span>`;
        }
        else
            inner = html `<p class="pre">${m.body}</p>`;
        const mine = m.sender_id === c.me;
        return html `${sep}<div class="msg ${mine ? 'mine' : 'theirs'}"><div class="msg-meta">${mine ? 'You' : c.other.display_name} <time datetime="${m.created_at}">${fmtTime(m.created_at)}</time></div><div class="bubble">${inner}</div></div>`;
    })}`;
}
function side(c) {
    const l = c.listing;
    const o = c.order;
    const open = c.offers.find((x) => x.status === 'open');
    const buyer = c.initiator_id === c.me;
    let next;
    if (c.blocked)
        next = html `<p class="note">${c.blocked_by_me ? 'You blocked this user.' : 'You cannot message this user.'}</p>`;
    else if (!l && c.wanted)
        next = html `<p>This conversation is about a wanted post.</p><a class="btn full" href="/wanted/${c.wanted.id}" data-link>View wanted post</a>`;
    else if (o && o.status === 'reserved')
        next = html `<p><strong>Reserved at ${o.total_minor ? aed(o.total_minor) : 'no cost'}.</strong> ${o.handover_method ? o.handover?.status_label : 'Next: choose a handover method.'}</p><a class="btn primary full" href="/order/${o.id}" data-link>Open order &amp; handover</a>`;
    else if (o && o.status === 'completed')
        next = html `<p><strong>Exchange completed.</strong></p><a class="btn primary full" href="/order/${o.id}" data-link>Leave a review</a>`;
    else if (l?.status === 'reserved')
        next = html `<p class="note">This item is reserved.</p>`;
    else if (l?.status !== 'active')
        next = html `<p class="note">This listing is ${l?.status}.</p>`;
    else if (l.route === 'sell' && buyer)
        next = open ? html `<p>You have an open proposal. See the conversation.</p>` : html `<form data-form="offer-inline" data-id="${c.id}"><div class="field"><label for="oi">Make an offer (AED)</label><input id="oi" name="amount" type="number" min="1" max="${l.price_minor / 100}" required></div><button class="btn full">Send offer</button></form><button class="btn ghost full" data-act="buy-from-chat" data-id="${l.id}">Buy now · ${aed(l.price_minor)}</button>`;
    else if (l.route === 'sell')
        next = open ? html `<p>Respond to the open offer in the conversation.</p>` : html `<p class="muted">No open offer. You will be notified when the buyer makes one.</p>`;
    else if (buyer)
        next = c.requests.some((r) => r.status === 'pending') ? html `<p>Your request is waiting for the donor.</p>` : html `<button class="btn primary full" data-act="request-from-chat" data-id="${c.id}">Request item</button>`;
    else
        next = c.requests.some((r) => r.status === 'pending') ? html `<p>Respond to the request in the conversation.</p>` : html `<p class="muted">No pending request.</p>`;
    return html `<h2>${l ? 'Listing details' : 'Wanted post'}</h2>
  ${l ? html `<img class="side-img" src="${photo(l)}" alt=""><p class="side-title"><strong>${l.title}</strong> <span class="chip">${l.route === 'sell' ? 'SELL' : 'FREE'}</span></p><p class="big-price sm">${l.route === 'sell' ? aed(l.price_minor) : 'Free'}</p><p class="small">Condition: ${condBadge(l.condition)}<br>${icon('pin')} ${l.area ? l.area + ', ' : ''}${l.city}</p><a class="btn full" href="/listing/${l.id}" data-link>View listing</a>` : html `<p><strong>${c.wanted?.title}</strong></p>`}
  <div class="next"><h3>Next action</h3>${next}</div>
  <div class="side-links"><button class="link" data-act="report" data-type="conversation" data-id="${c.id}">${icon('flag')} Report conversation</button>
  ${c.blocked_by_me ? html `<button class="link" data-act="unblock" data-id="${c.other.id}">Unblock ${c.other.display_name}</button>` : html `<button class="link" data-act="block-chat" data-id="${c.other.id}">Block ${c.other.display_name}</button>`}</div>`;
}
const sig = (c) => JSON.stringify([c.last_id, c.offers.map((o) => o.id + o.status), c.requests.map((r) => r.id + r.status), c.meetings.map((m) => m.id + m.status), c.locker_requests.map((r) => r.id + r.status + r.slot_at), c.order && [c.order.status, c.order.payment_status, c.order.handover?.status], c.listing?.status, c.blocked]);
const inboxItem = (x, activeId) => html `<a class="inbox-item ${x.id === activeId ? 'on' : ''} ${x.unread ? 'unread' : ''}" href="/messages/${x.id}" data-link aria-current="${x.id === activeId ? 'page' : 'false'}"><span class="avatar">${x.other.display_name[0]}</span><span class="inbox-text"><span class="inbox-top"><strong>${x.other.display_name}</strong><time>${x.last ? fmtTime(x.last.created_at) : ''}</time></span><span class="inbox-ctx">${x.context.title}</span><span class="inbox-last">${x.last ? (x.last.kind === 'text' ? x.last.body : x.last.kind === 'offer' ? 'Offer update' : x.last.body) : 'No messages yet'}</span></span>${x.unread ? html `<span class="unread-dot" aria-label="${x.unread} unread">${x.unread}</span>` : ''}</a>`;
async function messagesPage(p) {
    const list = await get('/api/conversations');
    const id = Number(p.id) || 0;
    let c = null;
    if (id) {
        c = await get(`/api/conversations/${id}`);
        await post(`/api/conversations/${id}/read`);
    }
    let timer = null;
    return {
        title: 'Messages',
        html: html `<section class="messages ${id ? 'view-thread' : 'view-inbox'}">
    <h1 class="sr-only">Messages</h1>
    <aside class="pane inbox" aria-label="Conversations"><div class="pane-head"><h2>Messages</h2></div><label class="input-icon">${icon('search')}<span class="sr-only">Search messages</span><input id="inbox-search" type="search" placeholder="Search messages" data-act-input="inbox-search"></label>
      <div id="inbox-list" role="list">${list.length ? list.map((x) => inboxItem(x, id)) : html `<div class="empty small"><p><strong>No conversations yet</strong></p><p>Message a seller from a listing, or reply to a wanted post.</p><a class="btn" href="/sell" data-link>Browse items</a></div>`}</div></aside>
    ${c ? html `<div class="pane thread"><div class="pane-head"><a class="back-btn" href="/messages" data-link aria-label="Back to inbox">${icon('back')}</a><span class="avatar">${c.other.display_name[0]}</span><div><strong>${c.other.display_name}</strong><br><span class="muted small">About: ${c.listing?.title || c.wanted?.title}</span></div></div>
      <div id="thread-msgs" class="msgs" tabindex="0" role="log" aria-live="polite" aria-label="Conversation">${messages(c)}</div>
      ${c.blocked ? html `<p class="note">You cannot send messages in this conversation.</p>` : html `<form class="composer" data-form="send" data-id="${c.id}"><label class="sr-only" for="msg-in">Write a message</label><textarea id="msg-in" name="body" rows="1" maxlength="1000" placeholder="Write a message…" required></textarea><button class="locker-btn" type="button" data-act="locker-request" data-id="${c.id}" aria-label="Request a locker pickup" title="Request a locker pickup">${icon('locker')}</button><button class="send" aria-label="Send message">${icon('send')}</button></form><p class="muted small pad">Keep payment and collection arrangements in the app.</p>`}</div>
      <aside class="pane context" id="thread-side" aria-label="Listing and next action">${side(c)}</aside>`
            : html `<div class="pane thread empty-thread"><div class="empty"><h2>Select a conversation</h2><p>Your private messages, offers and meeting proposals appear here.</p></div></div>`}
    <dialog id="dlg" class="dialog"></dialog></section>`,
        after: () => {
            const el = document.getElementById('thread-msgs');
            if (el)
                el.scrollTop = el.scrollHeight;
            document.getElementById('inbox-search')?.addEventListener('input', (e) => { const q = e.target.value.toLowerCase(); document.querySelectorAll('#inbox-list .inbox-item').forEach((n) => (n.hidden = !!q && !n.textContent.toLowerCase().includes(q))); });
            const ta = document.getElementById('msg-in');
            ta?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                ta.form.requestSubmit();
            } });
            let last = c ? sig(c) : '';
            timer = setInterval(async () => {
                if (document.hidden)
                    return;
                try {
                    const l2 = await get('/api/conversations');
                    const box = document.getElementById('inbox-list');
                    if (box && l2.length)
                        box.innerHTML = l2.map((x) => inboxItem(x, id).s).join('');
                    if (!id)
                        return;
                    const c2 = await get(`/api/conversations/${id}`);
                    if (sig(c2) !== last) {
                        last = sig(c2);
                        const m = document.getElementById('thread-msgs');
                        const atEnd = m.scrollHeight - m.scrollTop - m.clientHeight < 80;
                        m.innerHTML = messages(c2).s;
                        document.getElementById('thread-side').innerHTML = side(c2).s;
                        if (atEnd)
                            m.scrollTop = m.scrollHeight;
                        post(`/api/conversations/${id}/read`).catch(() => { });
                    }
                }
                catch { /* offline: next tick retries */ }
            }, 2500);
            onLeave(() => clearInterval(timer));
        },
    };
}
page('/messages', messagesPage, { auth: true });
page('/messages/:id', messagesPage, { auth: true });
onForm('send', async (f) => { const ta = f.elements.namedItem('body'); const body = ta.value.trim(); if (!body)
    return; ta.disabled = true; try {
    await post(`/api/conversations/${f.dataset.id}/messages`, { body });
    ta.value = '';
}
finally {
    ta.disabled = false;
    ta.focus();
} await refreshThread(); });
async function refreshThread() { const id = location.pathname.split('/')[2]; const c = await get(`/api/conversations/${id}`); const m = document.getElementById('thread-msgs'); m.innerHTML = messages(c).s; document.getElementById('thread-side').innerHTML = side(c).s; m.scrollTop = m.scrollHeight; await post(`/api/conversations/${id}/read`); }
on('offer-respond', async (el) => { const r = await post(`/api/offers/${el.dataset.id}/respond`, { action: el.dataset.a }); if (r.order_id) {
    toast('Accepted. Price locked and item reserved.');
} await refreshThread(); });
onForm('counter', async (f) => { clearErrors(f); try {
    await post(`/api/offers/${f.dataset.id}/respond`, { action: 'counter', amount: formData(f).amount });
    toast('Counteroffer sent');
    await refreshThread();
}
catch (e) {
    showError(f, e);
} });
onForm('offer-inline', async (f) => { clearErrors(f); try {
    await post(`/api/conversations/${f.dataset.id}/offers`, { amount: formData(f).amount });
    toast('Offer sent');
    await refreshThread();
}
catch (e) {
    showError(f, e);
} });
on('req-respond', async (el) => { await post(`/api/requests/${el.dataset.id}/respond`, { action: el.dataset.a }); await refreshThread(); });
on('request-from-chat', async (el) => { await post(`/api/conversations/${el.dataset.id}/request`, {}); toast('Request sent'); await refreshThread(); });
on('buy-from-chat', async (el) => { if (!confirm('Reserve at the listed price?'))
    return; const r = await post(`/api/listings/${el.dataset.id}/buy`); navigate(`/order/${r.order_id}`); });
on('meeting-respond', async (el) => { await post(`/api/meetings/${el.dataset.id}/respond`, { action: el.dataset.a }); await refreshThread(); });
on('block-chat', async (el) => { if (!confirm('Block this user? You will not be able to message each other.'))
    return; await post(`/api/users/${el.dataset.id}/block`); toast('Blocked'); await refreshThread(); });
on('unblock', async (el) => { await api('DELETE', `/api/users/${el.dataset.id}/block`); toast('Unblocked'); await refreshThread(); });
on('locker-request', (el) => {
    const d = document.getElementById('dlg');
    d.innerHTML = `<form data-form="locker-new" data-id="${el.dataset.id}"><h2>Request a locker pickup</h2><p class="muted">The other person picks one of three lockers and a time slot, then sends it back for you to accept.</p><div class="field"><label for="ln-note">Note (optional)</label><input id="ln-note" name="note" maxlength="200" placeholder="e.g. I can collect after work"></div><div class="dlg-actions"><button type="button" class="btn ghost" data-act="close-dialog">Cancel</button><button class="btn primary">Send request</button></div></form>`;
    d.showModal();
});
onForm('locker-new', async (f) => { clearErrors(f); try {
    await post(`/api/conversations/${f.dataset.id}/locker-requests`, { note: formData(f).note });
    document.getElementById('dlg').close();
    toast('Locker request sent');
    await refreshThread();
}
catch (e) {
    showError(f, e);
} });
onForm('locker-propose', async (f) => { clearErrors(f); const d = formData(f); try {
    await post(`/api/locker-requests/${f.dataset.id}/respond`, { action: 'propose', station_id: Number(d.station_id), slot_at: d.slot_at });
    toast('Sent back for confirmation');
    await refreshThread();
}
catch (e) {
    showError(f, e);
} });
on('locker-respond', async (el) => { await post(`/api/locker-requests/${el.dataset.id}/respond`, { action: el.dataset.a }); toast({ accept: 'Locker pickup confirmed', decline: 'Declined', cancel: 'Cancelled' }[el.dataset.a] || 'Done'); await refreshThread(); });
