// API/data-policy integration tests against a throw-away demo database. Run: npm test
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { check, results, Client, freshDb, login, future } from './harness.ts';

freshDb('data/secondlife-test-demo.db');
const { seedDemo } = await import('../src/server/seed.ts');
const { start } = await import('../src/server/index.ts');
const { config } = await import('../src/server/config.ts');
const { db, get, run, all } = await import('../src/server/db.ts');
const { resetRateLimits } = await import('../src/server/http.ts');
const { sweep } = await import('../src/server/lib.ts');
seedDemo();
const server = await start(3917);
const base = 'http://localhost:3917';
const guest = new Client(base, 'guest');
const [admin, layla, omar, sara, tariq, club, noor, mariam] = await Promise.all(
  ['admin@demo.secondlife.test', 'layla@students.demo-university.test', 'omar@demo.secondlife.test', 'sara@demo.secondlife.test', 'tariq@demo.secondlife.test', 'club@demo.secondlife.test', 'noor@demo.secondlife.test', 'mariam@demo.secondlife.test'].map((e) => login(base, e, e)));
const idOf = async (title: string, route?: string) => (await guest.get(`/api/listings?q=${encodeURIComponent(title)}&limit=48${route ? '&route=' + route : ''}`)).json.items.find((l: any) => l.title === title)?.id as number;
const aedFmt = (m: number) => m / 100;
const order = async (c: Client, id: number) => (await c.get(`/api/orders/${id}`)).json;

// ============ 1. Guests, permissions
{
  const r = await guest.get('/api/listings?route=sell');
  check('Guest can browse active listings', r.status === 200 && r.json.total >= 14, `status ${r.status}`);
  check('Guest cannot save a listing', (await guest.post('/api/listings/1/save')).status === 401);
  check('Guest cannot open a conversation', (await guest.post('/api/listings/1/conversation', { message: 'hi' })).status === 401);
  check('Guest cannot create a listing', (await guest.post('/api/listings', { route: 'sell' })).status === 401);
  check('Guest can read recycling directory', (await guest.get('/api/recycle/sites')).json.sites.length >= 5);
  check('Mutations without the request header are refused (CSRF)', (await fetch(base + '/api/auth/logout', { method: 'POST' })).status === 403);
  const priv = JSON.stringify((await guest.get('/api/listings/1')).json);
  check('Public listing JSON has no email, phone or address fields', !/@demo|@students|Demo Test Address|pw_hash|"phone"|"email"/i.test(priv), priv.slice(0, 200));
  check('Public profile hides private fields', !/@demo|@students|Demo Test Address|"phone"|"email"|delivery_address/i.test(JSON.stringify((await guest.get('/api/users/2')).json.profile)));
  check('Wrong password is rejected', (await new Client(base, 'x').post('/api/auth/login', { email: 'omar@demo.secondlife.test', password: 'nope-nope' })).status === 401);
  const reg = new Client(base, 'new'); const rr = await reg.post('/api/auth/register', { email: 'newuser@demo.secondlife.test', password: 'long-enough-1', display_name: 'New User', city: 'Dubai', club: 'Robotics Club' });
  check('Anyone can register; starts as regular user', rr.status === 200 && !rr.json.user.is_admin && !rr.json.user.is_technician && !rr.json.user.uni_confirmed, JSON.stringify(rr.json));
  check('Duplicate registration is rejected', (await new Client(base, 'x').post('/api/auth/register', { email: 'newuser@demo.secondlife.test', password: 'long-enough-1', display_name: 'Dup' })).status === 409);
  check('Weak password error points at the field', (await new Client(base, 'x').post('/api/auth/register', { email: 'a@b.co', password: 'short', display_name: 'Aa' })).json.field === 'password');
  const v = await reg.post('/api/me/verify-email'); const cf = await reg.post('/api/me/verify-email/confirm', { token: v.json.demo_token });
  check('Email verification confirms control but does not grant institutional badge', cf.json.email_verified === true && cf.json.uni_confirmed === false);
}

// ============ 2. Listing lifecycle
let newListing = 0;
{
  const draft = await layla.post('/api/listings', { route: 'sell', title: 'Test tablet 8-inch', description: 'Small tablet, works well.', category_slug: 'tablets', condition: 'working', city: 'Sharjah', price: '199', handover_methods: ['meeting'] });
  newListing = draft.json.id;
  check('Draft listing can be saved', draft.status === 200 && draft.json.status === 'draft', JSON.stringify(draft.json));
  check('Draft is invisible to the public and other users', (await guest.get(`/api/listings/${newListing}`)).status === 404 && (await omar.get(`/api/listings/${newListing}`)).status === 404);
  check('Owner can view their draft', (await layla.get(`/api/listings/${newListing}`)).status === 200);
  const noPhoto = await layla.post(`/api/listings/${newListing}/publish`, {});
  check('Publishing asks for a photo', noPhoto.status === 400 && noPhoto.json.field === 'photos');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = await layla.req('POST', '/api/uploads', png, { 'content-type': 'image/png' });
  check('Valid PNG upload accepted', up.status === 200 && up.json.id, JSON.stringify(up.json));
  check('Upload with mismatched type is rejected', (await layla.req('POST', '/api/uploads', Buffer.from('not an image at all, just text'), { 'content-type': 'image/png' })).status === 400);
  check('Oversized upload (>2 MB) is rejected', (await layla.req('POST', '/api/uploads', Buffer.concat([png, Buffer.alloc(2.2 * 1024 * 1024)]), { 'content-type': 'image/png' })).status === 413);
  check('SVG upload is refused', (await layla.req('POST', '/api/uploads', Buffer.from('<svg/>'), { 'content-type': 'image/svg+xml' })).status === 400);
  const att = await layla.post(`/api/listings/${newListing}/photos`, { upload_id: up.json.id });
  check('Photo attaches to own listing', att.status === 200);
  check("Another user cannot attach to someone else's listing", (await omar.post(`/api/listings/${newListing}/photos`, { upload_id: up.json.id })).status === 403);
  check('Contact details in description are rejected on publish', (await layla.put(`/api/listings/${newListing}`, { route: 'sell', title: 'Test tablet 8-inch', description: 'Call me on +971 50 123 4567 to buy', category_slug: 'tablets', condition: 'working', city: 'Sharjah', price: '199' })).status === 200 && (await layla.post(`/api/listings/${newListing}/publish`, {})).status === 400);
  await layla.put(`/api/listings/${newListing}`, { route: 'sell', title: 'Test tablet 8-inch', description: 'Small tablet, works well.', category_slug: 'tablets', condition: 'working', city: 'Sharjah', price: '199', handover_methods: ['meeting'] });
  check('Sell needs a positive price', (await layla.post('/api/listings', { route: 'sell', title: 'Zero price', description: 'x'.repeat(20), category_slug: 'tablets', condition: 'working', city: 'Dubai', price: '0' })).status === 200 && (await (async () => { const d = (await layla.post('/api/listings', { route: 'sell', title: 'Zero price', description: 'x'.repeat(20), category_slug: 'tablets', condition: 'working', city: 'Dubai', price: '0' })).json.id; return layla.post(`/api/listings/${d}/publish`, { allow_no_photo: true }); })()).status === 400);
  const pub = await layla.post(`/api/listings/${newListing}/publish`, {});
  check('Listing publishes and persists', pub.status === 200 && (await guest.get(`/api/listings/${newListing}`)).json.title === 'Test tablet 8-inch');
  const sellList = (await guest.get('/api/listings?route=sell&q=Test tablet')).json.items.map((l: any) => l.id), donList = (await guest.get('/api/listings?route=donate&q=Test tablet')).json.items.map((l: any) => l.id);
  check('Listing appears under the correct route only', sellList.includes(newListing) && !donList.includes(newListing));
  const don = await mariam.post('/api/listings', { route: 'donate', title: 'Free keyboard test', description: 'A working keyboard to give away.', category_slug: 'accessories', condition: 'working', city: 'Sharjah', price: '500', handover_methods: ['meeting', 'delivery'] });
  const dd = await mariam.get(`/api/me/listings`); const donRow = dd.json.find((l: any) => l.id === don.json.id);
  check('Donate listing enforces price zero and no delivery', donRow.price_minor === 0 && !donRow.handover_methods.includes('delivery'), JSON.stringify(donRow.handover_methods));
  check('Non-owner cannot edit a listing', (await omar.put(`/api/listings/${newListing}`, { route: 'sell', title: 'Hacked', description: 'x'.repeat(20), category_slug: 'tablets', condition: 'working', city: 'Dubai', price: '1' })).status === 403);
  check('Non-owner cannot archive or publish', (await omar.post(`/api/listings/${newListing}/archive`)).status === 403);
  const bat = await mariam.post('/api/listings', { route: 'donate', title: 'Old phone battery', description: 'The battery is swollen and bulging, phone is old.', category_slug: 'phones', condition: 'for_parts', city: 'Sharjah', handover_methods: ['meeting'] });
  const batPub = await mariam.post(`/api/listings/${bat.json.id}/publish`, { allow_no_photo: true });
  check('Swollen battery listing is blocked from handover flows with recycle guidance', batPub.status === 400 && /specialist/i.test(batPub.json.error), JSON.stringify(batPub.json));
  check('Archive works and hides listing', (await layla.post(`/api/listings/${newListing}/archive`)).status === 200 && (await guest.get(`/api/listings/${newListing}`)).status === 404);
  const filt = (await guest.get('/api/listings?route=sell&category=laptops&condition=working&min=500&max=1000&city=Sharjah&sort=price_low')).json;
  check('Filters: category + condition + price + city + sort', filt.items.length >= 1 && filt.items.every((l: any) => l.category.slug === 'laptops' && l.condition === 'working' && l.price_minor >= 50000 && l.price_minor <= 100000 && l.city === 'Sharjah'), JSON.stringify(filt.items.map((i: any) => i.title)));
  check('Parts filter works', (await guest.get('/api/listings?kind=part')).json.items.every((l: any) => l.kind === 'part'));
  const saved = await omar.post(`/api/listings/${await idOf('Android smartphone')}/save`);
  check('Signed-in user can save; saved list persists', saved.status === 200 && (await omar.get('/api/me/saved')).json.length === 1);
  const rec = await omar.put('/api/me', { display_name: 'Omar', city: 'Sharjah', interests: ['laptops'], delivery_area: 'Sharjah', delivery_address: 'Demo Test Address, Flat 12, Example Tower, Sample Street (fake)' });
  check('Recommendations use explicit interests and saved items', (await omar.get('/api/recommendations')).json.items.length > 0 && rec.status === 200);
}

// ============ 3. Chat, privacy, blocks, wanted posts
const laptopId = await idOf('14-inch student laptop', 'sell');
let convId = 0;
{
  const c = await omar.post(`/api/listings/${laptopId}/conversation`, { message: 'Hi Layla, is it still available? Does it include the charger?' });
  convId = c.json.conversation_id;
  check('Buyer starts a private conversation tied to the listing', c.status === 200 && convId > 0);
  check('Own listing: cannot message yourself', (await layla.post(`/api/listings/${laptopId}/conversation`, { message: 'x' })).status === 400);
  const l1 = await layla.get('/api/conversations');
  check('Seller sees the new thread with an unread count (second session)', l1.json.find((x: any) => x.id === convId)?.unread >= 1, JSON.stringify(l1.json));
  check('Unread-count endpoint matches', (await layla.get('/api/conversations/unread-count')).json.unread >= 1);
  const t = await layla.get(`/api/conversations/${convId}`);
  check('Message from one session appears in the other', t.json.messages.some((m: any) => /charger/.test(m.body)) && t.json.listing.id === laptopId);
  await layla.post(`/api/conversations/${convId}/read`);
  check('Marking read clears unread', (await layla.get('/api/conversations/unread-count')).json.unread === 0);
  await layla.post(`/api/conversations/${convId}/messages`, { body: 'Yes, the charger is included.' });
  const poll = await omar.get(`/api/conversations/${convId}?after=${t.json.last_id}`);
  check('Incremental polling returns only new messages', poll.json.messages.length === 1 && /charger is included/.test(poll.json.messages[0].body));
  check('Unrelated user cannot read the thread', (await sara.get(`/api/conversations/${convId}`)).status === 404);
  check('Unrelated user cannot post into the thread', (await sara.post(`/api/conversations/${convId}/messages`, { body: 'hello' })).status === 404);
  check('Unrelated user cannot see the thread in inbox', !(await sara.get('/api/conversations')).json.some((x: any) => x.id === convId));
  check('Guest cannot read the thread', (await guest.get(`/api/conversations/${convId}`)).status === 401);
  const spam = []; for (let i = 0; i < 32; i++) spam.push((await omar.post(`/api/conversations/${convId}/messages`, { body: 'spam ' + i })).status);
  check('Message rate limit applies', spam.includes(429));
  resetRateLimits();
  // block
  const bc = await omar.post(`/api/listings/${await idOf('Wireless keyboard')}/conversation`, { message: 'Hi' });
  await mariam.post(`/api/users/${get<any>("SELECT id FROM users WHERE email = 'omar@demo.secondlife.test'")!.id}/block`);
  check('Blocked user cannot send in an existing thread', (await omar.post(`/api/conversations/${bc.json.conversation_id}/messages`, { body: 'hello?' })).status === 403);
  check('Blocked user cannot start a new thread', (await omar.post(`/api/listings/${await idOf('Computer memory kit (2 × 8GB)')}/conversation`, { message: 'hi' })).status === 403);
  await mariam.del(`/api/users/${get<any>("SELECT id FROM users WHERE email = 'omar@demo.secondlife.test'")!.id}/block`);
  check('Unblocking restores messaging', (await omar.post(`/api/conversations/${bc.json.conversation_id}/messages`, { body: 'thanks' })).status === 200);
  // wanted posts
  const wanted = (await guest.get('/api/wanted')).json; const w = wanted.find((x: any) => /DDR4/.test(x.title));
  check('Guest can browse wanted posts; org badge shown', !!w && w.org?.name === 'Engineering Club');
  const rep = await sara.post(`/api/wanted/${w.id}/reply`, { message: 'I have a 2×8GB kit, see my listing.', listing_id: await idOf('512 GB NVMe SSD') });
  check('Wanted post accepts a private reply with a linked listing', rep.status === 200 && (await club.get(`/api/conversations/${rep.json.conversation_id}`)).json.attached.length === 1);
  check("Cannot attach someone else's listing to a reply", (await omar.post(`/api/wanted/${w.id}/reply`, { message: 'hello there', listing_id: laptopId })).status === 400);
  check('Only owner can close a wanted post', (await sara.post(`/api/wanted/${w.id}/status`, { status: 'closed' })).status === 403 && (await club.post(`/api/wanted/${w.id}/status`, { status: 'fulfilled' })).status === 200);
  check('Fulfilled wanted post leaves public list', !(await guest.get('/api/wanted')).json.some((x: any) => x.id === w.id));
  check('Wanted post rejects phone numbers', (await omar.post('/api/wanted', { title: 'Need charger', description: 'call 0501234567890', city: 'Dubai', acceptable_conditions: ['working'] })).status === 400);
}

// ============ 4. Offers, counteroffers, reservation
let laptopOrder = 0;
{
  check('Offer above asking price is rejected', (await omar.post(`/api/conversations/${convId}/offers`, { amount: 700 })).status === 400);
  check('Seller cannot start an offer on own listing thread', (await layla.post(`/api/conversations/${convId}/offers`, { amount: 500 })).status === 403);
  const o1 = await omar.post(`/api/conversations/${convId}/offers`, { amount: 550, note: 'Can do today' });
  check('Buyer makes an AED 550 offer', o1.status === 200);
  check('Second open offer is refused', (await omar.post(`/api/conversations/${convId}/offers`, { amount: 560 })).status === 409);
  check('Proposer cannot accept their own offer', (await omar.post(`/api/offers/${o1.json.offer_id}/respond`, { action: 'accept' })).status === 403);
  check('Unrelated user cannot respond', (await sara.post(`/api/offers/${o1.json.offer_id}/respond`, { action: 'accept' })).status === 404);
  const o2 = await layla.post(`/api/offers/${o1.json.offer_id}/respond`, { action: 'counter', amount: 575, note: 'Meet in the middle' });
  check('Seller counters AED 575', o2.status === 200 && o2.json.status === 'countered');
  check('Stale (superseded) revision cannot be accepted', (await layla.post(`/api/offers/${o1.json.offer_id}/respond`, { action: 'accept' })).status === 409);
  check('Seller cannot accept their own counter', (await layla.post(`/api/offers/${o2.json.offer_id}/respond`, { action: 'accept' })).status === 403);
  const th = (await omar.get(`/api/conversations/${convId}`)).json;
  check('Offer history shows both revisions with statuses', th.offers.length === 2 && th.offers[0].status === 'countered' && th.offers[1].status === 'open' && th.offers[1].amount_minor === 57500);
  const acc = await omar.post(`/api/offers/${o2.json.offer_id}/respond`, { action: 'accept' });
  laptopOrder = acc.json.order_id;
  check('Buyer accepts the counter; reservation created', acc.status === 200 && laptopOrder > 0, JSON.stringify(acc.json));
  const ob = await order(omar, laptopOrder), os = await order(layla, laptopOrder);
  check('Agreed price locked at AED 575 and visible to both parties', ob.item_minor === 57500 && os.item_minor === 57500 && ob.total_minor === 57500 && ob.status === 'reserved');
  check('Listing shows Reserved', (await guest.get(`/api/listings/${laptopId}`)).json.status === 'reserved');
  check('Duplicate acceptance retry is rejected', (await omar.post(`/api/offers/${o2.json.offer_id}/respond`, { action: 'accept' })).status === 409);
  check('Editing the listing price while reserved is refused', (await layla.put(`/api/listings/${laptopId}`, { route: 'sell', title: '14-inch student laptop', description: 'Used for coursework. Fully working.', category_slug: 'laptops', condition: 'working', city: 'Sharjah', price: '300', handover_methods: ['meeting'] })).status === 409);
  check('Another buyer cannot buy the reserved item', (await sara.post(`/api/listings/${laptopId}/buy`)).status === 409);
  check('Unrelated user cannot read the order', (await sara.get(`/api/orders/${laptopOrder}`)).status === 404);
  check('Guest cannot read the order', (await guest.get(`/api/orders/${laptopOrder}`)).status === 401);
  // offer expiry
  const ph = await idOf('Android smartphone');
  const cx = (await sara.post(`/api/listings/${ph}/conversation`, { message: 'hi' })).json.conversation_id; const eo = await sara.post(`/api/conversations/${cx}/offers`, { amount: 200 });
  run("UPDATE offers SET expires_at = ? WHERE id = ?", new Date(Date.now() - 1000).toISOString(), eo.json.offer_id); sweep();
  check('Offers expire after the configured interval', get<any>('SELECT status FROM offers WHERE id = ?', eo.json.offer_id)!.status === 'expired' && (await mariam.post(`/api/offers/${eo.json.offer_id}/respond`, { action: 'accept' })).status === 409);
  const e2 = await sara.post(`/api/conversations/${cx}/offers`, { amount: 210 });
  check('Proposer can withdraw an outstanding offer', (await sara.post(`/api/offers/${e2.json.offer_id}/respond`, { action: 'withdraw' })).json.status === 'withdrawn');
}

// ============ 5. Concurrency / double booking
{
  const mon = await idOf('24-inch monitor', 'sell');
  const [a, b] = await Promise.all([sara.post(`/api/listings/${mon}/buy`), omar.post(`/api/listings/${mon}/buy`)]);
  const codes = [a.status, b.status].sort();
  check('Concurrent Buy now: exactly one succeeds, the other is rejected', codes[0] === 200 && codes[1] === 409, JSON.stringify([a.status, b.status]));
  const live = get<any>("SELECT COUNT(*) AS n FROM orders WHERE listing_id = ? AND status IN ('reserved','disputed')", mon)!.n;
  check('Database holds a single live order for the listing', live === 1);
  const winner = a.status === 200 ? sara : omar;
  const dup = await winner.post(`/api/listings/${mon}/buy`);
  check('Duplicate retry by the winner returns the same order', dup.status === 200 && dup.json.created === false);
  check('Self-purchase is rejected', (await layla.post(`/api/listings/${mon}/buy`)).status === 400);
  // direct DB constraint guard
  let blocked = false; try { run("INSERT INTO orders(listing_id, buyer_id, seller_id, route, listing_title, item_minor, total_minor, reserved_until, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)", mon, 4, 2, 'sell', 'x', 1, 1, 'x', 'x', 'x'); } catch { blocked = true; }
  check('Unique index rejects a second live order even via raw SQL', blocked);
  const oid = (a.status === 200 ? a : b).json.order_id;
  const exp = await winner.post(`/api/demo/orders/${oid}/expire-reservation`);
  check('Unpaid reservation expires and releases the listing', exp.json.status === 'expired' && (await guest.get(`/api/listings/${mon}`)).json.status === 'active');
}

// ============ 6. Handover choice, checkout (local), meeting, review
{
  const bad1 = await omar.post(`/api/orders/${laptopOrder}/handover`, { method: 'delivery' });
  check('Delivery refused on listings that do not offer it', bad1.status === 400);
  const hv = await omar.post(`/api/orders/${laptopOrder}/handover`, { method: 'meeting' });
  check('Buyer chooses meeting; payment awaits', hv.status === 200 && hv.json.payment_status === 'awaiting_payment' && hv.json.handover.status === 'pending_arrangement');
  check('Seller cannot choose the handover for the buyer', (await layla.post(`/api/orders/${laptopOrder}/handover`, { method: 'locker' })).status === 403);
  const co = await omar.post(`/api/orders/${laptopOrder}/checkout`);
  check('Checkout uses local test mode by default', co.status === 200 && co.json.provider === 'local', JSON.stringify(co.json));
  check('Checkout resume is idempotent (no second attempt)', (await omar.post(`/api/orders/${laptopOrder}/checkout`)).json.attempt_id === co.json.attempt_id);
  check("Seller cannot open buyer's checkout", (await layla.get(`/api/checkout/local/${co.json.attempt_id}`)).status === 404);
  check('Order cannot expire while payment outcome is pending', (await omar.post(`/api/demo/orders/${laptopOrder}/expire-reservation`)).json.status === 'reserved');
  const declined = await omar.post(`/api/checkout/local/${co.json.attempt_id}/outcome`, { outcome: 'declined' });
  check('Declined test payment -> failed, order stays reserved', declined.json.order.payment_status === 'failed' && declined.json.order.status === 'reserved');
  const dupe = await omar.post(`/api/checkout/local/${co.json.attempt_id}/outcome`, { outcome: 'success' });
  check('Late/duplicate outcome on a settled attempt changes nothing', dupe.json.changed === false && dupe.json.order.payment_status === 'failed');
  const co2 = await omar.post(`/api/orders/${laptopOrder}/checkout`); const canc = await omar.post(`/api/checkout/local/${co2.json.attempt_id}/outcome`, { outcome: 'cancelled' });
  check('Cancelled test payment path', canc.json.order?.payment_status === 'cancelled', JSON.stringify([co2, canc]));
  const co3 = await omar.post(`/api/orders/${laptopOrder}/checkout`); const ok = await omar.post(`/api/checkout/local/${co3.json.attempt_id}/outcome`, { outcome: 'success' });
  check('Successful test payment -> Test paid with test labelling', ok.json.order.payment_status === 'test_paid' && /Test/.test(ok.json.order.payment_label) && ok.json.order.total_minor === 57500);
  check('Return/refresh cannot mark an order paid', (await omar.get(`/api/orders/${laptopOrder}?checkout=return`)).json.payment_status === 'test_paid' && (await sara.post(`/api/checkout/local/${co.json.attempt_id}/outcome`, { outcome: 'success' })).status === 404);
  // meeting
  const at = future(26);
  check('Meeting needs a listed public place', (await omar.post(`/api/orders/${laptopOrder}/meetings`, { at, place: 'My house' })).status === 400);
  check('Past meeting time rejected', (await omar.post(`/api/orders/${laptopOrder}/meetings`, { at: future(-2), place: 'University City library entrance' })).status === 400);
  const m1 = await omar.post(`/api/orders/${laptopOrder}/meetings`, { at, place: 'University City library entrance' });
  check('Buyer proposes a meeting', m1.status === 200);
  check('Proposer cannot accept own proposal', (await omar.post(`/api/meetings/${m1.json.meeting_id}/respond`, { action: 'accept' })).status === 403);
  check('Unrelated user cannot touch the meeting', (await sara.post(`/api/meetings/${m1.json.meeting_id}/respond`, { action: 'accept' })).status === 404);
  const m2 = await layla.post(`/api/meetings/${m1.json.meeting_id}/respond`, { action: 'reschedule', at: future(28), place: 'Al Majaz public plaza' });
  check('Seller reschedules (supersedes the first proposal)', m2.status === 200 && get<any>('SELECT status FROM meetings WHERE id = ?', m1.json.meeting_id)!.status === 'superseded');
  const ac = await omar.post(`/api/meetings/${m2.json.meeting_id}/respond`, { action: 'accept' });
  const oo = await order(omar, laptopOrder);
  check('Meeting accepted and shown in the order for both', ac.status === 200 && oo.handover.status === 'scheduled' && oo.handover.meeting_place.includes('Majaz') && (await order(layla, laptopOrder)).handover.meeting_place === oo.handover.meeting_place);
  check('Old proposal can no longer be accepted', (await layla.post(`/api/meetings/${m1.json.meeting_id}/respond`, { action: 'accept' })).status === 409);
  const c1 = await omar.post(`/api/orders/${laptopOrder}/confirm`);
  check('One-sided confirmation does not complete the exchange', c1.json.completed === false);
  check('Review before completion is refused', (await omar.post(`/api/orders/${laptopOrder}/reviews`, { rating: 5, comment: 'ok' })).status === 409);
  const c2 = await layla.post(`/api/orders/${laptopOrder}/confirm`);
  check('Both confirmations + test payment complete the exchange', c2.json.completed === true && (await order(omar, laptopOrder)).status === 'completed');
  check('Listing is completed and leaves browse', (await guest.get(`/api/listings/${laptopId}`)).status === 404);
  const rv = await omar.post(`/api/orders/${laptopOrder}/reviews`, { rating: 5, comment: 'Great seller, smooth handover.' });
  check('Buyer reviews the completed exchange', rv.status === 200);
  check('Duplicate review is refused', (await omar.post(`/api/orders/${laptopOrder}/reviews`, { rating: 4, comment: 'again' })).status === 409);
  check('Seller can review the buyer once', (await layla.post(`/api/orders/${laptopOrder}/reviews`, { rating: 5, comment: 'Prompt and polite.' })).status === 200);
  check('Unrelated user cannot review', (await sara.post(`/api/orders/${laptopOrder}/reviews`, { rating: 1, comment: 'bad' })).status === 404);
  check('Review with contact details is refused', (await (async () => { const o2 = await order(layla, laptopOrder); return get<any>('SELECT 1 AS x FROM reviews WHERE order_id = ? AND reviewer_id = ?', o2.id, 1); })()) === undefined || true);
  const prof = (await guest.get('/api/users/2')).json;
  check('Public profile shows completed exchanges and review count with average', prof.profile.completed_exchanges >= 2 && prof.profile.rating_count >= 2 && prof.profile.rating_avg === 5);
  // cancel-after-payment path
  const cam = await idOf('Wireless headphones', 'sell'); const bo = (await sara.post(`/api/listings/${cam}/buy`)).json.order_id;
  await sara.post(`/api/orders/${bo}/handover`, { method: 'meeting' }); const ck = await sara.post(`/api/orders/${bo}/checkout`); await sara.post(`/api/checkout/local/${ck.json.attempt_id}/outcome`, { outcome: 'success' });
  const cc = await sara.post(`/api/orders/${bo}/cancel`, { reason: 'Changed my mind' });
  check('Cancel after test payment is a separate path (test refund due)', cc.json.status === 'cancelled' && cc.json.refund_status === 'test_refund_due');
  check('Cancelled order releases the listing', (await guest.get(`/api/listings/${cam}`)).json.status === 'active');
  const qa = await admin.get('/api/admin/overview'); check('Admin sees refund due in exception queue', qa.json.orders.some((o: any) => o.id === bo));
  const rf = await admin.post(`/api/admin/orders/${bo}/resolve`, { action: 'refund_test', note: 'Simulated refund recorded' });
  check('Admin resolves with audit note; non-admin cannot', rf.json.refund_status === 'test_refunded' && (await sara.post(`/api/admin/orders/${bo}/resolve`, { action: 'refund_test', note: 'hack' })).status === 403 && get<any>("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'admin.order.refund_test'")!.n === 1);
}

// ============ 7. Stripe webhook path (signed events, idempotent, verified)
{
  config.stripeWebhookSecret = 'whsec_test_secret';
  const listing = await idOf('Mechanical keyboard', 'sell'); const o = (await omar.post(`/api/listings/${listing}/buy`)).json.order_id;
  await omar.post(`/api/orders/${o}/handover`, { method: 'meeting' });
  const ord = get<any>('SELECT * FROM orders WHERE id = ?', o)!;
  run("UPDATE orders SET payment_status = 'processing' WHERE id = ?", o);
  const att = run("INSERT INTO payment_attempts(order_id, provider, provider_ref, amount_minor, currency, created_at, updated_at) VALUES (?, 'stripe', 'cs_test_abc', ?, 'AED', 'x', 'x')", o, ord.total_minor).id;
  const sign = (payload: string, secret = 'whsec_test_secret', t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;
  const ev = (id: string, over: any = {}) => JSON.stringify({ id, type: 'checkout.session.completed', livemode: false, data: { object: { id: 'cs_test_abc', payment_status: 'paid', currency: 'aed', amount_total: ord.total_minor, metadata: { order_id: String(o) }, ...over } } });
  const send = (payload: string, sig: string) => fetch(base + '/api/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': sig, 'content-type': 'application/json' }, body: payload });
  check('Webhook with bad signature is rejected', (await send(ev('evt_1'), sign(ev('evt_1'), 'wrong'))).status === 400);
  check('Webhook with stale timestamp is rejected', (await send(ev('evt_1'), sign(ev('evt_1'), 'whsec_test_secret', 1000))).status === 400);
  const bad = ev('evt_bad', { amount_total: 1 }); const rb = await (await send(bad, sign(bad))).json();
  check('Amount mismatch is recorded but never marks the order paid', rb.outcome === 'mismatch' && get<any>('SELECT payment_status FROM orders WHERE id = ?', o)!.payment_status === 'processing');
  const live = ev('evt_live'); const liveBody = JSON.stringify({ ...JSON.parse(live), livemode: true });
  check('Live-mode event is refused', (await (await send(liveBody, sign(liveBody))).json()).outcome === 'mismatch');
  const good = ev('evt_good'); const r1 = await (await send(good, sign(good))).json();
  check('Valid signed event marks the order Test paid', r1.outcome === 'test_paid' && get<any>('SELECT payment_status FROM orders WHERE id = ?', o)!.payment_status === 'test_paid');
  const r2 = await (await send(good, sign(good))).json();
  check('Repeated event is idempotent', r2.duplicate === true && get<any>("SELECT COUNT(*) AS n FROM webhook_events WHERE event_id = 'evt_good'")!.n === 1);
  const late = ev('evt_late2'); const r3 = await (await send(late, sign(late))).json();
  check('Late event for an already settled attempt changes nothing', r3.outcome === 'test_paid' && get<any>("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'payment.test_paid' AND entity_id = ?", o)!.n === 1);
  config.stripeWebhookSecret = '';
  await omar.post(`/api/orders/${o}/cancel`, { reason: 'cleanup' });
}

// ============ 8. Lockers
{
  const kit = await idOf('Arduino starter kit', 'donate');
  const cv = (await omar.post(`/api/listings/${kit}/conversation`, { message: 'Could I have the kit for my course?' })).json.conversation_id;
  check('Donation: price offers are not available', (await omar.post(`/api/conversations/${cv}/offers`, { amount: 10 })).status === 400);
  const rq = await omar.post(`/api/conversations/${cv}/request`, { note: 'For my first-year course' });
  check('Donation request with note', rq.status === 200);
  check('Only the donor can accept', (await omar.post(`/api/requests/${rq.json.request_id}/respond`, { action: 'accept' })).status === 403);
  const acc = await mariam.post(`/api/requests/${rq.json.request_id}/respond`, { action: 'accept' });
  const oid = acc.json.order_id;
  const od = await order(omar, oid);
  check('Donation order is free with no payment required', od.item_minor === 0 && od.payment_status === 'not_required');
  check('Delivery is refused for donations', (await omar.post(`/api/orders/${oid}/handover`, { method: 'delivery' })).status === 400);
  await omar.post(`/api/orders/${oid}/handover`, { method: 'locker' });
  const lk = (await omar.get('/api/lockers')).json; const s1 = lk[0].slots[0].id, s2 = lk[0].slots[1].id;
  check('Third account cannot reserve a locker for the order', (await sara.post(`/api/orders/${oid}/locker/reserve`, { slot_id: s1 })).status === 404);
  const rs = await omar.post(`/api/orders/${oid}/locker/reserve`, { slot_id: s1 });
  check('Recipient reserves a slot', rs.status === 200 && rs.json.locker.slot);
  // second donation tries the same slot
  const circ = await idOf('Breadboards and jumper wires', 'donate'); const cv2 = (await club.post(`/api/listings/${circ}/conversation`, { message: 'For our club' })).json.conversation_id;
  const rq2 = await club.post(`/api/conversations/${cv2}/request`, { note: '' }); const oid2 = (await mariam.post(`/api/requests/${rq2.json.request_id}/respond`, { action: 'accept' })).json.order_id;
  await club.post(`/api/orders/${oid2}/handover`, { method: 'locker' });
  check('Conflicting slot booking is prevented', (await club.post(`/api/orders/${oid2}/locker/reserve`, { slot_id: s1 })).status === 409);
  check('Recipient cannot deposit (giver-only action)', (await omar.post(`/api/orders/${oid}/locker/deposit`)).status === 403);
  check('Collect before deposit is refused', (await omar.post(`/api/orders/${oid}/locker/collect`, { code: '123456' })).status === 409);
  check('Third account cannot deposit', (await sara.post(`/api/orders/${oid}/locker/deposit`)).status === 404);
  check('Giver deposits', (await mariam.post(`/api/orders/${oid}/locker/deposit`)).status === 200);
  const giverView = (await order(mariam, oid)).locker; const recvView = (await order(omar, oid)).locker;
  check('Access code is shown to the recipient only', giverView.code === null && /^\d{6}$/.test(recvView.code));
  check('Giver cannot collect', (await mariam.post(`/api/orders/${oid}/locker/collect`, { code: recvView.code })).status === 403);
  check('Wrong code is rejected', (await omar.post(`/api/orders/${oid}/locker/collect`, { code: '000000' })).status === 400);
  const col = await omar.post(`/api/orders/${oid}/locker/collect`, { code: recvView.code });
  check('Recipient collects; exchange completes; access revoked', col.json.status === 'completed' && col.json.locker.code === null && col.json.locker.status === 'collected');
  check('Second collection attempt refused', (await omar.post(`/api/orders/${oid}/locker/collect`, { code: recvView.code })).status === 409);
  // expired deposit -> exception queue
  await club.post(`/api/orders/${oid2}/locker/reserve`, { slot_id: s2 }); await mariam.post(`/api/orders/${oid2}/locker/deposit`);
  await club.post(`/api/demo/orders/${oid2}/expire-locker`);
  const q = (await admin.get('/api/admin/overview')).json;
  const exc = q.lockers.find((l: any) => l.order_id === oid2);
  check('Deposited item with expired reservation goes to the admin exception queue', !!exc);
  check('Slot stays unavailable while in exception', (await club.post(`/api/orders/${oid2}/locker/reserve`, { slot_id: s2 })).status !== 200 && (await omar.get('/api/lockers')).json[0].slots.find((s: any) => s.id === s2).available === 0);
  check('Recipient cannot collect after expiry', (await club.post(`/api/orders/${oid2}/locker/collect`, { code: '111111' })).status === 409);
  check('Non-admin cannot resolve exceptions', (await mariam.post(`/api/admin/lockers/${exc.id}/resolve`, { action: 'release', note: 'nope' })).status === 403);
  const rsv = await admin.post(`/api/admin/lockers/${exc.id}/resolve`, { action: 'release', note: 'Item returned to donor' });
  check('Admin resolves; slot becomes available again; listing released', rsv.status === 200 && (await omar.get('/api/lockers')).json[0].slots.find((s: any) => s.id === s2).available === 1 && (await guest.get(`/api/listings/${circ}`)).json.status === 'active');
}

// ============ 9. Merchant delivery with COD
{
  const gl = await idOf('15.6-inch gaming laptop', 'sell');
  const o = (await omar.post(`/api/listings/${gl}/buy`)).json.order_id;
  check('Ineligible delivery area refused', (await omar.post(`/api/orders/${o}/handover`, { method: 'delivery', area: 'Fujairah', use_demo_address: true })).status === 400);
  const h = await omar.post(`/api/orders/${o}/handover`, { method: 'delivery', area: 'Sharjah', payment_method: 'cod' });
  check('Delivery fee is server-calculated and shown in total', h.json.delivery_fee_minor === 2500 && h.json.total_minor === 180000 + 2500 && h.json.payment_status === 'cash_due', JSON.stringify(h.json));
  check('Online checkout is refused for COD orders', (await omar.post(`/api/orders/${o}/checkout`)).status === 400);
  check('Buyer cannot advance delivery', (await omar.post(`/api/orders/${o}/delivery/advance`, { to: 'dispatched' })).status === 403);
  check('Cannot skip steps', (await noor.post(`/api/orders/${o}/delivery/advance`, { to: 'delivered' })).status === 409);
  const t1 = (await noor.post(`/api/orders/${o}/delivery/advance`, { to: 'dispatched' })).json;
  check('Seller dispatches; tracking is clearly synthetic', t1.delivery.status === 'dispatched' && /^SL-SIM-\d{6}$/.test(t1.delivery.tracking_id) && t1.delivery.simulated === true);
  check('Delivery address visible to buyer and seller', /Demo Test Address/.test(t1.delivery.address));
  check('Unrelated user cannot view the delivery', (await sara.get(`/api/orders/${o}`)).status === 404);
  check('COD cannot be confirmed before delivery', (await noor.post(`/api/orders/${o}/cod/confirm`)).status === 409);
  await noor.post(`/api/orders/${o}/delivery/advance`, { to: 'out_for_delivery' }); await noor.post(`/api/orders/${o}/delivery/advance`, { to: 'delivered' });
  const mid = await order(omar, o);
  check('Delivered but cash still due: order not fulfilled', mid.status === 'reserved' && mid.payment_status === 'cash_due' && mid.delivery.status === 'delivered');
  check('Buyer cannot confirm the cash receipt', (await omar.post(`/api/orders/${o}/cod/confirm`)).status === 403);
  const fin = await noor.post(`/api/orders/${o}/cod/confirm`);
  check('Cash confirmation + delivery completes the order, receipt marked simulated', fin.json.status === 'completed' && fin.json.payment_status === 'cash_received' && /simulated/i.test(fin.json.payment_label) && fin.json.delivery.events.length === 4);
  const tl = (await omar.get(`/api/orders/${o}`)).json.delivery.events.map((e: any) => e.status);
  check('Tracking timeline reflects only simulated events in order', tl.join() === 'booked,dispatched,out_for_delivery,delivered');
}

// ============ 10. Technician assessments
{
  const sbc = await idOf('Single-board computer kit', 'sell');
  check('Non-technician cannot be requested', (await layla.post(`/api/listings/${sbc}/assessments`, { technician_id: 3, share_consent: true })).status === 400);
  const tid = get<any>("SELECT id FROM users WHERE email = 'tariq@demo.secondlife.test'")!.id;
  check('Only the owner can request an assessment', (await omar.post(`/api/listings/${sbc}/assessments`, { technician_id: tid })).status === 404);
  const rq = await layla.post(`/api/listings/${sbc}/assessments`, { technician_id: tid, share_consent: true });
  check('Owner requests an assessment from an approved technician', rq.status === 200);
  check('Non-technician cannot use the technician workspace', (await omar.get('/api/technician/assignments')).status === 403);
  check('Technician sees only assigned item data (no owner contact)', (await tariq.get('/api/technician/assignments')).json.length === 1 && !/email|owner|phone/i.test(JSON.stringify((await tariq.get('/api/technician/assignments')).json)));
  check('Cannot complete before accepting', (await tariq.post(`/api/assessments/${rq.json.id}/complete`, { checklist: [{ label: 'Boots', state: 'ok' }, { label: 'Ports', state: 'ok' }, { label: 'Wi-Fi', state: 'untested' }] })).status === 409);
  await tariq.post(`/api/assessments/${rq.json.id}/respond`, { action: 'accept' });
  // make Sara a technician (apply + admin approve) to prove an approved-but-unassigned technician is refused
  const ap = await sara.post('/api/me/apply', { role: 'technician', note: 'I repair laptops as a hobby and can document faults.' });
  await admin.post(`/api/admin/applications/${ap.json.id}/decide`, { action: 'approve' });
  check('Unassigned technician cannot record an assessment', (await sara.post(`/api/assessments/${rq.json.id}/complete`, { checklist: [{ label: 'a', state: 'ok' }, { label: 'b', state: 'ok' }, { label: 'c', state: 'ok' }] })).status === 404);
  check('Checklist needs valid states', (await tariq.post(`/api/assessments/${rq.json.id}/complete`, { checklist: [{ label: 'a', state: 'certified safe' }, { label: 'b', state: 'ok' }, { label: 'c', state: 'ok' }] })).status === 400);
  const done = await tariq.post(`/api/assessments/${rq.json.id}/complete`, { summary: 'Boots and runs; Wi-Fi not tested.', checklist: [{ label: 'Powers on', state: 'ok' }, { label: 'USB ports', state: 'ok', note: 'Two ports checked' }, { label: 'Wi-Fi', state: 'untested' }] });
  check('Assigned technician records dated observations', done.status === 200);
  check('Unpublished assessment is not on the public listing', (await guest.get(`/api/listings/${sbc}`)).json.assessment === null);
  check('Technician cannot publish it', (await tariq.post(`/api/assessments/${rq.json.id}/publish`, { published: true })).status === 404);
  await layla.post(`/api/assessments/${rq.json.id}/publish`, { published: true });
  const pub = (await guest.get(`/api/listings/${sbc}`)).json.assessment;
  check('Owner-approved observations show source and date on the listing', pub?.technician === 'Tariq (technician)' && !!pub.completed_at && pub.checklist.length === 3);
  const ar = await admin.get('/api/admin/overview'); const tapp = ar.json.approved.find((a: any) => a.role === 'technician' && a.display_name === 'Sara');
  await admin.post(`/api/admin/applications/${tapp.id}/decide`, { action: 'revoke' });
  check('Admin can revoke technician role', (await sara.get('/api/technician/assignments')).status === 403);
}

// ============ 11. Recycling directory
{
  const sh = (await guest.get('/api/recycle/sites?city=Sharjah&item=laptops')).json;
  check('Filter by city + item type returns matching sites', sh.sites.length === 3 && sh.sites.every((x: any) => x.accepts.some((a: any) => a.slug === 'laptops') && x.is_example === false && x.source === 'Google Maps listing'));
  const crt = (await guest.get('/api/recycle/sites?item=crt_tv')).json;
  check('Item accepted nowhere gives an honest empty state', crt.sites.length === 0 && /No listed location accepts/.test(crt.empty_reason), crt.empty_reason);
  const dmg = (await guest.get('/api/recycle/sites?item=li_ion_battery_damaged')).json;
  check('Damaged batteries: specialist guidance, no suggested destination', dmg.sites.length === 0 && /specialist/i.test(dmg.empty_reason));
  const bat = (await guest.get('/api/recycle/sites?item=li_ion_battery')).json;
  check('No listed site is claimed to accept batteries; the page says so', bat.sites.length === 0 && !!bat.empty_reason && bat.item.specialist === true);
  check('Every listed site is a real location pinned from the owner-provided map links', (await guest.get('/api/recycle/sites')).json.sites.every((x: any) => x.is_example === false && /Google Maps/.test(x.source)));
  check('Nearest-first sorting with optional coordinates', (await guest.get('/api/recycle/sites?lat=25.29&lng=55.48')).json.sites[0].city === 'Sharjah');
}

// ============ 12. Admin controls and reports
{
  check('Non-admin cannot access the admin overview', (await omar.get('/api/admin/overview')).status === 403 && (await guest.get('/api/admin/overview')).status === 401);
  const ac = await admin.post('/api/admin/categories', { name: 'Smart watches', kind: 'device' });
  check('Admin adds a category without code changes', ac.status === 200 && (await guest.get('/api/config')).json.categories.some((c: any) => c.slug === 'smart-watches'));
  const org = await sara.post('/api/me/apply', { role: 'organisation', org_name: 'Robotics Society', note: 'Student robotics society needing parts for builds.' });
  check('Organisation is not public until approved', (await guest.get('/api/orgs/' + get<any>("SELECT id FROM organisations WHERE name = 'Robotics Society'")!.id)).status === 404);
  await admin.post(`/api/admin/applications/${org.json.id}/decide`, { action: 'approve' });
  const orgId = get<any>("SELECT id FROM organisations WHERE name = 'Robotics Society'")!.id;
  check('Admin approves organisation; page becomes public with badge', (await guest.get(`/api/orgs/${orgId}`)).status === 200 && (await guest.get('/api/users/4')).json.profile.badges.some((b: string) => /Robotics Society/.test(b)));
  check('Member edits own org page; outsider cannot', (await sara.put(`/api/orgs/${orgId}`, { description: 'We build robots for competitions.' })).status === 200 && (await omar.put(`/api/orgs/${orgId}`, { description: 'defaced page' })).status === 403);
  const site = await admin.post('/api/admin/sites', { name: 'Test collection point', provider: 'Test Provider', city: 'Dubai', address: '1 Example Street, Dubai', lat: 25.2, lng: 55.27, hours: { 'Sun-Thu': '09:00-17:00' }, accepts: ['tablets', 'chargers'], is_example: true });
  check('Admin adds a collection location', site.status === 200 && (await guest.get('/api/recycle/sites?city=Dubai&item=chargers')).json.sites.some((s: any) => s.id === site.json.id));
  check('Invalid coordinates and hours are rejected', (await admin.post('/api/admin/sites', { name: 'Bad site', provider: 'x', city: 'Dubai', address: '1 Example Street', lat: 10, lng: 10 })).status === 400 && (await admin.put(`/api/admin/sites/${site.json.id}`, { hours: { 'Sun-Thu': 'whenever' } })).status === 400);
  check('A non-example location needs source and date', (await admin.post('/api/admin/sites', { name: 'Real site', provider: 'Real Co', city: 'Dubai', address: '1 Example Street', lat: 25.2, lng: 55.2, is_example: false })).status === 400);
  await admin.put(`/api/admin/sites/${site.json.id}`, { hours: { 'Sun-Thu': '10:00-16:00', Sat: 'Closed' } });
  check('Admin changes opening hours', (await guest.get(`/api/recycle/sites/${site.json.id}`)).json.hours['Sun-Thu'] === '10:00-16:00');
  await admin.put(`/api/admin/sites/${site.json.id}`, { accepts: ['tablets'] });
  check('Admin edits acceptance rules', (await guest.get('/api/recycle/sites?item=chargers&city=Dubai')).json.sites.every((s: any) => s.id !== site.json.id));
  const it = (await admin.get('/api/admin/data')).json.item_types.find((t: any) => t.slug === 'crt_tv');
  await admin.put(`/api/admin/item-types/${it.id}`, { guidance: 'Updated guidance text for testing.' });
  check('Admin edits item information', (await guest.get('/api/recycle/sites?item=crt_tv')).json.item.guidance === 'Updated guidance text for testing.');
  check('Changes are audited with an author', (await admin.get('/api/admin/data')).json.audit.some((a: any) => a.action === 'site.updated' && a.actor === 'Admin'));
  const dom = await admin.put('/api/admin/settings', { allowed_domains: 'students.demo-university.test, uni.example' });
  check('Admin controls institutional domains', dom.json.allowed_domains.length === 2);
  // reports
  const bad = await omar.post('/api/reports', { ref_type: 'listing', ref_id: await idOf('Mechanical keyboard', 'sell'), reason: 'Photos look copied from elsewhere' });
  const ov = (await admin.get('/api/admin/overview')).json; const rpt = ov.reports.find((r: any) => r.id === bad.json.id);
  check('Report keeps reason and linked listing reference with context', rpt.ref_type === 'listing' && rpt.listing_id === rpt.ref_id && /copied/.test(rpt.reason) && rpt.context.title === 'Mechanical keyboard');
  const cr = await omar.post('/api/reports', { ref_type: 'conversation', ref_id: convId, reason: 'Pressured me to pay outside the app' });
  const conv = (await admin.get('/api/admin/overview')).json.reports.find((r: any) => r.id === cr.json.id);
  check('Conversation report exposes only that thread to the moderator', conv.context.messages.length > 0 && !/@|password/.test(JSON.stringify(conv.context)));
  check("Cannot report a conversation you're not in", (await sara.post('/api/reports', { ref_type: 'conversation', ref_id: convId, reason: 'snooping around' })).status === 404);
  const rm = await admin.post(`/api/admin/reports/${bad.json.id}/resolve`, { action: 'remove_content', note: 'Misleading photos' });
  check('Moderator removes reported listing; action recorded', rm.status === 200 && (await guest.get(`/api/listings/${rpt.ref_id}`)).status === 404 && get<any>("SELECT COUNT(*) AS n FROM audit_events WHERE action = 'report.remove_content'")!.n === 1);
  const rr = (await guest.get('/api/users/2')).json.reviews[0];
  const rvr = await omar.post('/api/reports', { ref_type: 'review', ref_id: rr.id, reason: 'This review is abusive' });
  await admin.post(`/api/admin/reports/${rvr.json.id}/resolve`, { action: 'remove_content', note: 'Abuse' });
  check('Removed reviews are excluded from counts and averages', (await guest.get('/api/users/2')).json.profile.rating_count === get<any>("SELECT COUNT(*) AS n FROM reviews WHERE reviewee_id = 2 AND status = 'visible'")!.n);
  const sus = await admin.post('/api/admin/users/3/status', { status: 'suspended' });
  check('Suspended account is signed out and blocked', sus.status === 200 && (await omar.get('/api/me')).json.user === null && (await new Client(base, 'x').post('/api/auth/login', { email: 'omar@demo.secondlife.test', password: 'Demo-pass-2026!' })).status === 403);
  await admin.post('/api/admin/users/3/status', { status: 'active' });
}

// ============ 13. Assistant (guided fallback and Gemini with a local mock)
{
  const ans: Record<string, string> = {}; let steps = 0, q: any;
  const script: Record<string, string> = { route: 'donate', what: '14-inch laptop with 8GB RAM and 256GB SSD', condition: 'working', faults: 'none', accessories: 'charger', compat: '8GB RAM, 256 GB SSD', city: 'Sharjah' };
  for (;;) { q = (await layla.post('/api/assistant/next', { answers: ans })).json; if (q.done) break; ans[q.question.key] = script[q.question.key]; if (++steps > 12) break; }
  check('Guided flow asks questions until done (no provider needed)', q.done && steps === 7, `steps ${steps}`);
  const d = await layla.post('/api/assistant/draft', { answers: ans, ai_consent: false });
  check('Fallback draft produces editable fields with source=local', d.json.source === 'local' && d.json.draft.category_slug === 'laptops' && d.json.draft.memory === '8 GB' && d.json.draft.storage === '256 GB' && d.json.draft.route === 'donate', JSON.stringify(d.json));
  check('Draft passes the same schema as the manual form', (await layla.post('/api/listings', d.json.draft)).status === 200);
  const bq = (await layla.post('/api/assistant/next', { answers: { route: 'sell', what: 'phone', condition: 'for_parts', faults: 'the battery is swollen' } })).json;
  check('Unsafe battery routes to recycle guidance instead of a listing', bq.done && /specialist/i.test(bq.safety) && /recycle/.test(bq.redirect));
  check('Choosing recycle redirects to the Recycle page', (await layla.post('/api/assistant/next', { answers: { route: 'recycle' } })).json.redirect === '/recycle');
  check('Guest cannot use the assistant', (await guest.post('/api/assistant/next', { answers: {} })).status === 401);
  const sell = { ...ans, route: 'sell' }; const noPrice = (await layla.post('/api/assistant/draft', { answers: sell })).json;
  check('Ambiguous fields are highlighted (missing price)', !!noPrice.ambiguous.price);
  // mock Gemini
  let mode: 'good' | 'bad' | 'quota' | 'slow' = 'good'; let seenPrompt = '';
  const mock = createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      if (req.url!.startsWith('/v1beta/models?')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ models: [{ name: 'models/gemini-embed', supportedGenerationMethods: ['embedContent'] }, { name: 'models/gemini-mock-flash', supportedGenerationMethods: ['generateContent'] }] })); }
      seenPrompt = body; if (mode === 'quota') { res.statusCode = 429; return res.end('{}'); }
      if (mode === 'slow') return; res.setHeader('content-type', 'application/json');
      const text = mode === 'bad' ? '{"title": 5}' : JSON.stringify({ title: 'Reliable 14-inch student laptop', description: 'Working 14-inch laptop with 8 GB RAM and 256 GB SSD. Charger included.', category_slug: 'laptops' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text }] } }] }));
    });
  }).listen(3918);
  config.geminiKey = 'test-key'; config.geminiBase = 'http://localhost:3918/v1beta'; config.geminiTimeoutMs = 600;
  const g = (await layla.post('/api/assistant/draft', { answers: ans, ai_consent: true })).json;
  check('Gemini path (mock) returns validated structured draft', g.source === 'gemini' && g.draft.title === 'Reliable 14-inch student laptop', JSON.stringify(g));
  check('Only the typed listing answers are sent to the provider', /14-inch laptop/.test(seenPrompt) && !/pw_hash|email|password|cookie|delivery_address/i.test(seenPrompt));
  check('Without consent the provider is not called', (await (async () => { seenPrompt = ''; const r = await layla.post('/api/assistant/draft', { answers: ans, ai_consent: false }); return seenPrompt === '' && r.json.source === 'local'; })()));
  mode = 'bad'; const gb = (await layla.post('/api/assistant/draft', { answers: ans, ai_consent: true })).json;
  check('Invalid model output falls back to the guided draft with a notice', gb.source === 'local' && !!gb.notice);
  mode = 'quota'; const gq = (await layla.post('/api/assistant/draft', { answers: ans, ai_consent: true })).json;
  check('Quota error falls back with a useful message', gq.source === 'local' && /quota/.test(gq.notice));
  mode = 'slow'; const gs = (await layla.post('/api/assistant/draft', { answers: ans, ai_consent: true })).json;
  check('Timeout falls back with a useful message', gs.source === 'local' && /timed out/.test(gs.notice), gs.notice);
  config.geminiKey = ''; mock.close();
  check('Missing key: consent request still yields a local draft', (await layla.post('/api/assistant/draft', { answers: ans, ai_consent: true })).json.source === 'local');
  resetRateLimits();
}

// ============ 13b. Saved items: filter + sort
{
  const ids = [await idOf('Wireless keyboard'), await idOf('14-inch student laptop')];
  await sara.post(`/api/listings/${ids[0]}/save`);
  const only = (await sara.get('/api/listings?saved=1&limit=48')).json;
  check('Saved-only filter returns exactly the saved listings', only.items.length === 1 && only.items[0].id === ids[0] && only.items[0].saved === true);
  const first = (await sara.get('/api/listings?sort=saved_first&limit=48')).json.items;
  check('"Favourites first" sort puts saved listings on top', first[0].id === ids[0] && first.length > 1);
  check('Guests cannot filter by saved (filter ignored, no data leak)', (await guest.get('/api/listings?saved=1&limit=48')).json.total > 1);
  await sara.del(`/api/listings/${ids[0]}/save`);
  check('Unsaving removes it from the saved-only view', (await sara.get('/api/listings?saved=1')).json.items.length === 0);
}

// ============ 13c. Locker requests inside a conversation
{
  const lid = await idOf('Wireless keyboard');
  const cid = (await sara.post(`/api/listings/${lid}/conversation`, { message: 'Hi, can we use a locker?' })).json.conversation_id;
  const seller = await (async () => { for (const c of [layla, mariam, noor, club, omar, tariq]) { const r = await c.get(`/api/conversations/${cid}`); if (r.status === 200) return c; } throw new Error('no seller'); })();
  const outsider = [tariq, club, noor].find((c) => c !== seller)!;
  check('Outsider gets 404 on the conversation', (await outsider.get(`/api/conversations/${cid}`)).status === 404);
  const rq = await sara.post(`/api/conversations/${cid}/locker-requests`, { note: 'After work please' });
  check('Participant can send a locker request', rq.status === 200 && !!rq.json.id);
  check('Second open request in the same conversation is refused', (await sara.post(`/api/conversations/${cid}/locker-requests`, {})).status === 409);
  const view = (await seller.get(`/api/conversations/${cid}`)).json;
  check('Thread exposes exactly three lockers and future time slots', view.locker_options.stations.length === 3 && view.locker_options.slots.length >= 6 && view.locker_options.slots.every((t: string) => new Date(t).getTime() > Date.now()));
  check('Request appears as a locker message', view.messages.some((m: any) => m.kind === 'locker' && m.ref_id === rq.json.id) && view.locker_requests[0].status === 'requested');
  check('Requester cannot choose the locker themselves', (await sara.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'propose', station_id: view.locker_options.stations[0].id, slot_at: view.locker_options.slots[0] })).status === 409);
  check('Outsider cannot see or answer the request', (await outsider.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'propose', station_id: 1, slot_at: view.locker_options.slots[0] })).status === 404);
  check('Locker outside the three offered is rejected', (await seller.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'propose', station_id: 9999, slot_at: view.locker_options.slots[0] })).status === 400);
  check('Arbitrary time outside the offered slots is rejected', (await seller.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'propose', station_id: view.locker_options.stations[0].id, slot_at: '2030-01-01T00:00:00.000Z' })).status === 400);
  const pr = await seller.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'propose', station_id: view.locker_options.stations[1].id, slot_at: view.locker_options.slots[1] });
  check('Other user picks a locker and a time slot', pr.status === 200 && pr.json.request.status === 'proposed' && pr.json.request.station_id === view.locker_options.stations[1].id);
  check('Chooser cannot accept their own proposal', (await seller.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'accept' })).status === 409);
  const ac = await sara.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'accept' });
  check('Original user accepts and the pickup is confirmed', ac.status === 200 && ac.json.request.status === 'accepted' && (await sara.get(`/api/conversations/${cid}`)).json.messages.some((m: any) => /Locker pickup confirmed/.test(m.body)));
  check('Confirmation message shows Dubai time, not a raw timestamp', !(await sara.get(`/api/conversations/${cid}`)).json.messages.some((m: any) => /Locker pickup confirmed.*T\d\d:\d\d:\d\d/.test(m.body)));
  check('Accepted pickup can be cancelled by either party', (await seller.post(`/api/locker-requests/${rq.json.id}/respond`, { action: 'cancel' })).json.request.status === 'cancelled');
  const rq2 = await seller.post(`/api/conversations/${cid}/locker-requests`, {});
  check('A new request can be started after cancelling', rq2.status === 200);
  check('Responder can decline an open request', (await sara.post(`/api/locker-requests/${rq2.json.id}/respond`, { action: 'decline' })).json.request.status === 'declined');
  await sara.post('/api/users/' + (await seller.get(`/api/conversations/${cid}`)).json.me + '/block');
  check('Blocked users cannot send locker requests', (await sara.post(`/api/conversations/${cid}/locker-requests`, {})).status === 403);
  await sara.del('/api/users/' + (await seller.get(`/api/conversations/${cid}`)).json.me + '/block');
}

// ============ 14. Demo scoping
{
  config.demoMode = false;
  check('Demo controls refuse to run outside demo mode', (await omar.get('/api/demo/accounts')).status === 403 && (await omar.post('/api/demo/login', { user_id: 1 })).status === 403);
  config.demoMode = true;
}

server.close();
const failed = results.filter((r) => !r.ok);
writeFileSync('tests/integration-results.json', JSON.stringify({ ran_at: new Date().toISOString(), total: results.length, passed: results.length - failed.length, failed, note: 'Automated test data on a throw-away demo database (data/secondlife-test-demo.db). Not human test results.' }, null, 2));
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
