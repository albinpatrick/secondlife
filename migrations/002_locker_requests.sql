-- Locker pickup requests made inside a conversation: request -> other party picks one of 3 lockers + a time slot -> requester accepts.
CREATE TABLE messages_new (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','system','offer','request','meeting','listing','locker')),
  body TEXT NOT NULL DEFAULT '', ref_id INTEGER,
  created_at TEXT NOT NULL
);
INSERT INTO messages_new(id, conversation_id, sender_id, kind, body, ref_id, created_at) SELECT id, conversation_id, sender_id, kind, body, ref_id, created_at FROM messages;
DROP TABLE messages;
ALTER TABLE messages_new RENAME TO messages;
CREATE INDEX idx_messages_conv ON messages(conversation_id, id);

CREATE TABLE locker_requests (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  requester_id INTEGER NOT NULL REFERENCES users(id),
  responder_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','proposed','accepted','declined','cancelled')),
  station_id INTEGER REFERENCES locker_stations(id),
  slot_at TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX uq_locker_request_open ON locker_requests(conversation_id) WHERE status IN ('requested','proposed');
CREATE INDEX idx_locker_requests_conv ON locker_requests(conversation_id);
