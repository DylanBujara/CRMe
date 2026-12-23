-- Rings (home-screen goals like "connect with 10 people a week"): one row each time the owner actually reaches
-- someone — a call (tapping Call), a text (Send in the green box / tapping Text), a catch-up the chat bot heard
-- about ("caught up with"), or meeting in person.
CREATE TABLE connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('call', 'text', 'catchup', 'meet')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX connections_user ON connections(user_id, created_at);

-- Head start from what's already there: texts sent through the app…
INSERT INTO connections (user_id, contact_id, kind, created_at)
  SELECT m.user_id, m.contact_id, 'text', m.created_at FROM messages m
  JOIN contacts c ON c.id = m.contact_id AND c.user_id = m.user_id
  WHERE m.role = 'user' AND m.user_id IS NOT NULL AND m.content LIKE '📤 Texted%';
-- …and each person's last time in touch (unless that was one of those texts)
INSERT INTO connections (user_id, contact_id, kind, created_at)
  SELECT c.user_id, c.id, 'catchup', c.last_contacted_at FROM contacts c
  WHERE c.user_id IS NOT NULL AND c.last_contacted_at IS NOT NULL AND c.last_contacted_at GLOB '[0-9][0-9][0-9][0-9]-*'
    AND NOT EXISTS (SELECT 1 FROM connections x WHERE x.contact_id = c.id
      AND abs(julianday(x.created_at) - julianday(c.last_contacted_at)) < 0.01);
