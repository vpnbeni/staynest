-- The rule that matters most: two stays at one listing can never share a night.
-- [check_in, check_out) leaves the check-out day free for the next guest, the same rule as checkStay() in the app.
-- Postgres enforces this even when two requests race; the loser gets error 23P01 (exclusion_violation),
-- which the API turns into a 409 "dates just got taken".
ALTER TABLE "listing_calendar"
  ADD CONSTRAINT "listing_calendar_no_overlap"
  EXCLUDE USING gist ("listing_id" WITH =, daterange("check_in", "check_out", '[)') WITH &&);
