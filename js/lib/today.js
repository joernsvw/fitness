// Bausteine für die Heute-Ansicht: Wochenleiste und Recovery im Vergleich zum eigenen Schnitt.
import { addDays, weekStart } from './dates.js';
import { CATEGORY_KEYS } from './sports.js';

const WD = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/**
 * Sieben Tage ab Montag: welche Sportarten, welcher Status, ob vergangen/heute/zukünftig.
 * kind: 'done' (Training), 'status' (Krank, Kater …), 'rest' (vergangen, nichts), 'open' (heute, noch nichts), 'future'.
 */
export function weekStrip(map, today, sel = today) {
  const start = weekStart(sel);
  return WD.map((label, i) => {
    const day = addDays(start, i);
    const d = map.get(day);
    const cats = d ? CATEGORY_KEYS.filter(c => d.cats.has(c)) : [];
    let kind;
    if (cats.length) kind = 'done';
    else if (day > today) kind = 'future';
    else if (day === today) kind = d?.status && d.status !== 'nichts' ? 'status' : 'open';
    else kind = d?.status && d.status !== 'nichts' ? 'status' : 'rest';
    return { day, label, cats, status: d?.status || null, kind, isToday: day === today, isSel: day === sel };
  });
}

/** Aktive Tage dieser Woche bis heute. */
export const weekActive = strip => strip.filter(x => x.kind === 'done').length;

/**
 * Letzter Wert im Vergleich zum Schnitt der 7 Tage davor (wie WHOOP/Garmin: „über/unter deinem Normalbereich").
 * rows: aufsteigend nach Tag. Gibt { value, avg, diff, pct } oder null.
 */
export function vsBaseline(rows, key, days = 7) {
  const withVal = rows.filter(r => r[key] != null && Number.isFinite(Number(r[key])));
  if (!withVal.length) return null;
  const last = withVal.at(-1);
  const before = withVal.slice(0, -1).filter(r => r.day >= addDays(last.day, -days)).map(r => Number(r[key]));
  const value = Number(last[key]);
  if (before.length < 3) return { value, avg: null, diff: null, pct: null };
  const avg = before.reduce((a, b) => a + b, 0) / before.length;
  return { value, avg, diff: value - avg, pct: avg ? (value - avg) / avg * 100 : null };
}

/** Recovery-Farbe wie WHOOP: grün ab 67, gelb ab 34, sonst rot. */
export const recoveryZone = score => score == null ? 'none' : score >= 67 ? 'green' : score >= 34 ? 'yellow' : 'red';
