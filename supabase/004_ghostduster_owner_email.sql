-- Ghost Duster: make the owner by email, automatically.
-- Anyone in ghostduster.owner_emails becomes an owner (ghostduster.staff) the moment
-- their sign-in email is confirmed (Google sign-in counts as confirmed). Safe to re-run.

create table if not exists ghostduster.owner_emails (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);
alter table ghostduster.owner_emails enable row level security;
revoke all on ghostduster.owner_emails from anon, authenticated;

create or replace function ghostduster.claim_owner_by_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null
     and exists (select 1 from ghostduster.owner_emails o where o.email = lower(new.email)) then
    insert into ghostduster.staff (user_id, role) values (new.id, 'owner')
    on conflict (user_id) do nothing;
  end if;
  return new;
end $$;
revoke all on function ghostduster.claim_owner_by_email() from public, anon, authenticated;

drop trigger if exists ghostduster_owner_by_email on auth.users;
create trigger ghostduster_owner_by_email
  after insert or update of email_confirmed_at, email on auth.users
  for each row execute function ghostduster.claim_owner_by_email();

-- Add the owner's sign-in email in the SQL editor (kept out of this public repo):
--   insert into ghostduster.owner_emails (email) values ('<owner email, lowercase>') on conflict do nothing;
-- then run the two statements below again.

-- If she has already signed in, make her owner now and drop any customer row her sign-in created.
insert into ghostduster.staff (user_id, role)
select u.id, 'owner' from auth.users u
join ghostduster.owner_emails o on o.email = lower(u.email)
where u.email_confirmed_at is not null
on conflict (user_id) do nothing;

delete from ghostduster.customers c
using ghostduster.staff s
where c.user_id = s.user_id
  and not exists (select 1 from ghostduster.bookings b where b.customer_id = c.id);
