-- ============================================================================
-- Accept paid orders automatically, per branch
-- ============================================================================
-- Every paid order arrives as "Paid — new" and waits for somebody to press
-- Accept. During a busy service nobody does, which is why 52 orders at
-- Battersea sat unaccepted and the live screen filled with orders reading
-- "14h late" while a real new one arrived below the fold.
--
-- A branch that always accepts everything it is sent does not need the
-- button. With this on, an order goes straight from paid to accepted the
-- moment payment clears, the ticket prints as it already does, and the live
-- screen shows the kitchen queue rather than an inbox.
--
-- Off by default. A branch that genuinely vets orders before committing to
-- them keeps the current behaviour, and nothing changes for it.
--
-- Safe to run twice. Safe to run while the site is live: the column is
-- read with a fallback, so the code works whether or not this has run.
-- ============================================================================

alter table locations
  add column if not exists auto_accept_orders boolean not null default false;

comment on column locations.auto_accept_orders is
  'When true, a paid order is moved straight to accepted instead of waiting for staff to press Accept. Set per branch in Admin -> Orders -> Live orders.';

-- ============================================================================
-- Check
-- ============================================================================
--   select slug, auto_accept_orders from locations order by slug;
--
-- Expect every branch false until somebody turns it on in the admin.
-- ============================================================================
