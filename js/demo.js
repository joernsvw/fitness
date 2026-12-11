// Synthetische Demo-Daten (keine echten Trainingsdaten, das Repo ist öffentlich).
// Muster grob wie Jörns Woche: Di/Do Fußballtraining, Fr Spiel, viel Laufen, Schwimmen, Kraft.
import { addDays, weekday, localDay } from './lib/dates.js';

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
  injuries.push({ id: 'demo-i1', body_part: 'Wade', side: 'links', severity: 1, start_day: addDays(today, -5), end_day: null, note: 'Zieht beim Antritt', injury_updates: [] });
  injuries.push({ id: 'demo-i2', body_part: 'Knie', side: 'rechts', severity: 2, start_day: `${year}-09-20`, end_day: `${year}-10-25`, note: 'Nach Zweikampf', injury_updates: [] });
  journal.push({ id: 'demo-j1', day: today, text: 'Beine schwer vom Spiel, trotzdem locker gelaufen.', mood: 4, energy: 3, sleep_feel: 3, tags: ['müde'] });
  return { sessions, statuses, journal, injuries, recovery: { day: today, recovery_score: 64, hrv_ms: 71, rhr: 49 } };
}

export const demoToday = () => localDay(new Date());
