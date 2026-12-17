-- Tabellen nach dem Grundschema (best_efforts, push_subscriptions, app_keys, garmin_daily) hatten keine
-- Rechte für die Service-Rolle der Edge Functions ("permission denied for table app_keys").
-- Alle Tabellen freigeben und künftige automatisch.
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
