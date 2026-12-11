-- Tagesstatus + Notiz zusammengelegt, neue Status, Verletzungen.

alter type day_status_kind add value if not exists 'daydrinking';
alter type day_status_kind add value if not exists 'ausgebucht';

-- Ein Tageseintrag darf auch nur eine Notiz ohne Status sein.
alter table day_status alter column status drop not null;

create table injuries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  body_part text not null,
  side text check (side in ('links', 'rechts', 'beide')),
  severity smallint not null default 1 check (severity between 1 and 3),   -- 1 leicht, 2 mittel, 3 stark
  start_day date not null,
  end_day date,                                                            -- null = noch aktiv
  note text,
  created_at timestamptz not null default now()
);
create index injuries_user_active on injuries (user_id, end_day);

-- Tägliches Check-in: besser / gleich / schlechter
create table injury_updates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  injury_id uuid not null references injuries on delete cascade,
  day date not null,
  trend text not null check (trend in ('besser', 'gleich', 'schlechter', 'abgeheilt')),
  severity smallint check (severity between 1 and 3),
  note text,
  created_at timestamptz not null default now(),
  unique (injury_id, day)
);

alter table injuries enable row level security;
alter table injury_updates enable row level security;
create policy own_rows on injuries for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_rows on injury_updates for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on injuries, injury_updates to authenticated;
grant all on injuries, injury_updates to service_role;
