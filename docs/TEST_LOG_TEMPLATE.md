# Second Life test log

**Rule:** cells marked ☐ / blank are for **human** testers and must stay blank until a real person fills them in. Rows labelled *Automated* are produced by `npm test` and `npm run test:ui` (results in `tests/integration-results.json` and `tests/ui-results.json`); they are not human findings.

Build/commit: ________  Date: ________  Facilitator: ________

## A. Automated evidence (not human)
| Suite | Command | Result (fill from the JSON file) | Date |
|---|---|---|---|
| API / data-policy | `npm test` | ___ / ___ passed | |
| Browser (Chromium, 360/768/1280) | `npm run test:ui` | ___ / ___ passed | |

## B. Ten recovery cases (4 Sell, 3 Donate, 3 Recycle)
Tester starts at the failure point and tries to continue without help. Record: recovered? (Y/N), time to recover, what was unclear.
| # | Route | Failure to provoke | Recovered | Time | Notes |
|---|---|---|---|---|---|
| 1 | Sell | Publish listing without a photo | | | |
| 2 | Sell | Offer higher than asking price | | | |
| 3 | Sell | Pay with the *Declined* test outcome, then retry | | | |
| 4 | Sell | Reservation expires before payment | | | |
| 5 | Donate | Request an item that is already reserved | | | |
| 6 | Donate | Donor declines a request | | | |
| 7 | Donate | Meeting proposal is declined, propose another | | | |
| 8 | Recycle | Item type no site accepts (CRT TV) | | | |
| 9 | Recycle | Location permission refused | | | |
| 10 | Recycle | Map tiles blocked (offline) | | | |

## C. Five testers × four tasks
Tasks: T1 find and open the 14-inch laptop · T2 make an offer and reach checkout · T3 donate an item via the assistant or form · T4 find a drop-off for a monitor.
| Tester (ID only, no names) | T1 done / time | T2 done / time | T3 done / time | T4 done / time | Errors | Comments |
|---|---|---|---|---|---|---|
| P1 | | | | | | |
| P2 | | | | | | |
| P3 | | | | | | |
| P4 | | | | | | |
| P5 | | | | | | |

## D. Ten trust checks (tester answers after using the page)
| # | Check | Yes / No / Unsure |
|---|---|---|
| 1 | I can tell payments are test-only | |
| 2 | I can tell lockers and delivery are simulated | |
| 3 | I can tell which recycling sites are example data | |
| 4 | I understand what “technician observation” means | |
| 5 | I know what is public and what is private on a profile | |
| 6 | I understand why an item is unavailable when it is | |
| 7 | I know what happens to my offer if nobody answers | |
| 8 | I can find how to report a listing or user | |
| 9 | I understand the battery safety message | |
| 10 | I would not share my phone number in chat after reading the hints | |

## E. Five admin changes (verify each shows publicly and in the audit log)
| # | Change | Visible to users? | In audit log? |
|---|---|---|---|
| 1 | Edit item-type guidance | | |
| 2 | Add a recycling site (with source and date) | | |
| 3 | Edit opening hours of a site | | |
| 4 | Hide a category | | |
| 5 | Approve a technician application | | |

## F. Three timed trials
| Trial | Task | Start | End | Seconds | Notes |
|---|---|---|---|---|---|
| 1 | Guest finds a laptop under AED 700 in Sharjah | | | | |
| 2 | Buyer goes from offer to test receipt | | | | |
| 3 | Guest finds a drop-off for a phone in Dubai | | | | |
