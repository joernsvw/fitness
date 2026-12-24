// Synthetische Demo-Daten (keine echten Trainingsdaten, das Repo ist öffentlich).
// Muster grob wie Jörns Woche: Di/Do Fußballtraining, Fr Spiel, viel Laufen, Schwimmen, Kraft.
import { addDays, weekday, localDay } from './lib/dates.js';
import { DEFAULT_EXERCISES } from './lib/strength.js';

function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function demoData(year, today) {
  const r = rng(year * 7 + 3);
  const sessions = [], statuses = [], journal = [], injuries = [];
  let id = 0;
  const add = (day, category, hh, minutes, km, title, extra = {}) => {
    const start = new Date(`${day}T${String(hh).padStart(2, '0')}:${String(Math.floor(r() * 50)).padStart(2, '0')}:00`);
    const end = new Date(start.getTime() + minutes * 60000);
    sessions.push({
      id: `demo-${++id}`, day, category, subtype: extra.subtype || null, title,
      start_at: start.toISOString(), end_at: end.toISOString(), duration_s: minutes * 60,
      distance_m: km ? Math.round(km * 1000) : null,
      hr_avg: extra.hr || Math.round(125 + r() * 30), strain: +(6 + r() * 10).toFixed(1),
      sources: extra.sources || ['strava', 'whoop'], activities: []
    });
  };
  for (let day = `${year}-01-01`; day <= today && day.startsWith(String(year)); day = addDays(day, 1)) {
    const wd = weekday(day), x = r();
    if (x < 0.035) { statuses.push({ day, status: 'krank' }); continue; }
    if (x < 0.06) { statuses.push({ day, status: wd >= 6 ? 'kater' : 'nichts' }); continue; }
    if (x < 0.07) { statuses.push({ day, status: 'daydrinking' }); continue; }
    if (x < 0.085) { statuses.push({ day, status: 'ausgebucht', note: 'Hochzeit' }); add(day, 'kraft', 8, 10, null, 'Liegestütze', { sources: ['whoop'] }); continue; }
    if (wd === 2 || wd === 4) add(day, 'fussball', 18, 100, 7 + r() * 2, 'Training by Footbar', { subtype: 'training' });
    if (wd === 5 && r() < 0.8) add(day, 'fussball', 19, 120, 10 + r() * 2, 'Spiel by Footbar', { subtype: 'spiel' });
    if (wd !== 5 && r() < 0.62) {
      const hard = r() < 0.25;
      const km = hard ? 8 + r() * 4 : 6 + r() * 10;
      add(day, 'laufen', 15 + Math.floor(r() * 3), Math.round(km * (hard ? 5 : 5.4)), km, hard ? 'Intervalle' : 'Z2');
    }
    if ((wd === 3 || wd === 6) && r() < 0.6) add(day, 'schwimmen', 19, 50, 1.5 + r() * 1.2, 'Schwimmen', { sources: ['strava'] });
    if ((wd === 1 || wd === 4) && r() < 0.55) add(day, 'kraft', 7, 55, null, wd === 1 ? 'Oberkörper' : 'Beine & Core', { sources: ['whoop', 'manual'] });
    if (wd === 7 && r() < 0.3) add(day, 'rad', 10, 120 + Math.floor(r() * 60), 45 + r() * 30, r() < .5 ? 'Indoor Fahrrad' : 'Fahrrad', { subtype: 'rolle' });
  }
  injuries.push({ id: 'demo-i1', body_part: 'Wade', side: 'links', severity: 1, start_day: addDays(today, -5), end_day: null, note: 'Zieht beim Antritt',
    injury_updates: [5, 4, 2, 1].map(n => ({ day: addDays(today, -n), trend: n === 4 ? 'gleich' : null, severity: null, note: null, exercises: n !== 4 })) });
  injuries.push({ id: 'demo-i2', body_part: 'Knie', side: 'rechts', severity: 2, start_day: `${year}-09-20`, end_day: `${year}-10-25`, note: 'Nach Zweikampf', injury_updates: [] });
  journal.push({ id: 'demo-j1', day: today, text: 'Beine schwer vom Spiel, trotzdem locker gelaufen.', mood: 4, energy: 3, sleep_feel: 3, tags: ['müde'] });
  // Kraft: Katalog, zwei Vorlagen, Sätze mit langsamer Steigerung
  const exercises = DEFAULT_EXERCISES.map((e, i) => ({ ...e, id: `demo-e${i}` }));
  const exId = n => exercises.find(e => e.name === n).id;
  const PLANS = {
    'Oberkörper': [['Bankdrücken', 55, 8], ['Klimmzüge', 0, 8], ['Schulterdrücken', 16, 10], ['Rudern Langhantel', 50, 10]],
    'Beine & Core': [['Kniebeugen', 70, 6], ['Rumänisches Kreuzheben', 60, 8], ['Nordic Curls', 0, 5], ['Copenhagen Plank', 0, 6]]
  };
  const templates = Object.entries(PLANS).map(([name, list], i) => ({ id: `demo-t${i}`, name, template_exercises: list.map(([n], position) => ({ exercise_id: exId(n), position, target_sets: 3 })) }));
  const sets = [];
  sessions.filter(s => PLANS[s.title]).forEach(s => {
    const progress = (Date.parse(s.start_at) - Date.parse(`${year}-01-01`)) / (365 * 86400000);
    let ts = Date.parse(s.start_at) + 5 * 60000;
    PLANS[s.title].forEach(([n, kg, reps]) => {
      for (let k = 1; k <= 3; k++) {
        ts += 150000;
        sets.push({ id: `demo-s${sets.length}`, activity_id: s.id, exercise_id: exId(n), set_no: k, is_warmup: false,
          weight_kg: kg ? Math.round((kg * (1 + 0.2 * progress)) / 2.5) * 2.5 : null,
          reps: kg ? reps - (k === 3 ? 1 : 0) : reps + Math.round(progress * 4) - (k === 3 ? 1 : 0), done_at: new Date(ts).toISOString() });
      }
    });
  });

  // Recovery-Verlauf (WHOOP-ähnlich), letzter Tag = heute wie bisher
  const recoveryRows = [];
  for (let i = 364; i >= 0; i--) {
    const day = addDays(today, -i), wave = Math.sin(i / 9);
    recoveryRows.push({ day, recovery_score: Math.round(60 + wave * 15 + (r() - 0.5) * 25), hrv_ms: Math.round(70 + wave * 8 + (r() - 0.5) * 14),
      rhr: Math.round(49 - wave * 2 + (r() - 0.5) * 4), sleep_hours: +(7.2 + (r() - 0.5) * 1.6).toFixed(1),
      sleep_performance: Math.round(78 + (r() - 0.5) * 24), day_strain: +(9 + wave * 3 + (r() - 0.5) * 6).toFixed(1) });
    const last = recoveryRows.at(-1);
    if (i < 60) last.rhr_sleep = +(last.rhr + 3.5 + (r() - 0.5) * 2.4).toFixed(1);   // eigene Rechnung erst seit kurzem
  }
  Object.assign(recoveryRows.at(-1), { recovery_score: 64, hrv_ms: 71, rhr: 49 });

  // Garmin-Tageswerte (VO2max, Wettkampfprognose), alle zwei Wochen ein Wert
  const garminRows = [];
  for (let i = 112; i >= 0; i -= 14) {
    const f = 1 + i / 2000;
    garminRows.push({ day: addDays(today, -i), vo2max: +(53.5 - i / 80).toFixed(1), race_5k_s: Math.round(1205 * f), race_10k_s: Math.round(2515 * f), race_hm_s: Math.round(5590 * f), race_m_s: Math.round(11880 * f) });
  }

  return { strength: { exercises, templates, sets }, sessions, statuses, journal, injuries, recovery: recoveryRows.at(-1), recoveryRows, garminRows };
}

export const demoToday = () => localDay(new Date());
