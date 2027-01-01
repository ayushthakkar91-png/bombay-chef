-- ============================================================================
-- 0043 — a table's tab: what it has ordered, all evening
-- ============================================================================
-- The dine-in pad (0042) forgets a table the moment it sends. A waiter cannot
-- see what table 6 has had, cannot add a dessert to it, and cannot correct a
-- mistake before it reaches the kitchen. The order also lived only in the
-- tablet's memory, so a tablet that slept lost a table's food.
--
-- A tab fixes that by living here instead. Two waiters on one table see the
-- same thing, and a dead tablet loses nothing.
--
-- Sending a round still creates an ORDER through the existing dine-in path,
-- so the kitchen ticket, the daily number and every report keep working
-- exactly as they do now. A line records which order carried it; once it has
-- one, the kitchen is cooking it and it can no longer be edited.
--
-- Prices are copied onto the line when it is added, like order_items, so a
-- menu price change halfway through a meal does not rewrite the bill.
--
-- Creates no rows. Safe to run twice.
-- ============================================================================

create table if not exists dine_in_tabs (
  id           uuid primary key default gen_random_uuid(),
  location_id  uuid not null references locations(id) on delete cascade,
  table_id     uuid not null references tables(id) on delete restrict,
  status       text not null default 'open' check (status in ('open', 'closed')),
  opened_by    uuid references profiles(id) on delete set null,
  opened_at    timestamptz not null default now(),
  closed_by    uuid references profiles(id) on delete set null,
  closed_at    timestamptz
);

-- One open tab per table. Two waiters tapping table 6 at once must land on
-- the same tab, not create a second one that splits the bill in half.
create unique index if not exists dine_in_tabs_one_open_per_table
  on dine_in_tabs (table_id) where status = 'open';
create index if not exists dine_in_tabs_location_idx
  on dine_in_tabs (location_id, status);

create table if not exists dine_in_tab_items (
  id                uuid primary key default gen_random_uuid(),
  tab_id            uuid not null references dine_in_tabs(id) on delete cascade,
  item_id           uuid not null references menu_items(id) on delete restrict,
  name              text not null,
  unit_price_pence  int  not null check (unit_price_pence >= 0),
  modifier_ids      uuid[] not null default '{}',
  modifier_names    text[] not null default '{}',
  qty               int  not null check (qty > 0),
  notes             text,
  -- Null until the round is sent. Once set, the kitchen has this line.
  sent_order_id     uuid references orders(id) on delete set null,
  -- A sent line is never deleted: the kitchen cooked it, and the bill and the
  -- evening's record both need to show that it happened and was cancelled.
  voided_at         timestamptz,
  voided_by         uuid references profiles(id) on delete set null,
  added_by          uuid references profiles(id) on delete set null,
  added_at          timestamptz not null default now()
);
create index if not exists dine_in_tab_items_tab_idx
  on dine_in_tab_items (tab_id);

comment on column dine_in_tab_items.sent_order_id is
  'The order that carried this line to the kitchen. Null means not sent yet, and only an unsent line may be changed or removed.';

-- Staff-only, and every write goes through a Server Action on the service
-- client, as the rest of the admin does. Read is for managers so the panel
-- can show a table's tab; there is no customer-facing view of either table.
alter table dine_in_tabs enable row level security;
alter table dine_in_tab_items enable row level security;

drop policy if exists "staff read tabs" on dine_in_tabs;
create policy "staff read tabs" on dine_in_tabs for select
  using (role_at_least('staff'));

drop policy if exists "staff read tab items" on dine_in_tab_items;
create policy "staff read tab items" on dine_in_tab_items for select
  using (role_at_least('staff'));
