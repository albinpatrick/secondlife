import { html, raw, page, on, onForm, get, post, put, state, aed, toast, refresh, fmtDateTime, formData, showError, clearErrors, cityOpts, loadState } from './core.js';
const TABS = [['queue', 'Queues'], ['content', 'Categories & items'], ['sites', 'Recycling sites'], ['orgs', 'Organisations'], ['people', 'People & settings'], ['audit', 'Audit log']];
const refCtx = (r) => r.ref_type === 'conversation' ? html `<details><summary>Show the reported conversation (last ${r.context.messages.length} messages)</summary><ul class="plain">${r.context.messages.map((m) => html `<li><strong>${m.sender || 'System'}:</strong> ${m.body}</li>`)}</ul></details>`
    : r.ref_type === 'listing' ? html `<p class="small"><a href="/listing/${r.ref_id}" data-link>${r.context?.title}</a> · ${r.context?.status} · owner ${r.context?.owner?.display_name}</p>`
        : r.ref_type === 'review' ? html `<p class="small">“${r.context?.comment}” — ${r.context?.reviewer}, ${r.context?.rating}★ (${r.context?.status})</p>`
            : r.ref_type === 'user' ? html `<p class="small"><a href="/profile/${r.ref_id}" data-link>${r.context?.display_name}</a></p>` : html `<p class="small">${r.context?.title}</p>`;
page('/admin', async (_p, q) => {
    const tab = q.get('tab') || 'queue';
    const o = await get('/api/admin/overview');
    const data = tab === 'queue' ? null : await get('/api/admin/data');
    const queue = html `<div class="stats"><span class="panel stat"><strong>${o.counts.users}</strong> users</span><span class="panel stat"><strong>${o.counts.listings}</strong> live listings</span><span class="panel stat"><strong>${o.counts.orders}</strong> orders</span></div>
  <section class="panel"><h2>Reports <span class="chip">${o.reports.length}</span></h2>${o.reports.length ? o.reports.map((r) => html `<article class="queue-item"><p><strong>${r.ref_type} #${r.ref_id}</strong> reported by ${r.reporter} · ${fmtDateTime(r.created_at)}</p><p>Reason: ${r.reason}</p>${refCtx(r)}
    <form class="inline-form" data-form="resolve-report" data-id="${r.id}"><label class="sr-only" for="ra-${r.id}">Action</label><select id="ra-${r.id}" name="action"><option value="dismiss">Dismiss</option><option value="resolve">Mark resolved</option>${['listing', 'wanted', 'review'].includes(r.ref_type) ? '<option value="remove_content">Remove content</option>' : ''}<option value="suspend_user">Suspend user</option></select><label class="sr-only" for="rn-${r.id}">Note</label><input id="rn-${r.id}" name="note" placeholder="Note (kept in audit log)"><button class="btn">Apply</button></form></article>`) : '<p class="muted">No open reports.</p>'}</section>
  <section class="panel"><h2>Role applications <span class="chip">${o.applications.length}</span></h2>${o.applications.length ? o.applications.map((a) => html `<article class="queue-item"><p><strong>${a.display_name}</strong> applied as <strong>${a.role}</strong>${a.org_name ? ` (${a.org_name})` : ''} · ${a.email_verified ? 'email verified' : 'email not verified'}</p><p class="small">${a.note}</p><div class="row-actions"><button class="btn primary" data-act="app-decide" data-id="${a.id}" data-a="approve">Approve</button><button class="btn" data-act="app-decide" data-id="${a.id}" data-a="reject">Reject</button></div></article>`) : '<p class="muted">No pending applications.</p>'}
    ${o.approved.length ? html `<h3>Approved roles</h3><ul class="plain">${o.approved.map((a) => html `<li>${a.display_name} · ${a.role}${a.org_name ? ' · ' + a.org_name : ''} <button class="link" data-act="app-decide" data-id="${a.id}" data-a="revoke">Revoke</button></li>`)}</ul>` : ''}</section>
  <section class="panel"><h2>Unresolved handovers <span class="chip">${o.orders.length + o.lockers.length}</span></h2>
  ${o.lockers.map((l) => html `<article class="queue-item"><p><strong>Locker exception</strong> · order #${l.order_id} · ${l.station} slot ${l.label}<br><span class="muted small">Item deposited ${fmtDateTime(l.deposited_at)}; window ended ${fmtDateTime(l.expires_at)}. Slot stays locked until resolved.</span></p><form class="inline-form" data-form="resolve-locker" data-id="${l.id}"><select name="action" aria-label="Resolution"><option value="release">Return item / release order</option><option value="complete">Mark exchange complete</option></select><input name="note" placeholder="Note (required)" required><button class="btn">Resolve</button></form></article>`)}
  ${o.orders.map((x) => html `<article class="queue-item"><p><strong>Order #${x.id}</strong> · ${x.listing_title} · ${aed(x.total_minor) || 'Free'} · ${x.status_label} · ${x.payment_label}${x.refund_status === 'test_refund_due' ? ' · test refund due' : ''}<br><span class="muted small">${x.cancel_reason || ''}</span></p>
    <form class="inline-form" data-form="resolve-order" data-id="${x.id}"><select name="action" aria-label="Resolution">${x.refund_status === 'test_refund_due' ? '<option value="refund_test">Record test refund</option>' : ''}<option value="mark_test_paid">Mark test paid</option><option value="complete">Mark exchange complete</option><option value="release">Release / cancel order</option></select><input name="note" placeholder="Note (required)" required><button class="btn">Resolve</button></form></article>`)}
  ${!o.orders.length && !o.lockers.length ? '<p class="muted">Nothing needs attention.</p>' : ''}</section>`;
    let body = queue;
    if (data) {
        if (tab === 'content')
            body = html `<section class="panel"><h2>Categories</h2><table class="table"><thead><tr><th>Name</th><th>Kind</th><th>Active</th><th></th></tr></thead><tbody>${data.categories.map((c) => html `<tr><td>${c.name}</td><td>${c.kind}</td><td>${c.active ? 'Yes' : 'No'}</td><td><button class="link" data-act="cat-toggle" data-id="${c.id}" data-active="${c.active ? 0 : 1}">${c.active ? 'Hide' : 'Show'}</button></td></tr>`)}</tbody></table>
        <form class="inline-form" data-form="add-category"><label class="sr-only" for="cn">New category name</label><input id="cn" name="name" placeholder="New category" required><select name="kind" aria-label="Kind"><option value="device">Device</option><option value="part">Part</option></select><button class="btn">Add category</button></form></section>
      <section class="panel"><h2>Recycling item types and guidance</h2>${data.item_types.map((t) => html `<form class="queue-item" data-form="edit-item" data-id="${t.id}"><p><strong>${t.name}</strong> <span class="muted small">${t.grp}${t.specialist ? ' · specialist handling' : ''}</span></p><label class="sr-only" for="ig-${t.id}">Guidance for ${t.name}</label><textarea id="ig-${t.id}" name="guidance" rows="2">${t.guidance}</textarea><label class="check inline"><input type="checkbox" name="specialist" ${t.specialist ? raw('checked') : ''}> Specialist handling</label><button class="btn ghost">Save</button></form>`)}
        <form class="inline-form" data-form="add-item"><label class="sr-only" for="in">New item type</label><input id="in" name="name" placeholder="New item type" required><input name="grp" placeholder="Group" aria-label="Group"><input name="guidance" placeholder="Guidance" aria-label="Guidance"><button class="btn">Add item type</button></form></section>`;
        if (tab === 'sites')
            body = html `<section class="panel"><h2>Collection locations</h2>${data.sites.map((s) => html `<details class="queue-item"><summary><strong>${s.name}</strong> · ${s.city} ${s.is_example ? html `<span class="badge warn">Example</span>` : html `<span class="badge good">Verified ${s.verified_at}</span>`} ${s.active ? '' : html `<span class="badge">Hidden</span>`}</summary>${siteForm(s, data.item_types)}</details>`)}
      <details class="queue-item"><summary><strong>Add a collection location</strong></summary>${siteForm({ is_example: 1, hours: { 'Sun-Thu': '09:00-17:00' }, accepts: [], active: 1 }, data.item_types)}</details></section>`;
        if (tab === 'orgs')
            body = html `<section class="panel"><h2>Organisations</h2>${data.orgs.map((g) => html `<form class="queue-item" data-form="org-admin" data-id="${g.id}"><p><strong>${g.name}</strong> · ${g.kind} · contact ${g.contact || '—'} ${g.approved ? html `<span class="badge good">Approved</span>` : html `<span class="badge warn">Pending</span>`}</p><textarea name="description" rows="2" aria-label="Description of ${g.name}">${g.description}</textarea><label class="check inline"><input type="checkbox" name="approved" ${g.approved ? raw('checked') : ''}> Approved organisation</label><button class="btn ghost">Save</button></form>`)}</section>`;
        if (tab === 'people')
            body = html `<section class="panel"><h2>Institutional email domains</h2><p class="muted small">A verified email on these domains earns the “University email confirmed” badge. Self-declared school or club is never treated as confirmed.</p><form class="inline-form" data-form="domains"><label class="sr-only" for="dm">Allowed domains</label><input id="dm" name="allowed_domains" value="${data.allowed_domains.join(', ')}" placeholder="students.example.edu"><button class="btn">Save</button></form></section>
      <section class="panel"><h2>Users</h2><table class="table"><thead><tr><th>Name</th><th>Email</th><th>Roles</th><th>Status</th><th></th></tr></thead><tbody>${data.users.map((u) => html `<tr><td>${u.display_name}</td><td>${u.email}</td><td>${[u.is_admin && 'admin', u.is_technician && 'technician', u.uni_confirmed && 'uni email'].filter(Boolean).join(', ') || 'user'}</td><td>${u.status}</td><td>${u.is_admin ? '' : html `<button class="link" data-act="user-status" data-id="${u.id}" data-s="${u.status === 'active' ? 'suspended' : 'active'}">${u.status === 'active' ? 'Suspend' : 'Reinstate'}</button>`}</td></tr>`)}</tbody></table></section>`;
        if (tab === 'audit')
            body = html `<section class="panel"><h2>Audit log (latest 60)</h2><table class="table small"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Detail</th></tr></thead><tbody>${data.audit.map((a) => html `<tr><td>${fmtDateTime(a.created_at)}</td><td>${a.actor || 'system'}</td><td>${a.action}</td><td>${a.entity} ${a.entity_id ?? ''} ${a.detail}</td></tr>`)}</tbody></table></section>`;
    }
    return { title: 'Admin', html: html `<section><h1>Admin</h1><nav class="tabs" aria-label="Admin sections">${TABS.map(([k, l]) => html `<a class="tab ${k === tab ? 'on' : ''}" href="/admin?tab=${k}" data-link ${k === tab ? raw('aria-current="page"') : ''}>${l}</a>`)}</nav>${body}</section>` };
}, { auth: true });
function siteForm(s, types) {
    const h = s.hours || {};
    const hrs = Object.entries(h).map(([k, v]) => `${k}=${v}`).join('\n');
    return html `<form class="form-grid" data-form="site" data-id="${s.id || ''}" novalidate>
  <div class="field"><label>Name<input name="name" value="${s.name || ''}" required></label></div><div class="field"><label>Provider<input name="provider" value="${s.provider || ''}" required></label></div>
  <div class="field"><label>City<select name="city">${cityOpts(s.city)}</select></label></div><div class="field"><label>Address<input name="address" value="${s.address || ''}" required></label></div>
  <div class="field"><label>Latitude<input name="lat" value="${s.lat ?? ''}" inputmode="decimal" required></label></div><div class="field"><label>Longitude<input name="lng" value="${s.lng ?? ''}" inputmode="decimal" required></label></div>
  <div class="field span2"><label>Opening hours <span class="muted small">(one per line: Sun-Thu=09:00-17:00 or Fri=Closed)</span><textarea name="hours" rows="3">${hrs}</textarea></label></div>
  <div class="field"><label>Contact<input name="contact" value="${s.contact || ''}"></label></div><div class="field"><label>Restrictions<input name="restrictions" value="${s.restrictions || ''}"></label></div>
  <div class="field span2"><label>Preparation notes<input name="prep_notes" value="${s.prep_notes || ''}"></label></div>
  <fieldset class="span2"><legend>Accepted item types</legend>${types.map((t) => html `<label class="check inline"><input type="checkbox" name="accepts" value="${t.slug}" ${(s.accepts || []).includes(t.slug) ? raw('checked') : ''}> ${t.name}</label>`)}</fieldset>
  <label class="check span2"><input type="checkbox" name="is_example" ${s.is_example ? raw('checked') : ''}> Example / unverified location (labelled in the app). Untick only with a real source and date.</label>
  <div class="field"><label>Source<input name="source" value="${s.source || ''}" placeholder="Provider page or phone confirmation"></label></div><div class="field"><label>Last verified<input name="verified_at" type="date" value="${s.verified_at || ''}"></label></div>
  <label class="check"><input type="checkbox" name="active" ${s.active ? raw('checked') : ''}> Visible in the directory</label><div class="span2"><button class="btn primary">${s.id ? 'Save changes' : 'Add location'}</button></div></form>`;
}
on('app-decide', async (el) => { await post(`/api/admin/applications/${el.dataset.id}/decide`, { action: el.dataset.a }); toast('Done'); refresh(); });
onForm('resolve-report', async (f) => { clearErrors(f); try {
    await post(`/api/admin/reports/${f.dataset.id}/resolve`, formData(f));
    toast('Report closed');
    refresh();
}
catch (e) {
    showError(f, e);
} });
onForm('resolve-order', async (f) => { clearErrors(f); try {
    await post(`/api/admin/orders/${f.dataset.id}/resolve`, formData(f));
    toast('Resolved and recorded in the audit log');
    refresh();
}
catch (e) {
    showError(f, e);
} });
onForm('resolve-locker', async (f) => { clearErrors(f); try {
    await post(`/api/admin/lockers/${f.dataset.id}/resolve`, formData(f));
    toast('Resolved');
    refresh();
}
catch (e) {
    showError(f, e);
} });
onForm('add-category', async (f) => { clearErrors(f); try {
    await post('/api/admin/categories', formData(f));
    await loadState();
    state.config = await get('/api/config');
    toast('Category added');
    refresh();
}
catch (e) {
    showError(f, e);
} });
on('cat-toggle', async (el) => { const c = (await get('/api/admin/data')).categories.find((x) => x.id == el.dataset.id); await put(`/api/admin/categories/${el.dataset.id}`, { ...c, active: el.dataset.active === '1' }); state.config = await get('/api/config'); refresh(); });
onForm('edit-item', async (f) => { const d = formData(f); try {
    await put(`/api/admin/item-types/${f.dataset.id}`, { guidance: d.guidance, specialist: !!d.specialist });
    toast('Saved');
    refresh();
}
catch (e) {
    showError(f, e);
} });
onForm('add-item', async (f) => { clearErrors(f); try {
    await post('/api/admin/item-types', formData(f));
    state.config = await get('/api/config');
    toast('Item type added');
    refresh();
}
catch (e) {
    showError(f, e);
} });
onForm('org-admin', async (f) => { const d = formData(f); await put(`/api/admin/orgs/${f.dataset.id}`, { description: d.description, approved: !!d.approved }); toast('Saved'); refresh(); });
onForm('domains', async (f) => { await put('/api/admin/settings', formData(f)); toast('Saved'); refresh(); });
on('user-status', async (el) => { await post(`/api/admin/users/${el.dataset.id}/status`, { status: el.dataset.s }); refresh(); });
onForm('site', async (f) => {
    clearErrors(f);
    const fd = new FormData(f);
    const hours = {};
    for (const line of String(fd.get('hours') || '').split('\n')) {
        const i = line.indexOf('=');
        if (i > 0)
            hours[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    const body = { name: fd.get('name'), provider: fd.get('provider'), city: fd.get('city'), address: fd.get('address'), lat: Number(fd.get('lat')), lng: Number(fd.get('lng')), hours, contact: fd.get('contact'), restrictions: fd.get('restrictions'), prep_notes: fd.get('prep_notes'), accepts: fd.getAll('accepts'), is_example: fd.has('is_example'), source: fd.get('source'), verified_at: fd.get('verified_at') || null, active: fd.has('active') };
    try {
        if (f.dataset.id)
            await put(`/api/admin/sites/${f.dataset.id}`, body);
        else
            await post('/api/admin/sites', body);
        toast('Location saved and recorded in the audit log');
        refresh();
    }
    catch (e) {
        showError(f, e);
    }
});
