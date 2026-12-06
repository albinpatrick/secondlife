import { html, raw, page, on, onForm, onChange, get, post, put, del, state, aed, esc, icon, condBadge, COND, STATUS, toast, navigate, refresh, fmtDate, cityOpts, opts, formData, showError, clearErrors, debounce, api, ApiError } from './core.js';
export const photo = (l) => l.photos?.[0]?.src || '/img/illus/accessories.svg';
const needLogin = (what) => { if (!state.user) {
    navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
    throw new Error(`Sign in to ${what}.`);
} };
export const card = (l) => html `
<article class="card">
  <a class="card-img" href="/listing/${l.id}" aria-label="${l.title}, ${l.route === 'donate' ? 'free' : aed(l.price_minor)}">
    <img src="${photo(l)}" alt="${l.photos?.[0]?.alt || l.title}" loading="lazy" width="640" height="480">
    ${l.route === 'donate' ? html `<span class="tag-free">FREE</span>` : ''}${l.status === 'reserved' ? html `<span class="tag-reserved">Reserved</span>` : ''}
  </a>
  <button class="heart ${l.saved ? 'on' : ''}" type="button" data-act="save" data-id="${l.id}" data-title="${l.title}" aria-pressed="${l.saved}" aria-label="${l.saved ? 'Remove from saved' : 'Save'}: ${l.title}">${icon('heart')}</button>
  <div class="card-body">
    ${l.route === 'sell' ? html `<div class="price">${aed(l.price_minor)}</div>` : ''}
    <div class="card-row"><a class="card-title" href="/listing/${l.id}">${l.title}</a>${condBadge(l.condition)}</div>
    <div class="muted loc">${icon('pin')} ${l.area ? `${l.area}, ` : ''}${l.city}</div>
  </div>
</article>`;
on('save', async (el) => {
    needLogin('save listings');
    const id = el.dataset.id;
    const was = el.getAttribute('aria-pressed') === 'true';
    if (was)
        await del(`/api/listings/${id}/save`);
    else
        await post(`/api/listings/${id}/save`);
    el.setAttribute('aria-pressed', String(!was));
    el.classList.toggle('on', !was);
    const lab = el.querySelector('.save-label');
    if (lab)
        lab.textContent = was ? 'Save listing' : 'Saved';
    if (el.classList.contains('heart'))
        el.setAttribute('aria-label', `${was ? 'Save' : 'Remove from saved'}: ${el.dataset.title || ''}`);
    toast(was ? 'Removed from saved' : 'Saved');
    if (location.pathname === '/saved')
        refresh();
    else if (location.search.includes('saved=1') && was)
        loadResults(routeNow());
});
// ---------------- Browse (Sell / Donate)
function filterForm(route, q) {
    const cats = (q.get('category') || '').split(','), conds = (q.get('condition') || '').split(',');
    return html `
<form id="filters" class="panel filters" data-form="filters" data-change="filters" aria-label="Filters">
  <div class="filters-head"><h2>Filters</h2><button type="button" class="link" data-act="clear-filters">Clear all</button></div>
  <fieldset><legend>Category</legend>${state.config.categories.map((c) => html `<label class="check"><input type="checkbox" name="category" value="${c.slug}" ${cats.includes(c.slug) ? raw('checked') : ''}> ${c.name}</label>`)}</fieldset>
  ${state.user ? html `<fieldset><legend>My favourites</legend><label class="check"><input type="checkbox" name="saved" value="1" ${q.get('saved') === '1' ? raw('checked') : ''}> Show only items I saved</label></fieldset>` : ''}
  <fieldset><legend>Device or parts</legend>
    <label class="check"><input type="radio" name="kind" value="" ${!q.get('kind') ? raw('checked') : ''}> Both</label>
    <label class="check"><input type="radio" name="kind" value="device" ${q.get('kind') === 'device' ? raw('checked') : ''}> Whole devices</label>
    <label class="check"><input type="radio" name="kind" value="part" ${q.get('kind') === 'part' ? raw('checked') : ''}> Parts and components</label></fieldset>
  <fieldset><legend>Condition</legend>${Object.entries(COND).map(([k, v]) => html `<label class="check"><input type="checkbox" name="condition" value="${k}" ${conds.includes(k) ? raw('checked') : ''}> ${v}</label>`)}</fieldset>
  ${route === 'sell' ? html `<fieldset><legend>Price (AED)</legend><div class="price-range"><label class="sr-only" for="min">Minimum price</label><input id="min" name="min" type="number" min="0" inputmode="numeric" placeholder="Min" value="${q.get('min') || ''}"><span aria-hidden="true">–</span><label class="sr-only" for="max">Maximum price</label><input id="max" name="max" type="number" min="0" inputmode="numeric" placeholder="Max" value="${q.get('max') || ''}"></div></fieldset>` : ''}
  <button type="button" class="btn full drawer-close" data-act="toggle-filters">Show results</button>
</form>`;
}
function browse(route) {
    return async (_p, q) => {
        const sell = route === 'sell';
        const rec = sell && state.user ? await get('/api/recommendations').catch(() => ({ items: [] })) : { items: [] };
        return {
            title: sell ? 'Sell' : 'Donate / Give Away',
            html: html `
<section class="hero ${sell ? '' : 'hero-donate'}"><p class="eyebrow">${sell ? 'SELL ELECTRONICS' : 'DONATE / GIVE AWAY'}</p>
  <div class="hero-row"><div><h1>${sell ? 'Find a second life for your tech.' : 'Your unused tech. Someone else’s opportunity.'}</h1><p class="lede">${sell ? 'Buy and sell pre-owned electronics in your community.' : 'Give electronics to students, clubs and community projects.'}</p></div>
  <a class="btn primary" href="/listing/new?route=${route}" data-link>${icon('plus')} ${sell ? 'Create a listing' : 'Give away an item'}</a></div>
  <form class="searchbar" data-form="search" role="search">
    <label class="input-icon grow">${icon('search')}<span class="sr-only">Search</span><input name="q" type="search" placeholder="${sell ? 'Search laptops, phones, parts…' : 'Search free electronics…'}" value="${q.get('q') || ''}"></label>
    <label class="input-icon">${icon('pin')}<span class="sr-only">Location</span><select name="city" aria-label="Emirate or city">${cityOpts(q.get('city'), 'All of the UAE')}</select></label>
    <button class="btn primary" type="submit">Search</button>
  </form>
  <div class="tabs" role="tablist" aria-label="Browse type"><a class="tab ${sell ? 'on' : ''}" href="/sell" data-link>Sell</a><a class="tab ${!sell ? 'on' : ''}" href="/donate" data-link>Donate / Give Away</a><a class="tab" href="/recycle" data-link>Recycle</a></div>
  ${!sell ? html `<div class="callout">${icon('leaf')}<div><strong>Give it a second life</strong><br>List an item for free and arrange a local handover. <a href="/assistant?route=donate" data-link>Help me create a listing</a></div></div>` : ''}
</section>
<div class="layout-filters">
  <div class="filters-wrap" id="filters-wrap">${filterForm(route, q)}</div>
  <section aria-labelledby="res-h">
    ${rec.items.length ? html `<div class="rec"><h2>Recommended for you</h2><p class="muted">${rec.reason}</p><div class="grid grid-small">${rec.items.slice(0, 3).map(card)}</div></div>` : ''}
    <div class="results-head"><h2 id="res-h">${sell ? 'Electronics near you' : 'Free electronics near you'}</h2><span class="muted" id="count" role="status" aria-live="polite"></span>
      <button class="btn ghost filters-btn" type="button" data-act="toggle-filters" aria-expanded="false" aria-controls="filters">${icon('filter')} Filters</button>
      <label class="sort"><span class="sr-only">Sort by</span><select name="sort" data-change="sort" id="sort" aria-label="Sort by">${opts([['newest', 'Newest first'], ['oldest', 'Oldest first'], ...(state.user ? [['saved_first', 'Favourites first']] : []), ...(sell ? [['price_low', 'Price: low to high'], ['price_high', 'Price: high to low']] : [])], q.get('sort') || 'newest')}</select></label></div>
    <div id="results" class="grid" aria-busy="true"></div>
  </section>
</div>`,
            after: () => loadResults(route),
        };
    };
}
async function loadResults(route) {
    const el = document.getElementById('results');
    if (!el)
        return;
    const q = new URLSearchParams(location.search);
    q.set('route', route);
    el.setAttribute('aria-busy', 'true');
    el.innerHTML = '<p class="loading"><span class="spinner"></span> Loading listings…</p>';
    try {
        const r = await get(`/api/listings?${q}`);
        document.getElementById('count').textContent = `${r.total} ${r.total === 1 ? 'item' : 'items'}`;
        el.innerHTML = r.items.length ? r.items.map((l) => card(l).s).join('') : `<div class="empty panel"><h3>No matching items</h3><p>${q.get('saved') === '1' ? 'You have not saved any items that match. Tap the heart on a listing to save it.' : 'Try removing a filter or searching a different emirate.'}</p><button class="btn" data-act="clear-filters">Clear filters</button></div>`;
    }
    catch (e) {
        el.innerHTML = `<div class="state-error panel" role="alert"><p>${esc(e.message)}</p><button class="btn" data-act="reload">Try again</button></div>`;
    }
    el.setAttribute('aria-busy', 'false');
}
function syncUrl(route) {
    const f = document.getElementById('filters'), s = document.querySelector('form[data-form="search"]'), p = new URLSearchParams();
    const fd = new FormData(f);
    const cats = fd.getAll('category'), conds = fd.getAll('condition');
    if (cats.length)
        p.set('category', cats.join(','));
    if (conds.length)
        p.set('condition', conds.join(','));
    if (fd.get('saved'))
        p.set('saved', '1');
    for (const k of ['kind', 'min', 'max']) {
        const v = fd.get(k);
        if (v)
            p.set(k, String(v));
    }
    const sd = new FormData(s);
    for (const k of ['q', 'city']) {
        const v = sd.get(k);
        if (v)
            p.set(k, String(v));
    }
    const sort = document.getElementById('sort').value;
    if (sort && sort !== 'newest')
        p.set('sort', sort);
    history.replaceState({}, '', `/${route}${p.toString() ? '?' + p : ''}`);
    loadResults(route);
}
const routeNow = () => (location.pathname.startsWith('/donate') ? 'donate' : 'sell');
onForm('search', () => syncUrl(routeNow()));
onForm('filters', () => syncUrl(routeNow()));
onChange('filters', debounce(() => syncUrl(routeNow()), 150));
onChange('sort', () => syncUrl(routeNow()));
on('clear-filters', () => { history.replaceState({}, '', `/${routeNow()}`); refresh(); });
on('toggle-filters', (el) => { const w = document.getElementById('filters-wrap'); const open = !w.classList.contains('open'); w.classList.toggle('open', open); document.querySelector('.filters-btn')?.setAttribute('aria-expanded', String(open)); if (open)
    document.querySelector('#filters input')?.focus(); });
page('/', () => { navigate('/sell', { replace: true }); return html ``; });
page('/sell', browse('sell'));
page('/donate', browse('donate'));
// ---------------- Listing detail
const dl = (rows) => html `<dl class="spec-list">${rows.filter(([, v]) => v).map(([k, v]) => html `<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
page('/listing/:id', async (p) => {
    const l = await get(`/api/listings/${p.id}`);
    const u = state.user;
    const mine = l.is_owner;
    const sell = l.route === 'sell';
    const free = !sell;
    let note = '', actions;
    const own = l.owner;
    if (mine)
        actions = html `<a class="btn primary full" href="/listing/${l.id}/edit" data-link>Edit listing</a><a class="btn full" href="/my/listings" data-link>See handover status</a>`;
    else if (l.status === 'reserved') {
        actions = html `<button class="btn full" disabled>Reserved</button>`;
        note = 'This item is reserved for another person. If the exchange falls through it becomes available again, so you can save it and check back.';
    }
    else if (l.status !== 'active') {
        actions = html `<button class="btn full" disabled>Unavailable</button>`;
        note = `This listing is ${STATUS[l.status]?.toLowerCase()}.`;
    }
    else if (l.battery_issue) {
        actions = html `<button class="btn full" disabled>Unavailable</button>`;
        note = 'This item involves a damaged battery and cannot be transferred here. See Recycle for specialist guidance.';
    }
    else if (!u) {
        actions = html `<a class="btn primary full" href="/login?next=${encodeURIComponent('/listing/' + l.id)}" data-link>Sign in to contact the ${sell ? 'seller' : 'donor'}</a>`;
        note = 'You can browse without an account. Signing in is needed to message, make offers, buy, request or save.';
    }
    else
        actions = html `
    <button class="btn primary full" data-act="message-seller" data-id="${l.id}">${icon('chat')} Message ${sell ? 'seller' : 'donor'}</button>
    ${sell ? html `<button class="btn full" data-act="open-offer" data-id="${l.id}">Make an offer</button><button class="btn full" data-act="buy-now" data-id="${l.id}">Buy now · ${aed(l.price_minor)}</button>` : html `<button class="btn full" data-act="request-item" data-id="${l.id}">Request item</button>`}
    <button class="btn ghost full save-btn ${l.saved ? 'on' : ''}" type="button" data-act="save" data-id="${l.id}" aria-pressed="${l.saved}">${icon('heart')} <span class="save-label">${l.saved ? 'Saved' : 'Save listing'}</span></button>`;
    const a = l.assessment;
    return {
        title: l.title,
        html: html `
<nav class="crumbs" aria-label="Breadcrumb"><a href="/${l.route === 'sell' ? 'sell' : 'donate'}" data-link>${sell ? 'Sell' : 'Donate'}</a> / <a href="/${l.route === 'sell' ? 'sell' : 'donate'}?category=${l.category?.slug}" data-link>${l.category?.name || 'Other'}</a> / <span>${l.title}</span></nav>
${l.status === 'draft' ? html `<p class="banner">Draft preview. Only you can see this. <a href="/listing/${l.id}/edit" data-link>Back to editing</a></p>` : ''}
<div class="detail">
  <section class="gallery" aria-label="Photos">
    <img id="main-photo" class="main-photo" src="${photo(l)}" alt="${l.photos?.[0]?.alt || l.title}">
    <div class="thumbs" ${l.photos.length < 2 ? 'hidden' : ''}>${l.photos.map((ph, i) => html `<button type="button" class="thumb ${i === 0 ? 'on' : ''}" data-act="thumb" data-src="${ph.src}" aria-label="Show photo ${i + 1} of ${l.photos.length}"><img src="${ph.src}" alt=""></button>`)}</div>
    ${l.is_demo ? html `<p class="muted small">Example photo shown, not the actual item. Owners upload their own photos.</p>` : ''}
  </section>
  <aside class="panel buybox">
    <div class="buybox-top"><span class="chip">${sell ? 'SELL' : 'DONATE'}</span>${l.status === 'reserved' ? html `<span class="chip warn">Reserved</span>` : ''}</div>
    <h1>${l.title}</h1>
    <p class="big-price">${free ? 'Free' : aed(l.price_minor)}</p>
    <p class="row-gap">${condBadge(l.condition)} <span class="muted">${icon('pin')} ${l.area ? `${l.area}, ` : ''}${l.city}</span></p>
    <hr>${dl([['Memory', l.memory], ['Storage', l.storage], ['Includes', l.accessories]])}
    <div class="seller-card"><span class="avatar">${own.display_name[0]}</span><div><a href="/profile/${own.id}" data-link><strong>${own.display_name}</strong></a><br><span class="muted small">${l.org ? html `Posting for <a href="/org/${l.org.id}" data-link>${l.org.name}</a>` : own.city ? `Based in ${own.city}` : ''}</span>
      <div class="badges">${own.badges.map((b) => html `<span class="badge good">${b}</span>`)}${own.self_declared.map((b) => html `<span class="badge">Self-declared: ${b.replace(/^(School|Club): /, '$1 ')}</span>`)}</div>
      <span class="muted small">${own.completed_exchanges} completed exchanges${own.rating_count ? ` · ${own.rating_avg}★ (${own.rating_count} ${own.rating_count === 1 ? 'review' : 'reviews'})` : ' · No reviews yet'}</span></div></div>
    <div class="actions" id="actions">${actions}</div>
    ${note ? html `<p class="note" role="note">${note}</p>` : ''}
    <p class="muted small">Handover options: ${l.handover_methods.map((m) => ({ meeting: 'Public meeting', locker: 'Locker (simulated)', delivery: `Merchant delivery (simulated, ${aed(l.delivery_fee_minor)})` }[m])).join(' · ') || 'None'}${l.cod_enabled ? ' · Cash on delivery available' : ''}</p>
    <p class="muted small">Arrange payment and collection in the app. Never share bank details or addresses in messages.</p>
  </aside>
</div>
<div class="detail-lower">
  <section><h2>About this item</h2><p class="pre">${l.description}</p>
    <h2>Condition details</h2>
    ${dl([['Condition (owner’s statement)', COND[l.condition]], ['Known issues', l.known_issues || 'None stated by the owner'], ['Included accessories', l.accessories || 'Nothing stated'], ['Manufacturer / model', [l.manufacturer, l.model].filter(Boolean).join(' ')], ['Compatibility', l.compatibility], ['Type', l.kind === 'part' ? 'Part or component' : 'Whole device']])}
  </section>
  <section class="panel evidence"><h2>Condition evidence</h2>
    <ul class="evidence-list">
      <li><strong>Owner statement:</strong> the condition, faults and specs above were written by the ${sell ? 'seller' : 'donor'}.</li>
      <li><strong>Photos:</strong> ${l.photos.length} ${l.is_demo ? 'example photo (illustrative, not the actual item)' : 'uploaded by the owner'}. They show appearance, not function.</li>
      <li><strong>Technician observations:</strong> ${a ? html `recorded by ${a.technician} on ${fmtDate(a.completed_at)} and shared by the owner.` : 'None shared.'}</li>
    </ul>
    <p class="verify ${a ? 'on' : ''}"><strong>Verification status:</strong> ${a ? 'Technician observations available (not a safety certification)' : 'Not independently verified'}</p>
    ${a ? html `<table class="table"><caption class="sr-only">Technician observations</caption><thead><tr><th>Check</th><th>Result</th></tr></thead><tbody>${a.checklist.map((c) => html `<tr><td>${c.label}${c.note ? html `<br><span class="muted small">${c.note}</span>` : ''}</td><td>${{ ok: 'Working when checked', fault: 'Fault seen', untested: 'Not tested' }[c.state]}</td></tr>`)}</tbody></table>${a.summary ? html `<p class="small">${a.summary}</p>` : ''}<p class="muted small">Manual observations by an approved technician. Not an automated test report and not a safety certification.</p>` : ''}
    <p class="muted small">Check safe handling before transfer: remove personal data and never hand over a swollen or damaged battery. <a href="/help" data-link>Safety guidance</a></p>
  </section>
</div>
${!mine && u ? html `<p><button class="link" data-act="report" data-type="listing" data-id="${l.id}">${icon('flag')} Report listing</button></p>` : ''}
<dialog id="dlg" class="dialog"></dialog>`,
    };
});
on('thumb', (el) => { document.getElementById('main-photo').src = el.dataset.src; document.querySelectorAll('.thumb').forEach((t) => t.classList.toggle('on', t === el)); });
export function openDialog(inner, after) {
    let d = document.getElementById('dlg');
    if (!d) {
        d = document.createElement('dialog');
        d.id = 'dlg';
        d.className = 'dialog';
        document.body.appendChild(d);
    }
    d.innerHTML = inner.s;
    d.showModal();
    d.querySelector('input,textarea,select,button')?.focus();
    after?.(d);
    return d;
}
on('close-dialog', () => document.getElementById('dlg')?.close());
on('message-seller', async (el) => { const r = await post(`/api/listings/${el.dataset.id}/conversation`, {}); navigate(`/messages/${r.conversation_id}`); });
on('buy-now', async (el) => {
    if (!confirm('Reserve this item at the listed price? You will then choose a handover method and pay (test mode).'))
        return;
    const r = await post(`/api/listings/${el.dataset.id}/buy`);
    toast('Reserved. Choose how to receive it.');
    navigate(`/order/${r.order_id}`);
});
async function ensureConv(id) { return (await post(`/api/listings/${id}/conversation`, {})).conversation_id; }
on('open-offer', async (el) => {
    const l = await get(`/api/listings/${el.dataset.id}`);
    openDialog(html `<form data-form="offer" data-id="${l.id}"><h2>Make an offer</h2><p class="muted">Asking price ${aed(l.price_minor)}. The seller can accept, decline or counter. Offers expire after ${state.config.offerTtlHours} hours.</p>
    <div class="field"><label for="o-amt">Your offer (AED)</label><input id="o-amt" name="amount" type="number" min="1" max="${l.price_minor / 100}" step="1" required inputmode="numeric"></div>
    <div class="field"><label for="o-note">Note (optional)</label><input id="o-note" name="note" maxlength="300"></div>
    <div class="dlg-actions"><button type="button" class="btn ghost" data-act="close-dialog">Cancel</button><button class="btn primary">Send offer</button></div></form>`);
});
onForm('offer', async (f) => {
    clearErrors(f);
    const d = formData(f);
    try {
        const cid = await ensureConv(f.dataset.id);
        await post(`/api/conversations/${cid}/offers`, { amount: d.amount, note: d.note });
        document.getElementById('dlg').close();
        toast('Offer sent');
        navigate(`/messages/${cid}`);
    }
    catch (e) {
        showError(f, e);
    }
});
on('request-item', (el) => openDialog(html `<form data-form="request" data-id="${el.dataset.id}"><h2>Request this item</h2><p class="muted">Free collection. The donor will accept or decline.</p>
  <div class="field"><label for="r-note">Why would it help you? (optional)</label><textarea id="r-note" name="note" maxlength="300" rows="3"></textarea></div>
  <div class="dlg-actions"><button type="button" class="btn ghost" data-act="close-dialog">Cancel</button><button class="btn primary">Send request</button></div></form>`));
onForm('request', async (f) => {
    clearErrors(f);
    try {
        const cid = await ensureConv(f.dataset.id);
        await post(`/api/conversations/${cid}/request`, { note: formData(f).note });
        document.getElementById('dlg').close();
        toast('Request sent');
        navigate(`/messages/${cid}`);
    }
    catch (e) {
        showError(f, e);
    }
});
on('report', (el) => openDialog(html `<form data-form="report" data-type="${el.dataset.type}" data-id="${el.dataset.id}"><h2>Report</h2><p class="muted">Tell us what is wrong. A moderator will review only the reported content.</p>
  <div class="field"><label for="rp">Reason</label><textarea id="rp" name="reason" rows="3" required minlength="5" maxlength="500"></textarea></div>
  <div class="dlg-actions"><button type="button" class="btn ghost" data-act="close-dialog">Cancel</button><button class="btn primary">Submit report</button></div></form>`));
onForm('report', async (f) => { clearErrors(f); try {
    await post('/api/reports', { ref_type: f.dataset.type, ref_id: Number(f.dataset.id), reason: formData(f).reason });
    document.getElementById('dlg').close();
    toast('Report sent. Thank you.');
}
catch (e) {
    showError(f, e);
} });
// ---------------- Create / edit listing (manual form) + draft preservation
const DRAFT_KEY = 'sl_draft';
export const readDraft = () => { try {
    return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
}
catch {
    return null;
} };
export const writeDraft = (d) => { try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(d));
}
catch { /* ignore */ } };
const methods = [['meeting', 'Public meeting'], ['locker', 'Locker (simulated)'], ['delivery', 'Merchant delivery (simulated)']];
function listingFormHtml(d, ambiguous = {}, id, photos = []) {
    const sell = d.route !== 'donate';
    const m = d.handover_methods || ['meeting'];
    const err = (k) => ambiguous[k] ? html `<p class="field-warn" role="note">${ambiguous[k]}</p>` : '';
    return html `
<form class="panel form-grid" id="listing-form" data-form="listing" data-id="${id || ''}" novalidate>
  <fieldset class="span2"><legend>What would you like to do?</legend>
    <label class="radio"><input type="radio" name="route" value="sell" ${sell ? raw('checked') : ''} ${id && d.status && d.status !== 'draft' ? raw('disabled') : ''}> Sell</label>
    <label class="radio"><input type="radio" name="route" value="donate" ${!sell ? raw('checked') : ''} ${id && d.status && d.status !== 'draft' ? raw('disabled') : ''}> Donate / Give away (free)</label></fieldset>
  <div class="field"><label for="f-title">Title</label><input id="f-title" name="title" maxlength="100" value="${d.title || ''}" required></div>
  <div class="field"><label for="f-cat">Category</label><select id="f-cat" name="category_id">${opts(state.config.categories.map((c) => [String(c.id), c.name]), String(d.category_id || (d.category_slug && state.config.categories.find((c) => c.slug === d.category_slug)?.id) || ''), 'Choose a category')}</select>${err('category_id')}</div>
  <fieldset><legend>Device or part</legend><label class="radio"><input type="radio" name="kind" value="device" ${d.kind !== 'part' ? raw('checked') : ''}> Whole device</label><label class="radio"><input type="radio" name="kind" value="part" ${d.kind === 'part' ? raw('checked') : ''}> Part / component</label></fieldset>
  <div class="field"><label for="f-cond">Condition <span class="muted small">(your statement)</span></label><select id="f-cond" name="condition">${opts([['working', 'Working'], ['repairable', 'Needs repair'], ['for_parts', 'For parts'], ['untested', 'Untested'], ['unknown', 'Unknown']], d.condition || 'unknown')}</select>${err('condition')}</div>
  <div class="field span2"><label for="f-desc">Description</label><textarea id="f-desc" name="description" rows="4" maxlength="2000" required>${d.description || ''}</textarea><p class="hint">Do not include phone numbers, emails, addresses or payment details. Use in-app messages.</p></div>
  <div class="field"><label for="f-man">Manufacturer <span class="muted small">(optional)</span></label><input id="f-man" name="manufacturer" value="${d.manufacturer || ''}"></div>
  <div class="field"><label for="f-model">Model <span class="muted small">(optional)</span></label><input id="f-model" name="model" value="${d.model || ''}"></div>
  <div class="field"><label for="f-mem">Memory <span class="muted small">(leave blank if unknown)</span></label><input id="f-mem" name="memory" value="${d.memory || ''}" placeholder="e.g. 8 GB">${err('memory')}</div>
  <div class="field"><label for="f-sto">Storage</label><input id="f-sto" name="storage" value="${d.storage || ''}" placeholder="e.g. 256 GB SSD"></div>
  <div class="field span2"><label for="f-comp">Compatibility</label><input id="f-comp" name="compatibility" value="${d.compatibility || ''}" placeholder="e.g. DDR4 SO-DIMM, USB-C 65 W"></div>
  <div class="field span2"><label for="f-iss">Known faults or issues</label><textarea id="f-iss" name="known_issues" rows="2" maxlength="600">${d.known_issues || ''}</textarea></div>
  <div class="field span2"><label for="f-acc">Included accessories</label><input id="f-acc" name="accessories" value="${d.accessories || ''}"></div>
  <div class="field"><label for="f-city">Emirate / city</label><select id="f-city" name="city">${cityOpts(d.city)}</select>${err('city')}</div>
  <div class="field"><label for="f-area">Area <span class="muted small">(broad, shown publicly)</span></label><input id="f-area" name="area" value="${d.area || ''}" placeholder="e.g. University City"></div>
  <div class="field" id="price-field" ${sell ? '' : raw('hidden')}><label for="f-price">Price (AED)</label><input id="f-price" name="price" inputmode="decimal" value="${d.price_minor ? d.price_minor / 100 : d.price && d.price !== '0' ? d.price : ''}">${err('price')}</div>
  <fieldset class="span2"><legend>Allowed handover methods</legend>${methods.map(([k, v]) => html `<label class="check inline ${k === 'delivery' && !sell ? 'hide' : ''}"><input type="checkbox" name="handover_methods" value="${k}" ${m.includes(k) ? raw('checked') : ''}> ${v}</label>`)}</fieldset>
  <fieldset class="span2 delivery-opts" id="delivery-opts" ${sell && m.includes('delivery') ? '' : raw('hidden')}><legend>Merchant delivery (simulated)</legend>
    <div class="field"><label for="f-fee">Flat delivery fee (AED)</label><input id="f-fee" name="delivery_fee" inputmode="decimal" value="${d.delivery_fee_minor ? d.delivery_fee_minor / 100 : ''}"></div>
    <fieldset><legend>Areas you deliver to</legend>${state.config.cities.map((c) => html `<label class="check inline"><input type="checkbox" name="delivery_areas" value="${c}" ${(d.delivery_areas || []).includes(c) ? raw('checked') : ''}> ${c}</label>`)}</fieldset>
    <label class="check"><input type="checkbox" name="cod_enabled" ${d.cod_enabled ? raw('checked') : ''}> Allow cash on delivery (simulated)</label></fieldset>
  ${state.user.orgs.filter((o) => o.approved).length ? html `<div class="field"><label for="f-org">Post as</label><select id="f-org" name="org_id"><option value="">Myself</option>${state.user.orgs.filter((o) => o.approved).map((o) => html `<option value="${o.id}" ${d.org_id == o.id ? raw('selected') : ''}>${o.name}</option>`)}</select></div>` : ''}
  <label class="check span2 battery"><input type="checkbox" name="battery_issue" ${d.battery_issue ? raw('checked') : ''}> The battery is swollen, leaking or damaged. <span class="muted small">Such items cannot be sold, donated or handed over here. We will point you to specialist recycling guidance.</span></label>
  <section class="span2 photo-box" aria-labelledby="ph-h"><h2 id="ph-h">Photos</h2>
    <div id="photo-list" class="photo-list">${photos.map((p) => html `<figure><img src="${p.src}" alt="${p.alt}"><button type="button" class="link" data-act="del-photo" data-pid="${p.id}">Remove</button></figure>`)}</div>
    ${id ? html `<label class="btn ghost" for="photo-in">Add a photo</label><input id="photo-in" class="sr-only" type="file" accept="image/jpeg,image/png,image/webp" data-change="photo-upload"><p class="hint">JPEG, PNG or WebP, up to 2 MB, up to 6 photos. Remove anything showing addresses, faces, screens with personal data or serial numbers. Photo metadata is removed when the server supports it.</p>` : html `<p class="hint">Save the draft first, then add photos.</p>`}</section>
  <p class="span2 muted small">Your photos and statements are labelled as <strong>owner statements</strong>. Only an approved technician can add <strong>technician observations</strong>. Check safe handling before transfer.</p>
  <div class="span2 form-actions">
    <button class="btn" type="submit" data-intent="draft">Save draft</button>
    ${id ? html `<button class="btn" type="submit" data-intent="preview">Save and preview</button><button class="btn primary" type="submit" data-intent="publish">Publish</button>` : ''}
    <button class="btn ghost" type="button" data-act="open-assistant">${icon('chat')} Help me create a listing</button>
  </div>
  ${id ? html `<label class="check span2"><input type="checkbox" name="confirm" id="confirm"> I confirm these details are accurate and that I have removed private information. <span class="muted small">(Required to publish)</span></label>` : ''}
</form>`;
}
function readForm(f) {
    const fd = new FormData(f);
    const o = Object.fromEntries([...fd.entries()].filter(([k]) => !['handover_methods', 'delivery_areas'].includes(k)));
    o.handover_methods = fd.getAll('handover_methods');
    o.delivery_areas = fd.getAll('delivery_areas');
    o.battery_issue = fd.has('battery_issue');
    o.cod_enabled = fd.has('cod_enabled');
    o.delivery_enabled = o.handover_methods.includes('delivery') && o.route === 'sell';
    if (!o.org_id)
        delete o.org_id;
    return o;
}
const formShell = (title, inner, intro = '') => html `<section class="narrow-wide"><h1>${title}</h1>${intro ? html `<p class="lede">${intro}</p>` : ''}${inner}</section>`;
page('/listing/new', (_p, q) => {
    const route = q.get('route');
    if (route !== 'sell' && route !== 'donate') {
        const draft = readDraft();
        return { title: 'Create a listing', html: html `<section class="narrow-wide choose-page"><p class="eyebrow">CREATE A LISTING</p><h1>What would you like to do?</h1><p class="lede">Choose one. You can add photos, preview and publish in the next step.</p>
  <div class="choose">
    <a class="choose-card" href="/listing/new?route=sell" data-link><span class="choose-ic">${icon('tag')}</span><h2>Sell an item</h2><p>Set a price. Buyers can make an offer, buy now, or arrange a meeting or locker pickup.</p><span class="choose-go">Start selling</span></a>
    <a class="choose-card" href="/listing/new?route=donate" data-link><span class="choose-ic">${icon('leaf')}</span><h2>Give an item away</h2><p>List it for free. Students and clubs can request it, and you choose who gets it.</p><span class="choose-go">Start giving away</span></a>
  </div>
  ${draft ? html `<p class="muted">You have an unfinished draft. <a href="/listing/new?route=${draft.route === 'donate' ? 'donate' : 'sell'}" data-link>Continue your draft</a></p>` : ''}
  <p class="muted">Not sure what to write? <a href="/assistant" data-link>Let the assistant ask you a few short questions.</a></p></section>` };
    }
    const d = { ...(readDraft() || {}), route };
    return { title: route === 'donate' ? 'Give an item away' : 'Create a listing', html: formShell(route === 'donate' ? 'Give an item away' : 'Create a listing', listingFormHtml({ ...d }), 'Fill in the form yourself, or let the assistant ask you short questions. Your draft is kept when you switch.'), after: () => bindForm() };
}, { auth: true });
page('/listing/:id/edit', async (p) => {
    const l = await get(`/api/listings/${p.id}`);
    if (!l.is_owner)
        throw new ApiError(403, 'Only the owner can edit this listing.');
    const d = { ...l, category_id: l.category ? state.config.categories.find((c) => c.slug === l.category.slug)?.id : '', delivery_enabled: l.delivery_enabled, org_id: l.org?.id };
    return { title: 'Edit listing', html: formShell(l.status === 'draft' ? 'Finish your draft' : 'Edit listing', html `
    ${l.status !== 'draft' ? html `<p class="banner">Status: <strong>${STATUS[l.status]}</strong>${l.status === 'reserved' ? ' · price cannot change while reserved' : ''}</p>` : ''}${listingFormHtml(d, {}, l.id, l.photos)}
    ${l.status !== 'draft' && l.status !== 'reserved' && l.status !== 'completed' ? html `<p><button class="btn ghost" data-act="archive" data-id="${l.id}">Archive listing</button></p>` : ''}`), after: () => bindForm() };
}, { auth: true });
function bindForm() {
    const f = document.getElementById('listing-form');
    if (!f)
        return;
    const sync = () => {
        const sell = f.elements.namedItem('route').value !== 'donate';
        document.getElementById('price-field').hidden = !sell;
        f.querySelectorAll('.check.inline.hide, input[value="delivery"]').forEach(() => { });
        const del = f.querySelector('input[name="handover_methods"][value="delivery"]');
        del.closest('label').style.display = sell ? '' : 'none';
        if (!sell)
            del.checked = false;
        document.getElementById('delivery-opts').hidden = !(sell && del.checked);
    };
    f.addEventListener('change', () => { sync(); if (!f.dataset.id)
        writeDraft(readForm(f)); });
    f.addEventListener('input', () => { if (!f.dataset.id)
        writeDraft(readForm(f)); });
    f.addEventListener('click', (e) => { const b = e.target.closest('button[type=submit]'); if (b)
        f.dataset.intent = b.dataset.intent || 'draft'; });
    sync();
}
onForm('listing', async (f) => {
    clearErrors(f);
    const data = readForm(f);
    const id = f.dataset.id;
    const intent = f.dataset.intent || 'draft';
    f.dataset.intent = '';
    try {
        if (intent === 'publish' && !f.elements.namedItem('confirm')?.checked)
            throw Object.assign(new Error('Please tick the confirmation box before publishing.'), { field: 'confirm' });
        let lid = Number(id);
        if (!id) {
            lid = (await post('/api/listings', data)).id;
            sessionStorage.removeItem(DRAFT_KEY);
            toast('Draft saved. Add photos, preview and publish.');
            navigate(`/listing/${lid}/edit`);
            return;
        }
        await put(`/api/listings/${id}`, data);
        if (intent === 'publish') {
            await post(`/api/listings/${id}/publish`, { allow_no_photo: false });
            toast('Published');
            navigate(`/listing/${id}`);
        }
        else if (intent === 'preview')
            navigate(`/listing/${id}`);
        else
            toast('Draft saved');
    }
    catch (e) {
        showError(f, e);
    }
});
onChange('photo-upload', async (el) => {
    const f = el.files?.[0];
    if (!f)
        return;
    const id = document.getElementById('listing-form').dataset.id;
    if (f.size > 2 * 1024 * 1024)
        throw new Error('Photos must be 2 MB or smaller.');
    const up = await api('POST', '/api/uploads', f);
    await post(`/api/listings/${id}/photos`, { upload_id: up.id, alt: '' });
    toast(up.metadata_stripped ? 'Photo added (metadata removed)' : 'Photo added');
    await keepFormRefresh();
});
async function keepFormRefresh() { const l = await get(`/api/listings/${document.getElementById('listing-form').dataset.id}`); document.getElementById('photo-list').innerHTML = l.photos.map((p) => `<figure><img src="${esc(p.src)}" alt="${esc(p.alt)}"><button type="button" class="link" data-act="del-photo" data-pid="${p.id}">Remove</button></figure>`).join(''); }
on('del-photo', async (el) => { await del(`/api/listings/${document.getElementById('listing-form').dataset.id}/photos/${el.dataset.pid}`); await keepFormRefresh(); });
on('archive', async (el) => { if (!confirm('Archive this listing? It will no longer be visible.'))
    return; await post(`/api/listings/${el.dataset.id}/archive`); toast('Archived'); navigate('/my/listings'); });
on('open-assistant', () => { const f = document.getElementById('listing-form'); if (f && !f.dataset.id)
    writeDraft(readForm(f)); navigate(`/assistant?route=${f?.elements.namedItem('route')?.value || 'sell'}`); });
export { listingFormHtml };
// ---------------- My listings / saved / profile / org
const statusChip = (s) => html `<span class="chip st-${s}">${STATUS[s] || s}</span>`;
page('/my/listings', async () => {
    const items = await get('/api/me/listings');
    const techs = await get('/api/technicians');
    return { title: 'My listings', html: html `<section><div class="hero-row"><h1>My listings</h1><a class="btn primary" href="/listing/new" data-link>${icon('plus')} Create a listing</a></div>
  ${items.length ? html `<div class="stack">${items.map((l) => html `<article class="panel row-card"><img src="${photo(l)}" alt=""><div class="grow"><h2><a href="/listing/${l.id}" data-link>${l.title}</a></h2><p>${statusChip(l.status)} ${l.route === 'sell' ? aed(l.price_minor) : 'Free'} · ${l.city}</p>
      ${l.handover ? html `<p class="small">Handover: <a href="/order/${l.handover.id}" data-link>${l.handover.handover_status || 'choose method'}</a> (order ${l.handover.status})</p>` : ''}
      ${l.open_conversations ? html `<p class="small"><a href="/messages" data-link>${l.open_conversations} conversation${l.open_conversations > 1 ? 's' : ''}</a></p>` : ''}
      ${(l.assessments || []).map((a) => html `<p class="small">Assessment by ${a.technician_name}: <strong>${a.status}</strong> ${a.status === 'completed' ? html `<button class="link" data-act="toggle-assessment" data-id="${a.id}" data-pub="${a.published ? 0 : 1}">${a.published ? 'Hide from listing' : 'Show on listing'}</button>` : ''}${['requested', 'accepted'].includes(a.status) ? html ` <button class="link" data-act="withdraw-assessment" data-id="${a.id}">Withdraw</button>` : ''}</p>`)}
      </div><div class="row-actions"><a class="btn" href="/listing/${l.id}/edit" data-link>Edit</a>
      ${['draft', 'active'].includes(l.status) && techs.length && !(l.assessments || []).some((a) => ['requested', 'accepted'].includes(a.status)) ? html `<button class="btn ghost" data-act="request-assessment" data-id="${l.id}">Request assessment</button>` : ''}
      ${l.status === 'archived' ? html `<button class="btn ghost" data-act="republish" data-id="${l.id}">Republish</button>` : ''}</div></article>`)}</div>`
            : html `<div class="empty panel"><h2>No listings yet</h2><p>Sell a working device, donate something useful, or recycle what cannot be reused.</p><a class="btn primary" href="/listing/new" data-link>Create a listing</a> <a class="btn" href="/assistant" data-link>Help me create a listing</a></div>`}
  <dialog id="dlg" class="dialog"></dialog></section>` };
}, { auth: true });
on('republish', async (el) => { await post(`/api/listings/${el.dataset.id}/publish`, { allow_no_photo: true }); toast('Republished'); refresh(); });
on('request-assessment', async (el) => {
    const techs = await get('/api/technicians');
    openDialog(html `<form data-form="assess-request" data-id="${el.dataset.id}"><h2>Request a technician assessment</h2><p class="muted">The technician records manual observations (what they checked, what worked, visible faults, what was untested). It is not a safety certification.</p>
  <div class="field"><label for="tech">Technician</label><select id="tech" name="technician_id">${techs.map((t) => html `<option value="${t.id}">${t.display_name}${t.city ? ' · ' + t.city : ''}</option>`)}</select></div>
  <label class="check"><input type="checkbox" name="share_consent" checked> I agree to share the completed observations with people viewing this listing (you can hide them later).</label>
  <div class="dlg-actions"><button type="button" class="btn ghost" data-act="close-dialog">Cancel</button><button class="btn primary">Send request</button></div></form>`);
});
onForm('assess-request', async (f) => { clearErrors(f); const d = formData(f); try {
    await post(`/api/listings/${f.dataset.id}/assessments`, { technician_id: Number(d.technician_id), share_consent: !!d.share_consent });
    document.getElementById('dlg').close();
    toast('Request sent');
    refresh();
}
catch (e) {
    showError(f, e);
} });
on('toggle-assessment', async (el) => { await post(`/api/assessments/${el.dataset.id}/publish`, { published: el.dataset.pub === '1' }); toast(el.dataset.pub === '1' ? 'Observations are now shown on the listing' : 'Observations hidden'); refresh(); });
on('withdraw-assessment', async (el) => { await post(`/api/assessments/${el.dataset.id}/withdraw`); refresh(); });
page('/saved', async () => { const items = await get('/api/me/saved'); return { title: 'Saved', html: html `<section><h1>Saved items</h1>${items.length ? html `<div class="grid">${items.map(card)}</div>` : html `<div class="empty panel"><h2>Nothing saved yet</h2><p>Tap the heart on a listing to keep it here.</p><a class="btn" href="/sell" data-link>Browse Sell</a></div>`}</section>` }; }, { auth: true });
page('/profile/:id', async (p) => {
    const r = await get(`/api/users/${p.id}`);
    const pr = r.profile;
    return { title: pr.display_name, html: html `<section><div class="panel profile"><span class="avatar big">${pr.display_name[0]}</span><div><h1>${pr.display_name}</h1><p class="muted">${pr.city ? `Based in ${pr.city} · ` : ''}Joined ${fmtDate(pr.joined)}</p>
    <div class="badges">${pr.badges.map((b) => html `<span class="badge good">${b}</span>`)}${pr.self_declared.map((b) => html `<span class="badge">Self-declared · ${b}</span>`)}</div>
    <p>${pr.bio}</p><p><strong>${pr.completed_exchanges}</strong> completed exchanges · ${pr.rating_count ? html `<strong>${pr.rating_avg}★</strong> from ${pr.rating_count} ${pr.rating_count === 1 ? 'review' : 'reviews'}` : 'No reviews yet'}</p>
    ${state.user && state.user.id !== pr.id ? html `<p><button class="link" data-act="report" data-type="user" data-id="${pr.id}">${icon('flag')} Report user</button> <button class="link" data-act="block-user" data-id="${pr.id}">Block user</button></p>` : ''}</div></div>
  <h2>Reviews</h2>${r.reviews.length ? html `<ul class="reviews">${r.reviews.map((v) => html `<li class="panel"><strong>${'★'.repeat(v.rating)}${'☆'.repeat(5 - v.rating)}</strong> <span class="muted small">${v.reviewer} · ${fmtDate(v.created_at)} · completed exchange</span><p>${v.comment}</p>${state.user ? html `<button class="link small" data-act="report" data-type="review" data-id="${v.id}">Flag review</button>` : ''}</li>`)}</ul>` : '<p class="muted">No reviews yet. Reviews appear after completed exchanges.</p>'}
  <h2>Active listings</h2>${r.listings.length ? html `<div class="grid">${r.listings.map(card)}</div>` : '<p class="muted">No active listings.</p>'}<dialog id="dlg" class="dialog"></dialog></section>` };
});
on('block-user', async (el) => { if (!confirm('Block this user? You will not be able to message each other.'))
    return; await post(`/api/users/${el.dataset.id}/block`); toast('User blocked'); });
page('/org/:id', async (p) => {
    const r = await get(`/api/orgs/${p.id}`);
    const o = r.org;
    return { title: o.name, html: html `<section><div class="panel"><p class="eyebrow">${o.kind}</p><h1>${o.name} ${o.approved ? html `<span class="badge good">Approved organisation</span>` : html `<span class="badge">Awaiting admin approval</span>`}</h1><p class="pre" id="org-desc">${o.description}</p><p class="muted">${o.city || ''}</p>
    ${o.is_member && o.approved ? html `<form data-form="org-edit" data-id="${o.id}" class="inline-form"><label class="sr-only" for="od">Description</label><textarea id="od" name="description" rows="2">${o.description}</textarea><button class="btn">Update page</button></form>` : ''}</div>
  <h2>Wanted</h2>${r.wanted.length ? html `<ul class="plain">${r.wanted.map((w) => html `<li><a href="/wanted/${w.id}" data-link>${w.title}</a> <span class="muted">· ${w.city}</span></li>`)}</ul>` : '<p class="muted">Nothing wanted right now.</p>'}
  <h2>Listings</h2>${r.listings.length ? html `<div class="grid">${r.listings.map(card)}</div>` : '<p class="muted">No listings.</p>'}</section>` };
});
onForm('org-edit', async (f) => { clearErrors(f); try {
    await put(`/api/orgs/${f.dataset.id}`, formData(f));
    toast('Page updated');
    refresh();
}
catch (e) {
    showError(f, e);
} });
// ---------------- Wanted posts
page('/wanted', async (_p, q) => {
    const items = await get(`/api/wanted?${q}`);
    return { title: 'Wanted', html: html `<section><div class="hero-row"><div><p class="eyebrow">WANTED</p><h1>Parts and devices people are looking for</h1><p class="lede">Reply privately if you have something that fits. You can attach one of your listings.</p></div><a class="btn primary" href="/wanted/new" data-link>${icon('plus')} Post a wanted request</a></div>
  <form class="searchbar" data-form="wanted-search" role="search"><label class="input-icon grow">${icon('search')}<span class="sr-only">Search wanted posts</span><input name="q" type="search" value="${q.get('q') || ''}" placeholder="Search wanted posts…"></label><label class="input-icon">${icon('pin')}<span class="sr-only">Location</span><select name="city" aria-label="Emirate or city">${cityOpts(q.get('city'), 'All of the UAE')}</select></label><button class="btn primary">Search</button></form>
  ${items.length ? html `<div class="stack">${items.map((w) => html `<article class="panel"><h2><a href="/wanted/${w.id}" data-link>${w.title}</a></h2><p>${w.description}</p><p class="muted small">${icon('pin')} ${w.city} · Conditions: ${w.acceptable_conditions.map((c) => COND[c]).join(', ')}${w.budget_minor != null ? ` · Budget ${aed(w.budget_minor)}` : ''}${w.compatibility ? ` · ${w.compatibility}` : ''}</p><p class="small">${w.org ? html `<span class="badge good">Approved organisation: <a href="/org/${w.org.id}" data-link>${w.org.name}</a></span>` : html `Posted by ${w.owner.display_name}`}</p></article>`)}</div>` : html `<div class="empty panel"><h2>No wanted posts match</h2><p>Post what you need and donors can reply.</p><a class="btn" href="/wanted/new" data-link>Post a wanted request</a></div>`}</section>` };
});
onForm('wanted-search', (f) => { const d = formData(f); const p = new URLSearchParams(); if (d.q)
    p.set('q', d.q); if (d.city)
    p.set('city', d.city); navigate(`/wanted${p.toString() ? '?' + p : ''}`); });
const wantedForm = (w, id) => html `<form class="panel form-grid" data-form="wanted" data-id="${id || ''}" novalidate>
  <div class="field span2"><label for="w-title">What do you need?</label><input id="w-title" name="title" maxlength="100" value="${w.title || ''}" required></div>
  <div class="field span2"><label for="w-desc">Details</label><textarea id="w-desc" name="description" rows="3" maxlength="1000">${w.description || ''}</textarea></div>
  <div class="field span2"><label for="w-comp">Compatibility</label><input id="w-comp" name="compatibility" value="${w.compatibility || ''}" placeholder="e.g. DDR4 SO-DIMM"></div>
  <fieldset class="span2"><legend>Acceptable conditions</legend>${Object.entries(COND).filter(([k]) => k !== 'unknown').map(([k, v]) => html `<label class="check inline"><input type="checkbox" name="acceptable_conditions" value="${k}" ${(w.acceptable_conditions || ['working']).includes(k) ? raw('checked') : ''}> ${v}</label>`)}</fieldset>
  <div class="field"><label for="w-city">Emirate / city</label><select id="w-city" name="city">${cityOpts(w.city)}</select></div>
  <div class="field"><label for="w-bud">Budget (AED, optional)</label><input id="w-bud" name="budget" inputmode="decimal" value="${w.budget_minor != null ? w.budget_minor / 100 : ''}"></div>
  ${state.user.orgs.filter((o) => o.approved).length ? html `<div class="field"><label for="w-org">Post as</label><select id="w-org" name="org_id"><option value="">Myself</option>${state.user.orgs.filter((o) => o.approved).map((o) => html `<option value="${o.id}" ${w.org?.id == o.id ? raw('selected') : ''}>${o.name}</option>`)}</select></div>` : ''}
  <div class="span2 form-actions"><button class="btn primary">${id ? 'Save changes' : 'Post request'}</button></div></form>`;
page('/wanted/new', () => ({ title: 'Post a wanted request', html: formShell('Post a wanted request', wantedForm({}), 'Do not include phone numbers or emails: people reply in the app.') }), { auth: true });
page('/wanted/:id/edit', async (p) => { const w = await get(`/api/wanted/${p.id}`); if (!w.is_owner)
    throw new ApiError(403, 'Only the owner can edit this post.'); return { title: 'Edit wanted request', html: formShell('Edit wanted request', wantedForm(w, w.id)) }; }, { auth: true });
onForm('wanted', async (f) => {
    clearErrors(f);
    const fd = new FormData(f);
    const d = Object.fromEntries([...fd.entries()].filter(([k]) => k !== 'acceptable_conditions'));
    d.acceptable_conditions = fd.getAll('acceptable_conditions');
    if (!d.org_id)
        delete d.org_id;
    try {
        const r = f.dataset.id ? await put(`/api/wanted/${f.dataset.id}`, d) : await post('/api/wanted', d);
        toast('Saved');
        navigate(`/wanted/${f.dataset.id || r.id}`);
    }
    catch (e) {
        showError(f, e);
    }
});
page('/wanted/:id', async (p) => {
    const w = await get(`/api/wanted/${p.id}`);
    return { title: w.title, html: html `<section class="narrow-wide"><nav class="crumbs"><a href="/wanted" data-link>Wanted</a> / <span>${w.title}</span></nav><div class="panel"><span class="chip">${w.status.toUpperCase()}</span><h1>${w.title}</h1><p class="pre">${w.description}</p>
  ${dl([['Compatibility', w.compatibility], ['Acceptable conditions', w.acceptable_conditions.map((c) => COND[c]).join(', ')], ['Location', w.city], ['Budget', w.budget_minor != null ? aed(w.budget_minor) : 'Not stated']])}
  <p>${w.org ? html `<span class="badge good">Approved organisation: <a href="/org/${w.org.id}" data-link>${w.org.name}</a></span>` : html `Posted by ${w.owner.display_name}`}</p>
  ${w.is_owner ? html `<div class="row-actions"><a class="btn" href="/wanted/${w.id}/edit" data-link>Edit</a>${w.status === 'open' ? html `<button class="btn" data-act="wanted-status" data-id="${w.id}" data-s="fulfilled">Mark fulfilled</button><button class="btn ghost" data-act="wanted-status" data-id="${w.id}" data-s="closed">Close</button>` : html `<button class="btn" data-act="wanted-status" data-id="${w.id}" data-s="open">Reopen</button>`}<a class="btn ghost" href="/messages" data-link>See replies</a></div>`
            : !state.user ? html `<a class="btn primary" href="/login?next=${encodeURIComponent('/wanted/' + w.id)}" data-link>Sign in to reply</a>`
                : w.status !== 'open' ? html `<p class="note">This request is ${w.status}.</p>`
                    : html `<form data-form="wanted-reply" data-id="${w.id}"><h2>Reply privately</h2><div class="field"><label for="wr">Message</label><textarea id="wr" name="message" rows="3" required maxlength="1000"></textarea></div>
      <div class="field"><label for="wl">Attach one of your listings (optional)</label><select id="wl" name="listing_id"><option value="">No listing</option>${w.my_listings.map((l) => html `<option value="${l.id}">${l.title}</option>`)}</select></div><button class="btn primary">Send reply</button></form>`}
  </div></section>` };
});
on('wanted-status', async (el) => { await post(`/api/wanted/${el.dataset.id}/status`, { status: el.dataset.s }); toast('Updated'); refresh(); });
onForm('wanted-reply', async (f) => { clearErrors(f); const d = formData(f); try {
    const r = await post(`/api/wanted/${f.dataset.id}/reply`, { message: d.message, listing_id: d.listing_id ? Number(d.listing_id) : undefined });
    navigate(`/messages/${r.conversation_id}`);
}
catch (e) {
    showError(f, e);
} });
page('/my/wanted', async () => {
    const items = await get('/api/me/wanted');
    return { title: 'My wanted posts', html: html `<section><div class="hero-row"><h1>My wanted posts</h1><a class="btn primary" href="/wanted/new" data-link>${icon('plus')} New request</a></div>
  ${items.length ? html `<div class="stack">${items.map((w) => html `<article class="panel"><h2><a href="/wanted/${w.id}" data-link>${w.title}</a></h2><p><span class="chip">${w.status}</span> ${w.replies} ${w.replies === 1 ? 'reply' : 'replies'} · ${w.city}</p></article>`)}</div>` : html `<div class="empty panel"><h2>No wanted posts</h2><p>Post what you need and let people reply.</p></div>`}</section>` };
}, { auth: true });
