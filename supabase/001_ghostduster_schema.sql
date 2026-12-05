-- =====================================================================
-- Ghost Duster backend, inside the Danimal Planet Supabase project.
-- Everything lives in its own schema "ghostduster". Nothing in "public"
-- (Danimal Planet) is read or changed. Safe to re-run.
--
-- Segmentation rules:
--  * Ghost Duster data is only reachable through RLS that requires either
--    the Ghost Duster owner role (ghostduster.staff) or a customer row
--    linked to the signed-in user. A Danimal Planet account sees nothing.
--  * Danimal Planet treats anyone with a public.profiles row as a member.
--    Ghost Duster never creates profiles rows. See the note to tighten
--    profiles_insert so a Ghost Duster login can't make one itself.
--  * To move Ghost Duster out later: dump schema ghostduster + its
--    customers' auth users, restore in a new project.
--  * To remove it completely:  drop schema ghostduster cascade;
-- =====================================================================

create schema if not exists ghostduster;

-- ---------- tables ----------
create table if not exists ghostduster.staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       text not null default 'owner' check (role in ('owner')),
  created_at timestamptz not null default now()
);

create table if not exists ghostduster.customers (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid unique references auth.users(id) on delete set null, -- null = added by Jen (phone client)
  name          text not null default '',
  email         text,
  phone         text not null default '',
  address       text not null default '',
  sqft          integer not null default 0 check (sqft >= 0 and sqft <= 100000),
  notes         text not null default '',
  referral_code text unique,
  referred_by   text,
  referral_paid boolean not null default false,
  points        integer not null default 0 check (points >= 0),
  credit        numeric(10,2) not null default 0 check (credit >= 0),
  created_at    timestamptz not null default now()
);
create unique index if not exists customers_email_key on ghostduster.customers (lower(email)) where email is not null;

create table if not exists ghostduster.memberships (
  id              uuid primary key default gen_random_uuid(),
  customer_id     uuid not null references ghostduster.customers(id) on delete cascade,
  freq            text not null check (freq in ('weekly','biweekly','monthly')),
  status          text not null default 'active' check (status in ('active','paused','canceled')),
  sqft            integer not null check (sqft > 0),
  locked_price    numeric(10,2) not null check (locked_price >= 0),
  skips_used      integer not null default 0 check (skips_used >= 0),
  started_at      timestamptz not null default now(),
  canceled_at     timestamptz,
  stripe_subscription_id text unique
);
create index if not exists memberships_customer_idx on ghostduster.memberships (customer_id);
-- one active membership per customer
create unique index if not exists memberships_one_active on ghostduster.memberships (customer_id) where status = 'active';

create table if not exists ghostduster.bundles (
  id                uuid primary key default gen_random_uuid(),
  customer_id       uuid not null references ghostduster.customers(id) on delete cascade,
  cleans            integer not null default 3 check (cleans > 0),
  used              integer not null default 0,
  price             numeric(10,2) not null check (price >= 0),
  purchased_at      timestamptz not null default now(),
  expires_at        timestamptz not null,
  stripe_session_id text unique,
  check (used >= 0 and used <= cleans),
  check (expires_at > purchased_at)
);
create index if not exists bundles_customer_idx on ghostduster.bundles (customer_id);

create table if not exists ghostduster.bookings (
  id            uuid primary key default gen_random_uuid(),
  customer_id   uuid not null references ghostduster.customers(id) on delete cascade,
  start_at      timestamptz not null,
  end_at        timestamptz not null,
  service       text not null check (service in ('general','deep','move')),
  sqft          integer not null check (sqft > 0),
  addons        text[] not null default '{}',
  price         numeric(10,2) not null default 0 check (price >= 0),
  plan          text not null default 'once' check (plan in ('once','clean3','club')),
  membership_id uuid references ghostduster.memberships(id) on delete set null,
  bundle_id     uuid references ghostduster.bundles(id) on delete set null,
  status        text not null default 'scheduled' check (status in ('scheduled','completed','canceled')),
  skipped       boolean not null default false,
  paid          boolean not null default false,
  prepaid       boolean not null default false,
  address       text not null default '',
  notes         text not null default '',
  stripe_payment_id text,
  created_at    timestamptz not null default now(),
  check (end_at > start_at)
);
create index if not exists bookings_customer_idx on ghostduster.bookings (customer_id);
create index if not exists bookings_start_idx on ghostduster.bookings (start_at) where status <> 'canceled';
create index if not exists bookings_membership_idx on ghostduster.bookings (membership_id);
create index if not exists bookings_bundle_idx on ghostduster.bookings (bundle_id);

create table if not exists ghostduster.settings (
  id      integer primary key default 1 check (id = 1),
  hours   jsonb not null,
  blocked date[] not null default '{}'
);
insert into ghostduster.settings (id, hours) values (1,
  '{"0":null,"1":["08:00","17:00"],"2":["08:00","17:00"],"3":["08:00","17:00"],"4":["08:00","17:00"],"5":["08:00","17:00"],"6":["09:00","14:00"]}'::jsonb)
on conflict (id) do nothing;

-- ---------- helpers (security definer, fixed search_path) ----------
create or replace function ghostduster.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ghostduster.staff s where s.user_id = auth.uid() and s.role = 'owner');
$$;

create or replace function ghostduster.my_customer_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select c.id from ghostduster.customers c where c.user_id = auth.uid();
$$;

-- Create (or link by confirmed email) the signed-in person's customer row.
create or replace function ghostduster.ensure_customer() returns uuid
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); em text; cid uuid;
begin
  if uid is null then raise exception 'not signed in'; end if;
  select id into cid from ghostduster.customers where user_id = uid;
  if cid is not null then return cid; end if;
  select lower(u.email) into em from auth.users u where u.id = uid and u.email_confirmed_at is not null;
  if em is null then raise exception 'email not confirmed'; end if;
  perform set_config('ghostduster.trusted', 'on', true);  -- lets the guard trigger allow linking user_id
  -- Link a customer Jen already added with this email (only if not linked yet).
  update ghostduster.customers set user_id = uid where lower(email) = em and user_id is null returning id into cid;
  if cid is not null then return cid; end if;
  insert into ghostduster.customers (user_id, email, referral_code)
  values (uid, em, upper(substr(regexp_replace(split_part(em, '@', 1), '[^a-zA-Z]', '', 'g'), 1, 6) || substr(md5(random()::text), 1, 4)))
  returning id into cid;
  return cid;
end $$;

-- Busy times for the booking calendar: start/end only, no customer details.
create or replace function ghostduster.busy_times(from_ts timestamptz, to_ts timestamptz)
returns table (start_at timestamptz, end_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.start_at, b.end_at from ghostduster.bookings b
  where b.status <> 'canceled' and b.end_at > from_ts and b.start_at < to_ts
    and to_ts - from_ts <= interval '120 days';
$$;

-- Customers may only edit their contact details. Points, credit, referral and
-- account-link fields can only be changed by the owner (or server functions).
create or replace function ghostduster.customers_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- owner, server-side code with no user, or a Ghost Duster server function that set the trusted flag
  if ghostduster.is_owner() or auth.uid() is null or current_setting('ghostduster.trusted', true) = 'on' then return new; end if;
  if new.user_id is distinct from old.user_id or new.email is distinct from old.email
     or new.points is distinct from old.points or new.credit is distinct from old.credit
     or new.referral_code is distinct from old.referral_code or new.referred_by is distinct from old.referred_by
     or new.referral_paid is distinct from old.referral_paid or new.created_at is distinct from old.created_at then
    raise exception 'only contact details can be changed';
  end if;
  return new;
end $$;
drop trigger if exists customers_guard on ghostduster.customers;
create trigger customers_guard before update on ghostduster.customers
  for each row execute function ghostduster.customers_guard();

-- ---------- row-level security ----------
alter table ghostduster.staff       enable row level security;
alter table ghostduster.customers   enable row level security;
alter table ghostduster.memberships enable row level security;
alter table ghostduster.bundles     enable row level security;
alter table ghostduster.bookings    enable row level security;
alter table ghostduster.settings    enable row level security;

drop policy if exists staff_self on ghostduster.staff;
create policy staff_self on ghostduster.staff for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists customers_owner on ghostduster.customers;
create policy customers_owner on ghostduster.customers for all to authenticated using ((select ghostduster.is_owner())) with check ((select ghostduster.is_owner()));
drop policy if exists customers_self_read on ghostduster.customers;
create policy customers_self_read on ghostduster.customers for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists customers_self_update on ghostduster.customers;
create policy customers_self_update on ghostduster.customers for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

do $$ declare t text; begin
  foreach t in array array['memberships','bundles','bookings'] loop
    execute format('drop policy if exists %1$s_owner on ghostduster.%1$s', t);
    execute format('create policy %1$s_owner on ghostduster.%1$s for all to authenticated using ((select ghostduster.is_owner())) with check ((select ghostduster.is_owner()))', t);
    execute format('drop policy if exists %1$s_self_read on ghostduster.%1$s', t);
    execute format('create policy %1$s_self_read on ghostduster.%1$s for select to authenticated using (customer_id = (select ghostduster.my_customer_id()))', t);
  end loop;
end $$;

drop policy if exists settings_read on ghostduster.settings;
create policy settings_read on ghostduster.settings for select to anon, authenticated using (true);
drop policy if exists settings_owner on ghostduster.settings;
create policy settings_owner on ghostduster.settings for update to authenticated using ((select ghostduster.is_owner())) with check ((select ghostduster.is_owner()));

-- ---------- grants (this project does not auto-grant) ----------
revoke all on all tables in schema ghostduster from anon, authenticated;
revoke all on all functions in schema ghostduster from public, anon, authenticated;
grant usage on schema ghostduster to anon, authenticated;

grant select on ghostduster.settings to anon, authenticated;
grant update (hours, blocked) on ghostduster.settings to authenticated;
grant select on ghostduster.staff to authenticated;
grant select, insert, update, delete on ghostduster.customers to authenticated;
grant select, insert, update, delete on ghostduster.memberships, ghostduster.bundles, ghostduster.bookings to authenticated;

grant execute on function ghostduster.is_owner(), ghostduster.my_customer_id(), ghostduster.ensure_customer() to authenticated;
grant execute on function ghostduster.busy_times(timestamptz, timestamptz) to anon, authenticated;

-- NOTE: Only the owner policy allows insert/delete on customers; the customers_guard
-- trigger stops customers from editing points, credit or referral fields.
-- Booking, paying, skipping and canceling for customers go through security definer
-- functions added in Phase 2/3 (prices are computed on the server, never trusted from the browser).
