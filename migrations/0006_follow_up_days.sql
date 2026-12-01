-- Each person's own follow-up goal ("catch up every N days"), set with the dial at the top of their chat. Default 10.
ALTER TABLE contacts ADD COLUMN follow_up_days INTEGER NOT NULL DEFAULT 10;
