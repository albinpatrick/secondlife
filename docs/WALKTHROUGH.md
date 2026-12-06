# Professor walkthrough (5–8 minutes, two browsers)

Setup (once): `npm run db:reset && npm run build && npm start`, then open http://localhost:3000 in **Browser A** (normal window) and **Browser B** (private window or a second browser). On the sign-in page choose a demo persona with one click; every demo password is `Demo-pass-2026!`.

| # | Time | Who | Do this | You should see |
|---|------|-----|---------|----------------|
| 1 | 0:00 | Guest (A) | Open **Sell**. Tick *Laptops*, search “14-inch”, copy the URL, reload. Open the laptop. | Filters live in the URL and survive reload. Item page shows AED 650, Sharjah, condition, evidence section, “Sign in to contact the seller”. Browsing needed no account. |
| 2 | 1:00 | Guest (A) | Open **Recycle**. Pick *Sharjah*, then click a list row and a numbered pin. Try item “CRT TV”. | List and map stay in sync, keyboard works (Tab + Enter), each pin is named and typed, “Open in Google Maps” link, honest empty state for items no site accepts. |
| 3 | 2:00 | Buyer **Omar** (A) | Sign in as Omar. Open the laptop → **Make an offer** → AED 560. | You land in Messages with an offer card. |
| 4 | 3:00 | Seller **Layla** (B) | Sign in as Layla. **Messages** shows an unread badge. Counter AED 600. | Offer revision card; Omar’s window updates by itself within ~3 s. |
| 5 | 4:00 | Omar (A) | **Accept AED 600**. Open the order, choose *Scheduled public meeting*, **Pay with test checkout** → *Success*. | Price locked, item reserved (nobody else can buy it), TEST banner, “TEST RECEIPT · no real money moved”. |
| 6 | 5:30 | Both | Omar proposes a time and public place; Layla accepts; both press *Confirm the handover happened*. | Order completes. Omar leaves a review that appears on Layla’s profile. |
| 7 | 7:00 | Admin (A) | Sign in as Admin. Show **Queues** (reports, applications, locker exceptions), edit an item guidance text, open **Audit log**. | Every admin change is recorded with actor and time. |

Optional extras if time allows: in any chat, press the locker icon beside the message box to send a **locker request**; the other person picks one of three lockers and a time slot and sends it back, and you accept it; save a listing with the heart and use **My favourites** or sort by **Favourites first**; open the item as *Sara* and try to buy the reserved laptop (explained as unavailable); use the order page “Presenter controls” to expire a reservation or locker window; sign in as *Mariam* and try the **Listing assistant** with a battery description (it redirects to specialist recycling guidance).

Honest caveats to state aloud: payments, lockers and delivery are simulations; recycler pins come from Google Maps links but their opening hours and accepted items are not confirmed; Gemini and Stripe sandbox are optional and were verified only against local mocks.
