// Serien und Ruhetage im Detail: wann, wie lang, was an den Tagen lief.
import { addDays, yearDays } from './dates.js';
import { isActive } from './stats.js';

/**
 * Alle Serien (zusammenhängende aktive Tage) eines Zeitraums, längste zuerst.
 * Ein heute noch offener Tag beendet die laufende Serie nicht.
 * @returns {{ start: string, end: string, days: number, current: boolean }[]}
 */
export function streakRuns(dayMap, { from, to, today }) {
  const runs = [];
  let cur = null;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (isActive(dayMap.get(d))) {
      if (!cur) cur = { start: d, end: d, days: 0 };
      cur.end = d; cur.days++;
    } else if (cur && !(d === today)) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  const lastActive = isActive(dayMap.get(today)) ? today : addDays(today, -1);
  for (const r of runs) r.current = r.end === lastActive && to >= lastActive;
  return runs.sort((a, b) => b.days - a.days || b.end.localeCompare(a.end));
}

/** Tage einer Serie mit Sportarten (für die Detailansicht). */
export function runDays(dayMap, run) {
  const out = [];
  for (let d = run.start; d <= run.end; d = addDays(d, 1)) {
    const x = dayMap.get(d);
    out.push({ day: d, cats: x ? [...x.cats] : [], duration_s: x?.duration_s || 0, distance_m: x?.distance_m || 0, status: x?.status || null });
  }
  return out;
}

/**
 * Ruhetage eines Jahres bis `today`, mit Grund. Ruhetag = Tag ohne Einheit (wie computeStats, heute zählt mit).
 * @returns {{ days: { day: string, status: string|null, note: string|null }[], byMonth: { month: number, total: number, byStatus: object }[] }}
 */
export function restDays(dayMap, { year, today }) {
  const days = yearDays(year).filter(d => d <= today)
    .filter(d => !isActive(dayMap.get(d)))
    .map(d => ({ day: d, status: dayMap.get(d)?.status || null, note: dayMap.get(d)?.note || null }));
  const byMonth = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, total: 0, byStatus: {} }));
  for (const r of days) {
    const m = byMonth[Number(r.day.slice(5, 7)) - 1];
    m.total++;
    const k = r.status || 'ohne';
    m.byStatus[k] = (m.byStatus[k] || 0) + 1;
  }
  return { days, byMonth };
}
