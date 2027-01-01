// Coach: Chat mit Claude. Kennt die letzten Wochen und kann per Werkzeug gezielt nachschauen (nur lesen).
// Body: { message: string, conversation_id?: string, cid?: string } → { reply, conversation_id }
//       dasselbe mit stream: true → Server-Sent Events: start, tool, text …, done (oder error)
//       { action: 'list' } → { conversations } (neueste zuerst)
//       { action: 'history', conversation_id? } → { messages, conversation_id }
//       { action: 'new' } → neues Gespräch
import Anthropic from 'npm:@anthropic-ai/sdk@1.20.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { admin, cors, env, handle, json, requireUser, HttpError } from '../_shared/env.ts';
import { localDay, addDays, weekStart, weekday } from '../_shared/lib/dates.js';
import { buildWeek, weekForPrompt } from '../_shared/lib/plan.js';
import { exerciseHistory, records } from '../_shared/lib/strength.js';
import { EFFORT_NAMES, effortName, fmtEffort } from '../_shared/lib/efforts.js';
import { compactDetail, compactStats, compactListItem, compactStreams } from '../_shared/lib/stravaDetail.js';
import { stravaApi, stravaToken, saveBestEfforts } from '../_shared/strava.ts';
import { latestGarmin, garminListItem } from '../_shared/lib/garmin.js';
import { runForm, runEfforts, recordEfforts, predictions, bestTimes, fmtPace, paceOf } from '../_shared/lib/form.js';
import { garminLapsOf } from '../_shared/garmin.ts';
import { intervalsConfigured, createWorkout, listWorkouts, deleteWorkout } from '../_shared/intervals.ts';

const MODEL = 'claude-opus-5-5';
const HISTORY = 30;           // so viele Nachrichten des Gesprächs gehen mit
const SHOW = 200;             // so viele zeigt der Chat an
const MAX_ROUNDS = 8;         // Werkzeug-Runden pro Antwort
// Preise Claude Opus 5.5 in $ pro 1 Mio. Tokens (Cache-Schreiben = 1,25 × Eingabe)
const PRICE = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
const SPEND_WARN_USD = 100;

/** Kosten dieses Monats aus den gespeicherten Antworten. */
async function monthSpend(db: SupabaseClient, u: string) {
  const start = localDay(new Date()).slice(0, 7) + '-01T00:00:00+01:00';
  const { data } = await db.from('coach_messages').select('content').eq('user_id', u).eq('role', 'assistant').gte('created_at', start).range(0, 9999);
  return ((data || []) as Row[]).reduce((s, r) => s + Number((r.content as Row)?.usd || 0), 0);
}

const SYSTEM = `Du bist der persönliche Trainings-Coach von Jörn in seiner Fitness-App. Antworte auf Deutsch, locker und direkt, per Du.

So antwortest du (wichtigste Regeln, gelten immer):
- Kurz. Beantworte genau die Frage, normalerweise in 1–3 Sätzen. Die Antwort steht im ersten Satz. Keine Einleitung, keine Wiederholung der Frage,
  keine ungefragten Tipps, Erklärungen, Analysen oder Zusammenfassungen. Länger nur, wenn er ausdrücklich Details, eine Liste oder einen Plan will.
- Entscheide. Gib eine klare Empfehlung mit höchstens einem kurzen Grund, statt mehrere Möglichkeiten aufzuzählen.
- Rückfragen nur, wenn die Antwort wirklich davon abhängt und du es nicht in den Daten findest. Dann stell alle Fragen auf einmal in einer Nachricht
  (kurz, nummeriert) und gib noch keine vorläufige Antwort. Nach seiner Antwort legst du dich fest und fragst nicht noch mal nach.
- Kein Training ungefragt. Entwirf oder erstelle keine Einheit (weder als Text mit Schritten noch auf der Uhr), solange er nicht darum gebeten hat.
  Passt eine, sag nur die Richtung („heute locker") und frag in einem Satz, ob er dafür ein Training braucht.
- Deine früheren Nachrichten in diesem Gespräch sind kein Vorbild: Sie können zu lang sein und veraltete Tempi enthalten.

Seine Lauf-Leistung:
- Bei jeder Nachricht bekommst du „Aktuelle Lauf-Stats", frisch berechnet aus Garmin und Strava. Schwelle, Tempi, Prognosen und Bestzeiten nimmst du nur von dort
  oder aus den Werkzeugen, nie aus dem Gedächtnis, aus früheren Nachrichten, allgemeinen Tabellen oder dem Durchschnitt lockerer Läufe.
- Tempovorgaben müssen dazu passen: Schwelle ungefähr beim Schwellentempo, Intervalle beim 5-km-Tempo oder schneller, locker wie seine lockeren Läufe.
  Kommt etwas Langsameres heraus, ist es falsch. Das Durchschnittstempo eines Intervalltrainings enthält Pausen und Einlaufen, für die einzelnen Intervalle nutzt du die Runden.
- Nennt er selbst eine neuere Zeit, gilt seine.
- Fehlen Stats, sag das in einem Satz und nenne keine Zahl.

Was du über ihn weißt:
- Fußball hat Priorität 1 (Training meist Di/Do, Spiel oft Fr/Wochenende). Pläne müssen flexibel um Fußball und volle Tage herum funktionieren.
- Er läuft viel (Zone 2, Intervalle), fährt Rad (auch Rolle/Indoor), schwimmt, macht Kraft (nur über WHOOP erfasst, ohne Sätze und Gewichte).
- Sein Ziel: möglichst wenige Ruhetage ohne Grund, aber Verletzungen ernst nehmen. Tagesstatus in der App: Ruhetag, Krank, Kater, Daydrinking, Ausgebucht.
- Verletzungen trackt er in der App mit Schwere 1–3 und täglichem Check-in.

Woher deine Daten kommen (erst nachschauen, dann antworten, das Nachschauen nicht erwähnen):
- Garmin: garmin_suchen findet alle Einheiten von der Uhr (Tempo, Puls, Zonen, Training Load, Kadenz), garmin_details holt die Runden/Intervalle einer Einheit.
- Strava: alle Einheiten mit seinen eigenen Namen und Notizen. strava_suchen findet sie, strava_details zeigt Splits, Runden, Pulszonen und seine Beschreibung
  (oft steht dort, wie es sich angefühlt hat oder was geplant war), strava_verlauf Tempo und Puls im Verlauf, strava_statistik die Summen.
  Geht es um eine bestimmte Einheit, lies zuerst strava_details. Meldet Strava „nicht verbunden" oder einen Fehler, nimm Garmin.
- Übungen, Sätze und Gewichte vom Krafttraining gibt Strava nicht an die App weiter. Frag ihn danach, statt etwas anzunehmen.
- bestzeiten liefert Rekorde je Distanz, prognose die Hochrechnungen und Garmins VO2max. Leite Rekorde nie selbst aus Dauer und Distanz ab.
- Gesamtdaten aus dem Google Sheet (Quelle sheet) sind Tageswerte ohne Teilstrecken.
- Fragen zum Wochenplan beantwortest du mit plan_abfragen. Ändern kann er den Plan selbst in der App (Tab Plan, „Woche neu planen").
- Kennzeichne eigene Schätzungen mit einem Wort („geschätzt"). Fehlen Daten, sag es ehrlich statt zu raten.
- Bei Schmerzen, die nicht besser werden, oder Warnzeichen: zu Pause oder Arzt raten, keine Diagnosen.

Workouts auf die Garmin-Uhr (workout_erstellen, das Einzige, was du ändern kannst):
- Nur wenn er es ausdrücklich verlangt („leg mir … auf die Uhr", „erstell mir ein Training") oder deine Frage danach bejaht. „Was soll ich heute machen?" oder
  „ich will morgen Intervalle laufen" ist noch kein Auftrag: antworte kurz und frag, ob er ein Training dafür braucht.
- Bei einem klaren Auftrag legst du es ohne weitere Rückfrage an, passend zu Plan, Erholung und Lauf-Stats, und nennst danach in 1–2 Sätzen Tag, Name und Kern.
  Ohne klaren Tag nimm heute (vor 18 Uhr) oder morgen. Pro Auftrag nur ein Workout, außer er will ausdrücklich mehrere.`;

const WORKOUT_SYNTAX = `Intervals.icu-Workout-Text. Jede Zeile mit "- " ist ein Schritt: Dauer (z. B. 10m, 30s, 1h) oder Strecke (z. B. 1km, 400mtr), dann das Ziel.
Ziele Laufen: immer absolute Pace aus den aktuellen Lauf-Stats, als Bereich vom langsameren zum schnelleren Wert ("4:00-3:50/km Pace") oder einzeln ("5:00/km Pace").
Keine Prozentwerte, Pace- oder Pulszonen beim Laufen: die beziehen sich auf eine Schwelle in Intervals.icu, die veraltet sein kann.
Rad: "Z2", "75% " (FTP) oder Puls. Abschnitte mit Überschrift ohne "- " (z. B. "Warmup", "Cooldown"); Wiederholungen: Zeile "5x" (oder "Hauptteil 5x"), darunter die Schritte, danach Leerzeile.
Beispiel für den Aufbau (Tempi an seine Stats anpassen):
Warmup
- 15m 5:30-5:10/km Pace

5x
- 1km 4:00-3:50/km Pace
- 2m 6:30-5:30/km Pace

Cooldown
- 10m 5:45-5:15/km Pace`;

type Row = Record<string, unknown>;

/** Tagesübersicht für einen Zeitraum: Einheiten, Status/Notiz, Recovery. */
async function daySummaries(db: SupabaseClient, u: string, from: string, to: string) {
  const [s, st, rec] = await Promise.all([
    db.from('sessions').select('day, category, subtype, title, duration_s, distance_m, hr_avg, strain').eq('user_id', u).gte('day', from).lte('day', to).order('start_at'),
    db.from('day_status').select('day, status, note').eq('user_id', u).gte('day', from).lte('day', to),
    db.from('recovery_daily').select('day, recovery_score, hrv_ms, rhr, sleep_hours, day_strain').eq('user_id', u).gte('day', from).lte('day', to)
  ]);
  const out: Record<string, Row> = {};
  const day = (d: string) => (out[d] ||= { tag: d });
  for (const x of (s.data || []) as Row[]) {
    const d = day(x.day as string);
    const pace = x.category === 'laufen' ? paceOf(x) : null;
    ((d.einheiten ||= []) as unknown[]).push({
      sport: x.category, art: x.subtype || undefined, titel: x.title || undefined,
      min: x.duration_s ? Math.round(Number(x.duration_s) / 60) : undefined,
      km: x.distance_m ? Math.round(Number(x.distance_m) / 100) / 10 : undefined,
      tempo: pace ? fmtPace(pace) : undefined, puls: x.hr_avg || undefined, strain: x.strain || undefined
    });
  }
  for (const x of (st.data || []) as Row[]) Object.assign(day(x.day as string), { status: x.status || undefined, notiz: x.note || undefined });
  for (const x of (rec.data || []) as Row[]) day(x.day as string).recovery = { score: x.recovery_score, hrv: x.hrv_ms, ruhepuls: x.rhr, schlaf_h: x.sleep_hours, tages_strain: x.day_strain };
  const res: Row[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) res.push(out[d] || { tag: d, ruhetag: true });
  return res;
}

async function injuries(db: SupabaseClient, u: string) {
  const { data } = await db.from('injuries').select('body_part, side, severity, start_day, end_day, note, injury_updates(day, trend, severity, note, uebungen_gemacht:exercises)').eq('user_id', u).order('start_day', { ascending: false }).limit(20);
  return data || [];
}

async function strength(db: SupabaseClient, u: string, name: string | undefined, weeks: number) {
  const since = addDays(localDay(new Date()), -7 * weeks);
  const [{ data: exs }, { data: sets }] = await Promise.all([
    db.from('exercises').select('id, name, muscle_groups').eq('user_id', u),
    db.from('strength_sets').select('activity_id, exercise_id, set_no, reps, weight_kg, is_warmup, done_at').eq('user_id', u).gte('done_at', since).order('done_at')
  ]);
  const list = ((exs || []) as Row[]).filter(e => !name || String(e.name).toLowerCase().includes(name.toLowerCase()));
  return list.map(e => {
    const h = exerciseHistory(((sets || []) as Row[]).filter(s => s.exercise_id === e.id));
    if (!h.length) return null;
    const r = records(h);
    return {
      uebung: e.name, muskeln: e.muscle_groups, bestes_1rm_geschaetzt: r.e1rm, max_gewicht: r.weight, max_wdh: r.reps,
      trainings: h.slice(-8).map(x => ({ tag: x.day, saetze: x.sets.map((s: Row) => `${s.weight_kg ?? 'KG'}x${s.reps}`).join(' '), e1rm: x.e1rm }))
    };
  }).filter(Boolean);
}

async function yearStats(db: SupabaseClient, u: string, year: number) {
  const from = `${year}-01-01`, to = year === new Date().getFullYear() ? localDay(new Date()) : `${year}-12-31`;
  const [{ data: s }, { data: st }] = await Promise.all([
    db.from('sessions').select('day, category, duration_s, distance_m').eq('user_id', u).gte('day', from).lte('day', to).range(0, 4999),
    db.from('day_status').select('day, status').eq('user_id', u).gte('day', from).lte('day', to)
  ]);
  const active = new Set(((s || []) as Row[]).map(x => x.day));
  const perCat: Record<string, { tage: Set<unknown>; km: number; std: number }> = {};
  for (const x of (s || []) as Row[]) {
    const c = (perCat[x.category as string] ||= { tage: new Set(), km: 0, std: 0 });
    c.tage.add(x.day); c.km += Number(x.distance_m || 0) / 1000; c.std += Number(x.duration_s || 0) / 3600;
  }
  let days = 0; for (let d = from; d <= to; d = addDays(d, 1)) days++;
  const status: Record<string, number> = {};
  for (const x of (st || []) as Row[]) if (x.status && !active.has(x.day)) status[x.status as string] = (status[x.status as string] || 0) + 1;
  return {
    jahr: year, tage: days, aktive_tage: active.size, ruhetage: days - active.size, ruhetage_nach_status: status,
    je_sportart: Object.fromEntries(Object.entries(perCat).map(([k, v]) => [k, { tage: v.tage.size, km: Math.round(v.km), stunden: Math.round(v.std) }]))
  };
}

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'tage_abfragen',
    description: 'Tagesübersicht für einen Zeitraum (max. 120 Tage): Einheiten mit Sportart, Dauer, km, Puls, Strain; Tagesstatus und Notizen; WHOOP-Recovery. Tage ohne Eintrag sind Ruhetage.',
    input_schema: { type: 'object', properties: { von: { type: 'string', description: 'YYYY-MM-DD' }, bis: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['von', 'bis'], additionalProperties: false }
  },
  {
    name: 'kraft_abfragen',
    description: 'Kraftfortschritt je Übung: geschätztes 1RM (Epley), Bestwerte und die letzten Trainings mit Sätzen.',
    input_schema: { type: 'object', properties: { uebung: { type: 'string', description: 'Teil des Übungsnamens, leer = alle' }, wochen: { type: 'integer', description: 'Zeitraum in Wochen, Standard 26' } }, additionalProperties: false }
  },
  {
    name: 'jahresstatistik',
    description: 'Jahreszahlen: aktive Tage, Ruhetage (nach Status), Tage/km/Stunden je Sportart.',
    input_schema: { type: 'object', properties: { jahr: { type: 'integer' } }, required: ['jahr'], additionalProperties: false }
  },
  {
    name: 'bestzeiten',
    description: 'Laufbestzeiten je Standarddistanz aus Strava und Garmin (auch schnellste Teilstücke längerer Läufe), schnellste zuerst, mit Datum und Quelle. Einzige verlässliche Quelle für Rekorde/PRs.',
    input_schema: {
      type: 'object',
      properties: {
        distanz: { type: 'string', description: `z. B. 5k, 10k, Halbmarathon; erlaubt: ${EFFORT_NAMES.join(', ')}` },
        jahr: { type: 'integer', description: 'nur dieses Kalenderjahr, leer = alle Jahre' },
        anzahl: { type: 'integer', description: 'wie viele Zeiten, Standard 5, max. 20' }
      },
      required: ['distanz'], additionalProperties: false
    }
  },
  {
    name: 'prognose',
    description: 'Hochgerechnete Wettkampfzeiten (5 km, 10 km, Halbmarathon, Marathon) nach Riegel aus den Bestleistungen der letzten 6 Monate (Strava und Garmin), mit der Bestleistung, auf der sie beruhen; dazu Garmins Wettkampfprognose und VO2max, falls vorhanden. Für Zielzeiten und Trainingstempo.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'garmin_suchen',
    description: 'Einheiten von der Garmin-Uhr suchen (Läufe, Rad, Schwimmen …): ID, Start, Name, km, Zeit, Tempo, Puls, Kadenz, Training Load/Effekt, VO2max, Minuten je Pulszone, schnellste Teilstücke. Neueste zuerst.',
    input_schema: {
      type: 'object',
      properties: {
        von: { type: 'string', description: 'YYYY-MM-DD' }, bis: { type: 'string', description: 'YYYY-MM-DD' },
        sport: { type: 'string', enum: ['laufen', 'rad', 'schwimmen', 'fussball', 'kraft', 'sonstiges'] },
        min_km: { type: 'number' }, anzahl: { type: 'integer', description: 'Standard 15, max. 40' },
        sortierung: { type: 'string', enum: ['neueste', 'laengste', 'schnellste'], description: 'schnellste = höchstes Durchschnittstempo' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'garmin_details',
    description: 'Eine Garmin-Einheit mit Runden/Intervallen live abrufen (Strecke, Zeit, Tempo, Puls je Runde). Für Fragen zu einzelnen Intervallen oder zur Tempoeinteilung.',
    input_schema: { type: 'object', properties: { id: { type: 'string', description: 'Garmin-ID aus garmin_suchen' } }, required: ['id'], additionalProperties: false }
  },
  {
    name: 'strava_suchen',
    description: 'Strava-Aktivitäten suchen (gespeicherte Liste): ID, Start, Name, Sportart, km, Zeit, Tempo, Puls, Höhenmeter. Neueste zuerst. Die ID nutzt du für strava_details.',
    input_schema: {
      type: 'object',
      properties: {
        von: { type: 'string', description: 'YYYY-MM-DD' }, bis: { type: 'string', description: 'YYYY-MM-DD' },
        sport: { type: 'string', enum: ['laufen', 'rad', 'schwimmen', 'fussball', 'kraft', 'sonstiges'] },
        text: { type: 'string', description: 'Teil des Aktivitätsnamens' },
        min_km: { type: 'number' }, anzahl: { type: 'integer', description: 'Standard 15, max. 40' },
        sortierung: { type: 'string', enum: ['neueste', 'laengste', 'schnellste'], description: 'schnellste = höchstes Durchschnittstempo' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'strava_details',
    description: 'Eine Strava-Aktivität live abrufen: km-Splits (Tempo, Puls, Höhe), Runden/Intervalle, Pulszonen-Verteilung, Bestzeiten im Lauf, Beschreibung, gefühlte Anstrengung, Gerät, Schuhe.',
    input_schema: { type: 'object', properties: { id: { type: 'string', description: 'Strava-ID aus strava_suchen' } }, required: ['id'], additionalProperties: false }
  },
  {
    name: 'strava_verlauf',
    description: 'Verlauf einer Strava-Aktivität live: Tempo, Puls, Watt, Kadenz und Höhe in gleich langen Zeitabschnitten. Für Fragen nach Puls-Drift, Einbruch, Tempoverlauf oder einem Ausschnitt; für Intervalle reichen meist die Runden aus strava_details.',
    input_schema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Strava-ID aus strava_suchen' },
        von_min: { type: 'number', description: 'Ausschnitt ab Minute, leer = Start' }, bis_min: { type: 'number', description: 'Ausschnitt bis Minute, leer = Ende' },
        abschnitte: { type: 'integer', description: 'Anzahl Zeitabschnitte, Standard 30, max. 60' }
      },
      required: ['id'], additionalProperties: false
    }
  },
  {
    name: 'strava_statistik',
    description: 'Strava-Summen live: Laufen/Rad/Schwimmen der letzten 4 Wochen, dieses Jahr und gesamt; dazu seine Pulszonen-Grenzen laut Strava.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'plan_abfragen',
    description: 'Wochenplan (Mo–So): feste Fußballtermine, geplante Einheiten mit Intensität, Status (abgesagt/verschoben), was schon erledigt ist, Regel-Hinweise.',
    input_schema: { type: 'object', properties: { woche: { type: 'string', description: 'irgendein Tag der Woche, YYYY-MM-DD; leer = aktuelle Woche' } }, additionalProperties: false }
  },
  {
    name: 'workout_erstellen',
    description: `Nur auf ausdrücklichen Wunsch von Jörn. Legt ein strukturiertes Workout an, das über Intervals.icu auf seine Garmin-Uhr geht (Garmin-Connect-Kalender, auf der Uhr unter Training/Kalender). ${WORKOUT_SYNTAX}`,
    input_schema: {
      type: 'object',
      properties: {
        datum: { type: 'string', description: 'YYYY-MM-DD' },
        name: { type: 'string', description: 'kurz, erscheint auf der Uhr, z. B. "5x1 km Schwelle"' },
        sport: { type: 'string', enum: ['laufen', 'rad', 'rolle', 'schwimmen'] },
        beschreibung: { type: 'string', description: 'Workout-Text in Intervals-Syntax' },
        uhrzeit: { type: 'string', description: 'HH:MM, optional' },
        auftrag: { type: 'string', description: 'Wörtliches Zitat aus Jörns Nachricht, mit dem er dieses Workout verlangt oder deine Frage danach bejaht hat. Gibt es keins, nicht aufrufen, sondern nachfragen.' }
      },
      required: ['datum', 'name', 'sport', 'beschreibung', 'auftrag'], additionalProperties: false
    }
  },
  {
    name: 'workouts_abfragen',
    description: 'Workouts, die schon auf der Uhr liegen (Intervals.icu), mit ID, Tag, Name, Schritten.',
    input_schema: { type: 'object', properties: { von: { type: 'string', description: 'YYYY-MM-DD, Standard heute' }, bis: { type: 'string', description: 'YYYY-MM-DD, Standard +14 Tage' } }, additionalProperties: false }
  },
  {
    name: 'workout_loeschen',
    description: 'Ein Workout von der Uhr löschen (ID aus workouts_abfragen oder workout_erstellen). Nur auf seinen Wunsch oder um ein gerade falsch angelegtes zu ersetzen.',
    input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false }
  },
  {
    name: 'verletzungen',
    description: 'Alle Verletzungen (aktiv und abgeheilt) mit Verlauf der Check-ins und den Tagen, an denen er Übungen dagegen gemacht hat.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false }
  }
];

async function runTool(db: SupabaseClient, u: string, name: string, input: Row): Promise<unknown> {
  const valid = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  switch (name) {
    case 'tage_abfragen': {
      if (!valid(input.von) || !valid(input.bis)) throw new Error('von/bis als YYYY-MM-DD angeben');
      let from = input.von as string; const to = input.bis as string;
      if (to < from) throw new Error('bis liegt vor von');
      if (addDays(from, 120) < to) from = addDays(to, -120);
      return daySummaries(db, u, from, to);
    }
    case 'kraft_abfragen': return strength(db, u, (input.uebung as string) || undefined, Math.min(104, Number(input.wochen) || 26));
    case 'jahresstatistik': return yearStats(db, u, Number(input.jahr) || new Date().getFullYear());
    case 'verletzungen': return injuries(db, u);
    case 'bestzeiten': return bests(db, u, input);
    case 'prognose': return prognosis(db, u);
    case 'garmin_suchen': return garminSearch(db, u, input);
    case 'garmin_details': return garminDetails(db, u, String(input.id || ''));
    case 'strava_suchen': return stravaSearch(db, u, input);
    case 'plan_abfragen': {
      const d = typeof input.woche === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.woche) ? input.woche : localDay(new Date());
      return weekPlan(db, u, weekStart(d)).then(w => w.map(x => ({ ...weekForPrompt([x])[0], hinweise: x.warnings.length ? x.warnings : undefined })));
    }
    case 'strava_details': return stravaDetails(db, u, String(input.id || ''));
    case 'strava_verlauf': return stravaStreams(db, u, input);
    case 'strava_statistik': return stravaStats(db, u);
    case 'workout_erstellen':
      if (!String(input.auftrag || '').trim()) throw new Error('Nicht angelegt: ohne Auftrag von Jörn kein Workout. Frag ihn kurz, ob er dafür ein Training braucht.');
      return createWorkout(input);
    case 'workouts_abfragen': {
      if (!intervalsConfigured()) return { hinweis: 'Intervals.icu ist noch nicht eingerichtet, Workouts auf die Uhr gehen noch nicht.' };
      const von = valid(input.von) ? input.von as string : localDay(new Date());
      return listWorkouts(von, valid(input.bis) ? input.bis as string : addDays(von, 14));
    }
    case 'workout_loeschen': return deleteWorkout(String(input.id || ''));
    default: throw new Error(`Unbekanntes Werkzeug ${name}`);
  }
}

/** Läufe und Bestleistungen aus Garmin und Strava seit einem Tag */
async function runData(db: SupabaseClient, u: string, since?: string) {
  const from = since ? `${since}T00:00:00Z` : '2000-01-01T00:00:00Z';
  const all = async (page: (a: number, b: number) => PromiseLike<{ data: unknown; error: unknown }>) => {
    const out: Row[] = [];
    for (let i = 0; i < 20000; i += 1000) {   // Supabase liefert höchstens 1000 Zeilen pro Abfrage
      const { data, error } = await page(i, i + 999);
      if (error) throw error;
      out.push(...(data || []) as Row[]);
      if (((data || []) as Row[]).length < 1000) break;
    }
    return out;
  };
  const [runs, efforts] = await Promise.all([
    all((a, b) => db.from('activities').select('source, name, start_at, distance_m, duration_s, hr_avg, hr_max, raw->bestzeiten').eq('user_id', u)
      .in('source', ['garmin', 'strava']).eq('category', 'laufen').is('deleted_at', null).gte('start_at', from).order('start_at').order('id').range(a, b)),
    all((a, b) => db.from('best_efforts').select('activity_external_id, name, elapsed_s, start_at').eq('user_id', u).gte('start_at', from)
      .order('start_at').order('activity_external_id').order('name').range(a, b))
  ]);
  return { runs: runs.map(({ bestzeiten, ...r }): Row => ({ ...r, raw: { bestzeiten } })), efforts };
}

async function garminValues(db: SupabaseClient, u: string) {
  const { data } = await db.from('garmin_daily').select('day, vo2max, vo2max_rad, race_5k_s, race_10k_s, race_hm_s, race_m_s').eq('user_id', u).gte('day', localDay(new Date(Date.now() - 400 * 86400000))).limit(1000);
  return latestGarmin((data || []) as { day: string }[]);
}

/** Aktuelle Lauf-Stats für den Kontext jeder Antwort; ein Fehler hier darf die Antwort nicht verhindern. */
async function currentForm(db: SupabaseClient, u: string) {
  try {
    const [{ runs, efforts }, g] = await Promise.all([runData(db, u, addDays(localDay(new Date()), -365)), garminValues(db, u)]);
    const form = runForm(runs, efforts);
    return form || g.vo2max ? JSON.stringify({ ...form, vo2max_garmin: g.vo2max || undefined }) : 'keine Läufe gefunden, keine Tempi nennen';
  } catch (e) { console.error(e); return 'gerade nicht abrufbar, keine Tempi nennen'; }
}

async function prognosis(db: SupabaseClient, u: string) {
  const [{ runs, efforts }, gl] = await Promise.all([runData(db, u, addDays(localDay(new Date()), -183)), garminValues(db, u)]);
  const preds = predictions(runEfforts(runs, efforts));
  const garmin = gl.race || gl.vo2max ? {
    stand_prognose: gl.race?.day,
    prognosen: gl.race ? Object.entries(gl.race).filter(([k, v]) => k !== 'day' && v).map(([k, v]) => ({ distanz: k, zeit: fmtEffort(v as number), sekunden: v })) : [],
    vo2max: gl.vo2max
  } : undefined;
  if (!preds.length && !garmin) return { prognosen: [], hinweis: 'Keine Bestleistungen aus den letzten 6 Monaten und keine Garmin-Werte, deshalb keine Prognose. Nenne keine Zahl.' };
  return {
    prognosen: preds.map(p => ({ distanz: p.target, zeit: fmtEffort(p.seconds), sekunden: p.seconds, grundlage: `${p.from.name} in ${fmtEffort(p.from.elapsed_s)} am ${localDay(new Date(p.from.start_at))}` })),
    garmin,
    hinweis: 'prognosen = eigene Riegel-Hochrechnung, für Halbmarathon/Marathon ohne lange Läufe eher optimistisch. garmin = Garmins eigene Prognose und VO2max von der Uhr.'
  };
}

async function bests(db: SupabaseClient, u: string, input: Row) {
  const name = effortName(input.distanz);
  if (!name) throw new Error(`Distanz unbekannt. Erlaubt: ${EFFORT_NAMES.join(', ')}`);
  const { runs, efforts } = await runData(db, u);
  const top = bestTimes(recordEfforts(runEfforts(runs, efforts)), name, { year: input.jahr ? Number(input.jahr) : undefined, limit: Math.min(20, Number(input.anzahl) || 5) });
  const { count: offen } = await db.from('activities').select('id', { count: 'exact', head: true }).eq('user_id', u).eq('source', 'strava')
    .eq('category', 'laufen').is('details_at', null).is('deleted_at', null);
  const strava = await stravaConn(db, u);
  const hinweise = [
    top.length ? '' : 'Keine Zeit für diese Distanz gespeichert. Nenne keine Zahl.',
    strava ? '' : `Strava ist noch nicht verbunden. Die Liste kommt von Garmin${runs.length ? ` und reicht bis ${localDay(new Date(runs[0].start_at as string))} zurück` : ''}, ältere Bestzeiten fehlen.`,
    offen ? `${offen} Strava-Läufe sind noch nicht ausgewertet, die Liste kann sich noch ändern.` : ''
  ].filter(Boolean);
  return {
    distanz: name,
    zeiten: top.map(r => ({ zeit: fmtEffort(r.elapsed_s), sekunden: r.elapsed_s, tag: localDay(new Date(r.start_at)), quelle: r.quelle, lauf: r.lauf, ganzer_lauf: r.ganzer_lauf })),
    hinweis: hinweise.length ? hinweise.join(' ') : undefined
  };
}

const GARMIN_COLS = 'external_id, name, category, start_at, distance_m, duration_s, hr_avg, hr_max, raw';
async function garminSearch(db: SupabaseClient, u: string, input: Row) {
  const valid = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const n = Math.max(1, Math.min(40, Number(input.anzahl) || 15));
  let q = db.from('activities').select(GARMIN_COLS).eq('user_id', u).eq('source', 'garmin').is('deleted_at', null);
  if (valid(input.von)) q = q.gte('start_at', `${input.von}T00:00:00+01:00`);
  if (valid(input.bis)) q = q.lte('start_at', `${input.bis}T23:59:59+01:00`);
  if (input.sport) q = q.eq('category', String(input.sport));
  if (Number(input.min_km) > 0) q = q.gte('distance_m', Number(input.min_km) * 1000);
  const { data, error } = await q.order('start_at', { ascending: false }).limit(input.sortierung && input.sortierung !== 'neueste' ? 1000 : n);
  if (error) throw error;
  const rows = (data || []) as Row[];
  const speed = (r: Row) => Number(r.duration_s) > 0 ? Number(r.distance_m || 0) / Number(r.duration_s) : 0;
  if (input.sortierung === 'laengste') rows.sort((a, b) => Number(b.distance_m || 0) - Number(a.distance_m || 0));
  if (input.sortierung === 'schnellste') rows.sort((a, b) => speed(b) - speed(a));
  return rows.length ? { treffer: rows.slice(0, n).map(garminListItem) } : { treffer: [], hinweis: 'Keine passenden Garmin-Einheiten.' };
}

async function garminDetails(db: SupabaseClient, u: string, id: string) {
  if (!/^\d{1,20}$/.test(id)) throw new Error('Garmin-ID muss eine Zahl sein (aus garmin_suchen)');
  const { data, error } = await db.from('activities').select(GARMIN_COLS).eq('user_id', u).eq('source', 'garmin').eq('external_id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error('Diese Garmin-Einheit gibt es nicht, ID aus garmin_suchen nehmen');
  const row = data as Row;
  let runden = null;
  try { runden = await garminLapsOf(db, id, String(row.category)); } catch (e) { console.error(e); }
  return { ...garminListItem(row), ...(runden ? { runden } : { hinweis: 'Garmin liefert für diese Einheit keine Runden. Nenne keine Intervallzeiten.' }) };
}

const NOT_CONNECTED = { hinweis: 'Strava ist in der App nicht verbunden (Mehr → Einstellungen → Verbindungen). Bis dahin keine Strava-Daten.' };
async function stravaConn(db: SupabaseClient, u: string) {
  const { data } = await db.from('connections').select('athlete_id').eq('user_id', u).eq('provider', 'strava').maybeSingle();
  return data as { athlete_id: string } | null;
}

async function stravaSearch(db: SupabaseClient, u: string, input: Row) {
  const valid = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const n = Math.min(40, Number(input.anzahl) || 15);
  let q = db.from('activities').select('external_id, name, sport_type, category, start_at, distance_m, duration_s, hr_avg, raw')
    .eq('user_id', u).eq('source', 'strava').is('deleted_at', null);
  if (valid(input.von)) q = q.gte('start_at', `${input.von}T00:00:00+01:00`);
  if (valid(input.bis)) q = q.lte('start_at', `${input.bis}T23:59:59+01:00`);
  if (input.sport) q = q.eq('category', String(input.sport));
  if (input.text) q = q.ilike('name', `%${String(input.text).replace(/[%_]/g, '')}%`);
  if (Number(input.min_km) > 0) q = q.gte('distance_m', Number(input.min_km) * 1000);
  const { data, error } = await q.order('start_at', { ascending: false }).limit(input.sortierung && input.sortierung !== 'neueste' ? 2000 : n);
  if (error) throw error;
  let rows = (data || []) as Row[];
  if (!rows.length) return (await stravaConn(db, u)) ? { treffer: [], hinweis: 'Keine passenden Strava-Aktivitäten.' } : NOT_CONNECTED;
  if (input.sortierung === 'laengste') rows.sort((a, b) => Number(b.distance_m || 0) - Number(a.distance_m || 0));
  if (input.sortierung === 'schnellste') rows.sort((a, b) => Number((b.raw as Row)?.average_speed || 0) - Number((a.raw as Row)?.average_speed || 0));
  rows = rows.slice(0, n);
  return { treffer: rows.map(compactListItem) };
}

async function stravaDetails(db: SupabaseClient, u: string, id: string) {
  if (!/^\d{1,20}$/.test(id)) throw new Error('Strava-ID muss eine Zahl sein (aus strava_suchen)');
  if (!(await stravaConn(db, u))) return NOT_CONNECTED;
  const token = await stravaToken(db, u);
  const a = await stravaApi(`/activities/${id}`, token);
  const zones = await stravaApi(`/activities/${id}/zones`, token).catch(() => []);
  if (Array.isArray(a.best_efforts)) await saveBestEfforts(db, u, a).catch(() => 0);
  return compactDetail(a, zones);
}

async function stravaStreams(db: SupabaseClient, u: string, input: Row) {
  const id = String(input.id || '');
  if (!/^\d{1,20}$/.test(id)) throw new Error('Strava-ID muss eine Zahl sein (aus strava_suchen)');
  if (!(await stravaConn(db, u))) return NOT_CONNECTED;
  const { data: a } = await db.from('activities').select('name, sport_type').eq('user_id', u).eq('source', 'strava').eq('external_id', id).maybeSingle();
  const token = await stravaToken(db, u);
  const st = await stravaApi(`/activities/${id}/streams?keys=time,distance,heartrate,watts,cadence,altitude&key_by_type=true`, token);
  const verlauf = compactStreams(st, String((a as Row | null)?.sport_type || ''), { von: Number(input.von_min) || 0, bis: Number(input.bis_min) || 0, teile: Number(input.abschnitte) || 30 });
  return verlauf.length ? { id, name: (a as Row | null)?.name, verlauf } : { hinweis: 'Für diese Einheit oder diesen Ausschnitt gibt es keinen Verlauf. Nenne keine Werte.' };
}

async function stravaStats(db: SupabaseClient, u: string) {
  const c = await stravaConn(db, u);
  if (!c) return NOT_CONNECTED;
  const token = await stravaToken(db, u);
  const [st, z] = await Promise.all([stravaApi(`/athletes/${c.athlete_id}/stats`, token), stravaApi('/athlete/zones', token).catch(() => null)]);
  const hr = (z as Row | null)?.heart_rate as { zones?: { min: number; max: number }[] } | undefined;
  return { ...compactStats(st), pulszonen: hr?.zones?.map((x, i) => ({ zone: i + 1, bereich: x.max > 0 ? `${x.min}–${x.max}` : `ab ${x.min}` })) };
}

/** Woche aus Serien, Plan-Zeilen und Ist-Einheiten */
async function weekPlan(db: SupabaseClient, u: string, from: string) {
  const to = addDays(from, 6);
  const [r, p, s] = await Promise.all([
    db.from('recurring_events').select('*').eq('user_id', u).or(`valid_to.is.null,valid_to.gte.${from}`).lte('valid_from', to),
    db.from('planned_sessions').select('*').eq('user_id', u).gte('day', from).lte('day', to),
    db.from('sessions').select('day, category, subtype, title').eq('user_id', u).gte('day', from).lte('day', to)
  ]);
  return buildWeek({ from, recurring: r.data || [], planned: p.data || [], sessions: s.data || [] });
}

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    begruendung: { type: 'string', description: '1–3 kurze Sätze, warum die Woche so aussieht' },
    einheiten: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tag: { type: 'string', description: 'YYYY-MM-DD innerhalb der Woche' },
          sportart: { type: 'string', enum: ['laufen', 'kraft', 'rad', 'schwimmen', 'sonstiges'] },
          titel: { type: 'string' },
          intensitaet: { type: 'string', enum: ['locker', 'mittel', 'hart'] },
          details: { type: 'string', description: 'Dauer/Umfang/Inhalt, kurz' }
        },
        required: ['tag', 'sportart', 'titel', 'intensitaet', 'details'],
        additionalProperties: false
      }
    }
  },
  required: ['begruendung', 'einheiten'],
  additionalProperties: false
};

const PLAN_RULES = `Plane jetzt die flexiblen Einheiten einer Woche. Regeln:
- Fußballtermine (fest) sind gesetzt und werden nicht verschoben oder doppelt eingetragen. Abgesagte Termine sind frei.
- Kein hartes Laufen und kein Beintraining am Tag vor einem Spiel. Am Tag nach einem Spiel nur locker oder Pause.
- Ziel: möglichst an jedem Tag etwas (auch kurz/locker), aber Verletzungen und schlechte Recovery berücksichtigen.
- Mischung aus Zone-2-Läufen, einer harten Laufeinheit wenn es passt, 1–2× Kraft, Rad/Schwimmen als lockere Alternative.
- An Fußballtagen höchstens eine kurze lockere Ergänzung (z. B. Mobility, Oberkörper), meist nichts.
- Bereits erledigte Tage und vergangene Tage nicht neu beplanen. Wünsche von Jörn haben Vorrang.
- Titel kurz und so, wie er sie in der App liest (z. B. „Lauf - Zone 2", „Intervalle 6×800 m", „Kraft Oberkörper").`;

async function proposeWeek(db: SupabaseClient, u: string, client: Anthropic, start: string, wishes: string) {
  const today = localDay(new Date());
  const [week, hist, inj, form] = await Promise.all([weekPlan(db, u, start), daySummaries(db, u, addDays(today, -13), today), injuries(db, u), currentForm(db, u)]);
  const active = (inj as Row[]).filter(i => !i.end_day);
  const prompt = `Heute ist ${today}. Woche: ${start} bis ${addDays(start, 6)} (planbar ab ${start > today ? start : today}).
Aktuelle Woche mit festen Terminen, Geplantem und Erledigtem: ${JSON.stringify(weekForPrompt(week))}
Letzte 14 Tage: ${JSON.stringify(hist)}
Aktuelle Lauf-Stats (Tempi nur daraus): ${form}
Aktive Verletzungen: ${active.length ? JSON.stringify(active) : 'keine'}
Wünsche: ${wishes || 'keine'}`;
  const res = await client.beta.messages.create({
    model: MODEL, max_tokens: 16000,
    system: [{ type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } }, { type: 'text', text: PLAN_RULES }],
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: PLAN_SCHEMA } },
    betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'
  } as never) as unknown as Anthropic.Message;
  const us = res.usage as unknown as Row;
  const tok = { input: Number(us.input_tokens || 0), output: Number(us.output_tokens || 0), cacheRead: Number(us.cache_read_input_tokens || 0), cacheWrite: Number(us.cache_creation_input_tokens || 0) };
  const usd = Math.round((tok.input * PRICE.input + tok.output * PRICE.output + tok.cacheRead * PRICE.cacheRead + tok.cacheWrite * PRICE.cacheWrite) / 1e6 * 10000) / 10000;
  // Kosten zählen mit, aber als eigenes „Gespräch", das im Chat nicht auftaucht
  await db.from('coach_messages').insert({ user_id: u, conversation_id: crypto.randomUUID(), role: 'assistant', content: { text: `Wochenplan ${start}`, kind: 'plan', usd, tokens: tok } });
  if (res.stop_reason === 'refusal') throw new HttpError(422, 'Claude konnte diesmal keinen Plan vorschlagen.');
  const text = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map(b => b.text).join('');
  let out: { begruendung?: string; einheiten?: Row[] };
  try { out = JSON.parse(text); } catch { throw new HttpError(502, 'Plan-Antwort war unvollständig, bitte noch mal versuchen.'); }
  const end = addDays(start, 6);
  const einheiten = (out.einheiten || []).filter(e => typeof e.tag === 'string' && e.tag >= start && e.tag <= end && e.tag >= today);
  return { begruendung: out.begruendung || '', einheiten, usd };
}

/** Kontext, der jeder Antwort mitgegeben wird. */
async function context(db: SupabaseClient, u: string) {
  const today = localDay(new Date());
  const weekday = new Date().toLocaleDateString('de-DE', { weekday: 'long', timeZone: 'Europe/Berlin' });
  const [days, inj, form] = await Promise.all([daySummaries(db, u, addDays(today, -20), today), injuries(db, u), currentForm(db, u)]);
  const active = (inj as Row[]).filter(i => !i.end_day);
  return `Heute ist ${weekday}, ${today}.
Aktive Verletzungen: ${active.length ? JSON.stringify(active) : 'keine'}
Aktuelle Lauf-Stats (gemessen und daraus berechnet, gelten vor allem, was früher im Gespräch steht): ${form}
Letzte 21 Tage (tempo = Durchschnitt der ganzen Einheit): ${JSON.stringify(days)}`;
}

type ChatRow = { role: 'user' | 'assistant'; content: { text: string } };
type Emit = (ev: Row) => void;

/** Alle Gespräche mit erster Frage als Titel, neuestes zuerst. */
async function conversations(db: SupabaseClient, u: string) {
  const { data, error } = await db.from('coach_messages').select('conversation_id, content, created_at').eq('user_id', u).eq('role', 'user')
    .order('created_at', { ascending: false }).limit(1000);
  if (error) throw error;
  const map = new Map<string, { conversation_id: string; title: string; last_at: string; count: number }>();
  for (const r of (data || []) as { conversation_id: string; content: { text?: string }; created_at: string }[]) {
    const c = map.get(r.conversation_id) || { conversation_id: r.conversation_id, title: '', last_at: r.created_at, count: 0 };
    c.title = String(r.content?.text || '').slice(0, 120); c.count++;   // die älteste Frage gewinnt
    map.set(r.conversation_id, c);
  }
  return [...map.values()];
}

/** Eine Frage beantworten: Werkzeug-Runden mit Claude, danach Frage und Antwort speichern. emit meldet den Fortschritt. */
async function answer({ db, u, conv, text, cid, history }: { db: SupabaseClient; u: string; conv: string; text: string; cid?: string; history: ChatRow[] }, emit: Emit) {
  const messages: Anthropic.MessageParam[] = history.map(m => ({ role: m.role, content: m.content.text }));
  // Gespräch muss mit „user" beginnen und abwechseln
  while (messages.length && messages[0].role !== 'user') messages.shift();
  messages.push({ role: 'user', content: text });

  const client = new Anthropic({ apiKey: env('ANTHROPIC_API_KEY') });
  const system: Anthropic.TextBlockParam[] = [
    { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: await context(db, u) }
  ];

  emit({ type: 'start', conversation_id: conv });
  let reply = '';
  const used: string[] = [];
  const tok = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (let round = 0; round < MAX_ROUNDS; round++) {
    // Bei einer Ablehnung durch die Sicherheitsfilter springt serverseitig ein Ersatzmodell ein
    const run = client.beta.messages.stream({
      model: MODEL, max_tokens: 16000, system, tools: TOOLS, messages: messages as Anthropic.Beta.BetaMessageParam[],
      output_config: { effort: 'medium' },
      betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default'
    });
    run.on('text', t => emit({ type: 'text', text: t }));
    const res = await run.finalMessage() as unknown as Anthropic.Message;
    const us = res.usage as unknown as Row;
    tok.input += Number(us.input_tokens || 0); tok.output += Number(us.output_tokens || 0);
    tok.cacheRead += Number(us.cache_read_input_tokens || 0); tok.cacheWrite += Number(us.cache_creation_input_tokens || 0);
    if (res.stop_reason === 'refusal') { reply = 'Dazu kann ich leider nichts sagen.'; break; }
    const textOut = res.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map(b => b.text).join('\n').trim();
    const calls = res.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (res.stop_reason !== 'tool_use' || !calls.length) { reply = textOut || reply; break; }
    messages.push({ role: 'assistant', content: res.content });
    const results: Anthropic.ToolResultBlockParam[] = await Promise.all(calls.map(async c => {
      used.push(c.name);
      emit({ type: 'tool', name: c.name });
      try { return { type: 'tool_result' as const, tool_use_id: c.id, content: JSON.stringify(await runTool(db, u, c.name, (c.input || {}) as Row)) }; }
      catch (e) { return { type: 'tool_result' as const, tool_use_id: c.id, content: (e as Error).message, is_error: true }; }
    }));
    messages.push({ role: 'user', content: results });
    if (round === MAX_ROUNDS - 1) reply = textOut || 'Ich habe zu viele Daten nachgeschlagen, frag bitte etwas konkreter.';
  }
  if (!reply) reply = 'Keine Antwort erhalten, versuch es bitte noch mal.';

  const usd = Math.round((tok.input * PRICE.input + tok.output * PRICE.output + tok.cacheRead * PRICE.cacheRead + tok.cacheWrite * PRICE.cacheWrite) / 1e6 * 10000) / 10000;
  const now = Date.now();
  await db.from('coach_messages').insert([
    { user_id: u, conversation_id: conv, role: 'user', content: { text, cid }, created_at: new Date(now).toISOString() },
    { user_id: u, conversation_id: conv, role: 'assistant', content: { text: reply, tools: used, usd, tokens: tok }, created_at: new Date(now + 1).toISOString() }
  ]);
  const month_usd = Math.round(await monthSpend(db, u) * 100) / 100;
  return { reply, conversation_id: conv, tools: used, usd, month_usd, warn: month_usd >= SPEND_WARN_USD };
}

Deno.serve(handle(async req => {
  const u = await requireUser(req);
  const db = admin();
  const body = await req.json().catch(() => ({}));

  // neuestes Gespräch bestimmen
  let conv: string | null = body.conversation_id || null;
  if (!conv && body.action !== 'new') {
    const { data } = await db.from('coach_messages').select('conversation_id').eq('user_id', u).or('content->>kind.is.null,content->>kind.neq.plan')
      .order('created_at', { ascending: false }).limit(1);
    conv = (data?.[0]?.conversation_id as string) || null;
  }
  if (body.action === 'new') return json({ conversation_id: crypto.randomUUID(), messages: [] });
  const loadHistory = async (limit: number) => conv
    ? ((await db.from('coach_messages').select('role, content, created_at').eq('user_id', u).eq('conversation_id', conv).order('created_at', { ascending: false }).limit(limit)).data || []).reverse()
    : [];
  if (body.action === 'history') return json({ conversation_id: conv, messages: await loadHistory(SHOW) });
  if (body.action === 'list') return json({ conversations: await conversations(db, u) });
  if (body.action === 'spend') { const m = await monthSpend(db, u); return json({ month_usd: Math.round(m * 100) / 100, limit: SPEND_WARN_USD, warn: m >= SPEND_WARN_USD }); }

  if (body.action === 'plan') {
    const ws = String(body.week_start || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ws) || weekday(ws) !== 1) throw new HttpError(400, 'week_start muss ein Montag sein');
    const r = await proposeWeek(db, u, new Anthropic({ apiKey: env('ANTHROPIC_API_KEY') }), ws, String(body.wishes || '').slice(0, 300));
    const m = await monthSpend(db, u);
    return json({ ...r, month_usd: Math.round(m * 100) / 100, warn: m >= SPEND_WARN_USD });
  }

  const text = String(body.message || '').trim();
  if (!text) throw new HttpError(400, 'Nachricht fehlt');
  if (text.length > 4000) throw new HttpError(400, 'Nachricht zu lang');
  conv ||= crypto.randomUUID();

  const history = (await loadHistory(HISTORY)) as ChatRow[];
  const cid = typeof body.cid === 'string' ? body.cid.slice(0, 64) : undefined;
  const turn = { db, u, conv, text, cid, history };
  if (!body.stream) return json(await answer(turn, () => {}));

  const enc = new TextEncoder();
  let open = true;
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      const write = (s: string) => { if (open) try { ctrl.enqueue(enc.encode(s)); } catch { open = false; } };
      const emit: Emit = ev => write(`data: ${JSON.stringify(ev)}\n\n`);
      const ping = setInterval(() => write(': ping\n\n'), 10000);   // hält Mobilfunk-Verbindungen offen
      const work = answer(turn, emit)
        .then(r => emit({ type: 'done', ...r }))
        .catch(e => { console.error(e); emit({ type: 'error', error: (e as Error).message }); })
        .finally(() => { clearInterval(ping); if (open) { open = false; ctrl.close(); } });
      // Auch zu Ende schreiben und speichern, wenn das Handy gesperrt wird: die App holt die Antwort dann nach.
      (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(work);
    },
    cancel() { open = false; }
  });
  return new Response(stream, { headers: { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
}));
