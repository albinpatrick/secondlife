import { html, raw, page, on, onForm, onChange, get, state, esc, icon, cityOpts, opts, formData, fmtDate, debounce } from './core.js';
let sites = [];
let selected = null;
let map = null;
let markers = {};
let L = null;
let userPos = null;
let tilesFailed = false;
const STORE = 'sl_recycle_prefs';
const BBOX = { w: 51.4, e: 56.6, s: 22.6, n: 26.3 };
const proj = (lat, lng) => ({ x: 20 + ((lng - BBOX.w) / (BBOX.e - BBOX.w)) * 560, y: 20 + ((BBOX.n - lat) / (BBOX.n - BBOX.s)) * 340 });
function loadLeaflet() {
    if (window.L)
        return Promise.resolve(window.L);
    return new Promise((res) => {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(css);
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';
        s.onload = () => res(window.L || null);
        s.onerror = () => res(null);
        document.head.appendChild(s);
        setTimeout(() => res(window.L || null), 4000);
    });
}
const hoursTable = (h) => Object.keys(h).length ? html `<table class="table small"><caption class="sr-only">Opening hours</caption><tbody>${Object.entries(h).map(([d, t]) => html `<tr><th scope="row">${d}</th><td>${t}</td></tr>`)}</tbody></table>` : html `<span class="muted">Not listed</span>`;
function listHtml() {
    return html `<ol class="site-list">${sites.map((s, i) => html `<li><button type="button" class="site ${s.id === selected ? 'on' : ''}" data-act="select-site" data-id="${s.id}" aria-pressed="${s.id === selected}" ${s.id === selected ? raw('aria-current="true"') : ''}>
    <span class="pin-num" aria-hidden="true">${i + 1}</span><span class="site-body"><strong>${s.name}</strong><span class="muted small">${icon('pin')} ${s.city}${s.distance_km != null ? ` · ${s.distance_km} km away` : ''}</span>
    <span class="chips">${s.accepts.slice(0, 4).map((a) => html `<span class="chip">${a.name}</span>`)}${s.accepts.length > 4 ? html `<span class="chip">+${s.accepts.length - 4}</span>` : ''}</span>
    <span class="site-type">${s.provider}</span>${s.is_example ? html `<span class="badge warn">Example location</span>` : ''}</span><span class="chev" aria-hidden="true">›</span></button></li>`)}</ol>`;
}
function detailHtml() {
    const s = sites.find((x) => x.id === selected);
    if (!s)
        return html `<p class="muted">Select a location in the list or on the map to see accepted items, opening hours and preparation steps.</p>`;
    const spec = s.accepts.some((a) => a.specialist);
    return html `<div class="detail-card" id="site-detail" tabindex="-1"><h3>${s.name}</h3><p class="site-type">${s.provider}</p><p class="muted">${s.address}</p>
    ${s.is_example ? html `<p class="note"><strong>Example location.</strong> This is fictional data, not a confirmed drop-off. Do not travel here.</p>` : html `<p class="muted small">Pinned from a ${s.source}, checked ${fmtDate(s.verified_at)}. Opening hours and the exact items accepted have not been confirmed with the provider.</p>`}
    <p><a class="btn" href="https://www.google.com/maps/search/?api=1&query=${s.lat},${s.lng}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a></p>
    <h4>Accepted items</h4><p class="chips">${s.accepts.map((a) => html `<span class="chip">${a.name}</span>`)}</p>
    ${spec ? html `<p class="note">Battery acceptance is not confirmed. Contact the provider before taking batteries anywhere. Damaged or swollen batteries need specialist handling.</p>` : ''}
    <h4>Opening hours</h4>${hoursTable(s.hours)}<h4>Contact</h4><p>${s.contact || 'Not listed'}</p>
    ${s.restrictions ? html `<h4>Restrictions</h4><p>${s.restrictions}</p>` : ''}${s.prep_notes ? html `<h4>Preparation</h4><p>${s.prep_notes}</p>` : ''}
    </div>`;
}
function svgMap() {
    const city = (n, lat, lng) => { const p = proj(lat, lng); return html `<text x="${p.x + 8}" y="${p.y + 4}" class="svg-city">${n}</text>`; };
    return html `<svg class="svgmap" viewBox="0 0 600 380" role="group" aria-label="Schematic map of recycler drop-offs. Use the list or Tab between pins.">
    <rect width="600" height="380" fill="#e8f1ec"/>${[1, 2, 3, 4, 5].map((i) => html `<line x1="${i * 100}" y1="0" x2="${i * 100}" y2="380" stroke="#fff" stroke-width="2"/>`)}${[1, 2, 3].map((i) => html `<line x1="0" y1="${i * 95}" x2="600" y2="${i * 95}" stroke="#fff" stroke-width="2"/>`)}
    ${city('Abu Dhabi', 24.45, 54.37)}${city('Dubai', 25.2, 55.27)}${city('Sharjah', 25.35, 55.4)}${city('Ras Al Khaimah', 25.79, 55.94)}${city('Fujairah', 25.13, 56.33)}${city('Al Ain', 24.2, 55.74)}
    ${sites.map((s, i) => { const p = proj(s.lat, s.lng); return html `<g class="svgpin ${s.id === selected ? 'on' : ''}" tabindex="0" role="button" data-act="select-site" data-id="${s.id}" aria-label="${i + 1}. ${s.name}, ${s.city}${s.id === selected ? ' (selected)' : ''}" transform="translate(${p.x} ${p.y})"><circle r="13"/><text y="4" text-anchor="middle">${i + 1}</text>${s.id === selected ? html `<text class="pin-label" y="-20" text-anchor="middle">${s.name.length > 34 ? s.name.slice(0, 32) + '…' : s.name}</text>` : ''}</g>`; })}
    ${userPos ? (() => { const p = proj(userPos.lat, userPos.lng); return html `<circle cx="${p.x}" cy="${p.y}" r="6" fill="#2563eb" stroke="#fff" stroke-width="2"><title>Your location</title></circle>`; })() : ''}</svg>
    <p class="map-attr small muted">Schematic map: map tiles are unavailable, so pins are plotted approximately. The list has the same locations.</p>`;
}
function drawMap() {
    const box = document.getElementById('map');
    if (!box)
        return;
    if (L && !tilesFailed) {
        if (!map) {
            map = L.map(box, { scrollWheelZoom: false }).setView([25.2, 55.3], 8);
            const t = L.tileLayer(state.config.mapTileUrl, { maxZoom: 18, attribution: state.config.mapAttribution }).addTo(map);
            t.on('tileerror', () => { if (!tilesFailed) {
                tilesFailed = true;
                document.getElementById('map-warn').hidden = false;
            } });
        }
        for (const m of Object.values(markers))
            m.remove();
        markers = {};
        sites.forEach((s, i) => { const m = L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: `<span class="lpin ${s.id === selected ? 'on' : ''}">${i + 1}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] }), keyboard: true, title: `${i + 1}. ${s.name}` }).addTo(map); m.bindTooltip(`${s.name}`, { direction: 'top', offset: [0, -14] }); m.bindPopup(`<strong>${esc(s.name)}</strong><br>${esc(s.provider)}<br>${esc(s.city)}`); m.on('click', () => selectSite(s.id, true)); markers[s.id] = m; });
        if (sites.length)
            map.fitBounds(L.latLngBounds(sites.map((s) => [s.lat, s.lng])).pad(0.3), { maxZoom: 11 });
    }
    else {
        if (map) {
            map.remove();
            map = null;
        }
        box.classList.add('fallback');
        box.innerHTML = svgMap().s;
    }
}
function selectSite(id, fromMap = false) {
    selected = id;
    document.getElementById('site-list').innerHTML = listHtml().s;
    document.getElementById('site-info').innerHTML = detailHtml().s;
    if (map)
        sites.forEach((s, i) => { const el = markers[s.id]?.getElement()?.querySelector('.lpin'); el?.classList.toggle('on', s.id === id); });
    else
        drawMap();
    document.querySelector(`.site[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
    if (fromMap)
        document.querySelector(`.site[data-id="${id}"]`)?.focus({ preventScroll: true });
    const s = sites.find((x) => x.id === id);
    if (s && map) {
        map.panTo([s.lat, s.lng]);
        markers[id]?.openPopup();
    }
}
on('select-site', (el) => selectSite(Number(el.dataset.id)));
document.addEventListener('keydown', (e) => { const t = e.target; if ((e.key === 'Enter' || e.key === ' ') && t.classList?.contains('svgpin')) {
    e.preventDefault();
    selectSite(Number(t.dataset.id), true);
} });
async function load() {
    const q = new URLSearchParams(location.search);
    if (userPos) {
        q.set('lat', String(userPos.lat));
        q.set('lng', String(userPos.lng));
    }
    const r = await get(`/api/recycle/sites?${q}`);
    sites = r.sites;
    if (!sites.find((s) => s.id === selected))
        selected = null;
    document.getElementById('site-count').textContent = `${sites.length} ${sites.length === 1 ? 'location' : 'locations'}`;
    const empty = document.getElementById('site-empty');
    empty.hidden = sites.length > 0;
    empty.innerHTML = r.empty_reason ? `<h3>No matching drop-off</h3><p>${esc(r.empty_reason)}</p><p><a href="/help#recycling" data-link>Read recycling guidance</a></p>` : '';
    document.getElementById('site-list').innerHTML = listHtml().s;
    document.getElementById('site-info').innerHTML = detailHtml().s;
    if (L && map) {
        map.remove();
        map = null;
    }
    drawMap();
    const ii = document.getElementById('item-info');
    ii.innerHTML = r.item ? `<p class="${r.item.specialist ? 'note' : 'muted'}"><strong>${esc(r.item.name)}:</strong> ${esc(r.item.guidance)}</p>` : '';
}
page('/recycle', async (_p, q) => {
    const groups = await get('/api/recycle/groups');
    const types = state.config.item_types;
    let prefs = {};
    try {
        prefs = JSON.parse(localStorage.getItem(STORE) || '{}');
    }
    catch { /* ignore */ }
    const cityVal = q.get('city') ?? (location.search ? '' : prefs.city || '');
    return { title: 'Recycle', html: html `
<section class="hero hero-recycle"><p class="eyebrow">RECYCLE ELECTRONICS</p><div class="hero-row"><div><h1>Give your e-waste the right ending.</h1><p class="lede">Find a collection point for electronics that cannot be reused.</p></div><a class="btn ghost" href="/help#recycling" data-link>Recycling guide</a></div>
  <form class="searchbar wrap" data-form="recycle-filter" data-change="recycle-filter" role="search" aria-label="Find recycling locations">
    <label class="input-icon grow">${icon('search')}<span class="sr-only">Search by name or area</span><input name="q" type="search" placeholder="Enter an area or provider name" value="${q.get('q') || ''}"></label>
    <label class="input-icon">${icon('pin')}<span class="sr-only">Emirate or city</span><select name="city" aria-label="Emirate or city">${cityOpts(cityVal, 'All emirates')}</select></label>
    <label class="input-icon"><span class="sr-only">Item type</span><select name="item" aria-label="Item type">${opts(types.map((t) => [t.slug, t.name]), q.get('item'), 'Any item type')}</select></label>
    <label class="input-icon"><span class="sr-only">Category</span><select name="group" aria-label="Category">${opts(groups.map((g) => [g, g]), q.get('group'), 'Any category')}</select></label>
    <button class="btn primary" type="submit">${icon('search')} Find points</button><button class="btn ghost" type="button" data-act="geolocate">Use my location (optional)</button></form>
  <p class="muted small" id="geo-msg" role="status"></p></section>
<div id="item-info" class="pad" aria-live="polite"></div>
<div class="recycle-layout">
  <section class="rl-list" aria-labelledby="sites-h"><div class="results-head"><h2 id="sites-h">Collection points</h2><span class="muted" id="site-count" role="status"></span></div>
    <div id="site-empty" class="empty panel" hidden></div><div id="site-list"></div></section>
  <section class="rl-map" aria-label="Map"><div id="map" class="map" aria-label="Interactive map of drop-off locations"></div><p class="warn-msg" id="map-warn" hidden role="status">Map tiles could not load. Selection, filters and the list still work.</p>
    <div class="legend small muted"><span class="lpin sm">1</span> Recycler drop-off · meeting points and locker stations are separate and only appear in handovers.</div>
    <div id="site-info" class="panel info" aria-live="polite"></div>
    <div class="panel prep"><h3>Before you drop off</h3><ul class="checks"><li>${icon('check')} <span><strong>Back up your files</strong><br>Keep a copy of your important data.</span></li><li>${icon('check')} <span><strong>Remove personal data</strong><br>Sign out and factory reset where possible.</span></li><li>${icon('check')} <span><strong>Check accepted items</strong><br>Make sure your device type is accepted, and confirm hours and acceptance with the provider.</span></li></ul><p class="muted small">Never bring swollen or damaged batteries to a general drop-off.</p></div></section>
</div>`, after: async () => { L = await loadLeaflet(); tilesFailed = false; await load(); } };
});
function syncRecycle(f) { const d = formData(f); const p = new URLSearchParams(); for (const k of ['q', 'city', 'item', 'group'])
    if (d[k])
        p.set(k, d[k]); history.replaceState({}, '', `/recycle${p.toString() ? '?' + p : ''}`); try {
    localStorage.setItem(STORE, JSON.stringify({ city: d.city }));
}
catch { /* ignore */ } load(); }
onForm('recycle-filter', (f) => syncRecycle(f));
onChange('recycle-filter', debounce((el) => syncRecycle(el.closest('form')), 100));
on('geolocate', () => {
    const msg = document.getElementById('geo-msg');
    if (!navigator.geolocation) {
        msg.textContent = 'Location is not available in this browser. Choose an emirate instead.';
        return;
    }
    msg.textContent = 'Asking for permission…';
    navigator.geolocation.getCurrentPosition((p) => { userPos = { lat: p.coords.latitude, lng: p.coords.longitude }; msg.textContent = 'Sorted by distance from you. Your coordinates are sent once to order results and are not stored.'; load(); }, () => { msg.textContent = 'Location permission was not granted. You can still choose an emirate or search by name.'; }, { timeout: 8000, maximumAge: 600000 });
});
