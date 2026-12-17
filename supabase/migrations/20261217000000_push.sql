-- Push-Benachrichtigungen: Abos je Gerät. Der VAPID-Schlüssel wird beim ersten Aufruf der Funktion „push"
-- erzeugt und in app_keys gespeichert (nur Service-Rolle, keine Rechte für angemeldete Nutzer).
create table if not exists push_subscriptions (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  device text,
  created_at timestamptz not null default now(),
  last_sent_at timestamptz
);
create index if not exists push_subscriptions_user on push_subscriptions (user_id);
alter table push_subscriptions enable row level security;
drop policy if exists own_rows on push_subscriptions;
create policy own_rows on push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on push_subscriptions to authenticated;

create table if not exists app_keys (
  name text primary key,
  value jsonb not null,
  created_at timestamptz not null default now()
);
alter table app_keys enable row level security;
revoke all on app_keys from anon, authenticated;
