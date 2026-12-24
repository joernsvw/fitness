# Plan: Fitness-App

Stand: 11.12.2026 · Ziel: produktiv ab 01.01.2027 · Nutzer: nur Jörn

## Was ich aus den bestehenden Apps übernehme

| Quelle | Übernommen | Zusammengefasst / vereinfacht | Weggelassen |
|---|---|---|---|
| **Rollentrainer** | Stack (Vanilla-JS, kein Build, PWA, Network-first-`sw.js`, GitHub Pages), Farbwelt (dunkles Grün, Barlow / Barlow Condensed), Bluetooth-Trainer + Pulsgurt, Wake Lock, TCX-Export/-Import | Code wird in ES-Module unter `/js` aufgeteilt | `localStorage` als Datenspeicher (ersetzt durch Supabase, nur noch Offline-Puffer) |
| **training** | Tätigkeiten Laufen, Fahrrad, Schwimmen, Fußball, Kombination, Anderer Sport, Nichts, Krank, Kater; pro Sportart km + Zeit; Kraft als Dauer | „Kombination" wird nicht mehr eingegeben, sondern ergibt sich automatisch, wenn ein Tag mehrere Sportarten hat (nur noch im Sheet-Backup sichtbar) | Google-Apps-Script-URL, manueller Sync-Knopf, Import-Modal (Strava/WHOOP kommen automatisch per Webhook) |
| **Sheet „Sport 2026"** | Monatsblöcke Datum / Tätigkeit / km / Zeit, Monatssummen je Sportart, Wochenkalender | Monatssummen und Wochenkalender werden zur Verlauf-Ansicht (Heatmap + Kennzahlen) | nichts; das Sheet läuft als Backup „Sport 2027" weiter |

**Tagesstatus** (`day_status`, mit optionaler Notiz): Ruhetag, Krank, Kater, Daydrinking, Ausgebucht (ganzen Tag verplant, keine Chance auf Cardio). Zählt als Ruhetag, wenn kein Sport lief; „Ausgebucht" kann auch neben einer Mini-Einheit stehen. Statt Journal mit Stimmung/Energie gibt es **Verletzungen** (`injuries`, `injury_updates`) mit täglichem Check-in per Pop-up. Manuelles Eintragen von Einheiten entfällt (alles kommt per Sync).

> Offen: `docs/sport-2026.csv` liegt noch nicht im Repo. Das Sheet ist nur über Jörns angemeldeten Browser lesbar. Für Etappe 8 (Historien-Import) brauche ich den CSV-Export der Tabs „Sport 2026", „Laufen 2025", „Fahrrad 2025". Das Repo ist öffentlich, deshalb kommt der Export **nicht** ins Repo, sondern wird einmalig direkt in Supabase importiert.

## Architektur

```
GitHub Pages (PWA, öffentlich, keine Geheimnisse)
   │  supabase-js (anon key + Login)
   ▼
Supabase „fitness"
   ├─ Postgres (RLS überall: nur Jörns user_id)
   ├─ Auth (E-Mail-Magic-Link, Registrierung danach gesperrt)
   ├─ Edge Functions (Deno/TS, Secrets nur hier)
   │    strava-auth, strava-webhook, whoop-auth, whoop-webhook,
   │    coach (Claude API), sheet-backup, upload-to-strava, nightly-sync
   └─ Cron (pg_cron): nightly-sync 03:30 → Abgleich 7 Tage + Sheet-Backup
```

- Strava-Basis-URL konfigurierbar (`STRAVA_API_BASE`, Standard `https://www.strava.com/api/v3`; neu wird `https://v3.api.strava.com`, sobald Strava den Termin nennt), Abmelden über `oauth/revoke`.
- WHOOP API v2: workouts, recovery, sleep, cycles; Webhooks `workout.updated`, `recovery.updated`, `sleep.updated`.
- Öffentliches Repo: keine echten Trainingsdaten im Repo. Seed-/Demo-Daten sind synthetisch.

## Datenmodell

Alle Tabellen haben `user_id uuid default auth.uid()` und RLS `user_id = auth.uid()`.

| Tabelle | Zweck | Wichtige Felder |
|---|---|---|
| `activities` | Rohzeile pro Quelle | `source` (strava/whoop/manual/rolle/sheet), `external_id` (unique je Quelle), `sport_type`, `name`, `category`, `start_at`, `end_at`, `duration_s`, `moving_s`, `distance_m`, `hr_avg`, `hr_max`, `strain`, `calories`, `zones jsonb`, `raw jsonb`, `session_id` |
| `sessions` | Zusammengeführte Einheit, die ich sehe | `category`, `day` (lokales Datum), `start_at`, `end_at`, `title`, `merge_locked` (nach manuellem Trennen/Zusammenführen nicht mehr automatisch ändern), `football_day_key` |
| `day_status` | Tagesstatus ohne Sport | `day` (PK mit user_id), `status` (nichts/krank/kater), `note` |
| `exercises` | Übungskatalog | `name`, `muscle_groups text[]`, `equipment`, `is_bodyweight` |
| `templates`, `template_exercises` | Workout-Vorlagen | Reihenfolge, Ziel-Sätze/-Wdh. |
| `strength_sets` | Kraftsätze | `session_id`, `exercise_id`, `set_no`, `reps`, `weight_kg`, `rpe`, `done_at`, `source` (manual/strava/whoop) |
| `injuries`, `injury_updates` | Verletzungen + Check-ins | `body_part`, `side`, `severity` (1–3), `start_day`, `end_day`; Check-in `trend` (besser/gleich/schlechter/abgeheilt), `exercises` (Übungen dagegen gemacht) |
| `journal_entries` | Freitext für den Coach (später) | `day`, `text`, `tags` |
| `plans`, `planned_sessions` | Trainingsplan | `day`, `category`, `kind` (fixed = Fußballtermin, flexible), `title`, `intensity`, `status` (geplant/erledigt/abgesagt/verschoben), `session_id`, `recurrence_id` |
| `recurring_events` | wiederkehrende Fußballtermine | `weekday`, `time`, `kind` (training/spiel), `valid_from`, `valid_to` |
| `recovery_daily` | WHOOP Recovery | `day`, `recovery_score`, `hrv_ms`, `rhr`, `sleep_performance`, `sleep_hours`, `day_strain` |
| `coach_messages` | Chatverlauf | `role`, `content jsonb`, `created_at` |
| `connections` | OAuth-Tokens Strava/WHOOP | **nur Service-Role**, kein Zugriff aus dem Browser; der Browser sieht nur die View `connection_status` |
| `sync_log` | Webhook-/Backup-Protokoll | `kind`, `status`, `detail`, `created_at` |
| `rolle_workouts` | Rolle-Aufzeichnungen (Samples als jsonb) | verknüpft mit `activities` (source = rolle) |
| `nutrition_entries` | vorbereitet, noch ohne UI | `day`, `kcal`, `protein_g`, `note` |

### Sportart-Zuordnung (`js/lib/sports.js`)

Kategorien: **Kraft, Laufen, Fußball, Rad, Schwimmen, Sonstiges**.

- Strava `sport_type`: Run/TrailRun/VirtualRun → Laufen; Ride/VirtualRide/GravelRide/MountainBikeRide/EBikeRide → Rad; Swim → Schwimmen; Soccer → Fußball; WeightTraining/Workout mit Kraft-Namen → Kraft; Rest → Sonstiges.
- Name enthält „by Footbar" → Fußball (auch bei abweichendem sport_type).
- „Indoor Fahrrad" / „Rollenstats" → Rad, Untertyp Rolle.
- WHOOP `sport_name`: running → Laufen, cycling/spin → Rad, swimming → Schwimmen, soccer → Fußball, weightlifting/strength trainer/functional fitness/powerlifting → Kraft.
- Tätigkeit aus dem Sheet: Laufen/Fahrrad/Schwimmen/Fußball/anderer Sport → Kategorie; Nix/Nichts/Krank/Kater → `day_status`.

### Merge-Regel (`js/lib/merge.js`, dieselbe Datei läuft in der Edge Function)

1. Gleiche Kategorie und Zeitüberlappung ≥ 50 % der **kürzeren** Einheit → eine Session.
2. Werte: Distanz/GPS/Pace von Strava (bzw. Rolle), Puls/Strain/Zonen/Kalorien von WHOOP; Dauer = Strava-Bewegungszeit, sonst WHOOP.
3. Fußballtag: Footbar-„Aufwärmen …" und Spiel/Training am selben Abend (Abstand ≤ 90 min) bekommen denselben `football_day_key`; im Verlauf als ein Fußballtag gezählt, im Detail einzeln sichtbar.
4. Rolle-Einheit und ihr Strava-Rücklauf (gleiche Startzeit ± 5 min, Kategorie Rad) → eine Session.
5. `merge_locked` = true, sobald ich manuell trenne oder zusammenführe.

## Screens (Bottom-Tab-Bar)

1. **Heute** – Ring „Tag erledigt?", geplante Einheit, letzte Recovery, Serie, „Ruhetage 2027", Kraft starten, Tag eintragen, aktive Verletzungen. Beim Öffnen Pop-ups: fehlende Tage nachtragen, Verletzungs-Check-in.
2. **Verlauf** – Jahres-Heatmap (Farbe je Sportart, geteilte Felder bei mehreren), Filter-Chips (Kraft, Cardio gesamt, Laufen, Fußball, Rad, Schwimmen), Kennzahlen (aktive Tage, **Ruhetage groß**, längste/aktuelle Serie, Tage je Sportart, Wochen-/Monatsumfang), Feed, Detail mit Quellen.
3. **Plan** – Woche mit festen Fußballterminen + flexiblen Einheiten, „Woche neu planen" (Claude), Plan vs. Ist.
4. **Coach** – Chat mit Claude (Streaming), Tool-Aufrufe, Vorschläge zum Bestätigen.
5. **Mehr** – Kraft-Fortschritt, Rolle, Journal-Archiv, Trends, Verbindungen, Backup-Status, Einstellungen, Ernährung (Platzhalter).

Kraft-Logger als Vollbild-Ansicht (aus „Heute" oder „Mehr"). Rolle als eigener Bereich unter „Mehr" mit Abkürzung auf „Heute".

## Etappen

| # | Inhalt | Ziel-Datum |
|---|---|---|
| 1 | Gerüst, PWA, Login, Supabase-Schema, Deployment, Sportart-/Merge-/Statistik-Logik mit Tests, Heatmap mit Demo-Daten | 13.12. |
| 2 | Strava + WHOOP: OAuth, Webhooks, Nightly-Sync, Merge in der Datenbank | 17.12. |
| 3 | Verlauf + Heatmap mit echten Daten, Detailansicht, manuelles Trennen/Zusammenführen | 19.12. |
| 4 | Kraft-Logger + Fortschritt (1RM, Volumen, Bestwerte), Verknüpfung mit WHOOP | 22.12. |
| 5 | Coach (Claude) mit Tools und Chatverlauf | 24.12. |
| 6 | Flexibler Plan + „Woche neu planen" | 28.12. |
| 7 | Rolle-Integration inkl. Strava-Upload | 30.12. |
| 8 | Sheet-Backup „Sport 2027" + Historien-Import | 31.12. |

## Was Jörn anlegen muss (ich führe Schritt für Schritt)

1. Supabase-Projekt „fitness" (Etappe 1)
2. GitHub Pages aktivieren (Etappe 1)
3. Strava-API-App (Etappe 2)
4. WHOOP-Developer-App (Etappe 2)
5. Anthropic-API-Key (Etappe 5)
6. Google Service Account (Etappe 8)

Geheimnisse gibt Jörn nie in den Chat, sondern setzt sie selbst als Supabase-Secrets (`supabase secrets set …` oder im Dashboard).
