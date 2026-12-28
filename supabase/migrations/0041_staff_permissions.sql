-- ============================================================================
-- 0041 — which sections of the panel a staff login may open
-- ============================================================================
-- staff_roles answers "how senior is this person" with a single rank, so
-- everything at a rank arrives together. The only way to let somebody send a
-- marketing campaign was to make them a restaurant manager, which also handed
-- them sales takings, customer records, gift cards and loyalty.
--
-- A row here says "this login may open this section". Capabilities narrow a
-- role, never widen it: the rank check and RLS still run underneath, so a
-- ticked section the person's role cannot reach stays shut.
--
-- NO ROWS means no restriction — the login keeps exactly what its role always
-- gave. Every existing account is in that state, so this table changes nobody
-- until somebody is ticked. The alternative, an empty set meaning "nothing",
-- would have locked every manager out of the panel the moment it shipped.
--
-- Creates no rows. Safe to run twice.
-- ============================================================================

create table if not exists staff_permissions (
  profile_id uuid not null references profiles(id) on delete cascade,
  -- Matches CAPABILITIES in src/lib/auth/capabilities.ts. Kept as free text
  -- rather than an enum so adding a section is a code change, not a migration
  -- that has to be deployed in step with it.
  capability text not null,
  granted_at timestamptz not null default now(),
  -- Who ticked it, for the audit trail. Null if that account is later removed.
  granted_by uuid references profiles(id) on delete set null,
  primary key (profile_id, capability)
);

create index if not exists staff_permissions_profile_idx on staff_permissions(profile_id);

alter table staff_permissions enable row level security;

-- A login must be able to read its OWN permissions: the panel decides what to
-- show from them on every page load, under that person's own session.
drop policy if exists "read own permissions" on staff_permissions;
create policy "read own permissions" on staff_permissions
  for select using (profile_id = auth.uid());

-- Managers read everyone's, to show the staff screen. role_at_least() is the
-- helper from 0002; an org-wide grant is what it checks here.
drop policy if exists "managers read permissions" on staff_permissions;
create policy "managers read permissions" on staff_permissions
  for select using (role_at_least('restaurant_manager'));

-- Writes go through the service role (the staff admin action), which checks
-- the actor's rank first. Deliberately no insert/update/delete policy: a
-- manager must not be able to widen their own access with a crafted request.

-- Check:
--   select p.full_name, sp.capability
--     from staff_permissions sp
--     join profiles p on p.id = sp.profile_id
--    order by p.full_name, sp.capability;
