// Trends: Recovery/HRV aus WHOOP, Umfang je Woche und Sportart, Belastung (akut/chronisch), Jahresvergleich.
// Reine Funktionen ohne DOM, damit sie in Node getestet werden können.
import { addDays, weekStart, yearDays } from './dates.js';
import { CATEGORY_KEYS, CARDIO } from './sports.js';
import { isActive } from './stats.js';

export const METRICS = {
  recovery_score: { label: 'Recovery', unit: '%', higherIsBetter: true, digits: 0 },
  hrv_ms: { label: 'HRV', unit: 'ms', higherIsBetter: true, digits: 0 },
  rhr: { label: 'Ruhepuls', unit: 'bpm', higherIsBetter: false, digits: 0 },
  sleep_hours: { label: 'Schlaf', unit: 'h', higherIsBetter: true, digits: 1 }
};

const avg = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const num = v => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

/**
 * Kennzahlen je Recovery-Metrik: letzter Wert, Schnitt 7 und 28 Tage (bis einschließlich today),
 * Abweichung 7 vs. 28 Tage in Prozent, Tageswerte der letzten `days` Tage für die Linie.
 * Bewertung: 'gut' / 'schlecht' / 'neutral' ab 5 % Abweichung, je nach Richtung der Metrik.
 */
export function recoveryTrends(rows = [], today, { days = 60 } = {}) {
  const byDay = new Map(rows.map(r => [r.day, r]));
  const out = {};
  for (const [key, meta] of Object.entries(METRICS)) {
    const window = n => {
      const xs = [];
      for (let i = 0; i < n; i++) { const v = num(byDay.get(addDays(today, -i))?.[key]); if (v != null) xs.push(v); }
      return xs;
    };
    const series = [];
    for (let i = days - 1; i >= 0; i--) { const d = addDays(today, -i); series.push({ day: d, value: num(byDay.get(d)?.[key]) }); }
    const lastRow = rows.filter(r => r.day <= today && num(r[key]) != null).sort((a, b) => b.day.localeCompare(a.day))[0];
    const a7 = avg(window(7)), a28 = avg(window(28));
    const delta = a7 != null && a28 ? (a7 - a28) / a28 * 100 : null;
    let rating = 'neutral';
    if (delta != null && Math.abs(delta) >= 5) rating = (delta > 0) === meta.higherIsBetter ? 'gut' : 'schlecht';
    out[key] = { ...meta, last: lastRow ? num(lastRow[key]) : null, lastDay: lastRow?.day || null, avg7: a7, avg28: a28, delta, rating, series };
  }
  return out;
}

/** Stunden je Woche (Montag) und Sportart für die letzten `weeks` Wochen. */
export function weeklyByCategory(dayMap, { today, weeks = 12 } = {}) {
  const out = [];
  let ws = weekStart(today);
  for (let i = 0; i < weeks; i++) {
    const byCat = Object.fromEntries(CATEGORY_KEYS.map(c => [c, 0]));
    let total = 0, km = 0, activeDays = 0;
    for (let k = 0; k < 7; k++) {
      const d = dayMap.get(addDays(ws, k));
      if (!d) continue;
      if (isActive(d)) activeDays++;
      for (const [c, v] of Object.entries(d.byCat)) {
        byCat[c] = (byCat[c] || 0) + v.duration_s;
        total += v.duration_s;
        if (CARDIO.includes(c)) km += v.distance_m / 1000;
      }
    }
    out.unshift({ week: ws, byCat, total_s: total, km, activeDays });
    ws = addDays(ws, -7);
  }
  return out;
}

/**
 * Belastung akut (letzte 7 Tage) gegen chronisch (Schnitt der letzten 28 Tage pro Woche), nach Trainingszeit.
 * Ratio > 1,5 = deutlich mehr als gewohnt, < 0,8 = deutlich weniger. Ohne 28-Tage-Basis: null.
 */
export function loadRatio(dayMap, today) {
  const sum = (from, n) => {
    let s = 0;
    for (let i = 0; i < n; i++) s += dayMap.get(addDays(from, -i))?.duration_s || 0;
    return s;
  };
  const acute = sum(today, 7);
  const chronic = sum(today, 28) / 4;
  if (!chronic) return { acute, chronic, ratio: null, level: 'unbekannt' };
  const ratio = acute / chronic;
  const level = ratio > 1.5 ? 'hoch' : ratio < 0.8 ? 'niedrig' : 'normal';
  return { acute, chronic, ratio, level };
}

/** Jahr bis heute gegen den gleichen Zeitraum im Vorjahr: aktive Tage, Ruhetage, Stunden, Lauf-km. */
export function yearToDate(dayMap, today) {
  const y = Number(today.slice(0, 4));
  const md = today.slice(5);
  const calc = year => {
    const end = `${year}-${md}`;   // 29.2. im Jahr ohne Schalttag endet einfach am 28.2.
    const days = yearDays(year).filter(d => d <= end);
    let active = 0, hours = 0, runKm = 0;
    for (const day of days) {
      const d = dayMap.get(day);
      if (isActive(d)) active++;
      if (d) { hours += d.duration_s / 3600; runKm += (d.byCat.laufen?.distance_m || 0) / 1000; }
    }
    return { days: days.length, active, rest: days.length - active, hours, runKm };
  };
  return { year: y, now: calc(y), prev: calc(y - 1) };
}
