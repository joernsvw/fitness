-- Bestleistungen aus Strava (best_efforts der Laufdetails): 400 m, 1 km, 1 Meile, 5 km, 10 km, Halbmarathon …
-- Die Listen-Abfrage liefert sie nicht, deshalb werden Laufdetails einzeln nachgeladen (details_at = erledigt).
create table if not exists best_efforts (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  activity_external_id text not null,
  name text not null,
  distance_m numeric,
  elapsed_s integer not null,
  moving_s integer,
  start_at timestamptz not null,
  pr_rank smallint,
  primary key (user_id, activity_external_id, name)
);
create index if not exists best_efforts_user_name on best_efforts (user_id, name, elapsed_s);

alter table best_efforts enable row level security;
drop policy if exists own_rows on best_efforts;
create policy own_rows on best_efforts for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on best_efforts to authenticated;

alter table activities add column if not exists details_at timestamptz;
