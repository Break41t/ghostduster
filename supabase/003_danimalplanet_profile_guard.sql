-- =====================================================================
-- Danimal Planet + Ghost Duster share one login list in this project.
-- Danimal Planet treats anyone with a public.profiles row as a member, and
-- any signed-in person could insert their own profile. This stops a
-- Ghost Duster customer login from making itself a Danimal Planet member.
-- Danimal Planet's own sign-ups are unchanged. Safe to re-run.
-- =====================================================================
create or replace function ghostduster.is_customer_login() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ghostduster.customers c where c.user_id = auth.uid());
$$;
revoke all on function ghostduster.is_customer_login() from public, anon;
grant execute on function ghostduster.is_customer_login() to authenticated;

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = (select auth.uid()) and not (select ghostduster.is_customer_login()));

-- Undo (restores the original Danimal Planet rule):
--   drop policy if exists profiles_insert on public.profiles;
--   create policy profiles_insert on public.profiles for insert to authenticated with check (id = (select auth.uid()));
