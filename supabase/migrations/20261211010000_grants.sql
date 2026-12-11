-- Neue Supabase-Projekte geben Tabellen nicht mehr automatisch für die Data API frei.
-- Darum explizite Rechte für eingeloggte Nutzer; RLS begrenzt weiterhin auf eigene Zeilen.
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  sessions, activities, day_status, exercises, templates, template_exercises, strength_sets,
  journal_entries, recovery_daily, nutrition_entries, recurring_events, plans, planned_sessions,
  coach_messages, rolle_workouts
  to authenticated;
grant select on sync_log, day_summary to authenticated;
grant execute on function connection_status() to authenticated;
-- connections bleibt gesperrt (nur Service-Role für Edge Functions)
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
