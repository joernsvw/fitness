// Wochen-Log (wie Strava „Du"): pro Woche sieben Tage als Blasen, Größe nach Dauer, Farbe nach Hauptsportart.
import { addDays, weekStart } from './dates.js';
import { filterCategories } from './stats.js';

/**
 * @param dayMap Map aus buildDayMap
 * @param {{ today: string, weeks?: number, filter?: string[] }} opts
 * @returns {{ start: string, end: string, duration_s: number, distance_m: number, active: number,
 *   days: { day: string, future: boolean, duration_s: number, distance_m: number, main: string|null, cats: string[], size: number }[] }[]}
 *   neueste Woche zuerst; size 0..1 relativ zum längsten Tag im Log
 */
export function weekLog(dayMap, { today, weeks = 8, filter = [] }) {
  const cats = filterCategories(filter);
  const out = [];
  let ws = weekStart(today), maxDay = 0;
  for (let i = 0; i < weeks; i++) {
    const w = { start: ws, end: addDays(ws, 6), duration_s: 0, distance_m: 0, active: 0, days: [] };
    for (let k = 0; k < 7; k++) {
      const day = addDays(ws, k);
      const d = dayMap.get(day);
      let duration_s = 0, distance_m = 0, main = null, mainS = -1;
      const dc = [];
      for (const [c, v] of Object.entries(d?.byCat || {})) {
        if (!cats.has(c)) continue;
        dc.push(c);
        duration_s += v.duration_s; distance_m += v.distance_m;
        if (v.duration_s > mainS) { mainS = v.duration_s; main = c; }
      }
      if (dc.length) w.active++;
      w.duration_s += duration_s; w.distance_m += distance_m;
      maxDay = Math.max(maxDay, duration_s);
      w.days.push({ day, future: day > today, duration_s, distance_m, main, cats: dc, size: 0 });
    }
    out.push(w);
    ws = addDays(ws, -7);
  }
  for (const w of out) for (const d of w.days) d.size = d.main ? (maxDay ? Math.max(0.15, d.duration_s / maxDay) : 0.5) : 0;
  return out;
}

/** Text in der Blase: Kilometer bei Strecke, sonst Minuten */
export function bubbleLabel(d) {
  if (!d.main) return '';
  if (d.distance_m >= 1000) return (Math.round(d.distance_m / 100) / 10).toString().replace('.', ',');
  if (d.duration_s >= 60) return `${Math.round(d.duration_s / 60)}'`;
  return '';
}
