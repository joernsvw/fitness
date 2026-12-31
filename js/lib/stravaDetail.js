// Strava-Antworten für den Coach eindampfen: nur was für Trainingsfragen zählt, kompakt und auf Deutsch.
import { fmtEffort } from './efforts.js';

const RIDE = /ride|bike|cycl/i;
const round = (v, d = 1) => (v == null || !Number.isFinite(Number(v)) ? undefined : Math.round(Number(v) * 10 ** d) / 10 ** d);
const dur = s => (Number(s) > 0 ? fmtEffort(Math.round(Number(s))) : undefined);

/** m/s → „5:12/km" (Laufen/Gehen/Schwimmen) oder „28,4 km/h" (Rad) */
export function tempo(mps, sport = '') {
  const v = Number(mps);
  if (!(v > 0)) return undefined;
  if (RIDE.test(sport)) return `${String(round(v * 3.6)).replace('.', ',')} km/h`;
  const s = Math.round(1000 / v);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}/km`;
}

/**
 * Aktivitätsdetail (+ optional Zonen-Antwort) → kompaktes Objekt.
 * @param {any} a  GET /activities/{id}
 * @param {any[]} [zones]  GET /activities/{id}/zones
 */
export function compactDetail(a, zones) {
  const sport = a.sport_type || a.type || '';
  const out = {
    id: String(a.id_str || a.id), name: a.name, sport, start: a.start_date_local || a.start_date,
    km: round(Number(a.distance) / 1000, 2), zeit: dur(a.elapsed_time), bewegt: dur(a.moving_time),
    tempo: tempo(a.average_speed, sport), puls: a.average_heartrate ? Math.round(a.average_heartrate) : undefined,
    puls_max: a.max_heartrate || undefined, hoehenmeter: round(a.total_elevation_gain, 0),
    watt: a.average_watts ? Math.round(a.average_watts) : undefined, kalorien: a.calories ? Math.round(a.calories) : undefined,
    kadenz: a.average_cadence ? Math.round(RIDE.test(sport) ? a.average_cadence : a.average_cadence * 2) : undefined,
    anstrengung: a.perceived_exertion ?? undefined, beschreibung: a.description || undefined,
    geraet: a.device_name || undefined, schuh_rad: a.gear?.name || undefined, indoor: a.trainer || undefined
  };
  if (Array.isArray(a.splits_metric) && a.splits_metric.length > 1) {
    out.splits = a.splits_metric.slice(0, 60).map(s => ({
      km: s.split, m: Math.round(s.distance), zeit: dur(s.elapsed_time), tempo: tempo(s.average_speed, sport),
      puls: s.average_heartrate ? Math.round(s.average_heartrate) : undefined, hm: round(s.elevation_difference, 0)
    }));
  }
  if (Array.isArray(a.laps) && a.laps.length > 1) {
    out.runden = a.laps.slice(0, 60).map(l => ({
      nr: l.lap_index, name: l.name, km: round(Number(l.distance) / 1000, 2), zeit: dur(l.elapsed_time),
      tempo: tempo(l.average_speed, sport), puls: l.average_heartrate ? Math.round(l.average_heartrate) : undefined,
      watt: l.average_watts ? Math.round(l.average_watts) : undefined
    }));
  }
  if (Array.isArray(a.best_efforts) && a.best_efforts.length) {
    out.bestzeiten_im_lauf = Object.fromEntries(a.best_efforts.map(e => [e.name, `${fmtEffort(e.elapsed_time)}${e.pr_rank ? ` (PR-Rang ${e.pr_rank})` : ''}`]));
  }
  const hr = (zones || []).find(z => z.type === 'heartrate');
  if (hr?.distribution_buckets?.length) {
    out.pulszonen = hr.distribution_buckets.map((b, i) => ({
      zone: i + 1, bereich: b.max > 0 && b.max < 250 ? `${b.min}–${b.max}` : `ab ${b.min}`, min: Math.round(b.time / 60)
    }));
  }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** GET /athletes/{id}/stats → Summen je Sportart (letzte 4 Wochen, Jahr, gesamt) */
export function compactStats(st) {
  const tot = t => (t && t.count ? { anzahl: t.count, km: Math.round(t.distance / 1000), stunden: Math.round(t.moving_time / 3600), hm: Math.round(t.elevation_gain || 0) } : undefined);
  const out = {};
  for (const [key, label] of [['run', 'laufen'], ['ride', 'rad'], ['swim', 'schwimmen']]) {
    const v = { letzte_4_wochen: tot(st[`recent_${key}_totals`]), dieses_jahr: tot(st[`ytd_${key}_totals`]), gesamt: tot(st[`all_${key}_totals`]) };
    if (v.letzte_4_wochen || v.dieses_jahr || v.gesamt) out[label] = v;
  }
  if (st.biggest_ride_distance) out.laengste_radfahrt_km = Math.round(st.biggest_ride_distance / 1000);
  return out;
}

/** activities-Zeile (source strava, raw = Listen-Objekt) → Suchtreffer */
export function compactListItem(r) {
  const a = r.raw || {};
  const sport = r.sport_type || a.sport_type || '';
  const out = {
    id: r.external_id, start: a.start_date_local || r.start_at, name: r.name, sport,
    km: r.distance_m ? round(r.distance_m / 1000, 2) : undefined, zeit: dur(r.duration_s), tempo: tempo(a.average_speed, sport),
    puls: r.hr_avg || undefined, hm: round(a.total_elevation_gain, 0), indoor: a.trainer || undefined
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/**
 * GET /activities/{id}/streams (key_by_type) → Verlauf in gleich langen Zeitabschnitten.
 * Tempo = Strecke/Zeit des Abschnitts, Puls/Watt = Mittel über die Zeit. Lange Lücken (Pause der Aufzeichnung) zählen beim Tempo mit.
 * @param {any} st
 * @param {string} sport
 * @param {{ von?: number, bis?: number, teile?: number }} [opts]  von/bis in Minuten seit Start
 */
export function compactStreams(st, sport = '', { von, bis, teile = 30 } = {}) {
  const t = st?.time?.data || [];
  if (t.length < 2) return [];
  const from = Math.max(t[0], (von || 0) * 60), to = Math.min(t[t.length - 1], bis > 0 ? bis * 60 : Infinity);
  if (!(to > from)) return [];
  const step = Math.max(10, Math.ceil((to - from) / Math.max(1, Math.min(60, teile))));
  const mmss = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  const out = [];
  let i = t.findIndex(x => x >= from);
  while (i < t.length - 1 && t[i] < to) {
    const end = Math.min(to, t[i] + step);
    let j = i + 1;
    while (j < t.length - 1 && t[j] < end) j++;
    const mean = key => {
      const d = st[key]?.data;
      if (!d) return undefined;
      let sum = 0, w = 0;
      for (let k = i + 1; k <= j; k++) if (d[k] != null) { sum += d[k] * (t[k] - t[k - 1]); w += t[k] - t[k - 1]; }
      return w ? sum / w : undefined;
    };
    const dist = st.distance?.data, alt = st.altitude?.data, cad = mean('cadence');
    const seg = {
      von: mmss(t[i]), bis: mmss(t[j]),
      km: dist ? round(dist[j] / 1000, 2) : undefined,
      tempo: dist ? tempo((dist[j] - dist[i]) / (t[j] - t[i]), sport) : undefined,
      puls: round(mean('heartrate'), 0), watt: round(mean('watts'), 0),
      kadenz: cad ? Math.round(/run/i.test(sport) ? cad * 2 : cad) : undefined,
      hoehe: alt ? round(alt[j], 0) : undefined
    };
    for (const k of Object.keys(seg)) if (seg[k] === undefined) delete seg[k];
    out.push(seg);
    i = j;
  }
  return out;
}
