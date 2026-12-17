-- Garmin (Personal API) als Quelle, Garmin-Tageswerte (VO2max, Wettkampfprognose), Intervals.icu-Verbindung.
alter type activity_source add value if not exists 'garmin';

alter table connections drop constraint if exists connections_provider_check;
alter table connections add constraint connections_provider_check check (provider in ('strava', 'whoop', 'google', 'garmin', 'intervals'));

-- Bei Garmin bedeutet expires_at: Ablauf des Personal-API-Schlüssels (nicht des 24-h-Tokens).
create table if not exists garmin_daily (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  vo2max numeric,
  vo2max_rad numeric,
  race_5k_s integer,
  race_10k_s integer,
  race_hm_s integer,
  race_m_s integer,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table garmin_daily enable row level security;
drop policy if exists own_rows on garmin_daily;
create policy own_rows on garmin_daily for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on garmin_daily to authenticated;
