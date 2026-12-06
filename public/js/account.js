import { html, raw, page, on, onForm, get, post, put, state, esc, icon, toast, navigate, refresh, fmtDateTime, fmtDate, formData, showError, clearErrors, cityOpts, loadState, api } from './core.js';
import { writeDraft, listingFormHtml } from './market.js';
// ---------------- Sign in / register
const nextUrl = (q) => { const n = q.get('next') || '/sell'; return n.startsWith('/') && !n.startsWith('//') ? n : '/sell'; };
page('/login', async (_p, q) => {
    if (state.user) {
        navigate(nextUrl(q), { replace: true });
        return html ``;
    }
    const demo = state.config.demoMode ? await get('/api/demo/accounts').catch(() => []) : [];
    return { title: 'Sign in', html: html `<section class="narrow"><div class="panel"><h1>Sign in</h1>
  <form data-form="login" data-next="${nextUrl(q)}" novalidate><div class="field"><label for="l-email">Email</label><input id="l-email" name="email" type="email" autocomplete="username" required></div>
  <div class="field"><label for="l-pw">Password</label><input id="l-pw" name="password" type="password" autocomplete="current-password" required></div><button class="btn primary full">Sign in</button></form>
  <p>New here? <a href="/register?next=${encodeURIComponent(nextUrl(q))}" data-link>Create an account</a>. Browsing never needs one.</p></div>
  ${demo.length ? html `<div class="panel quick"><h2>Quick sign in</h2><p class="muted small">Choose a profile to sign in with one click.</p><div class="persona-grid">${demo.map((u) => html `<button class="btn ghost" data-act="demo-login" data-id="${u.id}" data-next="${nextUrl(q)}">${u.display_name}<span class="muted small">${u.is_admin ? 'Admin' : u.is_technician ? 'Technician' : u.email.split('@')[0]}</span></button>`)}</div></div>` : ''}</section>` };
});
onForm('login', async (f) => { clearErrors(f); try {
    await post('/api/auth/login', formData(f));
    await loadState();
    document.dispatchEvent(new CustomEvent('sl:auth'));
    navigate(f.dataset.next || '/sell');
}
catch (e) {
    showError(f, e);
} });
on('demo-login', async (el) => { await post('/api/demo/login', { user_id: Number(el.dataset.id) }); await loadState(); document.dispatchEvent(new CustomEvent('sl:auth')); navigate(el.dataset.next || '/sell'); });
page('/register', (_p, q) => ({ title: 'Create account', html: html `<section class="narrow"><div class="panel"><h1>Create an account</h1><p class="muted">Anyone can join. Everyone starts as a regular user. Roles such as technician or approved organisation are granted by an admin.</p>
  <form data-form="register" data-next="${nextUrl(q)}" novalidate><div class="field"><label for="r-name">Display name</label><input id="r-name" name="display_name" maxlength="40" autocomplete="nickname" required></div>
  <div class="field"><label for="r-email">Email</label><input id="r-email" name="email" type="email" autocomplete="email" required></div>
  <div class="field"><label for="r-pw">Password <span class="muted small">(8+ characters)</span></label><input id="r-pw" name="password" type="password" autocomplete="new-password" minlength="8" required></div>
  <div class="field"><label for="r-city">Where are you based? <span class="muted small">(broad, optional)</span></label><select id="r-city" name="city">${cityOpts(null, 'Choose emirate / city')}</select></div>
  <fieldset><legend>Optional: school or club <span class="muted small">(self-declared, not verified)</span></legend><div class="field"><label for="r-school">School or university</label><input id="r-school" name="school" maxlength="80"></div><div class="field"><label for="r-club">Club</label><input id="r-club" name="club" maxlength="80"></div></fieldset>
  <button class="btn primary full">Create account</button></form><p>Already registered? <a href="/login" data-link>Sign in</a></p></div></section>` }));
onForm('register', async (f) => { clearErrors(f); try {
    await post('/api/auth/register', formData(f));
    await loadState();
    document.dispatchEvent(new CustomEvent('sl:auth'));
    toast('Welcome to Second Life');
    navigate(f.dataset.next || '/sell');
}
catch (e) {
    showError(f, e);
} });
on('logout', async () => { await post('/api/auth/logout'); await loadState(); document.dispatchEvent(new CustomEvent('sl:auth')); toast('Signed out'); navigate('/sell'); });
// ---------------- Account / profile
page('/account', async () => {
    const [apps, blocks] = await Promise.all([get('/api/me/applications'), get('/api/me/blocks')]);
    const u = state.user;
    return { title: 'My account', html: html `<section class="narrow-wide"><h1>My account</h1>
  <div class="panel"><h2>Profile</h2><p class="muted small">Your public profile shows your display name, broad location, approved badges, completed exchanges and reviews. Email, phone and address stay private.</p>
  <form class="form-grid" data-form="profile" novalidate>
    <div class="field"><label for="p-name">Display name</label><input id="p-name" name="display_name" value="${u.display_name}" required></div>
    <div class="field"><label for="p-city">City</label><select id="p-city" name="city">${cityOpts(u.city)}</select></div>
    <div class="field span2"><label for="p-bio">About you</label><textarea id="p-bio" name="bio" rows="2" maxlength="300">${u.bio || ''}</textarea></div>
    <div class="field"><label for="p-school">School (self-declared)</label><input id="p-school" name="school" value="${u.school || ''}"></div><div class="field"><label for="p-club">Club (self-declared)</label><input id="p-club" name="club" value="${u.club || ''}"></div>
    <div class="field"><label for="p-phone">Phone <span class="muted small">(private)</span></label><input id="p-phone" name="phone" value="${u.phone || ''}"></div>
    <div class="field"><label for="p-area">Delivery emirate</label><select id="p-area" name="delivery_area">${cityOpts(u.delivery_area)}</select></div>
    <div class="field span2"><label for="p-addr">Delivery address <span class="muted small">(private)</span></label><input id="p-addr" name="delivery_address" value="${u.delivery_address || ''}"></div>
    <fieldset class="span2"><legend>Categories I am interested in <span class="muted small">(used for recommendations)</span></legend>${state.config.categories.map((c) => html `<label class="check inline"><input type="checkbox" name="interests" value="${c.slug}" ${u.interests.includes(c.slug) ? raw('checked') : ''}> ${c.name}</label>`)}</fieldset>
    <div class="span2"><button class="btn primary">Save profile</button></div></form></div>
  <div class="panel"><h2>Verification and roles</h2>
    <ul class="plain"><li>Email: <strong>${u.email}</strong> ${u.email_verified ? html `<span class="badge good">Verified (control of this address confirmed)</span>` : html `<span class="badge warn">Not verified</span> <button class="btn ghost" data-act="verify-email">Verify email</button>`}</li>
    <li>University email: ${u.uni_confirmed ? html `<span class="badge good">Confirmed (admin-allowed domain)</span>` : 'Not confirmed. Needs a verified email on a domain an admin has allowed.'}</li>
    <li>School / club: ${u.school || u.club ? html `<span class="badge">Self-declared: ${[u.school, u.club].filter(Boolean).join(' · ')}</span>` : 'None declared'}</li>
    <li>Technician: ${u.is_technician ? html `<span class="badge good">Approved</span> <a href="/technician" data-link>Open workspace</a>` : 'Not a technician'}</li>
    <li>Organisations: ${u.orgs.length ? u.orgs.map((o) => html `<a href="/org/${o.id}" data-link>${o.name}</a> ${o.approved ? html `<span class="badge good">approved</span>` : html `<span class="badge warn">pending</span>`} `) : 'None'}</li></ul>
    <div class="row-actions"><button class="btn" data-act="apply" data-role="technician">Apply to be a technician</button><button class="btn" data-act="apply" data-role="organisation">Register a club or organisation</button></div>
    ${apps.length ? html `<h3>My applications</h3><ul class="plain">${apps.map((a) => html `<li>${a.role}${a.org_name ? ' · ' + a.org_name : ''}: <strong>${a.status}</strong> <span class="muted small">${fmtDate(a.created_at)}</span></li>`)}</ul>` : ''}</div>
  <div class="panel"><h2>Blocked users</h2>${blocks.length ? html `<ul class="plain">${blocks.map((b) => html `<li>${b.display_name} <button class="link" data-act="unblock-acct" data-id="${b.id}">Unblock</button></li>`)}</ul>` : '<p class="muted">You have not blocked anyone.</p>'}</div>
  <div class="panel"><h2>Quick links</h2><p><a href="/my/listings" data-link>My listings</a> · <a href="/my/wanted" data-link>My wanted posts</a> · <a href="/orders" data-link>Orders &amp; handovers</a> · <a href="/saved" data-link>Saved</a></p></div><dialog id="dlg" class="dialog"></dialog></section>` };
}, { auth: true });
onForm('profile', async (f) => { clearErrors(f); const fd = new FormData(f); const d = Object.fromEntries([...fd.entries()].filter(([k]) => k !== 'interests')); d.interests = fd.getAll('interests'); try {
    await put('/api/me', d);
    await loadState();
    toast('Profile saved');
    refresh();
}
catch (e) {
    showError(f, e);
} });
on('verify-email', async () => { const r = await post('/api/me/verify-email'); const d = document.getElementById('dlg'); d.innerHTML = `<form data-form="verify"><h2>Verify email</h2><p class="muted">${esc(r.note)}</p><div class="field"><label for="vt">Verification code</label><input id="vt" name="token" value="${esc(r.demo_token)}" required></div><div class="dlg-actions"><button type="button" class="btn ghost" data-act="close-dialog">Cancel</button><button class="btn primary">Confirm</button></div></form>`; d.showModal(); });
onForm('verify', async (f) => { clearErrors(f); try {
    const r = await post('/api/me/verify-email/confirm', formData(f));
    await loadState();
    document.getElementById('dlg').close();
    toast(r.uni_confirmed ? 'Email verified. University email confirmed.' : 'Email verified');
    refresh();
}
catch (e) {
    showError(f, e);
} });
on('apply', (el) => { const org = el.dataset.role === 'organisation'; const d = document.getElementById('dlg'); d.innerHTML = `<form data-form="apply" data-role="${el.dataset.role}"><h2>${org ? 'Register an organisation' : 'Apply to be a technician'}</h2><p class="muted">An admin reviews every application. Until approved, nothing changes on your account.</p>${org ? '<div class="field"><label for="ap-n">Organisation name</label><input id="ap-n" name="org_name" required></div>' : ''}<div class="field"><label for="ap-t">${org ? 'What does your organisation do?' : 'Your repair or testing experience'}</label><textarea id="ap-t" name="note" rows="3" required minlength="10"></textarea></div><div class="dlg-actions"><button type="button" class="btn ghost" data-act="close-dialog">Cancel</button><button class="btn primary">Submit application</button></div></form>`; d.showModal(); });
onForm('apply', async (f) => { clearErrors(f); try {
    await post('/api/me/apply', { role: f.dataset.role, ...formData(f) });
    document.getElementById('dlg').close();
    toast('Application submitted');
    refresh();
}
catch (e) {
    showError(f, e);
} });
on('unblock-acct', async (el) => { await api('DELETE', `/api/users/${el.dataset.id}/block`); refresh(); });
// ---------------- Technician workspace
page('/technician', async () => {
    const list = await get('/api/technician/assignments').catch((e) => { if (e.status === 403)
        return null; throw e; });
    if (list === null)
        return html `<section class="panel narrow state-error"><h1>Technician workspace</h1><p>This area is for approved technicians. You can apply from <a href="/account" data-link>My account</a>.</p></section>`;
    const defaults = ['Powers on', 'Display', 'Keyboard / input', 'Ports and charging', 'Wi-Fi / network', 'Battery holds charge'];
    return { title: 'Technician workspace', html: html `<section><h1>Technician workspace</h1><p class="lede">You only see items assigned to you. Record what you checked, what worked, visible faults and what was not tested. These are <strong>technician observations</strong>, not a safety certification.</p>
  ${list.length ? html `<div class="stack">${list.map((a) => html `<article class="panel"><h2>${a.title} <span class="chip">${a.status}</span></h2><p class="muted small">${a.city} · Owner’s stated condition: ${a.condition}${a.known_issues ? ' · Known issues: ' + a.known_issues : ''}${a.model ? ' · ' + a.model : ''}${a.accessories ? ' · Includes: ' + a.accessories : ''}</p>
    ${a.status === 'requested' ? html `<div class="row-actions"><button class="btn primary" data-act="assess-respond" data-id="${a.id}" data-a="accept">Accept</button><button class="btn" data-act="assess-respond" data-id="${a.id}" data-a="decline">Decline</button></div>` : ''}
    ${a.status === 'accepted' ? html `<form data-form="assess-complete" data-id="${a.id}"><h3>Observations</h3>${defaults.map((l, i) => html `<div class="check-row"><span>${l}<input type="hidden" name="label${i}" value="${l}"></span><label class="sr-only" for="st-${a.id}-${i}">Result for ${l}</label><select id="st-${a.id}-${i}" name="state${i}"><option value="untested">Not tested</option><option value="ok">Working when checked</option><option value="fault">Fault seen</option></select><label class="sr-only" for="nt-${a.id}-${i}">Note for ${l}</label><input id="nt-${a.id}-${i}" name="note${i}" placeholder="Note (optional)" maxlength="200"></div>`)}
      <div class="field"><label for="sm-${a.id}">Summary</label><textarea id="sm-${a.id}" name="summary" rows="2" maxlength="400"></textarea></div><p class="muted small">Recorded under your name with today’s date. The owner decides whether to show it on the listing.</p><button class="btn primary">Complete assessment</button></form>` : ''}
    ${a.status === 'completed' ? html `<p class="small">Completed ${fmtDateTime(a.completed_at)}. ${a.checklist.length} items recorded.</p>` : ''}</article>`)}</div>` : html `<div class="empty panel"><h2>No assignments</h2><p>When a listing owner requests an assessment from you, it appears here.</p></div>`}</section>` };
}, { auth: true });
on('assess-respond', async (el) => { await post(`/api/assessments/${el.dataset.id}/respond`, { action: el.dataset.a }); refresh(); });
onForm('assess-complete', async (f) => {
    clearErrors(f);
    const d = formData(f);
    const checklist = [];
    for (let i = 0; d[`label${i}`]; i++)
        checklist.push({ label: d[`label${i}`], state: d[`state${i}`], note: d[`note${i}`] });
    try {
        await post(`/api/assessments/${f.dataset.id}/complete`, { checklist, summary: d.summary });
        toast('Assessment recorded');
        refresh();
    }
    catch (e) {
        showError(f, e);
    }
});
// ---------------- Help / Learn
page('/help', () => ({ title: 'Help', html: html `<section class="narrow-wide help"><h1>Help and learning</h1><p class="lede">Short guides for selling, donating, staying safe and recycling. Second Life cannot verify the safety of any device.</p>
  <nav class="panel toc" aria-label="On this page"><a href="#selling">Selling</a> · <a href="#donating">Donating parts</a> · <a href="#data">Removing your data</a> · <a href="#safe">Safe handover</a> · <a href="#recycling">Recycling</a></nav>
  <article id="selling" class="panel"><h2>Selling a device</h2><ul><li>Describe the condition honestly. Choose “Unknown” or “Untested” if you are unsure.</li><li>List faults and what is included. Photos show how it looks, not whether it works.</li><li>Set a fair price in AED. Buyers can make offers and you can counter.</li><li>Keep messages, payment and handover inside the app. Never share bank details or home addresses publicly.</li></ul></article>
  <article id="donating" class="panel"><h2>Donating usable parts</h2><ul><li>Choose Donate / Give away. Items are free and use free collection (meeting or locker).</li><li>Clubs and students post <a href="/wanted" data-link>wanted requests</a>. Reply and attach a listing if you have a match.</li><li>Parts and components can be listed as “For parts” or “Needs repair”.</li></ul></article>
  <article id="data" class="panel"><h2>Remove your data first</h2><ul><li>Back up what you want to keep.</li><li>Sign out of every account (Apple ID, Google, Microsoft, app stores) and remove the device from your account.</li><li>Factory reset the device. For computers, use the manufacturer’s secure reset or erase the drive.</li><li>Remove SIM and memory cards. Remove personal items from photos you upload.</li></ul><p class="muted small">Follow your device maker’s current instructions for resetting.</p></article>
  <article id="safe" class="panel"><h2>Safe handover</h2><ul><li>Meet in a busy public place, in daylight where possible. Tell someone where you are going.</li><li>Lockers and delivery are simulated in this version: nothing is physically reserved or shipped.</li><li><strong>Batteries:</strong> a swollen, leaking or damaged battery must not be sold, donated, posted or carried in ordinary handovers. Stop using it and ask a specialist recycler or your local authority how to hand it over.</li><li>Technician observations describe what a person checked on a date. They are not a safety certification.</li></ul></article>
  <article id="recycling" class="panel"><h2>Finding the right recycling</h2><ul><li>Use <a href="/recycle" data-link>Recycle</a> to filter by emirate and item type. Always confirm acceptance and hours with the provider before travelling.</li><li>Locations marked “Example location” are fictional. Real locations show their source and the date they were checked.</li><li>If no location accepts your item type, the page says so honestly. Check official guidance below.</li></ul>
  <p>Official guidance (check current advice):</p><ul><li><a href="https://www.moccae.gov.ae" target="_blank" rel="noopener noreferrer">UAE Ministry of Climate Change and Environment</a></li><li><a href="https://www.dm.gov.ae" target="_blank" rel="noopener noreferrer">Dubai Municipality</a></li><li><a href="https://www.beeah.ae" target="_blank" rel="noopener noreferrer">Bee’ah (Sharjah)</a></li></ul></article></section>` }));
// ---------------- Listing assistant
const ASK = 'sl_assist';
const readA = () => { try {
    return JSON.parse(sessionStorage.getItem(ASK) || '{}');
}
catch {
    return {};
} };
const writeA = (a) => { try {
    sessionStorage.setItem(ASK, JSON.stringify(a));
}
catch { /* ignore */ } };
const bubble = (who, t) => `<div class="msg ${who === 'me' ? 'mine' : 'theirs'}"><div class="bubble"><p>${esc(t)}</p></div></div>`;
page('/assistant', async (_p, q) => {
    let st = readA();
    if (q.get('route') && !st.answers?.route && q.get('route') !== 'sell' || (q.get('route') && !st.answers))
        st = { answers: { route: q.get('route') }, transcript: [] };
    if (!st.answers)
        st = { answers: {}, transcript: [] };
    writeA(st);
    return { title: 'Listing assistant', html: html `<section class="narrow-wide"><h1>Help me create a listing</h1><p class="lede">Answer a few short questions and I will draft the listing for you to edit. Nothing is published until you confirm.</p>
  <div class="panel assistant"><div id="chat" class="msgs" role="log" aria-live="polite" aria-label="Assistant conversation"></div><div id="ask"></div></div>
  <p class="muted small">${state.config.gemini ? 'An AI drafting option (Gemini) is available. It is only used if you agree below, and only your typed answers are sent.' : 'This guided assistant works without any AI service.'} <a href="/listing/new" data-link>Prefer the form? Fill it in manually</a>.</p></section>`, after: () => nextQ() };
}, { auth: true });
async function nextQ() {
    const st = readA();
    const chat = document.getElementById('chat'), ask = document.getElementById('ask');
    chat.innerHTML = (st.transcript || []).map((m) => bubble(m.who, m.t)).join('');
    const r = await post('/api/assistant/next', { answers: st.answers });
    if (r.safety) {
        chat.insertAdjacentHTML('beforeend', bubble('bot', r.safety));
        ask.innerHTML = `<p class="note">For your safety this item cannot be listed.</p><a class="btn primary" href="${esc(r.redirect)}" data-link>Open Recycle guidance</a>`;
        return;
    }
    if (r.redirect === '/recycle') {
        navigate('/recycle');
        return;
    }
    if (r.done) {
        await showDraft();
        return;
    }
    const q = r.question;
    chat.insertAdjacentHTML('beforeend', bubble('bot', q.prompt));
    chat.scrollTop = chat.scrollHeight;
    const prog = `<p class="muted small">Question ${r.progress.step} of ${r.progress.total}</p>`;
    if (q.type === 'choice')
        ask.innerHTML = `${prog}<div class="choices" role="group" aria-label="${esc(q.prompt)}">${q.options.map((o) => `<button class="btn" data-act="assist-answer" data-key="${q.key}" data-v="${esc(o.value)}" data-l="${esc(o.label)}">${esc(o.label)}</button>`).join('')}</div>`;
    else
        ask.innerHTML = `${prog}<form data-form="assist-text" data-key="${q.key}" class="composer"><label class="sr-only" for="as-in">${esc(q.prompt)}</label><input id="as-in" name="v" ${q.type === 'number' ? 'type="number" min="1" inputmode="numeric"' : 'maxlength="300"'} ${q.optional ? '' : 'required'} autocomplete="off"><button class="send" aria-label="Send">${icon('send').s}</button></form>${q.hint ? `<p class="hint">${esc(q.hint)}</p>` : ''}`;
    ask.querySelector('input,button')?.focus();
}
function answer(key, value, label) { const st = readA(); st.answers[key] = value; (st.transcript ||= []).push({ who: 'me', t: label }); writeA(st); nextQ(); }
on('assist-answer', (el) => answer(el.dataset.key, el.dataset.v, el.dataset.l));
onForm('assist-text', (f) => { const v = f.elements.namedItem('v').value.trim(); answer(f.dataset.key, v || 'none', v || 'Nothing / none'); });
async function showDraft() {
    const st = readA();
    const ask = document.getElementById('ask');
    ask.innerHTML = `<h2>Your details are ready</h2>${state.config.gemini ? `<label class="check"><input type="checkbox" id="ai-ok"> Use AI to polish the wording. This sends only the details you typed above (not messages, addresses, payments or photos) to the configured AI provider (Gemini).</label>` : ''}<button class="btn primary" data-act="make-draft">Create my draft</button> <button class="btn ghost" data-act="assist-restart">Start over</button>`;
}
on('assist-restart', () => { writeA({ answers: {}, transcript: [] }); nextQ(); });
on('make-draft', async () => {
    const st = readA();
    const ai = document.getElementById('ai-ok')?.checked || false;
    document.getElementById('ask').innerHTML = '<p class="loading"><span class="spinner"></span> Drafting…</p>';
    const r = await post('/api/assistant/draft', { answers: st.answers, ai_consent: ai });
    const ask = document.getElementById('ask');
    ask.innerHTML = `${r.notice ? `<p class="note" role="status">${esc(r.notice)}</p>` : ''}<p class="muted small">Draft source: ${r.source === 'gemini' ? 'AI-assisted (Gemini), checked against the same rules as the form' : 'built-in guided draft'}. Highlighted fields need your attention.</p><div id="draft-form"></div>`;
    document.getElementById('draft-form').innerHTML = listingFormHtml({ ...r.draft, price_minor: undefined }, r.ambiguous).s;
    const f = document.getElementById('listing-form');
    f.dataset.assist = '1';
    f.querySelectorAll('.field-warn').forEach((w) => { const inp = w.parentElement.querySelector('input,select,textarea'); inp?.setAttribute('aria-describedby', 'warn'); w.parentElement.classList.add('ambiguous'); });
    const draftBtn = f.querySelector('.form-actions');
    draftBtn.innerHTML = '<button class="btn primary" type="submit" data-intent="draft">Save as draft and continue</button> <button class="btn ghost" type="button" data-act="assist-restart">Start over</button>';
    f.querySelector('.photo-box')?.remove();
    f.addEventListener('input', () => writeDraft(formToDraft(f)));
});
function formToDraft(f) { const fd = new FormData(f); const o = Object.fromEntries([...fd.entries()].filter(([k]) => !['handover_methods', 'delivery_areas'].includes(k))); o.handover_methods = fd.getAll('handover_methods'); o.delivery_areas = fd.getAll('delivery_areas'); return o; }
