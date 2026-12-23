// Aktuelle Laufform: Schwelle, Prognosen und Tempobereiche aus dem, was er zuletzt wirklich gelaufen ist.
// Quellen: Strava best_efforts, schnellste Teilstücke von Garmin (raw.bestzeiten) und ganze Läufe. Läuft in Node und den Edge Functions.
import { localDay } from './dates.js';
import { EFFORT_DIST, fmtEffort, predictRaces } from './efforts.js';

const RIEGEL = 1.06;
const DAY = 86400000;
const MAX_MPS = 1000 / 165;                 // schneller als 2:45/km ab 1 Meile = Messfehler (GPS, falsche Zeit)
const NAMES = Object.keys(EFFORT_DIST);

/** Sekunden pro km → „3:53/km" */
export const fmtPace = s => { const r = Math.round(s); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}/km`; };

/** Tempo in s/km aus Strecke und Gesamtzeit, sonst null */
export const paceOf = a => (Number(a.distance_m) >= 500 && Number(a.duration_s) > 0 ? Number(a.duration_s) / (Number(a.distance_m) / 1000) : null);

const plausible = (m, s) => m > 0 && s > 0 && (m < 1600 || m / s <= MAX_MPS);

/**
 * Alle bekannten Leistungen als { name, meters, elapsed_s, start_at, quelle, lauf }.
 * name ist die Standarddistanz oder null (ganzer Lauf über eine andere Strecke).
 * @param {any[]} runs  activities (source garmin/strava, category laufen)
 * @param {any[]} efforts  best_efforts-Zeilen von Strava
 */
export function runEfforts(runs, efforts = []) {
  const out = [];
  for (const e of efforts) {
    const meters = EFFORT_DIST[e.name], s = Number(e.elapsed_s);
    if (plausible(meters, s)) out.push({ name: e.name, meters, elapsed_s: s, start_at: e.start_at, quelle: 'Strava' });
  }
  for (const a of runs) {
    const base = { start_at: a.start_at, quelle: a.source === 'garmin' ? 'Garmin' : 'Strava', lauf: a.name || undefined };
    for (const [name, s] of Object.entries(a.raw?.bestzeiten || {})) {
      if (plausible(EFFORT_DIST[name], Number(s))) out.push({ ...base, name, meters: EFFORT_DIST[name], elapsed_s: Number(s) });
    }
    const m = Number(a.distance_m), s = Number(a.duration_s);
    if (m < 1600 || !plausible(m, s)) continue;
    // Lauf knapp über einer Standarddistanz (5,02 km im Wettkampf) zählt als diese Distanz, Zeit anteilig
    const name = NAMES.find(n => m >= EFFORT_DIST[n] && m <= EFFORT_DIST[n] * 1.02) || null;
    const meters = name ? EFFORT_DIST[name] : m;
    out.push({ ...base, name, meters, elapsed_s: Math.round(s * meters / m), ganzer_lauf: true });
  }
  return out;
}

/** Tempo (s/km), das nach Riegel genau 60 Minuten zu halten wäre */
export const hourPace = e => 3600 / (e.meters * Math.pow(3600 / e.elapsed_s, 1 / RIEGEL) / 1000);

/** Schwelle = Stundentempo aus der stärksten Leistung ab 3 km. Erst die letzten 90 Tage, sonst 180. */
export function threshold(efforts, now = new Date()) {
  for (const days of [90, 180]) {
    const since = now.getTime() - days * DAY;
    let best = null;
    for (const e of efforts) {
      const t = Date.parse(e.start_at);
      if (e.meters < 3000 || t < since || t > now.getTime()) continue;
      const pace = hourPace(e);
      if (!best || pace < best.pace) best = { pace, days, from: e };
    }
    if (best) return best;
  }
  return null;
}

/**
 * Schnellste Zeiten einer Standarddistanz; derselbe Lauf aus mehreren Quellen zählt einmal, Strava-Messung vor ganzem Lauf
 * @param {any[]} efforts
 * @param {string} name
 * @param {{ year?: number, limit?: number }} [opts]
 */
export function bestTimes(efforts, name, { year, limit = 5 } = {}) {
  const rank = e => (e.ganzer_lauf ? 2 : e.quelle === 'Strava' ? 0 : 1);
  const kept = [];
  for (const e of efforts.filter(x => x.name === name && (!year || localDay(new Date(x.start_at)).startsWith(String(year)))).sort((a, b) => rank(a) - rank(b))) {
    if (!kept.some(k => Math.abs(Date.parse(k.start_at) - Date.parse(e.start_at)) < 10 * 60000)) kept.push(e);
  }
  return kept.sort((a, b) => a.elapsed_s - b.elapsed_s).slice(0, limit);
}

/** Nur ernsthafte Leistungen: ein lockerer 10-km-Lauf ist weder Bestzeit noch Grundlage einer Prognose. */
const hard = (e, t, tol) => !t || hourPace(e) <= t.pace * tol;

/** Prognosen aus harten Leistungen; ohne passende (z. B. Marathon ohne schnellen 10er) fehlt die Distanz lieber */
export function predictions(efforts, now = new Date()) {
  const t = threshold(efforts, now);
  return predictRaces(efforts.filter(e => e.name && hard(e, t, 1.05)), { now, days: t?.days || 180 });
}

/** Leistungen, die als Bestzeit gelten können: gemessene Teilstücke immer, ganze Läufe nur, wenn sie schnell waren */
export const recordEfforts = (efforts, now = new Date()) => {
  const t = threshold(efforts, now);
  return efforts.filter(e => !e.ganzer_lauf || hard(e, t, 1.1));
};

const median = v => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

const source = e => `${e.name || `${Math.round(e.meters / 100) / 10} km`} in ${fmtEffort(e.elapsed_s)} am ${localDay(new Date(e.start_at))} (${e.quelle})`;

/** Kompakte Lauf-Stats für den Coach. null, wenn es keine Läufe gibt. */
export function runForm(runs, best = [], now = new Date()) {
  const efforts = runEfforts(runs, best);
  if (!efforts.length) return null;
  const since = d => now.getTime() - d * DAY;
  const t = threshold(efforts, now);
  const pred = predictions(efforts, now);
  const p = n => pred.find(x => x.target === n);
  const out = { stand: localDay(now) };
  if (t) {
    out.schwelle = { tempo: fmtPace(t.pace), grundlage: source(t.from) };
    const recent = runs.filter(a => Date.parse(a.start_at) >= since(42) && Number(a.distance_m) >= 4000)
      .map(a => ({ pace: paceOf(a), hr: Number(a.hr_avg) || null })).filter(a => a.pace > t.pace * 1.18 && a.pace < t.pace * 1.7);
    if (recent.length >= 3) {
      const hr = recent.map(a => a.hr).filter(Boolean);
      out.lockere_laeufe = { tempo: fmtPace(median(recent.map(a => a.pace))), puls: hr.length ? Math.round(median(hr)) : undefined, anzahl_6_wochen: recent.length };
    }
    const k5 = p('5k');
    if (k5) out.intervall_tempo_5k = fmtPace(k5.seconds / 5);
  }
  out.prognosen = pred.map(x => ({ distanz: x.target, zeit: fmtEffort(x.seconds), grundlage: `${x.from.name} in ${fmtEffort(x.from.elapsed_s)} am ${localDay(new Date(x.from.start_at))}` }));
  const year = recordEfforts(efforts, now).filter(e => Date.parse(e.start_at) >= since(365));
  out.bestzeiten_12_monate = Object.fromEntries(['1k', '5k', '10k', 'Half-Marathon', 'Marathon'].map(n => [n, bestTimes(year, n, { limit: 1 })[0]]).filter(x => x[1])
    .map(([n, e]) => [n, `${fmtEffort(e.elapsed_s)} am ${localDay(new Date(e.start_at))} (${e.quelle}${e.ganzer_lauf ? ', ganzer Lauf' : ''})`]));
  const hrMax = Math.max(0, ...runs.filter(a => Date.parse(a.start_at) >= since(365)).map(a => Number(a.hr_max) || 0));
  if (hrMax) out.hoechster_puls_12_monate = hrMax;
  return out;
}
