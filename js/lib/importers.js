// Umwandlung von Strava- und WHOOP-Daten in Zeilen für `activities` und `recovery_daily`.
// Reine Funktionen: getestet in Node, benutzt in den Edge Functions.
import { categorizeStrava, categorizeWhoop } from './sports.js';
import { localDay } from './dates.js';

const iso = ms => new Date(ms).toISOString();
const num = v => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
const int = v => (num(v) == null ? null : Math.round(Number(v)));

/** Strava-Aktivität (Summary oder Detail) → activities-Zeile */
export function stravaToActivity(a) {
  const { category, subtype } = categorizeStrava({ sport_type: a.sport_type, type: a.type, name: a.name, trainer: a.trainer });
  const start = new Date(a.start_date).getTime();
  const elapsed = int(a.elapsed_time) ?? int(a.moving_time) ?? 0;
  return {
    source: 'strava',
    external_id: String(a.id_str || a.id),
    category, subtype,
    sport_type: a.sport_type || a.type || null,
    name: a.name || null,
    start_at: iso(start),
    end_at: iso(start + elapsed * 1000),
    duration_s: elapsed,
    moving_s: int(a.moving_time),
    distance_m: num(a.distance) || null,
    hr_avg: int(a.average_heartrate),
    hr_max: int(a.max_heartrate),
    strain: null,
    calories: int(a.calories) || (a.kilojoules ? Math.round(a.kilojoules / 4.184 / 0.24) : null), // Rad: kJ mechanisch → kcal grob
    zones: null,
    raw: a,
    deleted_at: null
  };
}

/** WHOOP-Workout (API v2) → activities-Zeile */
export function whoopWorkoutToActivity(w) {
  const { category, subtype } = categorizeWhoop({ sport_name: w.sport_name, sport_id: w.sport_id });
  const start = new Date(w.start).getTime(), end = new Date(w.end).getTime();
  const s = w.score || {};
  return {
    source: 'whoop',
    external_id: String(w.id),
    category, subtype,
    sport_type: w.sport_name || (w.sport_id != null ? `whoop:${w.sport_id}` : null),
    name: null,
    start_at: iso(start),
    end_at: iso(end),
    duration_s: Math.round((end - start) / 1000),
    moving_s: null,
    distance_m: num(s.distance_meter) || null,
    hr_avg: int(s.average_heart_rate),
    hr_max: int(s.max_heart_rate),
    strain: s.strain != null ? Math.round(s.strain * 10) / 10 : null,
    calories: s.kilojoule ? Math.round(s.kilojoule / 4.184) : null,
    zones: s.zone_durations || null,
    raw: w,
    deleted_at: null
  };
}

/**
 * WHOOP-Recovery (+ zugehöriger Schlaf, falls vorhanden) → recovery_daily-Zeile. Tag = Aufwachtag.
 * @param {any} rec
 * @param {any} [sleep]
 */
export function whoopRecoveryToRow(rec, sleep) {
  const s = rec.score || {};
  const day = localDay(sleep?.end || rec.updated_at || rec.created_at);
  const row = {
    day,
    recovery_score: int(s.recovery_score),
    hrv_ms: s.hrv_rmssd_milli != null ? Math.round(s.hrv_rmssd_milli * 10) / 10 : null,
    rhr: int(s.resting_heart_rate),
    raw: { recovery: rec }
  };
  return sleep ? { ...row, ...whoopSleepFields(sleep) } : row;
}

export function whoopSleepFields(sleep) {
  const s = sleep.score || {}, st = s.stage_summary || {};
  const asleep = (st.total_in_bed_time_milli || 0) - (st.total_awake_time_milli || 0);
  return {
    sleep_performance: int(s.sleep_performance_percentage),
    sleep_hours: asleep > 0 ? Math.round(asleep / 360000) / 10 : null
  };
}

/**
 * WHOOP-Zyklus → { day, day_strain }. Ein Zyklus beginnt mit dem Einschlafen (oft vor Mitternacht) und gehört
 * zu dem Tag, an dem man aufwacht, also zum Tag der Recovery. Ohne bekannte Recovery: Start + 12 h.
 * @param {Map<string,string>} [dayByCycle] cycle_id → Tag der Recovery
 */
export function whoopCycleToStrain(c, dayByCycle) {
  const day = dayByCycle?.get(String(c.id)) || localDay(new Date(Date.parse(c.start) + 12 * 3600000));
  return { day, day_strain: c.score?.strain != null ? Math.round(c.score.strain * 10) / 10 : null };
}
