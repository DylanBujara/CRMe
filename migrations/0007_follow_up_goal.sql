-- Follow-up goal chosen by the owner for each person. NULL = not chosen yet: the person waits at the right edge of the
-- circle until a frequency is picked in their chat. (Replaces 0006's follow_up_days, which defaulted to 10 and is no
-- longer used.) Keep any dial value the owner already changed away from the old default.
ALTER TABLE contacts ADD COLUMN follow_up_goal INTEGER;
UPDATE contacts SET follow_up_goal = follow_up_days WHERE follow_up_days <> 10;
