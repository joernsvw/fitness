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

### 3. Strava und WHOOP (Etappe 2)
1. **Strava-API-App** auf [strava.com/settings/api](https://www.strava.com/settings/api): Kategorie „Training", Website `https://joernsvw.github.io/fitness/`, **Authorization Callback Domain** `gipkeigytjuoodhjcuyr.supabase.co`.
2. **WHOOP-App** im [WHOOP Developer Dashboard](https://developer-dashboard.whoop.com): Redirect-URL `https://gipkeigytjuoodhjcuyr.supabase.co/functions/v1/whoop-auth`, Scopes `read:workout read:recovery read:sleep read:cycles read:profile offline`, Webhook-URL `https://gipkeigytjuoodhjcuyr.supabase.co/functions/v1/whoop-webhook` (Model Version v2).
3. **Supabase-Access-Token** unter [Account → Access Tokens](https://supabase.com/dashboard/account/tokens) erzeugen.
4. **GitHub-Secrets** (Repo → Settings → Secrets and variables → Actions): `SUPABASE_ACCESS_TOKEN`, `APP_SECRET` (beliebige lange Zufallszeichenkette), `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `WHOOP_CLIENT_ID`, `WHOOP_CLIENT_SECRET`.
5. Workflow **Edge Functions deployen** läuft bei jedem Push auf `main` (oder manuell). Er überträgt die Secrets nach Supabase und deployt die Funktionen.
6. In der App unter **Mehr → Verbindungen** Strava und WHOOP verbinden. Beim Verbinden kommen die letzten 30 Tage, „Verlauf importieren" holt alles ab 1.1.2025. Das Strava-Webhook-Abo wird automatisch angelegt und ersetzt ein altes derselben API-App.

Der Workflow **Nächtlicher Abgleich** holt jede Nacht die letzten 7 Tage nach und hält das Gratis-Projekt aktiv.

**Strava-Basis-URL:** Die Funktionen nutzen `https://www.strava.com/api/v3`. Die neue Adresse wird `https://v3.api.strava.com`; Strava nennt den Termin noch (Anfang 2027), erst dann wird umgestellt. Mit dem Secret `STRAVA_API_BASE` lässt sich die URL fest einstellen.

### 4. Claude-Coach
GitHub-Secret `ANTHROPIC_API_KEY`, danach Deploy-Workflow laufen lassen.

### 5. Google-Sheet-Backup (Tab „Sport <Jahr>", ab 2027)
1. [Google Cloud Console](https://console.cloud.google.com/): Projekt anlegen (z. B. „fitness-backup"), **Google Sheets API** aktivieren.
2. **IAM & Verwaltung → Dienstkonten → Dienstkonto erstellen** (z. B. `sheet-backup`), keine Rollen. Danach **Schlüssel → Schlüssel hinzufügen → JSON**.
3. Das Sport-Sheet mit der E-Mail des Dienstkontos (`…@….iam.gserviceaccount.com`) als **Bearbeiter** teilen. Das Konto sieht nur dieses Sheet.
4. GitHub-Secrets: `GOOGLE_SERVICE_ACCOUNT` = kompletter Inhalt der JSON-Datei, `GOOGLE_SHEET_ID` = ID aus der Sheet-URL. Deploy-Workflow laufen lassen, JSON-Datei danach löschen.
5. In der App **Mehr → Google-Sheet-Backup → Jetzt**: legt „Sport 2027" als Kopie von „Sport 2026" an (Formeln, Dropdowns, Farben bleiben), stellt die Daten auf 2027 um und füllt alle Tage bis heute. Danach läuft das Backup jede Nacht. Tabs vor 2027 werden nie beschrieben.

Distanz und Zeit stehen als Formel wie von Hand getippt (`=Laufen+Rad+Schwimmen+Fußball`), weil die Monatssummen die Formeln auswerten. Mehrere Sportarten an einem Tag ergeben „Kombination"; Kraft ist dabei der 5. Teil der Zeit-Formel (`=TIME(Lauf)+TIME(Rad)+TIME(Schwimm)+TIME(Fußball)+TIME(Kraft)`), die Distanz bleibt 4-teilig. Nur Kraft → „Kraft", Sonstiges → „anderer Sport". Ruhetag/Ausgebucht → „Nix", Krank → „Krank", Kater/Daydrinking → „Kater".

### 6. Push-Benachrichtigungen

Migration `20261217000000_push.sql` einspielen, dann in der App unter **Mehr → Verbindungen → Benachrichtigungen** einschalten (auf dem iPhone erst über Teilen → „Zum Home-Bildschirm" installieren). Kein Secret nötig: Die Funktion `push` erzeugt den VAPID-Schlüssel beim ersten Aufruf selbst und speichert ihn in `app_keys` (nur Service-Rolle). Die Action „Abend-Erinnerung" ruft die Funktion um 19 und 20 Uhr UTC auf; gesendet wird nur um 21 Uhr Berliner Zeit und nur, wenn heute weder Training noch Tagesstatus eingetragen ist.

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
supabase/functions/                       Edge Functions: strava-auth, strava-webhook, whoop-auth, whoop-webhook, sync, coach, strava-upload, sheet-backup
tests/                                    node:test
```
