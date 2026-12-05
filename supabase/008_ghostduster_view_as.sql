-- Ghost Duster: "View as" log. Safe to re-run.
--
-- Admins can see the site the way a manager, cleaner, customer or visitor sees it.
-- The view is read-only in the browser (every change is blocked) and uses data admins can
-- already read, so nothing new is exposed. This file only adds a log of who viewed as whom.

create table if not exists ghostduster.audit_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  actor   uuid not null references auth.users(id) on delete cascade,
  action  text not null check (action in ('view_as')),
  kind    text,
  target  uuid,
  label   text
);
create index if not exists audit_log_at_idx on ghostduster.audit_log (at desc);
alter table ghostduster.audit_log enable row level security;

-- Admins can read the log; nobody can edit or delete it from the browser.
drop policy if exists audit_log_admin_read on ghostduster.audit_log;
create policy audit_log_admin_read on ghostduster.audit_log for select to authenticated
  using ((select ghostduster.is_admin()));
revoke all on ghostduster.audit_log from anon, authenticated;
grant select on ghostduster.audit_log to authenticated;

create or replace function ghostduster.log_view_as(p_kind text, p_target uuid, p_label text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not ghostduster.is_admin() then raise exception 'admin only'; end if;
  if p_kind not in ('manager', 'cleaner', 'customer', 'visitor') then raise exception 'bad kind'; end if;
  insert into ghostduster.audit_log (actor, action, kind, target, label)
    values (auth.uid(), 'view_as', p_kind, p_target, left(coalesce(p_label, ''), 120));
end $$;

revoke all on function ghostduster.log_view_as(text, uuid, text) from public, anon;
grant execute on function ghostduster.log_view_as(text, uuid, text) to authenticated;
