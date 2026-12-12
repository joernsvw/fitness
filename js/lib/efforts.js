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
