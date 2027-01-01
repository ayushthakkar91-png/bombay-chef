-- ============================================================================
-- 0044 — did the kitchen actually hear about the cancellation?
-- ============================================================================
-- Cancelling a dish the kitchen already has does two things: it takes the
-- money off the bill, and it messages the kitchen. The first always works.
-- The second can fail — Telegram down, the chat id unset — and when it does,
-- a person has to walk to the pass and say it out loud.
--
-- Until now only the waiter's own screen knew that, in client state. A
-- reload, a second tablet, or the waiter tapping "I have told the kitchen"
-- left no record at all, while the line itself read "Cancelled · kitchen
-- told" to everyone. That is a false claim about food still in a pan.
--
-- So the fact is written down. Null means the message did NOT go out (or
-- predates this column), and no screen may claim otherwise.
--
-- Additive and idempotent. Safe to run twice, and safe to run late: every
-- read of this column is written to tolerate its absence, so the tabs screens
-- keep working — minus the claim — on a database where this has not run.
-- ============================================================================

alter table dine_in_tab_items
  add column if not exists void_notified_at timestamptz;

comment on column dine_in_tab_items.void_notified_at is
  'When the kitchen was actually told this line was cancelled. Null means it was not — a human still has to go and say so. Never infer "told" from voided_at.';
