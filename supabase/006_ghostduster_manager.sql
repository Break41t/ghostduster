-- Ghost Duster: a "manager" role (Jen's business manager) with the same dashboard
-- access as the owner: schedule, customers, inbox, settings. Safe to re-run.
-- Who is owner or manager is still decided only here, in the database: nobody can
-- add, remove or change staff from the website, so a manager can't remove Jen.

alter table ghostduster.staff drop constraint if exists staff_role_check;
alter table ghostduster.staff add constraint staff_role_check check (role in ('owner', 'manager'));

alter table ghostduster.owner_emails add column if not exists role text not null default 'owner';
alter table ghostduster.owner_emails drop constraint if exists owner_emails_role_check;
alter table ghostduster.owner_emails add constraint owner_emails_role_check check (role in ('owner', 'manager'));

-- Dashboard access (every RLS policy and owner-only function goes through this).
create or replace function ghostduster.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ghostduster.staff s where s.user_id = auth.uid() and s.role in ('owner', 'manager'));
$$;

create or replace function ghostduster.claim_owner_by_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null then
    insert into ghostduster.staff (user_id, role)
    select new.id, o.role from ghostduster.owner_emails o where o.email = lower(new.email)
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function ghostduster.claim_owner_by_email() from public, anon, authenticated;

-- Add a manager's sign-in email in the SQL editor (kept out of this public repo):
--   insert into ghostduster.owner_emails (email, role) values ('<email, lowercase>', 'manager') on conflict do nothing;
-- then run the two statements below again.

insert into ghostduster.staff (user_id, role)
select u.id, o.role from auth.users u
join ghostduster.owner_emails o on o.email = lower(u.email)
where u.email_confirmed_at is not null
on conflict (user_id) do nothing;

delete from ghostduster.customers c
using ghostduster.staff s
where c.user_id = s.user_id
  and not exists (select 1 from ghostduster.bookings b where b.customer_id = c.id);
