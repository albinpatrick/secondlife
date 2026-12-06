-- Second Life schema (SQLite). Money is stored as integer fils (AED minor units, 100 fils = 1 AED).
-- Times are stored as UTC ISO-8601 strings and displayed in Asia/Dubai by the client.

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pw_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  city TEXT,                                   -- broad location, public
  bio TEXT NOT NULL DEFAULT '',
  phone TEXT,                                  -- private
  delivery_address TEXT,                       -- private (fake demo address)
  delivery_area TEXT,                          -- emirate for delivery eligibility
  school TEXT, club TEXT,                      -- self-declared only
  email_verified INTEGER NOT NULL DEFAULT 0,
  uni_confirmed INTEGER NOT NULL DEFAULT 0,    -- verified email on an admin-allowed institutional domain
  is_admin INTEGER NOT NULL DEFAULT 0,
  is_technician INTEGER NOT NULL DEFAULT 0,
  interests TEXT NOT NULL DEFAULT '[]',        -- explicitly selected category slugs
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE email_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE role_applications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('technician','organisation')),
  org_name TEXT, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
  decided_by INTEGER REFERENCES users(id), decided_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_roleapp_status ON role_applications(status);

CREATE TABLE organisations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'club',
  description TEXT NOT NULL DEFAULT '', city TEXT,
  approved INTEGER NOT NULL DEFAULT 0,
  approved_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);
CREATE TABLE org_members (
  org_id INTEGER NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member',
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'device' CHECK (kind IN ('device','part')),
  active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE listings (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  org_id INTEGER REFERENCES organisations(id),
  route TEXT NOT NULL CHECK (route IN ('sell','donate')),
  kind TEXT NOT NULL DEFAULT 'device' CHECK (kind IN ('device','part')),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category_id INTEGER REFERENCES categories(id),
  manufacturer TEXT, model TEXT, memory TEXT, storage TEXT,
  compatibility TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT 'unknown' CHECK (condition IN ('working','repairable','for_parts','untested','unknown')),
  known_issues TEXT NOT NULL DEFAULT '',
  accessories TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '', area TEXT NOT NULL DEFAULT '',
  price_minor INTEGER NOT NULL DEFAULT 0,
  handover_methods TEXT NOT NULL DEFAULT '["meeting"]',
  battery_issue INTEGER NOT NULL DEFAULT 0,
  delivery_enabled INTEGER NOT NULL DEFAULT 0,
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0,
  delivery_areas TEXT NOT NULL DEFAULT '[]',
  cod_enabled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','reserved','completed','archived','removed')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, published_at TEXT,
  CHECK ((route = 'donate' AND price_minor = 0) OR (route = 'sell' AND price_minor >= 0))
);
CREATE INDEX idx_listings_browse ON listings(route, status, city, condition);
CREATE INDEX idx_listings_owner ON listings(owner_id);
CREATE TABLE listing_photos (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  src TEXT NOT NULL,                           -- /uploads/<id> or /img/illus/<type>.svg?v=N
  alt TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'owner_photo',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE uploads (
  id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL REFERENCES users(id),
  mime TEXT NOT NULL, bytes INTEGER NOT NULL, stripped INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE saves (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, PRIMARY KEY (user_id, listing_id)
);

CREATE TABLE wanted_posts (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id),
  org_id INTEGER REFERENCES organisations(id),
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  acceptable_conditions TEXT NOT NULL DEFAULT '["working","repairable","for_parts"]',
  compatibility TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '',
  budget_minor INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','fulfilled','closed','removed')),
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE conversations (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER REFERENCES listings(id),
  wanted_id INTEGER REFERENCES wanted_posts(id),
  initiator_id INTEGER NOT NULL REFERENCES users(id),
  owner_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  CHECK ((listing_id IS NOT NULL) <> (wanted_id IS NOT NULL))
);
CREATE UNIQUE INDEX uq_conv_listing ON conversations(listing_id, initiator_id) WHERE listing_id IS NOT NULL;
CREATE UNIQUE INDEX uq_conv_wanted ON conversations(wanted_id, initiator_id) WHERE wanted_id IS NOT NULL;
CREATE TABLE messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id),      -- NULL for system messages
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','system','offer','request','meeting','listing')),
  body TEXT NOT NULL DEFAULT '', ref_id INTEGER,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_messages_conv ON messages(conversation_id, id);
CREATE TABLE conv_reads (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read_id INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (conversation_id, user_id)
);
CREATE TABLE blocks (
  blocker_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL, PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE offers (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  rev_no INTEGER NOT NULL,
  proposer_id INTEGER NOT NULL REFERENCES users(id),
  recipient_id INTEGER NOT NULL REFERENCES users(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','declined','countered','withdrawn','expired')),
  supersedes_id INTEGER REFERENCES offers(id),
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT,
  UNIQUE (conversation_id, rev_no)
);
CREATE UNIQUE INDEX uq_open_offer ON offers(conversation_id) WHERE status = 'open';

CREATE TABLE donation_requests (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  requester_id INTEGER NOT NULL REFERENCES users(id),
  owner_id INTEGER NOT NULL REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','withdrawn','expired')),
  created_at TEXT NOT NULL, resolved_at TEXT
);
CREATE UNIQUE INDEX uq_open_request ON donation_requests(conversation_id) WHERE status = 'pending';

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  buyer_id INTEGER NOT NULL REFERENCES users(id),
  seller_id INTEGER NOT NULL REFERENCES users(id),
  conversation_id INTEGER REFERENCES conversations(id),
  offer_id INTEGER REFERENCES offers(id),
  route TEXT NOT NULL CHECK (route IN ('sell','donate')),
  listing_title TEXT NOT NULL,
  item_minor INTEGER NOT NULL CHECK (item_minor >= 0),
  delivery_fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (delivery_fee_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'AED',
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','completed','cancelled','expired','disputed')),
  payment_status TEXT NOT NULL DEFAULT 'none' CHECK (payment_status IN ('not_required','none','awaiting_payment','processing','test_paid','failed','cancelled','cash_due','cash_received')),
  payment_method TEXT NOT NULL DEFAULT 'none' CHECK (payment_method IN ('none','online','cod')),
  refund_status TEXT NOT NULL DEFAULT 'none' CHECK (refund_status IN ('none','test_refund_due','test_refunded')),
  handover_method TEXT CHECK (handover_method IN ('meeting','locker','delivery')),
  reserved_until TEXT NOT NULL,
  cancelled_by INTEGER REFERENCES users(id), cancel_reason TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT
);
-- Only one live claim per listing, enforced by the database.
CREATE UNIQUE INDEX uq_active_order ON orders(listing_id) WHERE status IN ('reserved','disputed');
CREATE INDEX idx_orders_buyer ON orders(buyer_id);
CREATE INDEX idx_orders_seller ON orders(seller_id);

CREATE TABLE payment_attempts (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  provider TEXT NOT NULL CHECK (provider IN ('local','stripe')),
  provider_ref TEXT,
  amount_minor INTEGER NOT NULL, currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','test_paid','failed','cancelled')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_attempt_ref ON payment_attempts(provider_ref) WHERE provider_ref IS NOT NULL;
CREATE TABLE webhook_events (event_id TEXT PRIMARY KEY, type TEXT NOT NULL, received_at TEXT NOT NULL, outcome TEXT NOT NULL);

CREATE TABLE handovers (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  method TEXT NOT NULL CHECK (method IN ('meeting','locker','delivery')),
  status TEXT NOT NULL,
  meeting_at TEXT, meeting_place TEXT,
  giver_confirmed_at TEXT, receiver_confirmed_at TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE meeting_points (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE meetings (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  proposer_id INTEGER NOT NULL REFERENCES users(id),
  at TEXT NOT NULL, place TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','declined','superseded','cancelled')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_meetings_order ON meetings(order_id);

CREATE TABLE locker_stations (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, city TEXT NOT NULL, address TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE locker_slots (
  id INTEGER PRIMARY KEY, station_id INTEGER NOT NULL REFERENCES locker_stations(id), label TEXT NOT NULL, size TEXT NOT NULL DEFAULT 'M',
  UNIQUE (station_id, label)
);
CREATE TABLE locker_reservations (
  id INTEGER PRIMARY KEY,
  slot_id INTEGER NOT NULL REFERENCES locker_slots(id),
  order_id INTEGER NOT NULL REFERENCES orders(id),
  giver_id INTEGER NOT NULL REFERENCES users(id),
  receiver_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','deposited','collected','cancelled','expired','exception','resolved')),
  code TEXT, expires_at TEXT NOT NULL,
  deposited_at TEXT, collected_at TEXT, created_at TEXT NOT NULL
);
-- A slot is unavailable while reserved, deposited or sitting in the exception queue.
CREATE UNIQUE INDEX uq_slot_live ON locker_reservations(slot_id) WHERE status IN ('reserved','deposited','exception');
CREATE UNIQUE INDEX uq_order_locker_live ON locker_reservations(order_id) WHERE status IN ('reserved','deposited','exception');

CREATE TABLE deliveries (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  status TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked','dispatched','out_for_delivery','delivered','failed','cancelled')),
  tracking_id TEXT NOT NULL UNIQUE,
  area TEXT NOT NULL, address_snapshot TEXT NOT NULL,
  fee_minor INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE delivery_events (
  id INTEGER PRIMARY KEY, delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  status TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', actor_id INTEGER REFERENCES users(id), created_at TEXT NOT NULL
);

CREATE TABLE item_types (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, grp TEXT NOT NULL DEFAULT 'Other',
  guidance TEXT NOT NULL DEFAULT '', specialist INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE recycler_sites (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL, provider TEXT NOT NULL, city TEXT NOT NULL, address TEXT NOT NULL,
  lat REAL NOT NULL, lng REAL NOT NULL,
  hours TEXT NOT NULL DEFAULT '{}',            -- JSON: {"Mon-Thu":"09:00-17:00",...}
  contact TEXT NOT NULL DEFAULT '', restrictions TEXT NOT NULL DEFAULT '', prep_notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '', verified_at TEXT,
  is_example INTEGER NOT NULL DEFAULT 1, active INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL
);
CREATE TABLE site_accepts (
  site_id INTEGER NOT NULL REFERENCES recycler_sites(id) ON DELETE CASCADE,
  item_type_id INTEGER NOT NULL REFERENCES item_types(id) ON DELETE CASCADE,
  PRIMARY KEY (site_id, item_type_id)
);

CREATE TABLE assessments (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id),
  owner_id INTEGER NOT NULL REFERENCES users(id),
  technician_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','accepted','declined','completed','withdrawn')),
  share_consent INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 0,
  checklist TEXT NOT NULL DEFAULT '[]', summary TEXT NOT NULL DEFAULT '',
  completed_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE reviews (
  id INTEGER PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  reviewer_id INTEGER NOT NULL REFERENCES users(id),
  reviewee_id INTEGER NOT NULL REFERENCES users(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','removed')),
  created_at TEXT NOT NULL,
  UNIQUE (order_id, reviewer_id),
  CHECK (reviewer_id <> reviewee_id)
);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  ref_type TEXT NOT NULL CHECK (ref_type IN ('listing','user','review','conversation','wanted')),
  ref_id INTEGER NOT NULL,
  listing_id INTEGER, reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  resolution TEXT, resolved_by INTEGER REFERENCES users(id), resolved_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX idx_reports_status ON reports(status);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text TEXT NOT NULL, link TEXT, read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX idx_notif_user ON notifications(user_id, read);

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY, actor_id INTEGER, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER,
  detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_entity ON audit_events(entity, entity_id);
