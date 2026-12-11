# Fitness

Persönliche Fitness-App (PWA) für ein Trainingstagebuch mit Strava, WHOOP, Kraft-Logger, Claude-Coach und Google-Sheet-Backup.
Plan und Etappen: [docs/PLAN.md](docs/PLAN.md).

- **Frontend:** Vanilla-JS als ES-Module, kein Build-Schritt, GitHub Pages. Bibliotheken per CDN mit fester Version.
- **Backend:** Supabase (Postgres + Auth + Edge Functions). Geheimnisse liegen nur als Supabase-Secrets vor, nie im Repo.
- **Demo:** Ohne Supabase-Konfiguration startet die App mit synthetischen Demo-Daten.

## Lokal starten

```bash
npm run serve        # http://localhost:8080
npm test             # Tests für Sportart-Zuordnung, Merge-Logik, Statistik
```

## Einrichtung

### 1. Supabase
1. Auf [supabase.com](https://supabase.com) ein Projekt **fitness** anlegen (Region Frankfurt, Gratis-Plan).
2. **SQL Editor** → Inhalt von `supabase/migrations/20261211000000_init.sql` einfügen und ausführen.
3. **Authentication → Users → Add user**: eigenes Konto mit E-Mail + Passwort anlegen („Auto Confirm User" an).
4. **Authentication → Sign In / Providers**: „Allow new users to sign up" **aus**. Damit kann sich niemand sonst registrieren.
5. **Project Settings → API Keys**: Project URL und **Publishable key** in `js/config.js` eintragen. Beide sind öffentlich gedacht; geschützt wird alles durch Login + Row Level Security. Den **Secret key** nie ins Repo.

### 2. GitHub Pages
Repo → **Settings → Pages** → Source „Deploy from a branch", Branch `main`, Ordner `/ (root)`.
Die App läuft dann unter `https://joernsvw.github.io/fitness/`.

### 3. Strava, WHOOP, Claude, Google (spätere Etappen)
Die Schritte stehen hier, sobald die jeweilige Etappe gebaut ist. Secrets werden immer so gesetzt:
```bash
npx supabase secrets set NAME=wert --project-ref <projekt-ref>
```
oder im Dashboard unter **Edge Functions → Secrets**.

## Aufbau

```
index.html, sw.js, manifest.webmanifest   PWA-Hülle
css/app.css                               Design (Farben wie Rolle)
js/app.js                                 Login + Tab-Routing
js/db.js                                  Datenzugriff (Supabase oder Demo)
js/lib/                                   reine Logik, auch für Edge Functions: Sportarten, Merge, Statistik, Datum
js/views/                                 Heute, Verlauf, Plan, Coach, Mehr, Login
js/ui/                                    Heatmap, Formulare, DOM-Helfer
supabase/migrations/                      Datenbankschema mit RLS
tests/                                    node:test
```
