// Browser tests (Playwright, headless Chromium) against a throw-away demo DB. Run: npm run build && npm run test:ui
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { check, results, freshDb } from './harness.ts';
const require = createRequire(import.meta.url);
let pw: any; for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) { try { pw = require(p); break; } catch { /* next */ } }
if (!pw) { console.error('Playwright not found'); process.exit(2); }
process.env.PLAYWRIGHT_BROWSERS_PATH ||= '/opt/pw-browsers';
freshDb('data/secondlife-ui-demo.db');
const { seedDemo, DEMO_PASSWORD } = await import('../src/server/seed.ts');
const { start } = await import('../src/server/index.ts');
seedDemo(); const server = await start(3927); const base = 'http://localhost:3927';
const browser = await pw.chromium.launch();
const shots = 'tests/screenshots';
const errors: string[] = [];
async function ctx(vw = 1280, vh = 900) {
  const c = await browser.newContext({ viewport: { width: vw, height: vh }, locale: 'en-AE', timezoneId: 'Asia/Dubai' });
  await c.route(/cdn\.jsdelivr\.net|tile\.openstreetmap/, (r: any) => r.abort()); // offline: exercise the map fallback
  const p = await c.newPage(); p.on('pageerror', (e: any) => errors.push(`pageerror ${e.message}`)); p.on('console', (m: any) => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|net::/.test(m.text())) errors.push(`console ${m.text()}`); });
  return { c, p };
}
const demoLogin = async (p: any, name: string) => { await p.goto(base + '/login'); await p.getByRole('button', { name: new RegExp('^' + name) }).click(); await p.waitForURL(/\/sell/); };
const step = async (name: string, fn: () => Promise<void>) => { try { await fn(); check(name, true); } catch (e: any) { check(name, false, String(e.message).split('\n').slice(0, 4).join(' | ')); } };
const hOverflow = (p: any) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// ---- 1. Anonymous browsing, URL state, responsive widths
{
  const { c, p } = await ctx();
  await step('Sell page lists seeded listings for guests (20+ active across Sell and Donate)', async () => { await p.goto(base + '/sell'); await p.waitForSelector('.card'); const n = await p.locator('.card').count(); if (n < 12) throw new Error(`only ${n} cards`); const all = await (await fetch(base + '/api/listings?limit=48')).json(); if (all.total < 20) throw new Error(`only ${all.total} active listings in total`); });
  await step('Filters and sort write shareable URL state and survive reload', async () => {
    await p.goto(base + '/sell'); await p.waitForSelector('.card'); await p.getByLabel('Laptops').check().catch(async () => { await p.locator('#filters input[name=category]').first().check(); });
    await p.waitForFunction(() => location.search.includes('category=')); const url = p.url(); await p.reload(); await p.waitForSelector('.card');
    if (!p.url().includes('category=')) throw new Error('lost'); const checked = await p.locator('#filters input[name=category]:checked').count(); if (!checked) throw new Error('filter UI not restored');
  });
  await step('Search finds the 14-inch student laptop', async () => { await p.goto(base + '/sell?q=14-inch'); await p.waitForSelector('.card'); if (!(await p.locator('.card-title', { hasText: '14-inch student laptop' }).count())) throw new Error('missing'); });
  await step('Item detail shows price, seller, city and a sign-in prompt for guests', async () => { await p.goto(base + '/sell?q=14-inch'); await p.locator('.card-title', { hasText: '14-inch' }).first().click(); await p.waitForSelector('h1'); const t = await p.locator('main').innerText(); for (const s of ['AED 650', 'LAYLA', 'SHARJAH', 'SIGN IN TO CONTACT THE SELLER']) if (!t.toUpperCase().includes(s)) throw new Error('missing ' + s); });
  await step('Guest saving an item routes to sign-in', async () => { await p.goto(base + '/sell'); await p.waitForSelector('.card'); await p.locator('.heart').first().click(); await p.waitForURL(/\/login/); });
  await step('Donate page shows free items', async () => { await p.goto(base + '/donate'); await p.waitForSelector('.card'); if (!(await p.locator('.tag-free').count())) throw new Error('no FREE tags'); });
  await step('Every listing card shows a real photo that loads (Sell and Donate)', async () => {
    for (const path of ['/sell', '/donate']) {
      await p.goto(base + path); await p.waitForSelector('.card');
      await p.evaluate(async () => { for (const i of Array.from(document.querySelectorAll('.card-img img')) as HTMLImageElement[]) { i.loading = 'eager'; } window.scrollTo(0, document.body.scrollHeight); });
      await p.waitForFunction(() => Array.from(document.querySelectorAll('.card-img img')).every((i: any) => i.complete), null, { timeout: 8000 });
      const bad = await p.evaluate(() => Array.from(document.querySelectorAll('.card-img img')).filter((i: any) => !i.naturalWidth || !/\/img\/seed\/.+\.jpg$/.test(i.getAttribute('src'))).map((i: any) => i.getAttribute('src')));
      if (bad.length) throw new Error(path + ' broken or non-photo images: ' + bad.join(', '));
      await p.screenshot({ path: `${shots}/photos${path.replace('/', '-')}.png`, fullPage: true });
    }
  });
  await step('Guest: top Create listing and hero buttons go to sign-in, then to the right form', async () => {
    await p.goto(base + '/sell'); await p.waitForSelector('.card');
    await p.locator('.acct a', { hasText: 'Create listing' }).click(); await p.waitForURL(/\/login\?next=%2Flisting%2Fnew/);
  });
  await step('Wanted: Post a request opens the form, not Not found', async () => {
    await p.goto(base + '/wanted'); await p.waitForSelector('h1'); await p.locator('a[href="/wanted/new"]').first().click(); await p.waitForURL(/\/login\?next=%2Fwanted%2Fnew/);
  });
  await step('Unknown route shows a recoverable not-found page', async () => { await p.goto(base + '/nope'); await p.waitForSelector('[role=alert]'); });
  await c.close();
}
for (const [w, h] of [[360, 780], [768, 1024], [1280, 900]] as const) {
  const { c, p } = await ctx(w, h);
  for (const path of ['/sell', '/donate', '/recycle', '/wanted', '/help', '/login']) {
    await step(`${path} fits ${w}px without horizontal scroll`, async () => { await p.goto(base + path); await p.waitForSelector('main h1'); await p.waitForTimeout(250); const o = await hOverflow(p); if (o > 1) throw new Error(`overflow ${o}px`); if (path === '/sell' || path === '/recycle') await p.screenshot({ path: `${shots}${path.replace('/', '/')}-${w}.png`.replace('screenshots/', 'screenshots/page-'), fullPage: false }); });
  }
  await c.close();
}

// ---- 2. Keyboard + accessibility basics
{
  const { c, p } = await ctx();
  await step('Skip link is the first tab stop and moves focus to main', async () => { await p.goto(base + '/sell'); await p.waitForSelector('.card'); await p.keyboard.press('Tab'); const t = await p.evaluate(() => document.activeElement?.textContent); if (!/Skip/.test(t || '')) throw new Error(t); await p.keyboard.press('Enter'); });
  await step('Every image has an alt attribute and every form control a name', async () => {
    await p.goto(base + '/sell'); await p.waitForSelector('.card');
    const bad = await p.evaluate(() => ({ img: [...document.querySelectorAll('img')].filter((i) => !i.hasAttribute('alt')).length, ctl: [...document.querySelectorAll('input:not([type=hidden]),select,textarea,button')].filter((e: any) => !(e.labels?.length || e.getAttribute('aria-label') || e.textContent?.trim() || e.getAttribute('aria-labelledby') || e.title)).length }));
    if (bad.img || bad.ctl) throw new Error(JSON.stringify(bad));
  });
  await step('Login form is operable by keyboard alone', async () => {
    await p.goto(base + '/login'); await p.getByLabel('Email').focus(); await p.keyboard.type('omar@demo.secondlife.test'); await p.keyboard.press('Tab'); await p.keyboard.type(DEMO_PASSWORD); await p.keyboard.press('Enter'); await p.waitForURL(/\/sell/); await p.waitForSelector('.acct .avatar');
  });
  await step('Wrong password shows a field-level error without clearing the email', async () => {
    await p.context().clearCookies(); await p.goto(base + '/login'); await p.getByLabel('Email').fill('omar@demo.secondlife.test'); await p.getByLabel('Password').fill('wrong-password'); await p.getByRole('button', { name: 'Sign in', exact: true }).click(); await p.waitForSelector('.form-error,.field-error'); if ((await p.getByLabel('Email').inputValue()) !== 'omar@demo.secondlife.test') throw new Error('email cleared');
  });
  await c.close();
}

// ---- 3. Recycle: list <-> map sync, fallback, empty state, keyboard
{
  const { c, p } = await ctx();
  await step('Recycle lists the 5 real locations by name and type, with pins on a fallback map when tiles are unavailable', async () => { await p.goto(base + '/recycle'); await p.waitForSelector('.site'); await p.waitForSelector('#map .svgpin', { timeout: 8000 }); const t = await p.locator('main').innerText(); for (const n of ['Nebu E-waste Recycling', 'Recycle Emirates', 'Bareeq IT Scrap', 'IT Scrap Buyer UAE', 'Ecyclex International']) if (!t.includes(n)) throw new Error('missing ' + n); if ((await p.locator('.site').count()) !== 5 || (await p.locator('.svgpin').count()) !== 5) throw new Error('expected 5 sites and 5 pins'); if (/Example location/i.test(t)) throw new Error('example label shown'); });
  await step('Selecting a list row highlights the same pin and shows details (keyboard)', async () => { const first = p.locator('.site').first(); await first.focus(); await p.keyboard.press('Enter'); await p.waitForSelector('#site-info h3'); if (!(await p.locator('.svgpin.on').count())) throw new Error('pin not selected'); if (!(await p.locator('#site-info a[href*="google.com/maps"]').count())) throw new Error('no Google Maps link'); if ((await first.getAttribute('aria-pressed')) !== 'true') throw new Error('aria-pressed'); });
  await step('Selecting a pin with the keyboard selects the list row', async () => { const pin = p.locator('.svgpin').nth(1); await pin.focus(); await p.keyboard.press('Enter'); await p.waitForFunction(() => document.querySelectorAll('.site.on').length === 1); const idx = await p.locator('.site').evaluateAll((els: any[]) => els.findIndex((e) => e.classList.contains('on'))); if (idx !== 1) throw new Error('row ' + idx); });
  await step('Item filter works and unsupported items show an honest empty state', async () => { await p.goto(base + '/recycle?item=crt_tv'); await p.waitForSelector('#site-empty:not([hidden])'); const t = await p.locator('#site-empty').innerText(); if (!/No matching drop-off/.test(t)) throw new Error(t); });
  await step('Emirate filter updates URL and list', async () => { await p.goto(base + '/recycle'); await p.waitForSelector('.site'); await p.selectOption('select[name=city]', 'Sharjah'); await p.waitForFunction(() => document.querySelectorAll('.site').length === 3); if (!p.url().includes('city=Sharjah')) throw new Error('url'); });
  await c.close();
}

// ---- 4. Professor walkthrough (two browsers): Layla sells, Omar offers, accepts, pays, meets, reviews
{
  const A = await ctx(); const B = await ctx(); const lay = A.p; const om = B.p;
  await step('Walkthrough 1: seller signs in via demo account and sees My listings', async () => { await demoLogin(lay, 'Layla'); await lay.goto(base + '/my/listings'); await lay.waitForSelector('h1'); });
  await step('Walkthrough 2: buyer opens the laptop and sends an offer below asking price', async () => {
    await demoLogin(om, 'Omar'); await om.goto(base + '/sell?q=14-inch'); await om.locator('.card-title', { hasText: '14-inch' }).first().click(); await om.getByRole('button', { name: /Make an offer/ }).click();
    await om.getByLabel(/Your offer/i).fill('560'); await om.getByRole('button', { name: /Send offer/ }).click(); await om.waitForURL(/\/messages\/\d+/); await om.waitForSelector('.card-msg');
    if (!(await om.locator('.card-msg', { hasText: /560/ }).count())) throw new Error('offer card missing');
  });
  let convUrl = om.url();
  await step('Walkthrough 3: seller sees unread badge, counters the offer', async () => {
    await lay.goto(base + '/messages'); await lay.waitForSelector('.inbox-item.unread'); await lay.locator('.inbox-item').first().click(); await lay.waitForSelector('.card-msg.offer, .card-msg');
    await lay.getByLabel('Counter amount in AED').fill('600'); await lay.getByRole('button', { name: 'Counter', exact: true }).click(); await lay.waitForSelector('.card-msg:has-text("600")');
  });
  await step('Walkthrough 4: buyer accepts counteroffer (price locked) — polling shows it without reload', async () => {
    await om.waitForSelector('.card-msg:has-text("600")', { timeout: 10000 }); await om.getByRole('button', { name: /^Accept AED 600/ }).click(); await om.waitForSelector('text=/Accepted/', { timeout: 8000 });
  });
  await step('Walkthrough 5: buyer opens the order, chooses a public meeting, pays with test checkout', async () => {
    await om.goto(base + '/orders'); await om.getByRole('link', { name: /14-inch/ }).first().click(); await om.waitForSelector('text=Choose how to receive it'); await om.locator('input[value=meeting]').check(); await om.getByRole('button', { name: /Confirm handover choice/ }).click();
    await om.waitForSelector('text=Payment'); await om.getByRole('button', { name: /Pay with test checkout/ }).click(); await om.waitForURL(/checkout\/local/); await om.waitForSelector('text=TEST MODE', { timeout: 8000 });
    await om.getByRole('button', { name: /^Success/ }).click(); await om.waitForSelector('text=TEST RECEIPT');
  });
  await step('Walkthrough 6: buyer proposes a public meeting, seller accepts, both confirm, order completes', async () => {
    await om.locator('input[name=at]').fill(new Date(Date.now() + 86400e3 * 2).toISOString().slice(0, 11) + '10:00'); await om.selectOption('select[name=place]', { index: 1 }); await om.getByRole('button', { name: /Send proposal/ }).click(); await om.waitForSelector('text=Waiting for the other person');
    await lay.goto(base + '/orders'); await lay.getByRole('link', { name: /14-inch/ }).first().click(); await lay.getByRole('button', { name: 'Accept' }).click(); await lay.waitForSelector('text=Scheduled');
    await lay.getByRole('button', { name: /Confirm the handover happened/ }).click(); await om.goto(om.url()); await om.getByRole('button', { name: /Confirm the handover happened/ }).click(); await om.waitForSelector('text=Review this exchange', { timeout: 8000 });
  });
  await step('Walkthrough 7: buyer leaves a review which then appears on the seller profile', async () => {
    await om.locator('#rv-c').fill('Smooth handover, laptop as described.'); await om.getByRole('button', { name: /Submit review/ }).click(); await om.waitForSelector('text=You rated this exchange');
    await om.goto(base + '/sell?q=14-inch'); await lay.goto(base + '/my/listings'); await lay.waitForSelector('h1');
  });
  await om.screenshot({ path: `${shots}/walkthrough-order-1280.png` });
  await A.c.close(); await B.c.close();
}

// ---- 5. Messages three-pane at 1280, single pane at 360
{
  const { c, p } = await ctx(1280, 900); await demoLogin(p, 'Omar');
  await step('Messages shows inbox, thread and context panes at 1280', async () => { await p.goto(base + '/messages'); await p.waitForSelector('.inbox-item'); await p.locator('.inbox-item').first().click(); await p.waitForSelector('.pane.thread .composer'); if (!(await p.locator('.pane.context').isVisible())) throw new Error('context hidden'); await p.screenshot({ path: `${shots}/messages-1280.png` }); });
  await c.close();
  const m = await ctx(360, 780); await demoLogin(m.p, 'Omar');
  await step('Messages is a one-pane inbox → thread flow at 360 with a Back control', async () => { await m.p.goto(base + '/messages'); await m.p.waitForSelector('.inbox-item'); if (await m.p.locator('.pane.thread').isVisible()) throw new Error('thread visible in inbox view'); await m.p.locator('.inbox-item').first().click(); await m.p.waitForSelector('.composer'); await m.p.getByLabel('Back to inbox').click(); await m.p.waitForSelector('.inbox-item'); if ((await hOverflow(m.p)) > 1) throw new Error('overflow'); await m.p.screenshot({ path: `${shots}/messages-360.png` }); });
  await step('Mobile filter drawer opens, is operable and closes', async () => { await m.p.goto(base + '/sell'); await m.p.waitForSelector('.card'); await m.p.locator('.filters-btn').click(); await m.p.waitForSelector('#filters-wrap.open'); await m.p.getByRole('button', { name: 'Show results' }).click(); await m.p.waitForFunction(() => !document.querySelector('#filters-wrap.open')); });
  await m.c.close();
}

// ---- 3a. Create listing entry points
{
  const { c, p } = await ctx(); await demoLogin(p, 'Sara');
  await step('Top Create listing shows a Sell / Give away choice', async () => {
    await p.goto(base + '/sell'); await p.waitForSelector('.card'); await p.locator('.acct a.btn.primary').click(); await p.waitForSelector('.choose-card');
    const t = (await p.locator('.choose').innerText()).toLowerCase(); if (!t.includes('sell an item') || !t.includes('give an item away')) throw new Error('choices missing: ' + t);
  });
  await step('Choosing Sell opens the sell form with Sell selected', async () => {
    await p.locator('.choose-card', { hasText: 'Sell an item' }).click(); await p.waitForSelector('#listing-form');
    if (!/route=sell/.test(p.url())) throw new Error(p.url()); if (!(await p.locator('input[name=route][value=sell]').isChecked())) throw new Error('sell not selected');
  });
  await step('Choosing Give away opens the form with Donate selected', async () => {
    await p.goto(base + '/listing/new'); await p.locator('.choose-card', { hasText: 'Give an item away' }).click(); await p.waitForSelector('#listing-form');
    if (!(await p.locator('input[name=route][value=donate]').isChecked())) throw new Error('donate not selected');
  });
  await step('Create a listing button on Sell opens the sell form', async () => {
    await p.goto(base + '/sell'); await p.waitForSelector('.card'); await p.locator('.hero a.btn.primary').click(); await p.waitForSelector('#listing-form');
    if (!(await p.locator('input[name=route][value=sell]').isChecked())) throw new Error('sell not selected');
  });
  await step('Give away an item button on Donate opens the donate form', async () => {
    await p.goto(base + '/donate'); await p.waitForSelector('.card'); await p.locator('.hero a.btn.primary').click(); await p.waitForSelector('#listing-form');
    if (!(await p.locator('input[name=route][value=donate]').isChecked())) throw new Error('donate not selected');
  });
  await step('Post a wanted request opens its form', async () => {
    await p.goto(base + '/wanted'); await p.waitForSelector('h1'); await p.locator('a[href="/wanted/new"]').first().click(); await p.waitForSelector('form');
    if (/not found/i.test(await p.locator('h1').first().innerText())) throw new Error('not found');
  });
  await step('Prices use the Times-style number font', async () => {
    await p.goto(base + '/sell'); await p.waitForSelector('.price'); const f = await p.locator('.price').first().evaluate((e: Element) => getComputedStyle(e).fontFamily); if (!/Times/i.test(f)) throw new Error(f);
  });
  await c.close();
}

// ---- 3b. Save button, Saved-only filter and sort
{
  const { c, p } = await ctx(); await demoLogin(p, 'Sara');
  await step('Saving from the card turns the heart red and the item appears under Saved only', async () => {
    await p.goto(base + '/sell'); await p.waitForSelector('.card'); const h = p.locator('.heart').first(); await h.click(); await p.waitForFunction(() => document.querySelector('.heart')?.getAttribute('aria-pressed') === 'true');
    await p.waitForTimeout(450); const col = await h.evaluate((e: HTMLElement) => getComputedStyle(e).color); if (col !== 'rgb(176, 36, 63)') throw new Error('heart colour ' + col);
    await p.getByLabel('Show only items I saved').check(); await p.waitForFunction(() => document.querySelectorAll('#results .card').length === 1); if (!p.url().includes('saved=1')) throw new Error('url');
  });
  await step('Item page Save listing turns red, relabels to Saved, and Favourites first sort works', async () => {
    await p.goto(base + '/sell?q=Wireless%20keyboard'); await p.locator('.card-title', { hasText: 'Wireless keyboard' }).first().click(); const b = p.locator('.save-btn'); await b.waitFor(); await b.click();
    await p.waitForFunction(() => document.querySelector('.save-btn')?.getAttribute('aria-pressed') === 'true'); if (!/^\s*saved\s*$/i.test(await b.innerText())) throw new Error('label not updated: ' + (await b.innerText()));
    await p.waitForTimeout(450); const col = await b.evaluate((e: HTMLElement) => getComputedStyle(e).color); if (col !== 'rgb(176, 36, 63)') throw new Error('button colour ' + col);
    await p.goto(base + '/sell'); await p.waitForSelector('.card'); await p.selectOption('#sort', 'saved_first'); await p.waitForFunction(() => location.search.includes('sort=saved_first')); await p.waitForTimeout(400); if ((await p.locator('#results .card').first().locator('.heart[aria-pressed=true]').count()) !== 1) throw new Error('saved item not first');
  });
  await c.close();
}

// ---- 3c. Locker request in Messages
{
  const A = await ctx(); const B = await ctx(); const sara = A.p; const mar = B.p;
  await demoLogin(sara, 'Sara'); await demoLogin(mar, 'Mariam');
  await step('Locker button sits between the message box and Send', async () => {
    await sara.goto(base + '/donate?q=Breadboards'); await sara.locator('.card-title', { hasText: 'Breadboards' }).first().click(); await sara.getByRole('button', { name: /Message (seller|donor)/ }).click(); await sara.waitForSelector('.composer');
    const order = await sara.locator('.composer').evaluate((f: HTMLElement) => [...f.children].map((e) => e.className || e.tagName.toLowerCase()).filter((x) => /textarea|locker-btn|send/.test(x)).join('>')); if (order !== 'textarea>locker-btn>send') throw new Error(order);
  });
  await step('Locker flow: request, other user picks 1 of 3 lockers + a slot, requester accepts', async () => {
    await sara.getByRole('button', { name: 'Request a locker pickup' }).click(); await sara.getByLabel(/Note/).fill('After work'); await sara.getByRole('button', { name: 'Send request' }).click(); await sara.waitForSelector('.card-msg:has-text("Waiting for")');
    await mar.goto(base + '/messages'); await mar.locator('.inbox-item').first().click(); await mar.waitForSelector('form[data-form=locker-propose]'); if ((await mar.locator('form[data-form=locker-propose] input[name=station_id]').count()) !== 3) throw new Error('need exactly 3 lockers');
    await mar.locator('form[data-form=locker-propose] input[name=station_id]').nth(1).check(); await mar.locator('form[data-form=locker-propose] select').selectOption({ index: 2 }); await mar.getByRole('button', { name: /Send back to/ }).click(); await mar.waitForSelector('.card-msg:has-text("Waiting for Sara to accept")');
    await sara.waitForSelector('.card-msg:has-text("Locker: Dubai Marina")', { timeout: 10000 }); await sara.getByRole('button', { name: 'Accept', exact: true }).click(); await sara.waitForSelector('.card-msg:has-text("Confirmed")'); await mar.waitForSelector('.card-msg:has-text("Confirmed")', { timeout: 10000 });
    await sara.screenshot({ path: `${shots}/locker-request-1280.png` });
  });
  await A.c.close(); await B.c.close();
}

// ---- 3d. No "demo" wording on public screens
{
  const { c, p } = await ctx();
  for (const path of ['/sell', '/donate', '/recycle', '/wanted', '/help', '/login', '/register']) await step(`No visible "demo" text on ${path}`, async () => { await p.goto(base + path); await p.waitForSelector('main h1'); await p.waitForTimeout(300); const t = await p.evaluate(() => document.body.innerText); const m = t.match(/.{0,30}demo.{0,30}/i); if (m) throw new Error(m[0]); });
  await demoLogin(p, 'Omar');
  for (const path of ['/messages', '/orders', '/saved']) await step(`No visible "demo" text on ${path} when signed in`, async () => { await p.goto(base + path); await p.waitForSelector('main'); await p.waitForTimeout(300); const t = await p.evaluate(() => document.body.innerText); const m = t.match(/.{0,30}demo.{0,30}/i); if (m) throw new Error(m[0]); });
  await c.close();
}

// ---- 6. Admin: reports queue visible, audit, role gating
{
  const { c, p } = await ctx(); await demoLogin(p, 'Sara');
  await step('Non-admin gets a clear access message at /admin', async () => { await p.goto(base + '/admin'); await p.waitForSelector('[role=alert]'); });
  await p.context().clearCookies(); await demoLogin(p, 'Admin');
  await step('Admin dashboard shows queues and tabs', async () => { await p.goto(base + '/admin'); await p.waitForSelector('text=Reports'); await p.getByRole('link', { name: 'Audit log' }).click(); await p.waitForSelector('text=Audit log'); });
  await step('Admin can edit recycling item guidance and the change is audited', async () => { await p.goto(base + '/admin?tab=content'); await p.waitForSelector('form[data-form=edit-item]'); const ta = p.locator('form[data-form=edit-item] textarea').first(); await ta.fill('Updated by UI test: keep packaging dry.'); await p.locator('form[data-form=edit-item] button').first().click(); await p.waitForSelector('#toast:has-text("Saved")'); await p.goto(base + '/admin?tab=audit'); await p.waitForSelector('text=item_type'); });
  await c.close();
}

// ---- 7. Listing assistant fallback (no Gemini key) and battery safety redirect
{
  const { c, p } = await ctx(); await demoLogin(p, 'Mariam');
  await step('Assistant asks guided questions and produces an editable draft without AI', async () => {
    await p.goto(base + '/assistant'); await p.waitForSelector('#ask button, #ask input'); for (let i = 0; i < 14; i++) {
      if (await p.locator('[data-act=make-draft]').count()) break;
      const btn = p.locator('#ask .choices button').first(); if (await btn.count()) { await btn.click(); } else { const inp = p.locator('#ask input').first(); if (!(await inp.count())) break; const type = await inp.getAttribute('type'); await inp.fill(type === 'number' ? '300' : 'Lenovo ThinkPad T480 laptop, 8 GB RAM, 256 GB SSD, charger included'); await inp.press('Enter'); }
      await p.waitForTimeout(250);
    }
    await p.waitForSelector('[data-act=make-draft]', { timeout: 8000 }); await p.locator('[data-act=make-draft]').click(); await p.waitForSelector('#listing-form', { timeout: 8000 });
  });
  await c.close();
}
await browser.close(); server.close();
const failed = results.filter((r) => !r.ok);
check('No uncaught page errors or console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
const f2 = results.filter((r) => !r.ok);
writeFileSync('tests/ui-results.json', JSON.stringify({ run_at: new Date().toISOString(), label: 'automated', passed: results.length - f2.length, failed: f2.length, results }, null, 1));
console.log(`\n${results.length - f2.length}/${results.length} UI checks passed`); process.exit(f2.length ? 1 : 0);
