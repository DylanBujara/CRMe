-- City each person lives in (defaults to the owner's own city when adding someone). Used for plan ideas:
-- same city → meet up; different city → a call, or a plan for when they visit.
ALTER TABLE contacts ADD COLUMN city TEXT NOT NULL DEFAULT '';
