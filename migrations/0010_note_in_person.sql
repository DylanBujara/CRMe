-- Whether a dated note is a plan to physically be with that person (1), not (0), or not checked yet (NULL).
-- Drives the home-screen month timeline (only in-person plans). Filled by the chat AI for new notes and by
-- classifyInPerson (ai.ts) for older ones.
ALTER TABLE notes ADD COLUMN in_person INTEGER;
