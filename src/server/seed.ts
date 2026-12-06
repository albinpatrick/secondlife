// Demo data. `npm run db:reset` wipes ONLY the configured demo database (refuses unless DEMO_MODE is on and the path says "demo").
import { existsSync, rmSync } from 'node:fs';
const reset = process.argv.includes('--reset');
const { config } = await import('./config.ts');
if (reset) {
  if (!config.demoMode || !/demo/i.test(config.dbPath)) { console.error(`Refusing to reset "${config.dbPath}": it must contain "demo" and DEMO_MODE must not be false.`); process.exit(1); }
  for (const f of [config.dbPath, config.dbPath + '-wal', config.dbPath + '-shm']) if (existsSync(f)) rmSync(f);
  if (existsSync(config.uploadDir)) rmSync(config.uploadDir, { recursive: true, force: true });
}
const { db, migrate, run, get, tx, now } = await import('./db.ts');
const { hashPassword } = await import('./http.ts');
migrate();
export const DEMO_PASSWORD = 'Demo-pass-2026!';

export function seedDemo(): void {
  if (!config.demoMode) throw new Error('Seeding is demo-only.');
  if (get<any>('SELECT COUNT(*) AS n FROM users').n > 0) { console.log('Demo data already present. Use `npm run db:reset` to start fresh.'); return; }
  tx(() => {
    const t = now(); const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
    const pw = hashPassword(DEMO_PASSWORD);
    const user = (email: string, name: string, city: string, o: Record<string, any> = {}) => run(
      'INSERT INTO users(email, pw_hash, display_name, city, bio, delivery_address, delivery_area, school, club, email_verified, uni_confirmed, is_admin, is_technician, is_demo, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)',
      email, pw, name, city, o.bio || '', o.address || null, o.area || null, o.school || null, o.club || null, o.verified ? 1 : 0, o.uni ? 1 : 0, o.admin ? 1 : 0, o.tech ? 1 : 0, ago(60)).id;
    const admin = user('admin@demo.secondlife.test', 'Admin', 'Dubai', { admin: 1, verified: 1 });
    const layla = user('layla@students.demo-university.test', 'Layla', 'Sharjah', { verified: 1, uni: 1, school: 'Gulf Tech University', bio: 'Student. Selling and donating things I no longer use.' });
    const omar = user('omar@demo.secondlife.test', 'Omar', 'Sharjah', { verified: 1, bio: 'Looking for affordable student tech.', address: 'Demo Test Address, Flat 12, Example Tower, Sample Street (fake)', area: 'Sharjah' });
    const sara = user('sara@demo.secondlife.test', 'Sara', 'Dubai', { verified: 1, bio: 'Always on the lookout for budget laptops.' });
    const tariq = user('tariq@demo.secondlife.test', 'Tariq (technician)', 'Dubai', { verified: 1, tech: 1, bio: 'Electronics repair hobbyist. Records manual observations only.' });
    const club = user('club@demo.secondlife.test', 'Engineering Club rep', 'Sharjah', { verified: 1, club: 'Engineering Club', bio: 'Representing the Engineering Club.' });
    const noor = user('noor@demo.secondlife.test', 'Noor Devices', 'Dubai', { verified: 1, bio: 'Small refurbisher. Offers delivery on selected items.' });
    const mariam = user('mariam@demo.secondlife.test', 'Mariam', 'Sharjah', { verified: 1, bio: 'Donating spare parts to students.' });
    run("INSERT INTO settings(key, value) VALUES ('allowed_domains', ?)", JSON.stringify(['students.demo-university.test']));
    run("INSERT INTO role_applications(user_id, role, note, status, decided_by, decided_at, created_at) VALUES (?, 'technician', 'Seeded technician', 'approved', ?, ?, ?)", tariq, admin, t, t);
    const org = run("INSERT INTO organisations(name, kind, description, city, approved, approved_by, created_at) VALUES ('Engineering Club', 'club', 'Student engineering club. We build lab and teaching kits from reused electronics.', 'Sharjah', 1, ?, ?)", admin, t).id;
    run("INSERT INTO org_members(org_id, user_id, role) VALUES (?,?, 'owner')", org, club);
    run("INSERT INTO role_applications(user_id, role, org_name, note, status, decided_by, decided_at, created_at) VALUES (?, 'organisation', 'Engineering Club', 'Seeded organisation', 'approved', ?, ?, ?)", club, admin, t, t);

    const cats: [string, string, string][] = [['laptops', 'Laptops', 'device'], ['desktops', 'Desktops', 'device'], ['phones', 'Phones', 'device'], ['tablets', 'Tablets', 'device'], ['monitors', 'Monitors', 'device'], ['accessories', 'Keyboards, mice & accessories', 'device'], ['components', 'Components', 'part']];
    const cat: Record<string, number> = {}; cats.forEach(([s, n, k], i) => (cat[s] = run('INSERT INTO categories(slug, name, kind, sort) VALUES (?,?,?,?)', s, n, k, i).id));

    // ---- listings
    type L = { r: 'sell' | 'donate'; k?: 'device' | 'part'; t: string; d: string; c: string; man?: string; model?: string; mem?: string; sto?: string; cond: string; iss?: string; acc?: string; city: string; area: string; aed: number; own: number; m?: string[]; del?: [number, string[], boolean] };
    const L: L[] = [
      { r: 'sell', t: '14-inch student laptop', d: 'Used for coursework. Fully working, with light signs of use. Charger included.', c: 'laptops', man: 'Unbranded', model: 'Student 14', mem: '8 GB', sto: '256 GB SSD', cond: 'working', iss: 'Light scratches on the lid. Battery holds charge.', acc: 'Charger', city: 'Sharjah', area: 'University City', aed: 650, own: layla, m: ['meeting', 'locker'] },
      { r: 'sell', t: 'Android smartphone', d: 'Works well, 128 GB. Screen protector fitted. Factory reset before handover.', c: 'phones', mem: '6 GB', sto: '128 GB', cond: 'working', iss: 'Small mark on the back.', acc: 'Cable', city: 'Sharjah', area: 'Al Nahda', aed: 250, own: mariam, m: ['meeting', 'locker'] },
      { r: 'sell', k: 'part', t: 'Computer memory kit (2 × 8GB)', d: 'DDR4 desktop memory, 3200 MHz, tested in my own PC for a week.', c: 'components', cond: 'working', acc: 'Anti-static bag', city: 'Sharjah', area: 'Aljada', aed: 80, own: mariam, m: ['meeting', 'locker'] },
      { r: 'sell', t: '24-inch monitor', d: 'Full HD, HDMI and VGA. Stand included.', c: 'monitors', cond: 'working', acc: 'HDMI cable, power cable', city: 'Sharjah', area: 'University City', aed: 120, own: layla, m: ['meeting'] },
      { r: 'sell', t: 'Wireless keyboard', d: 'Two keys are sticky. Receiver included. Sold as is.', c: 'accessories', cond: 'repairable', iss: 'Space bar and Enter key are sticky.', acc: 'USB receiver', city: 'Sharjah', area: 'Muwaileh', aed: 45, own: mariam, m: ['meeting', 'locker'] },
      { r: 'sell', t: 'Laptop for parts', d: 'Cracked screen, does not boot. Keyboard and hinges are fine.', c: 'laptops', cond: 'for_parts', iss: 'Cracked screen. Does not power on.', city: 'Sharjah', area: 'Al Taawun', aed: 60, own: layla, m: ['meeting'] },
      { r: 'sell', t: '15.6-inch gaming laptop', d: 'Dedicated graphics, 16 GB memory. Merchant listing with delivery and cash on delivery.', c: 'laptops', man: 'Unbranded', model: 'Play 15', mem: '16 GB', sto: '512 GB SSD', cond: 'working', iss: 'Fans are audible under load.', acc: 'Charger, laptop sleeve', city: 'Dubai', area: 'Business Bay', aed: 1800, own: noor, m: ['meeting', 'locker', 'delivery'], del: [2500, ['Dubai', 'Sharjah', 'Ajman'], true] },
      { r: 'sell', t: 'Refurbished 10-inch tablet', d: 'Refurbished by Noor Devices. Battery tested at the time of listing (owner statement).', c: 'tablets', mem: '4 GB', sto: '64 GB', cond: 'working', acc: 'Charger', city: 'Dubai', area: 'Deira', aed: 380, own: noor, m: ['meeting', 'delivery'], del: [2000, ['Dubai', 'Sharjah'], true] },
      { r: 'sell', t: 'USB-C docking station', d: 'HDMI, USB-A and Ethernet ports. Works with most USB-C laptops.', c: 'accessories', cond: 'working', acc: 'Power adapter', city: 'Abu Dhabi', area: 'Khalifa City', aed: 140, own: sara, m: ['meeting', 'locker'] },
      { r: 'sell', t: 'Mechanical keyboard', d: 'Not tested after storage. Cosmetic wear on keycaps.', c: 'accessories', cond: 'untested', iss: 'Untested.', city: 'Abu Dhabi', area: 'Al Reem Island', aed: 95, own: sara, m: ['meeting'] },
      { r: 'sell', t: '27-inch monitor', d: 'QHD display, no dead pixels seen by the seller. Merchant listing with simulated delivery.', c: 'monitors', cond: 'working', acc: 'HDMI cable', city: 'Dubai', area: 'Al Quoz', aed: 340, own: noor, m: ['meeting', 'delivery'], del: [3000, ['Dubai', 'Sharjah', 'Ajman'], true] },
      { r: 'sell', k: 'part', t: '512 GB NVMe SSD', d: 'M.2 NVMe drive, wiped. Health report shown on request via chat.', c: 'components', cond: 'working', city: 'Ajman', area: 'Al Nuaimiya', aed: 110, own: sara, m: ['meeting', 'locker'] },
      { r: 'sell', t: 'Smartphone with cracked screen', d: 'Cracked glass, touch still works. Good for repair or parts.', c: 'phones', cond: 'repairable', iss: 'Cracked front glass.', city: 'Ras Al Khaimah', area: 'Al Nakheel', aed: 90, own: sara, m: ['meeting'] },
      { r: 'sell', t: 'Desktop PC tower', d: 'Powers on, not tested further. No storage drive included.', c: 'desktops', cond: 'untested', iss: 'No drive included. Not tested beyond power on.', city: 'Al Ain', area: 'Al Jimi', aed: 520, own: sara, m: ['meeting'] },
      { r: 'sell', t: 'Wireless headphones', d: 'Pads show wear. Bluetooth pairing works.', c: 'accessories', cond: 'working', iss: 'Worn ear pads.', acc: 'Cable', city: 'Fujairah', area: 'City centre', aed: 150, own: mariam, m: ['meeting'] },
      { r: 'sell', k: 'part', t: 'Single-board computer kit', d: 'Board, case and power supply. Works, SD card not included.', c: 'components', cond: 'working', acc: 'Case, power supply', city: 'Sharjah', area: 'University City', aed: 120, own: layla, m: ['meeting', 'locker'] },
      { r: 'donate', t: 'Student laptop', d: 'Older laptop that still runs well for writing and browsing. Happy to give it to a student.', c: 'laptops', mem: '4 GB', sto: '128 GB SSD', cond: 'working', iss: 'Slow with many tabs open.', acc: 'Charger', city: 'Sharjah', area: 'University City', aed: 0, own: layla, m: ['meeting', 'locker'] },
      { r: 'donate', k: 'part', t: 'Arduino starter kit', d: 'Complete starter set for a first electronics course.', c: 'components', cond: 'working', acc: 'Breadboard, jumper wires, sensors, storage box', city: 'Sharjah', area: 'Al Nahda', aed: 0, own: mariam, m: ['meeting', 'locker'] },
      { r: 'donate', t: 'Desktop computer', d: 'Needs a new power supply. Good for a repair project or club workshop.', c: 'desktops', cond: 'repairable', iss: 'Power supply not working.', city: 'Dubai', area: 'Al Barsha', aed: 0, own: noor, m: ['meeting'] },
      { r: 'donate', t: 'Computer accessories bundle', d: 'Keyboard, mouse, power bank and cables.', c: 'accessories', cond: 'working', acc: 'Keyboard, mouse, cables', city: 'Sharjah', area: 'Al Majaz', aed: 0, own: mariam, m: ['meeting', 'locker'] },
      { r: 'donate', t: 'Tablet for learning', d: 'Works well for reading and video. Factory reset before handover.', c: 'tablets', cond: 'working', acc: 'Charger', city: 'Ajman', area: 'Al Rashidiya', aed: 0, own: sara, m: ['meeting', 'locker'] },
      { r: 'donate', k: 'part', t: 'Circuit boards for projects', d: 'Assorted boards from old equipment, good for desoldering practice.', c: 'components', cond: 'for_parts', city: 'Sharjah', area: 'University City', aed: 0, own: layla, m: ['meeting'] },
      { r: 'donate', t: '19-inch monitor', d: 'Older monitor, works with VGA.', c: 'monitors', cond: 'working', acc: 'VGA cable', city: 'Umm Al Quwain', area: 'Al Salamah', aed: 0, own: sara, m: ['meeting'] },
      { r: 'donate', k: 'part', t: 'Breadboards and jumper wires', d: 'Three breadboards and a bag of jumper wires.', c: 'components', cond: 'working', city: 'Sharjah', area: 'Muwaileh', aed: 0, own: mariam, m: ['meeting', 'locker'] },
      { r: 'donate', t: '65 W USB-C laptop charger', d: 'Works with most USB-C laptops.', c: 'accessories', cond: 'working', city: 'Dubai', area: 'Al Karama', aed: 0, own: noor, m: ['meeting', 'locker'] },
    ];
    // Real photographs (public/img/seed). One per listing; they are examples, not the exact items.
    const PHOTO: Record<string, string> = {
      '14-inch student laptop': 'laptop-1', 'Laptop for parts': 'laptop-2', '15.6-inch gaming laptop': 'laptop-3', 'Student laptop': 'laptop-4',
      'Android smartphone': 'phone-1', 'Smartphone with cracked screen': 'phone-2',
      'Refurbished 10-inch tablet': 'tablet-1', 'Tablet for learning': 'tablet-2',
      'Desktop PC tower': 'desktop-1', 'Desktop computer': 'desktop-2',
      '24-inch monitor': 'monitor-1', '27-inch monitor': 'monitor-2', '19-inch monitor': 'monitor-3',
      'Wireless keyboard': 'keyboard-1', 'Mechanical keyboard': 'keyboard-2',
      'Computer memory kit (2 × 8GB)': 'ram-1', '512 GB NVMe SSD': 'ssd-1', 'Single-board computer kit': 'sbc-1',
      'Arduino starter kit': 'arduino-1', 'Circuit boards for projects': 'boards-1', 'Breadboards and jumper wires': 'breadboard-1',
      'USB-C docking station': 'dock-1', 'Wireless headphones': 'headphones-1', 'Computer accessories bundle': 'accessories-1', '65 W USB-C laptop charger': 'charger-1',
    };
    L.forEach((x, i) => {
      const id = run(`INSERT INTO listings(owner_id, route, kind, title, description, category_id, manufacturer, model, memory, storage, compatibility, condition, known_issues, accessories, city, area, price_minor, handover_methods,
        delivery_enabled, delivery_fee_minor, delivery_areas, cod_enabled, status, is_demo, created_at, updated_at, published_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'active', 1, ?,?,?)`,
        x.own, x.r, x.k || 'device', x.t, x.d, cat[x.c], x.man || '', x.model || '', x.mem || '', x.sto || '', '', x.cond, x.iss || '', x.acc || '', x.city, x.area, x.aed * 100,
        JSON.stringify(x.m || ['meeting']), x.del ? 1 : 0, x.del?.[0] ?? 0, JSON.stringify(x.del?.[1] ?? []), x.del?.[2] ? 1 : 0, ago(20 - i * 0.5), ago(20 - i * 0.5), ago(20 - i * 0.5)).id;
      const file = PHOTO[x.t];
      if (!file) throw new Error(`No seed photo mapped for listing "${x.t}"`);
      run('INSERT INTO listing_photos(listing_id, src, alt, kind, position) VALUES (?,?,?,?,?)', id, `/img/seed/${file}.jpg`, `Example photo of ${x.t} (illustrative image, not the actual item)`, 'owner_photo', 0);
    });

    // ---- wanted posts
    const W = (o: number, org: number | null, title: string, desc: string, compat: string, city: string, budget: number | null, conds = ['working', 'repairable', 'for_parts']) =>
      run('INSERT INTO wanted_posts(owner_id, org_id, title, description, acceptable_conditions, compatibility, city, budget_minor, is_demo, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)', o, org, title, desc, JSON.stringify(conds), compat, city, budget === null ? null : budget * 100, ago(3), ago(3));
    W(club, org, 'DDR4 laptop memory for lab laptops', 'We are refreshing our teaching lab laptops and need small memory sticks.', 'DDR4 SO-DIMM, 8 GB sticks preferred', 'Sharjah', 60, ['working']);
    W(club, org, 'Arduino-compatible boards and sensors', 'For first-year workshops. Broken boards are fine for soldering practice.', 'Arduino Uno compatible; sensors with 3-5 V logic', 'Sharjah', null);
    W(omar, null, 'USB-C charger for a 14-inch laptop', 'Looking for a 65 W USB-C charger.', '65 W USB-C Power Delivery', 'Sharjah', 40, ['working']);
    W(sara, null, 'Working 24-inch monitor', 'Second screen for study.', 'HDMI input', 'Dubai', 100, ['working']);
    W(layla, null, 'Power supply for a single-board computer', 'Need a 5 V power supply.', '5 V / 3 A USB-C', 'Sharjah', 25, ['working']);

    // ---- recycling directory (clearly labelled examples)
    const types: [string, string, string, string, number][] = [
      ['laptops', 'Laptops', 'Computers', 'Remove personal data and sign out of accounts first.', 0], ['desktops', 'Desktop computers', 'Computers', 'Remove drives or wipe them before drop-off.', 0],
      ['phones', 'Phones', 'Phones & tablets', 'Sign out, factory reset and remove SIM and memory cards.', 0], ['tablets', 'Tablets', 'Phones & tablets', 'Sign out and factory reset.', 0],
      ['monitors', 'Monitors (LCD/LED)', 'Displays', 'Handle carefully: screens are fragile.', 0], ['crt_tv', 'CRT monitors and TVs', 'Displays', 'Heavy and contain hazardous materials. Do not leave at unattended points.', 0],
      ['small_electronics', 'Keyboards, mice and small electronics', 'Accessories', 'Remove batteries if you can do so safely.', 0], ['cables', 'Cables and adapters', 'Accessories', 'Bundle cables together.', 0], ['chargers', 'Chargers and power supplies', 'Accessories', 'Keep cables attached to chargers.', 0],
      ['circuit_boards', 'Circuit boards and components', 'Components', 'Keep boards dry and in a box.', 0], ['memory_drives', 'Memory and storage drives', 'Components', 'Wipe or physically remove drives that held personal data.', 0],
      ['li_ion_battery', 'Intact lithium-ion batteries', 'Batteries', 'Tape terminals and carry separately. Only take to a site that confirms it accepts batteries.', 1],
      ['li_ion_battery_damaged', 'Damaged or swollen batteries', 'Batteries', 'Do not charge, puncture or transport in a bag with other items. Keep in a cool place and ask a specialist or your local authority how to hand it over.', 1],
      ['printers', 'Printers and cartridges', 'Other', 'Remove ink and toner cartridges.', 0],
    ];
    const ti: Record<string, number> = {}; for (const [s, n, g, gu, sp] of types) ti[s] = run('INSERT INTO item_types(slug, name, grp, guidance, specialist) VALUES (?,?,?,?,?)', s, n, g, gu, sp).id;
    // Real locations supplied by the project owner as Google Maps links (name and pin coordinates read from the links).
    // Opening hours, contact details and the exact list of accepted items were NOT confirmed, so they are left blank / indicative.
    const GEN = ['laptops', 'desktops', 'monitors', 'phones', 'tablets', 'small_electronics', 'cables', 'chargers', 'circuit_boards', 'memory_drives'];
    const NOTE = 'Accepted items are indicative for an electronics recycler. Batteries are not confirmed. Call the provider before you travel.';
    const S: [string, string, string, string, number, number][] = [
      ['Nebu E-waste Recycling', 'E-waste recycling centre', 'Dubai', 'Dubai · pinned location on Google Maps', 25.1950309, 55.3948699],
      ['Recycle Emirates (Computer & Electronic Recycling)', 'Computer and electronic recycling', 'Sharjah', 'Sharjah · pinned location on Google Maps', 25.3404683, 55.4822341],
      ['Bareeq IT Scrap Recycling Centre - IT Scrap & Ewaste', 'IT scrap and e-waste recycling centre', 'Sharjah', 'Sharjah · pinned location on Google Maps', 25.3155068, 55.4220671],
      ['E-Waste Recycling | IT Scrap Buyer UAE', 'E-waste recycling and IT scrap buyer', 'Sharjah', 'Sharjah · pinned location on Google Maps', 25.3149489, 55.4217885],
      ['Ecyclex International Recycling - Abu Dhabi', 'E-waste recycling centre', 'Abu Dhabi', 'Abu Dhabi · pinned location on Google Maps', 24.3097284, 54.4968838],
    ];
    for (const [n, type, c, a, la, ln] of S) {
      const id = run("INSERT INTO recycler_sites(name, provider, city, address, lat, lng, hours, contact, restrictions, prep_notes, source, verified_at, is_example, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?, 'Google Maps listing', '2026-12-06', 0, ?)", n, type, c, a, la, ln, JSON.stringify({}), '', NOTE, 'Back up and wipe personal data before dropping off. Sign out of accounts and remove SIM and memory cards.', t).id;
      for (const k of GEN) run('INSERT INTO site_accepts(site_id, item_type_id) VALUES (?,?)', id, ti[k]);
    }

    // ---- meeting points and simulated lockers
    for (const [n, c] of [['University City library entrance', 'Sharjah'], ['Al Majaz public plaza', 'Sharjah'], ['Dubai Marina metro concourse', 'Dubai'], ['Corniche public car park', 'Abu Dhabi'], ['Ajman city centre atrium', 'Ajman']])
      run("INSERT INTO meeting_points(name, city, note) VALUES (?,?, 'Busy public place with CCTV')", n, c);
    for (const [n, c, a] of [['Locker: University City', 'Sharjah', 'Next to the university library'], ['Locker: Dubai Marina', 'Dubai', 'Dubai Marina Walk, near the metro'], ['Locker: Abu Dhabi Corniche', 'Abu Dhabi', 'Corniche, by the public car park']]) {
      const sid = run('INSERT INTO locker_stations(name, city, address) VALUES (?,?,?)', n, c, a).id;
      for (const l of ['A1', 'A2', 'B1', 'B2']) run('INSERT INTO locker_slots(station_id, label, size) VALUES (?,?,?)', sid, l, l.startsWith('A') ? 'S' : 'M');
    }

    // ---- one historical completed exchange so profiles show an eligible review (seed data, not a real transaction)
    const old = run("INSERT INTO listings(owner_id, route, kind, title, description, category_id, condition, city, area, price_minor, status, is_demo, created_at, updated_at) VALUES (?, 'sell', 'device', 'Wireless mouse (sold)', 'Sold earlier.', ?, 'working', 'Sharjah', 'University City', 3000, 'completed', 1, ?, ?)", layla, cat.accessories, ago(30), ago(25)).id;
    const od = run("INSERT INTO orders(listing_id, buyer_id, seller_id, route, listing_title, item_minor, total_minor, status, payment_status, payment_method, handover_method, reserved_until, created_at, updated_at, completed_at) VALUES (?,?,?, 'sell', 'Wireless mouse (sold)', 3000, 3000, 'completed', 'test_paid', 'online', 'meeting', ?, ?, ?, ?)", old, sara, layla, ago(25), ago(26), ago(25), ago(25)).id;
    run("INSERT INTO handovers(order_id, method, status, updated_at) VALUES (?, 'meeting', 'completed', ?)", od, ago(25));
    run("INSERT INTO reviews(order_id, reviewer_id, reviewee_id, rating, comment, created_at) VALUES (?,?,?,5,'Smooth handover and the item matched the description.', ?)", od, sara, layla, ago(24));
  });
  console.log(`Seeded demo data. Demo password for every account: ${DEMO_PASSWORD}`);
}
if (process.argv[1]?.endsWith('seed.ts')) seedDemo();
