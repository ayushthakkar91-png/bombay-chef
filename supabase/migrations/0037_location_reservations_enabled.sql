-- ============================================================================
-- Whether a branch takes table reservations at all
-- ============================================================================
-- Battersea has no bookings. Its staff still saw Reservations, Calendar and
-- Waitlist in the admin — empty screens that are noise at best and, on a
-- busy night, a place for a phone booking to be typed in by mistake and
-- never seen by anyone.
--
-- This is the admin-side switch, set by the owner on the Locations page.
-- The public site's branch list carries its own `reservable` flag in
-- src/data/locations.ts, which already keeps Battersea out of online booking.
--
-- Safe to run twice. Safe to run while the site is live.
-- ============================================================================

alter table locations
  add column if not exists reservations_enabled boolean not null default true;

comment on column locations.reservations_enabled is
  'Does this branch take table reservations? Off hides the whole Reservations section from its staff in the admin.';

update locations set reservations_enabled = false where slug = 'battersea';

-- ============================================================================
-- Check
-- ============================================================================
--   select slug, reservations_enabled from locations order by slug;
-- balham true, battersea false, kilburn true (until you say otherwise).
-- ============================================================================
