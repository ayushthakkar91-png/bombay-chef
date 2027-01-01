-- ============================================================================
-- Dine-in orders: a waiter's table order sent to the kitchen
-- ============================================================================
-- Dine-in is a SOURCE, not a fulfilment. fulfilment decides how the customer
-- gets the food (collection or delivery) and the website, delivery pricing and
-- Stripe all branch on it. Giving dine-in its own fulfilment value would reach
-- those branches and could change what a customer sees or pays. As a source it
-- touches only the reports and the ticket. See
-- docs/superpowers/specs/2027-01-01-dine-in-order-pad-design.md
--
-- Dine-in orders are stored as fulfilment 'collection' with source 'dine_in'.
--
-- table_number is nullable: every existing and non-dine-in order has no table.
--
-- Additive only: one nullable column and one swapped check constraint. Nothing
-- is rewritten, deleted or locked beyond the constraint check.
-- Safe to run twice. Safe to run while the site is live.
-- ============================================================================

alter table orders
  drop constraint if exists orders_source_check;

alter table orders
  add constraint orders_source_check
  check (source in ('web', 'phone', 'walk_in', 'dine_in'));

alter table orders
  add column if not exists table_number text;

comment on column orders.table_number is
  'The table a dine-in order was taken for. Null for every other order.';
