// Garmin (Personal API) und Intervals.icu: reine Umwandlungen, getestet in Node, benutzt in den Edge Functions.
import { localDay } from './dates.js';
import { fmtEffort } from './efforts.js';
import { tempo } from './stravaDetail.js';

const num = v => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const int = v => (num(v) == null ? null : Math.round(Number(v)));

/** Garmin activityType.typeKey → { category, subtype } (gleiche Kategorien wie Strava/WHOOP) */
export function categorizeGarmin(typeKey = '', name = '') {
  const k = String(typeKey || '').toLowerCase();
  if (/soccer|football/.test(k) || /by Footbar/i.test(name)) return { category: 'fussball', subtype: null };
  if (/indoor_cycling|virtual_ride|spinning/.test(k)) return { category: 'rad', subtype: 'rolle' };
  if (/cycling|biking|bike|_ride\b|^ride/.test(k)) return { category: 'rad', subtype: null };
  if (/running|^run|treadmill|track/.test(k)) return { category: 'laufen', subtype: k.includes('treadmill') ? 'laufband' : null };
  if (/swim/.test(k)) return { category: 'schwimmen', subtype: null };
  if (/strength|weight|hiit/.test(k)) return { category: 'kraft', subtype: null };
  return { category: 'sonstiges', subtype: k || null };
}

/** Startzeit einer Garmin-Aktivität in ms (beginTimestamp, sonst startTimeGMT „YYYY-MM-DD HH:MM:SS" in UTC) */
function garminStart(a) {
  if (num(a.beginTimestamp)) return Number(a.beginTimestamp);
  const g = a.startTimeGMT || a.startTimeGmt;
  if (g) return Date.parse(String(g).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(g) ? '' : 'Z'));
  return NaN;
}

/** Schnellste Teilstücke aus der Garmin-Liste (fastestSplit_<Meter>) → { '5k': Sekunden, … }, {} wenn Garmin keine liefert */
const SPLIT_NAMES = { 1000: '1k', 1609: '1 mile', 5000: '5k', 10000: '10k', 21098: 'Half-Marathon', 42195: 'Marathon' };
export function garminBestSplits(a) {
  const out = {};
  for (const [m, name] of Object.entries(SPLIT_NAMES)) { const s = int(a[`fastestSplit_${m}`]); if (s > 0) out[name] = s; }
  return out;
}

/** Zeit je Pulszone in Minuten aus der Garmin-Liste (hrTimeInZone_1 … 5), null wenn nicht vorhanden */
function zoneMinutes(a) {
  const z = [1, 2, 3, 4, 5].map(i => num(a[`hrTimeInZone_${i}`]));
  return z.some(v => v != null) ? z.map(v => Math.round((v || 0) / 60)) : null;
}

/** Garmin-Aktivität (activitylist-service) → activities-Zeile. null, wenn keine Startzeit lesbar ist. */
export function garminToActivity(a) {
  const start = garminStart(a);
  if (!Number.isFinite(start) || a.activityId == null) return null;
  const typeKey = a.activityType?.typeKey || a.activityTypeDTO?.typeKey || '';
  const { category, subtype } = categorizeGarmin(typeKey, a.activityName);
  const elapsed = int(a.elapsedDuration) ?? int(a.duration) ?? 0;
  return {
    source: 'garmin',
    external_id: String(a.activityId),
    category, subtype,
    sport_type: typeKey || null,
    name: a.activityName || null,
    start_at: new Date(start).toISOString(),
    end_at: new Date(start + elapsed * 1000).toISOString(),
    duration_s: elapsed,
    moving_s: int(a.movingDuration),
    distance_m: num(a.distance) || null,
    hr_avg: int(a.averageHR),
    hr_max: int(a.maxHR),
    strain: null,
    calories: int(a.calories),
    zones: null,
    raw: {
      typeKey, vo2max: num(a.vO2MaxValue), aerobic_te: num(a.aerobicTrainingEffect), anaerobic_te: num(a.anaerobicTrainingEffect),
      training_load: num(a.activityTrainingLoad), elevation_gain: num(a.elevationGain), avg_cadence: num(a.averageRunningCadenceInStepsPerMinute),
      avg_power: num(a.avgPower), device: a.deviceId ?? null,
      bestzeiten: garminBestSplits(a), zonen_min: zoneMinutes(a)
    },
    deleted_at: null
  };
}

/**
 * VO2max-Verlauf (metrics-service/maxmet/daily) → { day: { vo2max, vo2max_rad } }.
 * Garmin liefert je Tag { generic: { calendarDate, vo2MaxPreciseValue, vo2MaxValue }, cycling: {...} }.
 */
export function garminVo2(list) {
  const out = {};
  for (const e of Array.isArray(list) ? list : []) {
    const g = e.generic || {}, c = e.cycling || {};
    const day = g.calendarDate || c.calendarDate || e.calendarDate;
    if (!day) continue;
    const run = num(g.vo2MaxPreciseValue) ?? num(g.vo2MaxValue);
    const bike = num(c.vo2MaxPreciseValue) ?? num(c.vo2MaxValue);
    if (run == null && bike == null) continue;
    out[day] = { ...(out[day] || {}), ...(run != null ? { vo2max: run } : {}), ...(bike != null ? { vo2max_rad: bike } : {}) };
  }
  return out;
}

/** Wettkampfprognose von Garmin ({ calendarDate, time5K, time10K, timeHalfMarathon, timeMarathon } in s), Liste oder Einzelobjekt */
export function garminRacePredictions(data) {
  const out = {};
  for (const e of Array.isArray(data) ? data : data ? [data] : []) {
    const day = e.calendarDate || (e.timestamp ? localDay(e.timestamp) : null);
    if (!day) continue;
    const row = { race_5k_s: int(e.time5K), race_10k_s: int(e.time10K), race_hm_s: int(e.timeHalfMarathon), race_m_s: int(e.timeMarathon) };
    if (Object.values(row).some(v => v)) out[day] = row;
  }
  return out;
}

/** Letzte Garmin-Werte aus garmin_daily-Zeilen (aufsteigend oder beliebig sortiert) */
export function latestGarmin(rows = []) {
  const sorted = [...rows].sort((a, b) => b.day.localeCompare(a.day));
  const vo2 = sorted.find(r => r.vo2max != null);
  const race = sorted.find(r => r.race_5k_s || r.race_10k_s || r.race_hm_s || r.race_m_s);
  return {
    vo2max: vo2 ? { value: Number(vo2.vo2max), day: vo2.day } : null,
    race: race ? { day: race.day, '5k': race.race_5k_s, '10k': race.race_10k_s, 'Half-Marathon': race.race_hm_s, Marathon: race.race_m_s } : null
  };
}

/** activities-Zeile (source garmin) → Suchtreffer für den Coach */
export function garminListItem(r) {
  const raw = r.raw || {}, sport = r.category === 'rad' ? 'ride' : '';
  const mps = Number(r.distance_m) > 0 && Number(r.duration_s) > 0 ? r.distance_m / r.duration_s : 0;
  const best = Object.entries(raw.bestzeiten || {}).map(([k, s]) => [k, fmtEffort(s)]);
  const out = {
    id: r.external_id, start: r.start_at, name: r.name, sport: r.category, km: r.distance_m ? Math.round(r.distance_m / 10) / 100 : undefined,
    zeit: r.duration_s ? fmtEffort(r.duration_s) : undefined, tempo: tempo(mps, sport), puls: r.hr_avg, puls_max: r.hr_max,
    kadenz: raw.avg_cadence ? Math.round(raw.avg_cadence) : undefined, hm: raw.elevation_gain != null ? Math.round(raw.elevation_gain) : undefined,
    watt: raw.avg_power, training_load: raw.training_load != null ? Math.round(raw.training_load) : undefined,
    effekt_aerob: raw.aerobic_te, effekt_anaerob: raw.anaerobic_te, vo2max: raw.vo2max,
    minuten_je_pulszone: raw.zonen_min, schnellste_teilstuecke: best.length ? Object.fromEntries(best) : undefined
  };
  for (const k of Object.keys(out)) if (out[k] == null) delete out[k];
  return out;
}

/** Runden (activity-service/splits: lapDTOs) → kompakte Liste */
export function garminLaps(data, category = 'laufen') {
  return (Array.isArray(data?.lapDTOs) ? data.lapDTOs : []).slice(0, 60).map((l, i) => {
    const m = Number(l.distance) || 0, s = Number(l.duration) || 0;
    return {
      nr: l.lapIndex ?? i + 1, km: Math.round(m / 10) / 100, zeit: s ? fmtEffort(Math.round(s)) : undefined,
      tempo: m >= 50 && s ? tempo(m / s, category === 'rad' ? 'ride' : '') : undefined,
      puls: int(l.averageHR) ?? undefined, puls_max: int(l.maxHR) ?? undefined, art: l.intensityType || undefined
    };
  });
}

// ---------- Ablauf des Garmin-Schlüssels ----------
export const KEY_WARN_DAYS = 14;
export const KEY_PUSH_DAYS = [14, 7, 3, 1, 0];

/** Tage bis zum Ablauf (Berliner Kalendertage) und Warnstufe: ok | bald | abgelaufen */
export function keyExpiry(expiresAt, now = new Date()) {
  if (!expiresAt) return null;
  const days = Math.round((Date.parse(localDay(new Date(expiresAt)) + 'T00:00:00Z') - Date.parse(localDay(now) + 'T00:00:00Z')) / 86400000);
  return { days, day: localDay(new Date(expiresAt)), level: days < 0 ? 'abgelaufen' : days <= KEY_WARN_DAYS ? 'bald' : 'ok' };
}

/** Push-Nachricht an den Stichtagen vor Ablauf, sonst null */
export function keyExpiryMessage(expiresAt, now = new Date()) {
  const e = keyExpiry(expiresAt, now);
  if (!e || !KEY_PUSH_DAYS.includes(e.days)) return null;
  return {
    title: e.days ? `Garmin-Schlüssel läuft in ${e.days === 1 ? '1 Tag' : e.days + ' Tagen'} ab` : 'Garmin-Schlüssel läuft heute ab',
    body: 'Neuen Schlüssel in Garmin Connect erstellen und als GitHub-Secret GARMIN_API_KEY und im Apps Script eintragen.',
    url: './#/mehr',
    tag: 'garmin-key'
  };
}

// ---------- Intervals.icu: geplante Workouts (gehen von dort auf die Garmin-Uhr) ----------
export const INTERVALS_TYPES = { laufen: 'Run', rad: 'Ride', rolle: 'VirtualRide', schwimmen: 'Swim', kraft: 'WeightTraining' };

/**
 * Eingaben des Coaches/der App prüfen und in ein Intervals-Event umwandeln.
 * beschreibung = Intervals-Workout-Text, z. B. "Warmup\n- 15m Z2 Pace\n\n4x\n- 1km 95-100% Pace\n- 2m Z1 Pace".
 */
export function intervalsEvent({ datum, name, sport = 'laufen', beschreibung, uhrzeit }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datum || '')) throw new Error('datum als YYYY-MM-DD angeben');
  const type = INTERVALS_TYPES[sport];
  if (!type) throw new Error(`sport unbekannt, erlaubt: ${Object.keys(INTERVALS_TYPES).join(', ')}`);
  const text = String(beschreibung || '').trim();
  if (!/^\s*-\s+\S/m.test(text)) throw new Error('beschreibung braucht mindestens einen Schritt in Intervals-Syntax, z. B. "- 10m Z2 Pace"');
  const time = /^\d{2}:\d{2}$/.test(uhrzeit || '') ? `${uhrzeit}:00` : '00:00:00';
  return { category: 'WORKOUT', start_date_local: `${datum}T${time}`, type, name: String(name || 'Workout').slice(0, 80), description: text };
}

/** Intervals-Event → kurze Zeile für App und Coach */
export function intervalsSummary(e) {
  return {
    id: e.id, tag: String(e.start_date_local || '').slice(0, 10), name: e.name, sport: e.type,
    dauer_min: e.moving_time ? Math.round(e.moving_time / 60) : undefined,
    km: e.distance ? Math.round(e.distance / 100) / 10 : undefined,
    beschreibung: e.description || undefined
  };
}
