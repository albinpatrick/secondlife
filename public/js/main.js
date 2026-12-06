import { state, loadState, initEvents, render, on, get, icon, BRAND, esc } from './core.js';
import './market.js';
import './chat.js';
import './orders.js';
import './recycle.js';
import './account.js';
import './admin.js';
on('close-dialog', (el) => { const d = el.closest('dialog'); d?.close(); if (d && !d.id)
    d.remove(); });
const NAV = [['/sell', 'Sell'], ['/donate', 'Donate'], ['/wanted', 'Wanted'], ['/recycle', 'Recycle'], ['/messages', 'Messages'], ['/help', 'Help']];
let unread = 0;
function shell() {
    const u = state.user;
    const path = location.pathname;
    const cur = (p) => (path === p || path.startsWith(p + '/') ? 'aria-current="page"' : '');
    const nav = NAV.map(([p, l]) => `<a href="${p}" ${cur(p)}>${l}${p === '/messages' && unread ? `<span class="count" aria-label="${unread} unread">${unread}</span>` : ''}</a>`).join('');
    document.getElementById('header').innerHTML = `<div class="bar">
    <a class="brand" href="/sell">${BRAND.s}<span>Second Life<small>UAE</small></span></a>
    <button class="menu-btn" type="button" data-act="toggle-nav" aria-expanded="false" aria-controls="nav">Menu</button>
    <nav id="nav" class="nav" aria-label="Main">${nav}</nav>
    <div class="acct">${u ? `<a class="icon-link" href="/saved" aria-label="Saved items">${icon('heart').s}</a><a class="btn primary sm" href="/listing/new">${icon('plus').s} Create listing</a>
      <details class="menu"><summary aria-label="Account menu for ${esc(u.display_name)}"><span class="avatar">${esc(u.display_name[0])}</span></summary><div class="menu-pop"><strong>${esc(u.display_name)}</strong>
      <a href="/account">My account</a><a href="/my/listings">My listings</a><a href="/orders">Orders &amp; handovers</a><a href="/saved">Saved</a><a href="/my/wanted">My wanted posts</a><a href="/assistant">Listing assistant</a>${u.is_technician ? '<a href="/technician">Technician workspace</a>' : ''}${u.is_admin ? '<a href="/admin">Admin</a>' : ''}<button type="button" data-act="logout">Sign out</button></div></details>`
        : `<a class="btn ghost sm" href="/listing/new">Create listing</a><a class="btn ghost sm" href="/login">Sign in</a><a class="btn primary sm" href="/register">Register</a>`}</div></div>
`;
}
on('toggle-nav', (el) => { const n = document.getElementById('nav'); const o = !n.classList.contains('open'); n.classList.toggle('open', o); el.setAttribute('aria-expanded', String(o)); });
async function pollUnread() { if (!state.user) {
    unread = 0;
    return;
} try {
    const r = await get('/api/conversations/unread-count');
    if (r.unread !== unread) {
        unread = r.unread;
        shell();
    }
}
catch { /* offline */ } }
document.addEventListener('sl:auth', () => { unread = 0; shell(); pollUnread(); });
document.addEventListener('sl:route', () => { shell(); document.getElementById('nav')?.classList.remove('open'); pollUnread(); });
(async () => {
    try {
        await loadState();
    }
    catch {
        document.getElementById('main').innerHTML = '<section class="panel narrow state-error" role="alert"><h1>Cannot reach the server</h1><p>Check that the app is running and try again.</p></section>';
        return;
    }
    document.getElementById('footer').innerHTML = '<p>Second Life · reuse and recycle electronics in the UAE · <a href="/help">Help</a></p>';
    initEvents();
    shell();
    await render();
    setInterval(pollUnread, 15000);
})();
