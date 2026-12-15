-- ============================================================================
-- Grant super admin to the owner account
-- ============================================================================
-- STEP 1 FIRST, AND IT IS NOT SQL.
--
-- A login cannot be created from the SQL editor. auth.users belongs to
-- Supabase's auth service, which also writes the password hash and the
-- identities row; inserting into it by hand produces an account that looks
-- right and cannot sign in. Create it in the dashboard:
--
--   Authentication -> Users -> Add user -> Create new user
--     Email           owner@bombaybicyclechef.com
--     Password        (set one, then change it after the first sign-in)
--     Auto Confirm    ON   <- without this the account cannot sign in
--
-- Creating the user fires on_auth_user_created, which writes the matching
-- profiles row. Then run everything below.
--
-- Safe to run twice. Nothing here touches an existing grant.
-- ============================================================================

begin;

-- The account must exist before it can be given a role. Without this the
-- inserts below would quietly affect nothing and look like they worked.
do $$
begin
  if not exists (
    select 1 from auth.users
     where lower(email) = lower('owner@bombaybicyclechef.com')
  ) then
    raise exception
      'No account for owner@bombaybicyclechef.com. Create it under Authentication -> Users first (step 1 above), then run this again.';
  end if;
end $$;

-- A staff account is marked as staff, the same as Admin -> Staff does when it
-- adds somebody. The signup trigger defaults every new profile to 'customer'.
update profiles p
   set type = 'staff',
       full_name = coalesce(nullif(p.full_name, ''), 'Owner')
  from auth.users u
 where u.id = p.id
   and lower(u.email) = lower('owner@bombaybicyclechef.com');

-- The grant itself. location_id NULL is what makes it org-wide: it satisfies
-- every branch, including branches added later. A row per branch would not.
insert into staff_roles (profile_id, location_id, role)
select u.id, null, 'super_admin'
  from auth.users u
 where lower(u.email) = lower('owner@bombaybicyclechef.com')
on conflict (profile_id, location_id, role) do nothing;

commit;

-- ============================================================================
-- Check
-- ============================================================================
-- Expect one row: owner@bombaybicyclechef.com | super_admin | ALL LOCATIONS
--
--   select u.email,
--          r.role,
--          coalesce(l.slug, 'ALL LOCATIONS') as scope,
--          p.type
--     from staff_roles r
--     join auth.users u on u.id = r.profile_id
--     join profiles   p on p.id = r.profile_id
--     left join locations l on l.id = r.location_id
--    order by u.email;
--
-- Then sign in at /admin as the new account. Every section should be in the
-- sidebar, including Staff, Locations and the SaaS Platform entry.
-- ============================================================================
