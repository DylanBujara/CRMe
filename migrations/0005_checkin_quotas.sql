-- How many check-ins (follow-ups) per week the owner wants for each group (Settings → Check-ins).
ALTER TABLE groups ADD COLUMN checkins_per_week INTEGER NOT NULL DEFAULT 1;
UPDATE groups SET checkins_per_week = CASE id WHEN 1 THEN 3 WHEN 2 THEN 2 ELSE 1 END WHERE id IN (1, 2, 3);
-- Mark which bot messages are check-ins, so CRMe can count them against each group's weekly number.
ALTER TABLE messages ADD COLUMN kind TEXT NOT NULL DEFAULT '';
