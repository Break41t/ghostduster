-- Ghost Duster: team roles, time off, walkthrough videos and booking preview. Safe to re-run.
--
-- Roles (ghostduster.staff.role):
--   admin    runs the app; everything a manager can do, plus adding or removing managers and admins
--   manager  runs the cleaning business: schedule, customers, inbox, settings, cleaners
--   cleaner  sees only the jobs assigned to them (and those customers' contact details)
-- Who is on the team is kept in ghostduster.owner_emails (email -> role). People become staff
-- automatically when they sign in with that email (trigger from 004/006).

-- ---------- roles ----------
alter table ghostduster.staff drop constraint if exists staff_role_check;
alter table ghostduster.owner_emails drop constraint if exists owner_emails_role_check;
-- Old names -> new names: 'manager' (app manager) became 'admin', 'owner' (Jen) became 'manager'.
-- Only rename once: skip if an admin already exists.
do $$ begin
  if not exists (select 1 from ghostduster.owner_emails where role = 'admin') then
    update ghostduster.owner_emails set role = 'admin'   where role = 'manager';
    update ghostduster.owner_emails set role = 'manager' where role = 'owner';
    update ghostduster.staff set role = 'admin'   where role = 'manager';
    update ghostduster.staff set role = 'manager' where role = 'owner';
  end if;
end $$;
alter table ghostduster.owner_emails alter column role set default 'cleaner';
alter table ghostduster.staff alter column role set default 'cleaner';
alter table ghostduster.staff add constraint staff_role_check check (role in ('admin', 'manager', 'cleaner'));
alter table ghostduster.owner_emails add constraint owner_emails_role_check check (role in ('admin', 'manager', 'cleaner'));
alter table ghostduster.owner_emails add column if not exists name text not null default '';

-- Runs the business (dashboard access). Kept under its old name: every policy uses it.
create or replace function ghostduster.is_owner() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ghostduster.staff s where s.user_id = auth.uid() and s.role in ('admin', 'manager'));
$$;
create or replace function ghostduster.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from ghostduster.staff s where s.user_id = auth.uid() and s.role = 'admin');
$$;
create or replace function ghostduster.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select s.role from ghostduster.staff s where s.user_id = auth.uid();
$$;

-- ---------- bookings: assigned cleaner + walkthrough video ----------
alter table ghostduster.bookings add column if not exists cleaner_id uuid references auth.users(id) on delete set null;
alter table ghostduster.bookings add column if not exists video_path text;
create index if not exists bookings_cleaner_idx on ghostduster.bookings (cleaner_id);

-- Cleaners see their own jobs and those customers, nothing else.
drop policy if exists bookings_cleaner_read on ghostduster.bookings;
create policy bookings_cleaner_read on ghostduster.bookings for select to authenticated using (cleaner_id = (select auth.uid()));
create or replace function ghostduster.my_job_customers() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.customer_id from ghostduster.bookings b where b.cleaner_id = auth.uid();
$$;
drop policy if exists customers_cleaner_read on ghostduster.customers;
create policy customers_cleaner_read on ghostduster.customers for select to authenticated
  using (id in (select ghostduster.my_job_customers()));

-- ---------- time off (whole business when cleaner_id is null) ----------
create table if not exists ghostduster.time_off (
  id         uuid primary key default gen_random_uuid(),
  start_at   timestamptz not null,
  end_at     timestamptz not null,
  cleaner_id uuid references auth.users(id) on delete cascade,
  note       text not null default '',
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);
create index if not exists time_off_start_idx on ghostduster.time_off (start_at);
alter table ghostduster.time_off enable row level security;
drop policy if exists time_off_owner on ghostduster.time_off;
create policy time_off_owner on ghostduster.time_off for all to authenticated
  using ((select ghostduster.is_owner())) with check ((select ghostduster.is_owner()));
revoke all on ghostduster.time_off from anon, authenticated;
grant select, insert, update, delete on ghostduster.time_off to authenticated;

-- Clients see only "busy" blocks: bookings and time off, no names or details.
create or replace function ghostduster.busy_times(from_ts timestamptz, to_ts timestamptz)
returns table (start_at timestamptz, end_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select b.start_at, b.end_at from ghostduster.bookings b
  where b.status <> 'canceled' and b.end_at > from_ts and b.start_at < to_ts
    and to_ts - from_ts <= interval '120 days'
  union all
  select o.start_at, o.end_at from ghostduster.time_off o
  where o.cleaner_id is null and o.end_at > from_ts and o.start_at < to_ts
    and to_ts - from_ts <= interval '120 days';
$$;

-- ---------- walkthrough videos (private bucket, 50 MB each) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('walkthroughs', 'walkthroughs', false, 52428800, array['video/webm','video/mp4','video/quicktime','video/x-m4v','video/3gpp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "gd walkthrough upload own" on storage.objects;
create policy "gd walkthrough upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'walkthroughs' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "gd walkthrough read" on storage.objects;
create policy "gd walkthrough read" on storage.objects for select to authenticated
  using (bucket_id = 'walkthroughs' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select ghostduster.is_owner())
    or exists (select 1 from ghostduster.bookings b where b.video_path = name and b.cleaner_id = (select auth.uid()))));
drop policy if exists "gd walkthrough delete" on storage.objects;
create policy "gd walkthrough delete" on storage.objects for delete to authenticated
  using (bucket_id = 'walkthroughs' and (select ghostduster.is_owner()));

-- ---------- team (who has dashboard or cleaner access) ----------
create or replace function ghostduster.team_list() returns table (email text, name text, role text, joined boolean)
language sql stable security definer set search_path = '' as $$
  select o.email, o.name, o.role, exists (select 1 from auth.users u join ghostduster.staff s on s.user_id = u.id where lower(u.email) = o.email)
  from ghostduster.owner_emails o
  where ghostduster.is_owner()
  order by case o.role when 'admin' then 0 when 'manager' then 1 else 2 end, o.email;
$$;

-- Admins manage everyone; managers can add and remove cleaners only.
create or replace function ghostduster.team_set(p_email text, p_role text, p_name text default '') returns void
language plpgsql security definer set search_path = '' as $$
declare em text := lower(trim(p_email)); cur text;
begin
  if not ghostduster.is_owner() then raise exception 'not allowed'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'bad email'; end if;
  if p_role not in ('admin', 'manager', 'cleaner') then raise exception 'bad role'; end if;
  select role into cur from ghostduster.owner_emails where email = em;
  if not ghostduster.is_admin() and (p_role <> 'cleaner' or coalesce(cur, 'cleaner') <> 'cleaner') then raise exception 'admin only'; end if;
  if cur = 'admin' and p_role <> 'admin' and (select count(*) from ghostduster.owner_emails where role = 'admin') <= 1 then raise exception 'last admin'; end if;
  insert into ghostduster.owner_emails (email, role, name) values (em, p_role, coalesce(trim(p_name), ''))
  on conflict (email) do update set role = excluded.role, name = case when excluded.name <> '' then excluded.name else ghostduster.owner_emails.name end;
  -- already signed up: apply now
  insert into ghostduster.staff (user_id, role)
  select u.id, p_role from auth.users u where lower(u.email) = em and u.email_confirmed_at is not null
  on conflict (user_id) do update set role = excluded.role;
end $$;

create or replace function ghostduster.team_remove(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare em text := lower(trim(p_email)); cur text;
begin
  if not ghostduster.is_owner() then raise exception 'not allowed'; end if;
  select role into cur from ghostduster.owner_emails where email = em;
  if cur is null then return; end if;
  if not ghostduster.is_admin() and cur <> 'cleaner' then raise exception 'admin only'; end if;
  if cur = 'admin' and (select count(*) from ghostduster.owner_emails where role = 'admin') <= 1 then raise exception 'last admin'; end if;
  delete from ghostduster.owner_emails where email = em;
  delete from ghostduster.staff s using auth.users u where s.user_id = u.id and lower(u.email) = em;
end $$;

-- Cleaner names for the schedule (who is assigned to what).
create or replace function ghostduster.team_members() returns table (user_id uuid, email text, name text, role text)
language sql stable security definer set search_path = '' as $$
  select s.user_id, lower(u.email), coalesce(o.name, ''), s.role
  from ghostduster.staff s join auth.users u on u.id = s.user_id
  left join ghostduster.owner_emails o on o.email = lower(u.email)
  where ghostduster.is_owner() or s.user_id = auth.uid();
$$;

-- ---------- booking: time off blocks slots; preview for staff; walkthrough video ----------
create or replace function ghostduster.slot_ok(p_start timestamptz, p_minutes int, p_except uuid default null) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare st ghostduster.settings; s jsonb; loc timestamp; h jsonb; buf interval; e timestamptz;
begin
  select * into st from ghostduster.settings where id = 1;
  s := st.rules->'schedule';
  loc := p_start at time zone st.timezone;
  e := p_start + make_interval(mins => p_minutes);
  if p_start < now() + make_interval(hours => (s->>'minNoticeHours')::int) then return false; end if;
  if p_start > now() + make_interval(days => (s->>'bookAheadDays')::int + 1) then return false; end if;
  if loc::date = any(st.blocked) then return false; end if;
  if extract(minute from loc)::int % (s->>'slotEveryMinutes')::int <> 0 or extract(second from loc) <> 0 then return false; end if;
  h := st.hours->(extract(dow from loc)::int::text);
  if h is null or jsonb_typeof(h) <> 'array' then return false; end if;
  if loc::time < (h->>0)::time or (e at time zone st.timezone)::time > (h->>1)::time
     or (e at time zone st.timezone)::date <> loc::date then return false; end if;
  buf := make_interval(mins => (s->>'travelBufferMinutes')::int);
  return not exists (select 1 from ghostduster.bookings b
    where b.status <> 'canceled' and b.id is distinct from p_except
      and p_start < b.end_at + buf and e > b.start_at - buf)
    and not exists (select 1 from ghostduster.time_off o
      where o.cleaner_id is null and p_start < o.end_at and e > o.start_at);
end $$;

create or replace function ghostduster.book_clean(
  p_start timestamptz, p_service text, p_sqft int, p_addons text[], p_plan text,
  p_freq text default null, p_details jsonb default '{}', p_bundle uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  cid uuid := ghostduster.ensure_customer();
  r jsonb := ghostduster.rules(); st ghostduster.settings;
  svc text := case when p_plan = 'once' then p_service else 'general' end;
  base numeric; mins int; addon numeric; bid uuid; mid uuid; price numeric; pending boolean;
  bk uuid; f jsonb; t timestamptz; ref text; vid text := nullif(trim(p_details->>'video'), '');
begin
  select * into st from ghostduster.settings where id = 1;
  -- Admin and manager can try the booking flow while it's closed to clients (preview).
  if not st.booking_open and not ghostduster.is_owner() then raise exception 'booking closed'; end if;
  -- New homes need a walkthrough video, uploaded by this user to the private walkthroughs bucket.
  if p_bundle is null and coalesce((r->'intake'->>'requireVideo')::boolean, true) then
    if vid is null then raise exception 'video required'; end if;
  end if;
  if vid is not null and (split_part(vid, '/', 1) <> auth.uid()::text
     or not exists (select 1 from storage.objects o where o.bucket_id = 'walkthroughs' and o.name = vid)) then
    raise exception 'video not found';
  end if;
  perform set_config('ghostduster.trusted', 'on', true);  -- allow setting referred_by (guard trigger)
  if p_plan not in ('once','clean3','club') then raise exception 'unknown plan'; end if;
  if exists (select 1 from unnest(coalesce(p_addons,'{}')) a where not (r->'addons' ? a)) then raise exception 'unknown add-on'; end if;
  -- contact details (customer-editable fields only)
  ref := upper(nullif(trim(p_details->>'referral'), ''));
  update ghostduster.customers set
    name = coalesce(nullif(trim(p_details->>'name'), ''), name),
    phone = coalesce(nullif(trim(p_details->>'phone'), ''), phone),
    address = coalesce(nullif(trim(p_details->>'address'), ''), address),
    notes = coalesce(p_details->>'notes', notes),
    sqft = case when p_bundle is null then p_sqft else sqft end,
    referred_by = coalesce(referred_by, case when ref is not null and ref <> referral_code
      and exists (select 1 from ghostduster.customers x where x.referral_code = ref) then ref end)
  where id = cid;

  if p_bundle is not null then
    select b.id into bid from ghostduster.bundles b where b.id = p_bundle and b.customer_id = cid and b.expires_at > now()
      and b.used < b.cleans for update;
    if bid is null then raise exception 'bundle not available'; end if;
    select sqft into p_sqft from ghostduster.customers where id = cid;
    mins := ghostduster.duration_min(p_sqft, 'general');
    if not ghostduster.slot_ok(p_start, mins) then raise exception 'time not available'; end if;
    update ghostduster.bundles set used = used + 1 where id = bid;
    insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, plan, bundle_id, price, prepaid, paid, address, notes)
      select cid, p_start, p_start + make_interval(mins => mins), 'general', p_sqft, 'clean3', bid, 0, true, true, c.address, c.notes
      from ghostduster.customers c where c.id = cid returning id into bk;
    return bk;
  end if;

  base := ghostduster.price_clean(p_sqft, svc);
  if base is null then raise exception 'custom quote needed'; end if;
  mins := ghostduster.duration_min(p_sqft, svc);
  if not ghostduster.slot_ok(p_start, mins) then raise exception 'time not available'; end if;
  addon := ghostduster.addons_total(p_addons);
  pending := st.require_payment and p_plan <> 'club';

  if p_plan = 'clean3' then
    if exists (select 1 from ghostduster.memberships m where m.customer_id = cid and m.status = 'active') then raise exception 'not with Ghost Club'; end if;
    if exists (select 1 from ghostduster.bundles b where b.customer_id = cid and b.purchased_at > now() - interval '90 days') then raise exception 'one bundle per quarter'; end if;
    price := round(base * 2 + base * (1 - (r->'clean3'->>'thirdCleanDiscount')::numeric), 2);
    insert into ghostduster.bundles (customer_id, cleans, used, price, expires_at)
      values (cid, (r->'clean3'->>'cleans')::int, 1, price + addon, now() + make_interval(days => (r->'clean3'->>'withinDays')::int)) returning id into bid;
    insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, addons, plan, bundle_id, price, prepaid, paid, status, address, notes, video_path)
      select cid, p_start, p_start + make_interval(mins => mins), 'general', p_sqft, coalesce(p_addons,'{}'), 'clean3', bid, 0, true, false,
             case when pending then 'pending' else 'scheduled' end, c.address, c.notes, vid
      from ghostduster.customers c where c.id = cid returning id into bk;
  elsif p_plan = 'club' then
    f := r->'club'->p_freq;
    if f is null then raise exception 'unknown frequency'; end if;
    if exists (select 1 from ghostduster.memberships m where m.customer_id = cid and m.status = 'active') then raise exception 'already a member'; end if;
    price := round(base * (1 - (f->>'discount')::numeric), 2);
    insert into ghostduster.memberships (customer_id, freq, sqft, locked_price) values (cid, p_freq, p_sqft, price) returning id into mid;
    insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, addons, plan, membership_id, price, address, notes, video_path)
      select cid, p_start, p_start + make_interval(mins => mins), 'general', p_sqft, coalesce(p_addons,'{}'), 'club', mid, price + addon, c.address, c.notes, vid
      from ghostduster.customers c where c.id = cid returning id into bk;
    -- pre-book the next visits at the same time when free
    t := p_start + make_interval(days => (f->>'days')::int);
    while t < p_start + make_interval(days => 7 * (r->'club'->>'preBookWeeks')::int) loop
      if ghostduster.slot_ok(t, mins) then
        insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, plan, membership_id, price, address, notes)
          select cid, t, t + make_interval(mins => mins), 'general', p_sqft, 'club', mid, price, c.address, c.notes from ghostduster.customers c where c.id = cid;
      end if;
      t := t + make_interval(days => (f->>'days')::int);
    end loop;
  else
    price := base + addon;
    insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, addons, plan, price, status, address, notes, video_path)
      select cid, p_start, p_start + make_interval(mins => mins), svc, p_sqft, coalesce(p_addons,'{}'), 'once', price,
             case when pending then 'pending' else 'scheduled' end, c.address, c.notes, vid
      from ghostduster.customers c where c.id = cid returning id into bk;
  end if;
  return bk;
end $$;


revoke all on function ghostduster.is_admin(), ghostduster.my_role(), ghostduster.my_job_customers(), ghostduster.team_list(),
  ghostduster.team_set(text, text, text), ghostduster.team_remove(text), ghostduster.team_members() from public, anon;
grant execute on function ghostduster.is_admin(), ghostduster.my_role(), ghostduster.my_job_customers(), ghostduster.team_list(),
  ghostduster.team_set(text, text, text), ghostduster.team_remove(text), ghostduster.team_members() to authenticated;
grant execute on function ghostduster.busy_times(timestamptz, timestamptz) to anon, authenticated;
revoke all on function ghostduster.slot_ok(timestamptz, int, uuid) from public, anon, authenticated;
revoke all on function ghostduster.book_clean(timestamptz, text, int, text[], text, text, jsonb, uuid) from public, anon;
grant execute on function ghostduster.book_clean(timestamptz, text, int, text[], text, text, jsonb, uuid) to authenticated;
