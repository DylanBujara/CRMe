-- Customizable groups ("Family", "Friends", "Soccer team", "Book club", …). A person can be in several.
-- Replaces the fixed family / inner / friends rings (contacts.ring is kept but no longer used).
CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#30b0c7',
  cadence_days INTEGER NOT NULL DEFAULT 30, -- "catch up every N days" goal
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
-- Start with the three original circles, keeping any colours / goals the owner already chose in Settings.
INSERT INTO groups (id, name, color, cadence_days, sort_order) VALUES
  (1, 'Family', COALESCE((SELECT value FROM settings WHERE key = 'color_family'), '#ff9f0a'),
      COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'cadence_family'), 7), 1),
  (2, 'Inner circle', COALESCE((SELECT value FROM settings WHERE key = 'color_inner'), '#bf5af2'),
      COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'cadence_inner'), 14), 2),
  (3, 'Friends', COALESCE((SELECT value FROM settings WHERE key = 'color_friends'), '#30b0c7'),
      COALESCE((SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'cadence_friends'), 30), 3);

CREATE TABLE contact_groups (
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  PRIMARY KEY (contact_id, group_id)
);
INSERT INTO contact_groups (contact_id, group_id)
  SELECT id, CASE ring WHEN 'family' THEN 1 WHEN 'inner' THEN 2 ELSE 3 END FROM contacts;
