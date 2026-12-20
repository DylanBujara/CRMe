-- An optional emoji per person, shown instead of their initials on the circle and in lists. '' = use initials.
ALTER TABLE contacts ADD COLUMN emoji TEXT NOT NULL DEFAULT '';
