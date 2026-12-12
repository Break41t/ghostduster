-- Ghost Duster moved into the shared Vibe Velo Supabase project (ref pvtwnxpazcbdsbwutdzz), Dec 2026.
-- Run order on a fresh project: 001, 002, 004, 005, 006, 007, 008, then this file. (003 is Danimal Planet only.)
-- Everything stays in schema "ghostduster" with its own RLS. Nothing in public, auth settings or other
-- apps' tables is changed. Safe to re-run.

-- The owner-by-email trigger runs on every Vibe Velo sign-up, so it must never block one.
create or replace function ghostduster.claim_owner_by_email()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email_confirmed_at is not null then
    insert into ghostduster.staff (user_id, role)
    select new.id, o.role from ghostduster.owner_emails o where o.email = lower(new.email)
    on conflict (user_id) do nothing;
  end if;
  return new;
exception when others then
  raise warning 'ghostduster.claim_owner_by_email: %', sqlerrm;
  return new;
end $$;
revoke all on function ghostduster.claim_owner_by_email() from public, anon, authenticated;

-- This project doesn't auto-grant API access, so give the server role (Edge Functions) the schema explicitly.
grant usage on schema ghostduster to service_role;
grant all on all tables in schema ghostduster to service_role;
grant all on all sequences in schema ghostduster to service_role;
grant execute on all functions in schema ghostduster to service_role;

-- Dashboard steps (not SQL):
--  * Settings > Data API > Exposed schemas: add "ghostduster".
--  * Authentication > URL Configuration > Redirect URLs: add https://ghostduster.com/** and https://www.ghostduster.com/**.
--  * Authentication > Providers > Google > Client IDs: add Ghost Duster's web client id (for Google's own button).
--  * Edge Functions: deploy supabase/functions/mail as "ghostduster-mail" with Verify JWT off;
--    secret GD_RESEND_WEBHOOK_SECRET; Resend webhook -> /functions/v1/ghostduster-mail/inbound.
