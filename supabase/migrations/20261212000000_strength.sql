-- Etappe 4: Kraftsätze hängen an der Rohaktivität (source = manual, subtype = 'logger'),
-- nicht an der Session. Sessions werden beim Abgleich neu gebaut, Aktivitäten bleiben.
alter table strength_sets add column if not exists activity_id uuid references activities on delete cascade;
alter table strength_sets alter column session_id drop not null;
alter table strength_sets drop constraint if exists strength_sets_session_id_fkey;
alter table strength_sets add constraint strength_sets_session_id_fkey foreign key (session_id) references sessions on delete set null;
create index if not exists strength_sets_activity on strength_sets (activity_id);

-- Vorlagen merken sich die Reihenfolge; Übungen können pro Vorlage Notizen haben
alter table template_exercises add column if not exists note text;

grant select, insert, update, delete on exercises, templates, template_exercises, strength_sets to authenticated;
