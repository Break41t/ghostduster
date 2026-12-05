-- =====================================================================
-- Ghost Duster Phase 2: server-side booking rules. Run after 001. Safe to re-run.
-- Prices, times and plan rules are checked here, never trusted from the browser.
-- The rules JSON below mirrors config.js; in live mode the site reads it from here.
-- =====================================================================

alter table ghostduster.settings add column if not exists timezone text not null default 'America/Phoenix';  -- GUESS: Jen's time zone
alter table ghostduster.settings add column if not exists require_payment boolean not null default false;   -- true once Stripe is connected
alter table ghostduster.settings add column if not exists booking_open boolean not null default false;     -- Jen turns online booking on from her dashboard
alter table ghostduster.settings add column if not exists calendar_token uuid not null default gen_random_uuid(); -- secret for Jen's calendar feed
alter table ghostduster.settings add column if not exists rules jsonb not null default '{
  "pricing": {"generalPer1000":100,"deepPer1000":200,"minimum":120,"largeHomeOver":3000,"largeHomeFee":50,"customQuoteOver":4000,"moveMultiplier":1.25},
  "addons": {"oven":35,"fridge":35,"windows":40,"pets":25,"laundry":20},
  "clean3": {"cleans":3,"thirdCleanDiscount":0.5,"withinDays":60,"perQuarter":1},
  "club": {"weekly":{"days":7,"discount":0.15},"biweekly":{"days":14,"discount":0.10},"monthly":{"days":28,"discount":0.05},
           "minimumMonths":3,"skipNoticeHours":48,"skipsPerYear":2,"preBookWeeks":8},
  "rewards": {"pointsPerDollar":1,"pointsForCredit":100,"creditDollars":5,"referralCredit":50},
  "schedule": {"slotEveryMinutes":30,"travelBufferMinutes":30,"minNoticeHours":24,"bookAheadDays":60,
               "minutesPer1000":{"general":60,"deep":120,"move":150},"minimumMinutes":90,"cancelNoticeHours":48}
}'::jsonb;

-- 'pending' = waiting for payment (only used when require_payment is on)
alter table ghostduster.bookings drop constraint if exists bookings_status_check;
alter table ghostduster.bookings add constraint bookings_status_check check (status in ('pending','scheduled','completed','canceled'));

-- ---------- pure helpers ----------
create or replace function ghostduster.rules() returns jsonb
language sql stable security definer set search_path = '' as $$ select rules from ghostduster.settings where id = 1 $$;

-- Price of one clean before plan discounts. NULL = custom quote / invalid.
create or replace function ghostduster.price_clean(p_sqft int, p_service text) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb := ghostduster.rules()->'pricing'; per numeric; p numeric;
begin
  if p_sqft is null or p_sqft <= 0 or p_sqft > (r->>'customQuoteOver')::int then return null; end if;
  per := case p_service when 'general' then (r->>'generalPer1000')::numeric
                        when 'deep' then (r->>'deepPer1000')::numeric
                        when 'move' then (r->>'deepPer1000')::numeric else null end;
  if per is null then return null; end if;
  p := greatest((r->>'minimum')::numeric, p_sqft / 1000.0 * per);
  if p_sqft > (r->>'largeHomeOver')::int then p := p + (r->>'largeHomeFee')::numeric; end if;
  if p_service = 'move' then p := p * (r->>'moveMultiplier')::numeric; end if;
  return round(p, 2);
end $$;

create or replace function ghostduster.duration_min(p_sqft int, p_service text) returns int
language sql stable security definer set search_path = '' as $$
  select (ceil(greatest((s->>'minimumMinutes')::numeric,
           p_sqft / 1000.0 * coalesce((s->'minutesPer1000'->>p_service)::numeric, (s->'minutesPer1000'->>'general')::numeric)) / 30) * 30)::int
  from (select ghostduster.rules()->'schedule' as s) x;
$$;

create or replace function ghostduster.addons_total(p_addons text[]) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((ghostduster.rules()->'addons'->>a)::numeric), 0) from unnest(coalesce(p_addons, '{}')) a;
$$;

-- Is [p_start, p_start + minutes) bookable by a customer? (hours, days off, notice, overlap + travel buffer)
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
      and p_start < b.end_at + buf and e > b.start_at - buf);
end $$;

-- ---------- customer actions ----------
-- p_plan: once | clean3 | club.  p_bundle: use an existing Clean 3 bundle.
-- p_details: {"name","phone","address","notes","referral"}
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
  bk uuid; f jsonb; t timestamptz; ref text;
begin
  select * into st from ghostduster.settings where id = 1;
  if not st.booking_open then raise exception 'booking closed'; end if;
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
    insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, addons, plan, bundle_id, price, prepaid, paid, status, address, notes)
      select cid, p_start, p_start + make_interval(mins => mins), 'general', p_sqft, coalesce(p_addons,'{}'), 'clean3', bid, 0, true, false,
             case when pending then 'pending' else 'scheduled' end, c.address, c.notes
      from ghostduster.customers c where c.id = cid returning id into bk;
  elsif p_plan = 'club' then
    f := r->'club'->p_freq;
    if f is null then raise exception 'unknown frequency'; end if;
    if exists (select 1 from ghostduster.memberships m where m.customer_id = cid and m.status = 'active') then raise exception 'already a member'; end if;
    price := round(base * (1 - (f->>'discount')::numeric), 2);
    insert into ghostduster.memberships (customer_id, freq, sqft, locked_price) values (cid, p_freq, p_sqft, price) returning id into mid;
    insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, addons, plan, membership_id, price, address, notes)
      select cid, p_start, p_start + make_interval(mins => mins), 'general', p_sqft, coalesce(p_addons,'{}'), 'club', mid, price + addon, c.address, c.notes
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
    insert into ghostduster.bookings (customer_id, start_at, end_at, service, sqft, addons, plan, price, status, address, notes)
      select cid, p_start, p_start + make_interval(mins => mins), svc, p_sqft, coalesce(p_addons,'{}'), 'once', price,
             case when pending then 'pending' else 'scheduled' end, c.address, c.notes
      from ghostduster.customers c where c.id = cid returning id into bk;
  end if;
  return bk;
end $$;

create or replace function ghostduster.reschedule_booking(p_id uuid, p_start timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare b ghostduster.bookings; r jsonb := ghostduster.rules();
begin
  select * into b from ghostduster.bookings where id = p_id and customer_id = ghostduster.my_customer_id() for update;
  if b.id is null or b.status <> 'scheduled' then raise exception 'booking not found'; end if;
  if b.start_at < now() + make_interval(hours => (r->'schedule'->>'cancelNoticeHours')::int) then raise exception 'too close to change online'; end if;
  if not ghostduster.slot_ok(p_start, (extract(epoch from b.end_at - b.start_at) / 60)::int, b.id) then raise exception 'time not available'; end if;
  update ghostduster.bookings set start_at = p_start, end_at = p_start + (b.end_at - b.start_at) where id = b.id;
end $$;

-- Cancel a one-time or bundle clean, or skip a Ghost Club visit.
create or replace function ghostduster.cancel_booking(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare b ghostduster.bookings; m ghostduster.memberships; r jsonb := ghostduster.rules();
begin
  select * into b from ghostduster.bookings where id = p_id and customer_id = ghostduster.my_customer_id() for update;
  if b.id is null or b.status not in ('scheduled','pending') then raise exception 'booking not found'; end if;
  if b.start_at < now() + make_interval(hours => (r->'schedule'->>'cancelNoticeHours')::int) then raise exception 'too close to change online'; end if;
  if b.plan = 'club' and b.membership_id is not null then
    select * into m from ghostduster.memberships where id = b.membership_id for update;
    if m.skips_used >= (r->'club'->>'skipsPerYear')::int then raise exception 'no skips left'; end if;
    update ghostduster.memberships set skips_used = skips_used + 1 where id = m.id;
    update ghostduster.bookings set status = 'canceled', skipped = true where id = b.id;
    return 'skipped';
  end if;
  update ghostduster.bookings set status = 'canceled' where id = b.id;
  if b.bundle_id is not null then update ghostduster.bundles set used = greatest(0, used - 1) where id = b.bundle_id; end if;
  return case when b.paid and not b.prepaid then 'refund' else 'canceled' end;  -- Phase 3: refund via Stripe
end $$;

create or replace function ghostduster.cancel_membership(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare m ghostduster.memberships; r jsonb := ghostduster.rules();
begin
  select * into m from ghostduster.memberships where id = p_id and customer_id = ghostduster.my_customer_id() and status = 'active' for update;
  if m.id is null then raise exception 'membership not found'; end if;
  if now() < m.started_at + make_interval(months => (r->'club'->>'minimumMonths')::int) then raise exception 'minimum term not reached'; end if;
  update ghostduster.memberships set status = 'canceled', canceled_at = now() where id = m.id;
  update ghostduster.bookings set status = 'canceled' where membership_id = m.id and status = 'scheduled' and start_at > now();
end $$;

-- ---------- owner actions ----------
-- Mark a clean done: members' visits count as paid (Phase 3 charges the card), points and referral credit.
create or replace function ghostduster.complete_booking(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b ghostduster.bookings; c ghostduster.customers; r jsonb := ghostduster.rules()->'rewards'; pts int; friend uuid; first_done boolean;
begin
  if not ghostduster.is_owner() then raise exception 'owner only'; end if;
  select * into b from ghostduster.bookings where id = p_id for update;
  if b.id is null or b.status <> 'scheduled' then raise exception 'booking not found'; end if;
  update ghostduster.bookings set status = 'completed', paid = paid or plan = 'club' where id = b.id;
  select * into c from ghostduster.customers where id = b.customer_id for update;
  pts := floor(case when b.prepaid then 0 else b.price end * (r->>'pointsPerDollar')::numeric);
  first_done := (select count(*) from ghostduster.bookings x where x.customer_id = c.id and x.status = 'completed') = 1;
  update ghostduster.customers set points = points + pts where id = c.id;
  if first_done and c.referred_by is not null and not c.referral_paid then
    select id into friend from ghostduster.customers where referral_code = c.referred_by and id <> c.id;
    if friend is not null then
      update ghostduster.customers set credit = credit + (r->>'referralCredit')::numeric where id in (friend, c.id);
      update ghostduster.customers set referral_paid = true where id = c.id;
    end if;
  end if;
  return jsonb_build_object('points', pts, 'referral', friend is not null);
end $$;

-- ---------- grants ----------
revoke all on function ghostduster.rules(), ghostduster.price_clean(int, text), ghostduster.duration_min(int, text),
  ghostduster.addons_total(text[]), ghostduster.slot_ok(timestamptz, int, uuid),
  ghostduster.book_clean(timestamptz, text, int, text[], text, text, jsonb, uuid), ghostduster.reschedule_booking(uuid, timestamptz),
  ghostduster.cancel_booking(uuid), ghostduster.cancel_membership(uuid), ghostduster.complete_booking(uuid) from public, anon, authenticated;
grant execute on function ghostduster.book_clean(timestamptz, text, int, text[], text, text, jsonb, uuid),
  ghostduster.reschedule_booking(uuid, timestamptz), ghostduster.cancel_booking(uuid), ghostduster.cancel_membership(uuid),
  ghostduster.complete_booking(uuid) to authenticated;
-- The settings row (including rules) is readable by the site; the calendar token is not.
-- Note: because of column grants, the site must select named columns, not *.
revoke select on ghostduster.settings from anon, authenticated;
grant select (id, hours, blocked, timezone, require_payment, booking_open, rules) on ghostduster.settings to anon, authenticated;
grant update (hours, blocked, timezone, booking_open) on ghostduster.settings to authenticated;
