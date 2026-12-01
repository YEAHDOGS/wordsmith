-- Outgoing webhooks: an address a person asked wordsmith to ping whenever they write a note themselves
-- (create, answer a question, edit), so an agent can start at once instead of polling (api/lib/webhooks.js).
-- The address often carries its own token and the secret signs each delivery, so both are stored sealed with
-- TOKEN_ENCRYPTION_KEY; host is the address's host name alone, the only part ever shown again.
CREATE TABLE webhooks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  url_sealed TEXT NOT NULL,
  secret_sealed TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_sent_at INTEGER,
  last_status INTEGER
);
CREATE INDEX webhooks_user ON webhooks(user_id);
