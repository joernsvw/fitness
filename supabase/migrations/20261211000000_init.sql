-- Fitness-App: Grundschema (Etappe 1)
-- Ein Nutzer, aber trotzdem RLS überall: jede Zeile gehört user_id = auth.uid().

create extension if not exists pgcrypto;

-- ---------- Typen ----------
create type sport_category as enum ('kraft', 'laufen', 'fussball', 'rad', 'schwimmen', 'sonstiges');
create type activity_source as enum ('strava', 'whoop', 'manual', 'rolle', 'sheet');
create type day_status_kind as enum ('nichts', 'krank', 'kater');
create type set_source as enum ('manual', 'strava', 'whoop');
create type plan_kind as enum ('fixed', 'flexible');
create type plan_status as enum ('geplant', 'erledigt', 'abgesagt', 'verschoben');

-- ---------- Hilfsfunktion ----------
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- Sessions & Aktivitäten ----------
create table sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  category sport_category not null,
  subtype text,                         -- z. B. 'rolle', 'spiel', 'training', 'aufwaermen'
  day date not null,                    -- lokales Datum (Europe/Berlin)
  start_at timestamptz not null,
  end_at timestamptz not null,
  title text,
  notes text,
  football_day_key text,                -- Aufwärmen + Spiel desselben Abends
  merge_locked boolean not null default false,
  -- zusammengeführte Kennzahlen (Cache, wird beim Merge berechnet)
  duration_s integer,
  distance_m numeric,
  hr_avg integer,
  hr_max integer,
  strain numeric,
  calories integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index sessions_user_day on sessions (user_id, day);
create trigger sessions_updated before update on sessions for each row execute function set_updated_at();

create table activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  source activity_source not null,
  external_id text,                     -- Strava-/WHOOP-ID; null bei manuell
  session_id uuid references sessions on delete set null,
  category sport_category not null,
  subtype text,
  sport_type text,                      -- Original-Sportart der Quelle
  name text,
  start_at timestamptz not null,
  end_at timestamptz not null,
  duration_s integer,                   -- Gesamtzeit
  moving_s integer,                     -- Bewegungszeit
  distance_m numeric,
  hr_avg integer,
  hr_max integer,
  strain numeric,
  calories integer,
  zones jsonb,
  raw jsonb,
  deleted_at timestamptz,               -- bei Löschung in der Quelle
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, source, external_id)
);
create index activities_user_start on activities (user_id, start_at);
create index activities_session on activities (session_id);
create trigger activities_updated before update on activities for each row execute function set_updated_at();

create table day_status (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  status day_status_kind not null,
  note text,
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- ---------- Kraft ----------
create table exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  muscle_groups text[] not null default '{}',
  equipment text,
  is_bodyweight boolean not null default false,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, name)
);

create table templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

create table template_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  template_id uuid not null references templates on delete cascade,
  exercise_id uuid not null references exercises on delete cascade,
  position integer not null,
  target_sets integer default 3,
  target_reps integer,
  rest_s integer default 90
);

create table strength_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  session_id uuid not null references sessions on delete cascade,
  exercise_id uuid not null references exercises on delete restrict,
  set_no integer not null,
  reps integer,
  weight_kg numeric,
  rpe numeric,
  is_warmup boolean not null default false,
  done_at timestamptz not null default now(),
  source set_source not null default 'manual'
);
create index strength_sets_exercise on strength_sets (user_id, exercise_id, done_at);

-- ---------- Journal, Recovery, Ernährung ----------
create table journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  text text,
  mood smallint check (mood between 1 and 5),
  energy smallint check (energy between 1 and 5),
  sleep_feel smallint check (sleep_feel between 1 and 5),
  tags text[] not null default '{}',
  nutrition_note text,
  created_at timestamptz not null default now()
);
create index journal_user_day on journal_entries (user_id, day);

create table recovery_daily (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  recovery_score integer,
  hrv_ms numeric,
  rhr integer,
  sleep_performance integer,
  sleep_hours numeric,
  day_strain numeric,
  raw jsonb,
  primary key (user_id, day)
);

create table nutrition_entries (            -- vorbereitet, noch ohne UI
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  day date not null,
  kcal integer,
  protein_g numeric,
  note text,
  created_at timestamptz not null default now()
);

-- ---------- Plan ----------
create table recurring_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  category sport_category not null default 'fussball',
  kind text not null,                   -- 'training' | 'spiel'
  title text,
  weekday smallint not null check (weekday between 1 and 7),  -- 1 = Montag
  start_time time not null,
  duration_min integer not null default 90,
  valid_from date not null default current_date,
  valid_to date
);

create table plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  week_start date not null,             -- Montag
  goals text,
  created_by text not null default 'manual',  -- 'manual' | 'coach'
  created_at timestamptz not null default now(),
  unique (user_id, week_start)
);

create table planned_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  plan_id uuid references plans on delete cascade,
  recurring_event_id uuid references recurring_events on delete set null,
  day date not null,
  start_time time,
  category sport_category not null,
  kind plan_kind not null default 'flexible',
  title text not null,
  intensity text,                       -- 'locker' | 'mittel' | 'hart'
  details text,
  status plan_status not null default 'geplant',
  session_id uuid references sessions on delete set null,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index planned_user_day on planned_sessions (user_id, day);

-- ---------- Coach ----------
create table coach_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  conversation_id uuid not null default gen_random_uuid(),
  role text not null check (role in ('user', 'assistant')),
  content jsonb not null,
  created_at timestamptz not null default now()
);
create index coach_conv on coach_messages (user_id, conversation_id, created_at);

-- ---------- Rolle ----------
create table rolle_workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  activity_id uuid references activities on delete set null,
  start_at timestamptz not null,
  active_ms integer not null,
  distance_m numeric not null,
  avg_power numeric, max_power numeric, avg_cadence numeric, avg_hr numeric, max_hr numeric,
  samples jsonb not null,               -- [zeit ms, watt, m/s, U/min, meter, puls]
  strava_upload_id text,
  strava_activity_id text,
  created_at timestamptz not null default now(),
  unique (user_id, start_at)
);

-- ---------- Verbindungen (nur Service-Role) ----------
create table connections (
  user_id uuid not null references auth.users on delete cascade,
  provider text not null check (provider in ('strava', 'whoop', 'google')),
  athlete_id text,
  access_token text,
  refresh_token text,
  expires_at timestamptz,
  scope text,
  connected_at timestamptz not null default now(),
  last_sync_at timestamptz,
  primary key (user_id, provider)
);

create table sync_log (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users on delete cascade,
  kind text not null,                   -- 'strava-webhook', 'whoop-webhook', 'nightly', 'sheet-backup', …
  status text not null,                 -- 'ok' | 'error'
  detail jsonb,
  created_at timestamptz not null default now()
);

-- Der Browser sieht nur, OB verbunden ist, nie die Tokens.
create or replace function connection_status()
returns table (provider text, athlete_id text, connected_at timestamptz, last_sync_at timestamptz, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select provider, athlete_id, connected_at, last_sync_at, expires_at
  from public.connections where user_id = auth.uid();
$$;

-- ---------- RLS ----------
do $$
declare t text;
begin
  foreach t in array array['sessions','activities','day_status','exercises','templates','template_exercises',
    'strength_sets','journal_entries','recovery_daily','nutrition_entries','recurring_events','plans',
    'planned_sessions','coach_messages','rolle_workouts']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy own_rows on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

alter table connections enable row level security;   -- keine Policy: nur Service-Role
alter table sync_log enable row level security;
create policy read_own_log on sync_log for select to authenticated using (user_id = auth.uid());

revoke all on connections from anon, authenticated;
revoke all on function connection_status() from public, anon;
grant execute on function connection_status() to authenticated;

-- ---------- Tageszusammenfassung für die Heatmap ----------
create view day_summary with (security_invoker = true) as
  select s.user_id, s.day,
         array_agg(distinct s.category order by s.category) as categories,
         coalesce(sum(s.duration_s), 0)::integer as duration_s,
         coalesce(sum(s.distance_m), 0)::numeric as distance_m,
         count(*)::integer as sessions
  from sessions s
  group by s.user_id, s.day;
grant select on day_summary to authenticated;
