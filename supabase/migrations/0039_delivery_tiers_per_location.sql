-- ============================================================================
-- Delivery charges, per branch
-- ============================================================================
-- The distance bands were shared by every branch: one table, no location_id,
-- and max_miles unique across the whole thing. Balham could not charge
-- differently from Battersea, and the shared bands quietly capped how far every
-- branch would go — a branch set to a 5 mile radius still stopped at the
-- furthest shared band.
--
-- This gives each branch its own bands.
--
-- Nothing changes for a customer on the day this runs. The cross join below
-- copies the bands that are there now onto every branch, so each one carries on
-- charging exactly what it charged yesterday. Differences are then made one
-- branch at a time, in Admin -> Locations.
--
-- Safe to run twice. Run this BEFORE deploying the code that reads it: the app
-- treats a branch with no bands as "no bands configured" and falls back to the
-- per-mile rule, so code-first would not break ordering, but it would quietly
-- charge the fallback price until this ran.
-- ============================================================================

-- One transaction. The delete below only makes sense if the copy above it
-- succeeded, and these are live delivery prices: either the whole thing lands or
-- none of it does. Without this, a copy that failed or matched nothing would
-- still be followed by the delete, and every branch would drop to the per-mile
-- fallback with nothing on screen to say why.
begin;

alter table delivery_tiers add column if not exists location_id uuid
  references locations(id) on delete cascade;

-- Drop the old global unique BEFORE copying anything.
--
-- max_miles was unique across the whole table, so copying a 1.00 mile band onto
-- Balham collided with the shared 1.00 row that is still sitting there. With
-- `on conflict do nothing` every copied row was silently skipped and the copy
-- moved nothing at all. Dropping it here is what lets the same distance exist
-- once per branch, which is the whole point of this migration.
alter table delivery_tiers drop constraint if exists delivery_tiers_max_miles_key;

-- Every branch inherits the bands as they stand today.
--
-- Order matters: copy first, delete the originals after. Reversed, the shared
-- rows would be gone before anything had been copied from them.
insert into delivery_tiers (location_id, max_miles, fee_pence)
select l.id, t.max_miles, t.fee_pence
  from locations l
  cross join delivery_tiers t
 where t.location_id is null
on conflict do nothing;

-- Refuse to go further if the copy produced nothing. Hitting this means the
-- delete below would have thrown the only copy of the bands away, so the whole
-- transaction is rolled back instead and the table is left exactly as it was.
do $$
declare copied int;
begin
  select count(*) into copied from delivery_tiers where location_id is not null;
  if copied = 0 then
    raise exception 'No bands were copied to any branch — rolling back rather than deleting the originals. Check that locations has rows.';
  end if;
end $$;

delete from delivery_tiers where location_id is null;

alter table delivery_tiers alter column location_id set not null;

-- It is the pair that has to be unique now: one row per distance per branch, so
-- two branches can both have a 1 mile band. The old global unique was dropped
-- further up, before the copy, because it would have blocked the copy itself.
create unique index if not exists delivery_tiers_loc_miles_idx
  on delivery_tiers (location_id, max_miles);

create index if not exists delivery_tiers_loc_idx
  on delivery_tiers (location_id);

comment on column delivery_tiers.location_id is
  'The branch these bands belong to. Each branch sets its own delivery charges in Admin -> Locations.';

commit;

-- ============================================================================
-- Check
-- ============================================================================
--   select l.name, t.max_miles, t.fee_pence
--     from delivery_tiers t join locations l on l.id = t.location_id
--    order by l.name, t.max_miles;
--
-- Expect every branch to show the same bands this started with. Any branch
-- missing from that list has no bands and will fall back to the per-mile rule.
--
--   select count(*) from delivery_tiers where location_id is null;   -- expect 0
-- ============================================================================
