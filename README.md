# Second Life — UAE electronics marketplace and recycling guide

A working English-language prototype for buying, selling and donating used electronics and finding recycling drop-offs in the UAE. Built for a professor demo. **Payments, lockers and delivery are simulations. Recycler locations are real pins taken from Google Maps links; their opening hours and accepted items have not been confirmed with the providers.**

## Quick start

Requires Node 22+ (uses built-in `node:sqlite`). No other services needed.

```bash
npm install            # tsx, typescript, @types/node only (sharp is optional)
npm run db:reset       # create and seed data/secondlife-demo.db (demo database only)
npm start              # builds the browser code, then serves http://localhost:3000
```

Other commands: `npm run build` (compile browser code) · `npm run typecheck` · `npm test` (API/data-policy tests, 233 checks) · `npm run test:ui` (Playwright browser tests) · `npm run dev` (server with reload) · `npm run db:migrate` · `npm run db:seed`.

Open http://localhost:3000. In demo mode the **Sign in** page has one-click personas. Password for all: `Demo-pass-2026!`

| Persona | Email | Role |
|---|---|---|
| Layla | layla@students.demo-university.test | seller/donor, university-email confirmed |
| Omar | omar@demo.secondlife.test | buyer (fake address, Sharjah) |
| Sara | sara@demo.secondlife.test | unrelated user |
| Tariq | tariq@demo.secondlife.test | approved technician |
| Engineering Club | club@demo.secondlife.test | approved organisation rep |
| Noor | noor@demo.secondlife.test | merchant (simulated delivery, COD) |
| Mariam | mariam@demo.secondlife.test | donor |
| Admin | admin@demo.secondlife.test | admin |

The 5–8 minute two-browser demo script is in [`docs/WALKTHROUGH.md`](docs/WALKTHROUGH.md); the blank test log is [`docs/TEST_LOG_TEMPLATE.md`](docs/TEST_LOG_TEMPLATE.md).

## Stack and a deviation from the brief

TypeScript on Node 22: `node:http` server, `node:sqlite` (WAL, foreign keys, partial unique indexes), vanilla TypeScript single-page app compiled with `tsc` to `public/js`. **Deviation:** the build environment had no network for package installs, so no hosted database/framework was used. Row-level security and realtime are replaced by server-enforced ownership checks (non-parties get 404) and 2.5 s polling for chat. All access rules live in `src/server/routes/*`.

## Environment variables (all optional; see `.env.example`)

`PORT`, `BASE_URL`, `DATABASE_PATH`, `DEMO_MODE` (default `true`), `OFFER_TTL_HOURS` (48), `RESERVATION_MINUTES` (60), `LOCKER_HOURS` (24), `GEMINI_API_KEY`, `GEMINI_MODEL`, `STRIPE_SECRET_KEY` (only `sk_test_…` accepted), `STRIPE_WEBHOOK_SECRET`, `MAP_TILE_URL`, `MAP_ATTRIBUTION`. Secrets are read server-side only; `/api/config` exposes only booleans and public map settings.

Demo accounts, one-click login, sandbox time controls and seeding exist **only** when `DEMO_MODE=true`. `db:reset` deletes only a database path containing “demo” and refuses otherwise.

## Pages

`/sell` `/donate` (browse, filters, sort, URL state) · `/listing/:id` · `/listing/new` · `/listing/:id/edit` · `/assistant` · `/my/listings` · `/saved` · `/wanted` `/wanted/new` `/wanted/:id` `/my/wanted` · `/messages` `/messages/:id` · `/orders` `/order/:id` · `/checkout/local/:id` · `/recycle` · `/profile/:id` · `/org/:id` · `/account` · `/technician` · `/admin` · `/help` · `/login` `/register`.

API: JSON under `/api/*` (auth, listings, wanted, conversations/offers/requests, orders/meetings/lockers/delivery/reviews, recycle, technician, admin, reports, demo, webhooks). Mutations need the `x-requested-with: second-life` header and same-origin requests (CSRF guard); the Stripe webhook is exempt but signature-verified.

## Roles and access

Guest (browse, search, recycle, help) · User (everything transactional) · Technician (approved by admin; sees only assigned items) · Organisation member (approved org page) · Admin. Roles are granted only through admin-approved applications or the seed. Public profiles show display name, broad city, badges, reviews; email, phone and address are private. Orders, conversations, delivery addresses and locker codes are visible only to the parties (and admin where relevant).

## Feature status

| Feature | Status |
|---|---|
| Register, sign-in, profile, interests, blocks | Verified locally (API + browser) |
| Listings (sell/donate): draft, edit, publish, archive, photos. Seed listings use 25 example photographs in `public/img/seed/` (metadata stripped; examples, not the exact items) | Verified locally (every card photo loads) |
| Search, filters, sort, URL state, saved items, recommendations | Verified locally |
| Wanted posts, private replies, attached listing | Verified locally (API); page layout checked in browser, reply flow not browser-tested |
| Chat, unread counts, report, block | Verified locally |
| Offers, counteroffers, accept/decline/withdraw, expiry | Verified locally |
| Buy now, reservations, double-booking protection | Verified locally (concurrent buy test) |
| Donation requests | Verified locally (API) |
| Test checkout (local) and signed webhook handling | Verified locally; **Stripe session creation needs a real `sk_test_` key and a reachable webhook URL — provider required, not exercised** |
| COD | Simulation, verified locally |
| Scheduled public meetings, confirmations | Verified locally (API + browser) |
| Lockers (deposit/collect/expiry queue) | Simulation, verified locally (API); no hardware |
| Merchant delivery and tracking | Simulation, verified locally (API) |
| Recycle directory (5 real locations), list↔map sync, keyboard use, Open in Google Maps | Verified locally with the SVG fallback map; **Leaflet + OpenStreetMap tiles and Google Fonts need internet — not exercised** |
| Saved items: red heart, “only my favourites” filter, “Favourites first” sort | Verified locally (API + browser) |
| Locker request in Messages (request → other user picks 1 of 3 lockers + time slot → requester accepts) | Simulation, verified locally (API + browser) |
| Gemini listing assistant | Guided fallback verified; Gemini path verified against a local mock only — **provider required** |
| Technician assessments and listing evidence | Verified locally (API) |
| Reviews tied to completed exchanges | Verified locally (API + browser) |
| Admin: reports, applications, exception queues, categories, orgs, sites, hours, audit log | Verified locally (API); main screens smoke-tested in browser |
| Image metadata stripping | Uses `sharp` if installed; otherwise images are stored unchanged — **not verified here (sharp absent)** |
| Email delivery, real payments, real couriers, real lockers | Deferred / out of scope |
| Realtime chat via websockets | Deferred (polling used) |

## Verification record (this build)

- `npm run typecheck`: clean. `npm test`: 233/233 checks passed. `npm run test:ui`: 73/73 checks passed (Chromium, widths 360/768/1280, no horizontal scroll on six key pages, keyboard login, skip link, alt/label audit, list↔map sync, mobile filter drawer, mobile messages flow, full two-user offer→counter→accept→test checkout→meeting→review walkthrough, admin edit + audit).
- Screenshots from the browser run: `tests/screenshots/`.
- **Not verified:** real Leaflet tiles, Stripe Checkout, real Gemini, sharp metadata stripping, other browsers (only Chromium), screen-reader testing, and **any human testing** — the test log is a blank template.
- Automated results are labelled as such in `tests/*-results.json`; they are not human usability data.

## Known limits

- Single-process SQLite is fine for a demo, not for production scale.
- Rate limits and sessions are in-process/in-DB; no email service, so verification tokens are shown on screen in demo mode.
- Recycler pins come from owner-provided Google Maps links (name and coordinates only). Hours, contact details and accepted items are not confirmed, so the page says so. Check official guidance (moccae.gov.ae, dm.gov.ae, beeah.ae) before relying on any drop-off.
- Technician observations are not safety certifications. Damaged batteries cannot be listed and are redirected to specialist guidance.
