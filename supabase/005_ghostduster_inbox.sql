-- Ghost Duster: owner inbox for hello@ghostduster.com. Safe to re-run.
-- Mail comes in through the Resend webhook (edge function mail-inbound) and the
-- site's contact form (edge function contact). Replies go out through mail-send.
-- Only edge functions (service role) can add messages. The owner can read them,
-- mark them read and archive them. Customers and visitors can't see anything.

create table if not exists ghostduster.messages (
  id            uuid primary key default gen_random_uuid(),
  direction     text not null check (direction in ('in', 'out')),
  source        text not null default 'email' check (source in ('email', 'form')),
  contact_email text not null check (contact_email = lower(contact_email) and length(contact_email) <= 320),
  contact_name  text not null default '' check (length(contact_name) <= 200),
  subject       text not null default '' check (length(subject) <= 500),
  body_text     text not null default '' check (length(body_text) <= 200000),
  body_html     text,
  message_id    text,           -- RFC Message-ID, used for reply threading
  in_reply_to   text,
  resend_id     text unique,    -- Resend's id; makes webhook retries harmless
  customer_id   uuid references ghostduster.customers(id) on delete set null,
  read          boolean not null default false,
  archived      boolean not null default false,
  created_at    timestamptz not null default now()
);
create index if not exists messages_contact_idx on ghostduster.messages (contact_email, created_at desc);
create index if not exists messages_created_idx on ghostduster.messages (created_at desc);
create index if not exists messages_customer_idx on ghostduster.messages (customer_id);

alter table ghostduster.messages enable row level security;
revoke all on ghostduster.messages from anon, authenticated;
grant select on ghostduster.messages to authenticated;
grant update (read, archived) on ghostduster.messages to authenticated;

drop policy if exists messages_owner_read on ghostduster.messages;
create policy messages_owner_read on ghostduster.messages for select to authenticated
  using ((select ghostduster.is_owner()));
drop policy if exists messages_owner_update on ghostduster.messages;
create policy messages_owner_update on ghostduster.messages for update to authenticated
  using ((select ghostduster.is_owner())) with check ((select ghostduster.is_owner()));

grant usage on schema ghostduster to service_role;
grant all on ghostduster.messages to service_role;
grant select on ghostduster.owner_emails, ghostduster.staff, ghostduster.customers to service_role;
