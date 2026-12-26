-- Übungen gegen eine Verletzung (Dehnen, Reha) je Tag. null = nicht gefragt.
alter table injury_updates add column if not exists exercises boolean;

-- Übungen lassen sich auch ohne besser/gleich/schlechter eintragen.
alter table injury_updates alter column trend drop not null;
