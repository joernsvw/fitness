// Bestleistungen (Strava best_efforts): Umwandlung und Auswertung. Läuft im Browser und in den Edge Functions.

/** Strava-Namen der Standarddistanzen */
export const EFFORT_NAMES = ['400m', '1/2 mile', '1k', '1 mile', '2 mile', '5k', '10k', '15k', '10 mile', '20k', 'Half-Marathon', 'Marathon'];

/** Freie Eingabe („5 km", „5000", „Halbmarathon", „HM") → Strava-Name oder null */
export function effortName(input) {
  const s = String(input ?? '').toLowerCase().replace(/\s+/g, '').replace(',', '.');
  if (!s) return null;
  const direct = EFFORT_NAMES.find(n => n.toLowerCase().replace(/\s+/g, '') === s);
  if (direct) return direct;
  if (/^(hm|halbmarathon|half(-)?marathon|21(\.1)?(km|k)?)$/.test(s)) return 'Half-Marathon';
  if (/^(m|marathon|42(\.2)?(km|k)?)$/.test(s)) return 'Marathon';
  if (/^(meile|1meile|mile)$/.test(s)) return '1 mile';
  if (/^(2meilen|2miles)$/.test(s)) return '2 mile';
  if (/^(10meilen|10miles)$/.test(s)) return '10 mile';
  let m = s.match(/^(\d+(?:\.\d+)?)(km|k)$/);
  if (m) { const km = Number(m[1]); const n = km === 1 ? '1k' : `${km}k`; return EFFORT_NAMES.includes(n) ? n : null; }
  m = s.match(/^(\d+)m?$/);
  if (m) {
    const meters = Number(m[1]);
    const map = { 400: '400m', 1000: '1k', 5000: '5k', 10000: '10k', 15000: '15k', 20000: '20k' };
    return map[meters] || null;
  }
  return null;
}

/**
 * @typedef {{ activity_external_id: string, name: string, distance_m: number|null, elapsed_s: number, moving_s: number|null, start_at: string, pr_rank: number|null }} EffortRow
 */

/** Strava-Aktivitätsdetail → best_efforts-Zeilen (ohne user_id)
 * @param {any} a
 * @returns {EffortRow[]} */
export function stravaBestEfforts(a) {
  const id = String(a?.id_str || a?.id || '');
  if (!id || !Array.isArray(a?.best_efforts)) return [];
  const seen = new Set();
  return a.best_efforts
    .filter(e => e && e.name && Number(e.elapsed_time) > 0)
    .filter(e => !seen.has(e.name) && seen.add(e.name))
    .map(e => ({
      activity_external_id: id,
      name: String(e.name),
      distance_m: Number(e.distance) || null,
      elapsed_s: Math.round(Number(e.elapsed_time)),
      moving_s: Number(e.moving_time) ? Math.round(Number(e.moving_time)) : null,
      start_at: new Date(e.start_date || a.start_date).toISOString(),
      pr_rank: e.pr_rank ? Number(e.pr_rank) : null
    }));
}

/** Sekunden → „18:08" oder „1:32:05" */
export function fmtEffort(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.round(s % 60);
  const pad = n => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/**
 * Schnellste Zeiten je Distanz, optional nur ein Jahr (UTC-Jahr; Silvester-Läufe um Mitternacht sind egal)
 * @template {{ name: string, elapsed_s: number, start_at: string }} T
 * @param {T[]} rows
 * @param {string} name
 * @param {{ year?: number, limit?: number }} [opts]
 * @returns {T[]}
 */
export function topEfforts(rows, name, { year, limit = 5 } = {}) {
  return rows
    .filter(r => r.name === name && (!year || new Date(r.start_at).getUTCFullYear() === Number(year)))
    .sort((a, b) => a.elapsed_s - b.elapsed_s || String(a.start_at).localeCompare(String(b.start_at)))
    .slice(0, limit);
}

/** Strecke je Strava-Name in Metern */
export const EFFORT_DIST = {
  '400m': 400, '1/2 mile': 804.67, '1k': 1000, '1 mile': 1609.34, '2 mile': 3218.69, '5k': 5000, '10k': 10000,
  '15k': 15000, '10 mile': 16093.4, '20k': 20000, 'Half-Marathon': 21097.5, 'Marathon': 42195
};

/**
 * Prognose nach Riegel (t2 = t1 · (d2/d1)^1,06) aus den Bestleistungen der letzten `days` Tage.
 * Grundlage sind nur Strecken ab 1 Meile und mindestens einem Fünftel der Zielstrecke; die schnellste Hochrechnung zählt.
 * @returns {{ target: string, seconds: number, from: { name: string, elapsed_s: number, start_at: string } }[]}
 */
export function predictRaces(rows, { now = new Date(), days = 180, targets = ['5k', '10k', 'Half-Marathon', 'Marathon'] } = {}) {
  const since = now.getTime() - days * 86400000;
  const recent = rows.filter(r => EFFORT_DIST[r.name] >= 1609 && Number(r.elapsed_s) > 0 && Date.parse(r.start_at) >= since && Date.parse(r.start_at) <= now.getTime());
  const out = [];
  for (const target of targets) {
    const d2 = EFFORT_DIST[target];
    let best = null;
    for (const r of recent) {
      const d1 = EFFORT_DIST[r.name];
      if (d1 < d2 / 5) continue;
      const seconds = Math.round(r.elapsed_s * Math.pow(d2 / d1, 1.06));
      if (!best || seconds < best.seconds) best = { target, seconds, from: { name: r.name, elapsed_s: r.elapsed_s, start_at: r.start_at } };
    }
    if (best) out.push(best);
  }
  return out;
}

/**
 * Verlauf einer Distanz: alle Zeiten nach Datum, mit Markierung, wann eine neue Bestzeit fiel.
 * @returns {{ points: { start_at: string, elapsed_s: number, pr: boolean }[], byYear: { year: number, best: object, runs: object[] }[] }}
 */
export function effortHistory(rows, name) {
  const list = rows.filter(r => r.name === name && Number(r.elapsed_s) > 0)
    .sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
  let best = Infinity;
  const points = list.map(r => {
    const pr = r.elapsed_s < best;
    if (pr) best = r.elapsed_s;
    return { ...r, pr };
  });
  const years = new Map();
  for (const r of list) {
    const y = new Date(r.start_at).getUTCFullYear();
    if (!years.has(y)) years.set(y, []);
    years.get(y).push(r);
  }
  const byYear = [...years.entries()].sort((a, b) => b[0] - a[0]).map(([year, runs]) => {
    const sorted = runs.slice().sort((a, b) => a.elapsed_s - b.elapsed_s);
    return { year, best: sorted[0], runs: runs.slice().sort((a, b) => String(b.start_at).localeCompare(String(a.start_at))) };
  });
  return { points, byYear };
}
