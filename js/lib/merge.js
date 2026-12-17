// Zusammenführen von Rohaktivitäten (Strava, Garmin, WHOOP, Rolle, manuell) zu Sessions.
// Reine Funktionen: laufen im Browser, in Node-Tests und in der Edge Function.
import { localDay } from './dates.js';

export const MERGE_THRESHOLD = 0.5;      // Überlappung ≥ 50 % der kürzeren Einheit
export const ROLLE_START_TOLERANCE_MS = 5 * 60 * 1000;
export const FOOTBALL_DAY_GAP_MS = 90 * 60 * 1000;

// Woher die Strecken-/Zeitwerte kommen (erste vorhandene Quelle gewinnt).
const DISTANCE_PRIORITY = ['strava', 'garmin', 'rolle', 'manual', 'sheet', 'whoop'];
// Woher Puls, Strain und Kalorien kommen.
const HR_PRIORITY = ['whoop', 'rolle', 'strava', 'garmin', 'manual', 'sheet'];

const ms = t => (t instanceof Date ? t.getTime() : new Date(t).getTime());

/** Überlappung zweier Zeiträume als Anteil der kürzeren Dauer (0…1). */
export function overlapRatio(a, b) {
  const as = ms(a.start_at), ae = ms(a.end_at), bs = ms(b.start_at), be = ms(b.end_at);
  const overlap = Math.min(ae, be) - Math.max(as, bs);
  if (overlap <= 0) return 0;
  const shorter = Math.min(ae - as, be - bs);
  return shorter > 0 ? Math.min(1, overlap / shorter) : 0;
}

/** Gehören zwei Rohaktivitäten zur selben Einheit? */
export function shouldMerge(a, b, threshold = MERGE_THRESHOLD) {
  if (a.category !== b.category) return false;
  if (a.source === b.source) return false; // zwei Strava-Einträge sind zwei Einheiten (z. B. Warmup + 5 km)
  // Rolle-Aufzeichnung und ihr Strava-Rücklauf: gleiche Startzeit genügt.
  const pair = [a.source, b.source].sort().join('+');
  if (pair === 'rolle+strava' && Math.abs(ms(a.start_at) - ms(b.start_at)) <= ROLLE_START_TOLERANCE_MS) return true;
  return overlapRatio(a, b) >= threshold;
}

/**
 * Gruppiert Rohaktivitäten zu Sessions (Union-Find über alle passenden Paare).
 * Eine WHOOP-Einheit, die Aufwärmen + Spiel abdeckt, verbindet beide Footbar-Einträge.
 * Aktivitäten mit `locked: true` (manuell getrennt/zusammengeführt) bleiben unangetastet.
 * @returns {Array<Array<object>>} Gruppen, sortiert nach Startzeit
 */
export function groupActivities(activities, threshold = MERGE_THRESHOLD) {
  const live = activities.filter(a => !a.deleted_at);
  const sheet = live.filter(a => a.source === 'sheet');
  const list = live.filter(a => a.source !== 'sheet').sort((x, y) => ms(x.start_at) - ms(y.start_at));
  const parent = list.map((_, i) => i);
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < list.length; i++) {
    if (list[i].locked) continue;
    for (let j = i + 1; j < list.length; j++) {
      if (ms(list[j].start_at) > ms(list[i].end_at) + ROLLE_START_TOLERANCE_MS) break;
      if (list[j].locked) continue;
      if (shouldMerge(list[i], list[j], threshold)) parent[find(j)] = find(i);
    }
  }
  const groups = new Map();
  list.forEach((a, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(a);
  });
  const out = [...groups.values()];
  attachSheet(sheet, out);
  return out.sort((a, b) => ms(a[0].start_at) - ms(b[0].start_at));
}

/**
 * Sheet-Einträge haben keine echte Uhrzeit. Sie gehen in der längsten Session derselben
 * Sportart am selben Tag auf (liefern dort Distanz/Name), sonst bleiben sie eigene Einheiten.
 * „Kombination" (mehrere Cardio-Sportarten an einem Tag) entfällt, sobald es echte Daten gibt.
 */
function attachSheet(sheet, groups) {
  const dayOf = a => localDay(a.start_at);
  const dur = g => g.reduce((s, a) => s + (ms(a.end_at) - ms(a.start_at)), 0);
  for (const sh of sheet) {
    const day = dayOf(sh);
    if (sh.locked) { groups.push([sh]); continue; }
    const sameDay = groups.filter(g => g.some(a => a.source !== 'sheet' && dayOf(a) === day));
    if (sh.subtype === 'kombination') { if (!sameDay.length) groups.push([sh]); continue; }
    const fits = sameDay.filter(g => !g.some(a => a.locked) && g.some(a => a.source !== 'sheet' && a.category === sh.category) && !g.some(a => a.source === 'sheet'));
    if (fits.length) fits.sort((a, b) => dur(b) - dur(a))[0].push(sh);
    else groups.push([sh]);
  }
}

const pick = (group, priority, field) => {
  for (const src of priority) {
    const hits = group.filter(a => a.source === src && a[field] != null);
    if (hits.length) return hits;
  }
  return [];
};
const sum = (arr, f) => arr.reduce((s, a) => s + (Number(a[f]) || 0), 0);

/** Kennzahlen einer Session aus ihrer Gruppe von Rohaktivitäten. */
export function combineGroup(group) {
  // Uhrzeit aus echten Quellen; Sheet-Einträge haben nur einen Platzhalter (12:00)
  const timed = group.some(a => a.source !== 'sheet') ? group.filter(a => a.source !== 'sheet') : group;
  const start = Math.min(...timed.map(a => ms(a.start_at)));
  const end = Math.max(...timed.map(a => ms(a.end_at)));
  const category = (group.find(a => a.source !== 'sheet') || group[0]).category;

  const distSrc = pick(group, DISTANCE_PRIORITY, 'distance_m');
  let timeSrc = pick(group, DISTANCE_PRIORITY, 'moving_s'), timeField = 'moving_s';
  if (!timeSrc.length) { timeSrc = pick(group, DISTANCE_PRIORITY, 'duration_s'); timeField = 'duration_s'; }

  const hrSrc = pick(group, HR_PRIORITY, 'hr_avg');
  const hrWeight = a => Number(a.duration_s) || (ms(a.end_at) - ms(a.start_at)) / 1000;
  const hrTotalW = hrSrc.reduce((s, a) => s + hrWeight(a), 0);
  const hr_avg = hrSrc.length ? Math.round(hrSrc.reduce((s, a) => s + a.hr_avg * hrWeight(a), 0) / (hrTotalW || 1)) : null;
  const hrMax = pick(group, HR_PRIORITY, 'hr_max');
  const strainSrc = pick(group, ['whoop'], 'strain');
  const calSrc = pick(group, HR_PRIORITY, 'calories');

  // Titel: Strava-Name bevorzugt (dort benenne ich die Einheiten), beim Fußball der des Spiels/Trainings.
  const named = group.filter(a => a.name && a.source !== 'whoop');
  const real = named.filter(a => a.source !== 'sheet');
  const notGarmin = real.filter(a => a.source !== 'garmin');   // Garmin-Namen sind generisch („Hamburg Laufen")
  const pool = notGarmin.length ? notGarmin : real.length ? real : named;
  const main = pool.find(a => a.subtype && a.subtype !== 'aufwaermen' && a.subtype !== 'kombination') || pool.slice().sort((x, y) => (y.duration_s || 0) - (x.duration_s || 0))[0];
  const subtype = (group.find(a => a.subtype && a.subtype !== 'aufwaermen') || group.find(a => a.subtype) || {}).subtype || null;

  return {
    category,
    subtype,
    day: localDay(start),
    start_at: new Date(start).toISOString(),
    end_at: new Date(end).toISOString(),
    title: main ? main.name : (group[0].name || null),
    duration_s: timeSrc.length ? Math.round(sum(timeSrc, timeField)) : Math.round((end - start) / 1000),
    distance_m: distSrc.length ? sum(distSrc, 'distance_m') : null,
    hr_avg,
    hr_max: hrMax.length ? Math.max(...hrMax.map(a => a.hr_max)) : null,
    strain: strainSrc.length ? Math.max(...strainSrc.map(a => Number(a.strain))) : null,
    calories: calSrc.length ? Math.round(sum(calSrc, 'calories')) : null,
    sources: [...new Set(group.map(a => a.source))]
  };
}

/**
 * Fußballtage: Fußball-Sessions am selben Tag, die höchstens 90 min auseinanderliegen,
 * bekommen denselben Schlüssel (z. B. Aufwärmen + Spiel). Zählen als ein Fußballtag.
 * @returns {Map<object, string>} Session → Schlüssel
 */
export function footballDayKeys(sessions, gapMs = FOOTBALL_DAY_GAP_MS) {
  const keys = new Map();
  const foot = sessions.filter(s => s.category === 'fussball').sort((a, b) => ms(a.start_at) - ms(b.start_at));
  let current = null, lastEnd = 0, lastDay = null;
  for (const s of foot) {
    const day = s.day || localDay(s.start_at);
    if (!current || day !== lastDay || ms(s.start_at) - lastEnd > gapMs) current = `${day}#${ms(s.start_at)}`;
    keys.set(s, current);
    lastEnd = Math.max(lastEnd, ms(s.end_at));
    lastDay = day;
  }
  return keys;
}

/** Bequem: Rohaktivitäten → fertige Sessions inkl. Fußballtag-Schlüssel. */
export function buildSessions(activities, threshold = MERGE_THRESHOLD) {
  const sessions = groupActivities(activities, threshold).map(g => ({ ...combineGroup(g), activities: g }));
  const keys = footballDayKeys(sessions);
  for (const s of sessions) s.football_day_key = keys.get(s) || null;
  return sessions;
}
