import { all, get, run, tx, now, json, audit, notify } from '../db.ts';
import { GET, POST, bad, conflict, forbidden, notFound, requireUser, requireTech, intParam, str } from '../http.ts';
import { CONDITION_LABEL } from '../lib.ts';

GET('/api/technicians', () => all('SELECT id, display_name, city FROM users WHERE is_technician = 1 AND status = \'active\' ORDER BY display_name'));

// Owner requests an assessment from an approved technician and consents (or not) to sharing it with viewers.
POST('/api/listings/:id/assessments', (c) => {
  const u = requireUser(c);
  const l = get<any>('SELECT * FROM listings WHERE id = ?', intParam(c, 'id'));
  if (!l || l.owner_id !== u.id) throw notFound('Listing not found.');
  if (!['draft', 'active'].includes(l.status)) throw conflict('Assessments can be requested for draft or active listings.');
  const tech = get<any>('SELECT id FROM users WHERE id = ? AND is_technician = 1 AND status = \'active\'', Number(c.body?.technician_id));
  if (!tech) throw bad('Choose an approved technician.', 'technician_id');
  if (tech.id === u.id) throw bad('You cannot assess your own item.', 'technician_id');
  if (get("SELECT 1 FROM assessments WHERE listing_id = ? AND status IN ('requested','accepted')", l.id)) throw conflict('This listing already has an assessment in progress.');
  const t = now();
  const id = run('INSERT INTO assessments(listing_id, owner_id, technician_id, share_consent, created_at, updated_at) VALUES (?,?,?,?,?,?)', l.id, u.id, tech.id, c.body?.share_consent ? 1 : 0, t, t).id;
  notify(tech.id, `${u.display_name} asked you to assess "${l.title}".`, '/technician');
  audit(u.id, 'assessment.requested', 'assessment', id);
  return { id };
});
// A technician sees only items assigned to them, and only the facts needed to inspect it.
GET('/api/technician/assignments', (c) => {
  const u = requireTech(c);
  return all<any>('SELECT a.*, l.title, l.condition, l.known_issues, l.model, l.manufacturer, l.compatibility, l.accessories, l.city FROM assessments a JOIN listings l ON l.id = a.listing_id WHERE a.technician_id = ? ORDER BY a.id DESC', u.id).map((a) => ({
    id: a.id, status: a.status, listing_id: a.listing_id, title: a.title, condition: CONDITION_LABEL[a.condition], known_issues: a.known_issues, model: a.model, manufacturer: a.manufacturer,
    compatibility: a.compatibility, accessories: a.accessories, city: a.city, checklist: json(a.checklist, []), summary: a.summary, completed_at: a.completed_at, created_at: a.created_at, share_consent: !!a.share_consent,
  }));
});
const asg = (id: number) => { const a = get<any>('SELECT * FROM assessments WHERE id = ?', id); if (!a) throw notFound('Assessment not found.'); return a; };
POST('/api/assessments/:id/respond', (c) => {
  const u = requireTech(c); const a = asg(intParam(c, 'id'));
  if (a.technician_id !== u.id) throw notFound('Assessment not found.');
  if (a.status !== 'requested') throw conflict(`This request is ${a.status}.`);
  const act = c.body?.action; if (!['accept', 'decline'].includes(act)) throw bad('Choose accept or decline.', 'action');
  run('UPDATE assessments SET status = ?, updated_at = ? WHERE id = ?', act === 'accept' ? 'accepted' : 'declined', now(), a.id);
  notify(a.owner_id, `The technician ${act === 'accept' ? 'accepted' : 'declined'} your assessment request.`, '/my/listings');
  return { status: act === 'accept' ? 'accepted' : 'declined' };
});
POST('/api/assessments/:id/complete', (c) => {
  const u = requireTech(c); const a = asg(intParam(c, 'id'));
  if (a.technician_id !== u.id) throw notFound('Assessment not found.');
  if (a.status !== 'accepted') throw conflict('Accept the request before recording observations.');
  const items = Array.isArray(c.body?.checklist) ? c.body.checklist : [];
  if (items.length < 3 || items.length > 20) throw bad('Record between 3 and 20 checklist items.', 'checklist');
  const clean = items.map((i: any, n: number) => {
    if (!['ok', 'fault', 'untested'].includes(i?.state)) throw bad(`Item ${n + 1}: choose Working, Fault seen or Not tested.`, 'checklist');
    return { label: str(i.label, 'checklist', 80, { required: true }), state: i.state, note: str(i.note, 'checklist', 200) };
  });
  const t = now();
  run("UPDATE assessments SET status = 'completed', checklist = ?, summary = ?, completed_at = ?, updated_at = ? WHERE id = ?", JSON.stringify(clean), str(c.body?.summary, 'summary', 400), t, t, a.id);
  notify(a.owner_id, 'Your technician assessment is complete. Review it and choose whether to publish it on your listing.', '/my/listings');
  audit(u.id, 'assessment.completed', 'assessment', a.id);
  return { status: 'completed' };
});
POST('/api/assessments/:id/publish', (c) => {
  const u = requireUser(c); const a = asg(intParam(c, 'id'));
  if (a.owner_id !== u.id) throw notFound('Assessment not found.');
  if (a.status !== 'completed') throw conflict('Only completed assessments can be shown on the listing.');
  const pub = c.body?.published ? 1 : 0;
  run('UPDATE assessments SET published = ?, share_consent = ?, updated_at = ? WHERE id = ?', pub, pub ? 1 : a.share_consent, now(), a.id);
  audit(u.id, pub ? 'assessment.published' : 'assessment.unpublished', 'assessment', a.id);
  return { published: !!pub };
});
POST('/api/assessments/:id/withdraw', (c) => {
  const u = requireUser(c); const a = asg(intParam(c, 'id'));
  if (a.owner_id !== u.id) throw notFound('Assessment not found.');
  if (!['requested', 'accepted'].includes(a.status)) throw conflict('Only pending assessments can be withdrawn.');
  run("UPDATE assessments SET status = 'withdrawn', updated_at = ? WHERE id = ?", now(), a.id);
  return { status: 'withdrawn' };
});
// Owner can read their own assessment (including the unpublished checklist) to decide whether to publish it.
GET('/api/assessments/:id', (c) => {
  const u = requireUser(c); const a = asg(intParam(c, 'id'));
  if (a.owner_id !== u.id && a.technician_id !== u.id) throw notFound('Assessment not found.');
  return { id: a.id, listing_id: a.listing_id, status: a.status, published: !!a.published, share_consent: !!a.share_consent, checklist: json(a.checklist, []), summary: a.summary, completed_at: a.completed_at,
    technician: get('SELECT id, display_name FROM users WHERE id = ?', a.technician_id) };
});
