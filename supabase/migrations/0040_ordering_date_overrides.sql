-- ============================================================================
-- 0040 — hours for one named date, per branch
-- ============================================================================
-- 0032 gave every branch seven weekday rows per fulfilment. That covers an
-- ordinary week and nothing else. On Christmas Day 2026 the only way to open
-- at 15:00 was to edit the Friday row, which also moved every other Friday
-- and depended on somebody remembering to put it back the next morning.
--
-- A row here replaces that date's weekday row for one branch and one
-- fulfilment, then stops mattering once the date has passed. Nothing has to be
-- undone.
--
-- Per branch, per date, per fulfilment, because none of the three move
-- together: Balham may open at 15:00 while Battersea stays shut, and the
-- counter may serve on a day no driver goes out.
--
-- Times are London wall-clock, stored as `time` with no zone, exactly as in
-- 0032. src/lib/ordering/hours.ts does the conversion.
--
-- Creates no rows. An empty table behaves precisely as today.
--
-- Safe to run twice.
-- ============================================================================

create table if not exists location_ordering_overrides (
  location_id uuid not null references locations(id) on delete cascade,
  -- A London calendar date, not an instant: "25 December at this branch".
  on_date     date not null,
  fulfilment  text not null check (fulfilment in ('collection','delivery')),
  opens_at    time not null,
  closes_at   time not null,
  -- False shuts this branch for this date regardless of the times above,
  -- which are then ignored rather than having to be made up.
  is_open     boolean not null default true,
  -- Why, so that a row nobody recognises in six months can be judged.
  note        text,
  updated_at  timestamptz not null default now(),
  primary key (location_id, on_date, fulfilment),
  -- We do not trade past midnight; a close before an open is a typo, and one
  -- that would silently shut ordering for the day.
  constraint ordering_override_sane check (closes_at > opens_at)
);

-- The lookup is always "this branch, these dates".
create index if not exists ordering_override_loc_date_idx
  on location_ordering_overrides(location_id, on_date);

alter table location_ordering_overrides enable row level security;

-- Same as the weekday hours: a logged-out visitor has to be told the branch
-- opens at 15:00 today before they can order.
drop policy if exists "public read ordering overrides" on location_ordering_overrides;
create policy "public read ordering overrides" on location_ordering_overrides
  for select using (true);

-- Writes go through the service role (admin actions), as with 0032.

-- Check:
--   select l.slug, o.on_date, o.fulfilment, o.opens_at, o.closes_at, o.is_open, o.note
--     from location_ordering_overrides o
--     join locations l on l.id = o.location_id
--    order by o.on_date, l.slug, o.fulfilment;
