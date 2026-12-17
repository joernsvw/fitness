// Wochenfortschritt wie bei Strava („Fortschritt"): Wochensummen je Sportart, plus eigener Ruhepuls aus der Schlaf-Herzfrequenz.
import { addDays, weekStart } from './dates.js';

/** Welche Größe eine Sportart im Diagramm zeigt: Strecke bei Ausdauer mit Distanz, sonst Zeit. */
export const METRIC = { laufen: 'distance', rad: 'distance', schwimmen: 'distance', fussball: 'duration', kraft: 'duration', sonstiges: 'duration' };

/**
 * Wochensummen (Montag bis Sonntag), älteste zuerst, die laufende Woche zuletzt.
 * @param sessions [{ day, category, duration_s, distance_m }]
 * @param {{ today: string, weeks: number, cats: string[] }} opts
 * @returns {{ week: string, distance_m: number, duration_s: number, count: number, days: number }[]}
 */
export function weeklySeries(sessions, { today, weeks, cats }) {
  const last = weekStart(today), first = addDays(last, -7 * (weeks - 1));
  const byWeek = new Map();
  for (let i = 0; i < weeks; i++) byWeek.set(addDays(first, 7 * i), { week: addDays(first, 7 * i), distance_m: 0, duration_s: 0, count: 0, days: new Set() });
  const set = new Set(cats);
  for (const s of sessions) {
    if (!set.has(s.category) || s.day < first || s.day > addDays(last, 6)) continue;
    const w = byWeek.get(weekStart(s.day));
    w.distance_m += Number(s.distance_m) || 0;
    w.duration_s += Number(s.duration_s) || 0;
    w.count++;
    w.days.add(s.day);
  }
  return [...byWeek.values()].map(w => ({ ...w, days: w.days.size }));
}

/**
 * Ruhepuls über den ganzen Schlaf (eigene Rechnung, Idee von Jörn):
 * alle Werte im Schlaffenster, davon die niedrigere Hälfte; die tiefsten 5 % dieser Hälfte fliegen als Ausreißer raus;
 * der Mittelwert des Rests ist der Ruhepuls der Nacht.
 * @param {number[]} bpm Herzfrequenzwerte im Schlaf (z. B. alle 2 Minuten)
 * @param {{ min?: number }} [opts] mindestens so viele gültige Werte, sonst null
 * @returns {{ value: number, used: number, total: number } | null}
 */
export function sleepRestingHr(bpm, { min = 30 } = {}) {
  const v = bpm.map(Number).filter(x => Number.isFinite(x) && x >= 25 && x <= 200).sort((a, b) => a - b);
  if (v.length < min) return null;
  const half = v.slice(0, Math.ceil(v.length / 2));
  const cut = Math.floor(half.length * 0.05);
  const rest = half.slice(cut);
  const value = Math.round(rest.reduce((a, b) => a + b, 0) / rest.length * 10) / 10;
  return { value, used: rest.length, total: v.length };
}

/** Gleitender Mittelwert (für eine ruhigere Trendlinie), null-Werte werden übersprungen. */
export function rolling(values, n = 7) {
  return values.map((_, i) => {
    const win = values.slice(Math.max(0, i - n + 1), i + 1).filter(x => x != null);
    return win.length ? win.reduce((a, b) => a + b, 0) / win.length : null;
  });
}
