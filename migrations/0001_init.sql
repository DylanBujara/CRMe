-- People in your circles
CREATE TABLE contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  ring TEXT NOT NULL DEFAULT 'friends' CHECK (ring IN ('family', 'inner', 'friends')),
  birthday TEXT,             -- 'MM-DD' or 'YYYY-MM-DD'
  interests TEXT NOT NULL DEFAULT '',
  relationship TEXT NOT NULL DEFAULT '',  -- e.g. 'sister', 'college roommate'
  last_contacted_at TEXT,    -- ISO timestamp of last update you logged
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Facts / updates about a person, extracted from your chats
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'update', -- update | work | plan | interest | life_event | note
  content TEXT NOT NULL,
  event_date TEXT,           -- optional date the note refers to (e.g. a future trip)
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX notes_contact ON notes(contact_id, created_at);

-- Chat messages. contact_id NULL = the general "CRMe" thread.
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX messages_thread ON messages(contact_id, created_at);

-- Small key/value store for app settings (e.g. last nudge date)
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
