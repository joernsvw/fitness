// Tageskarte und Kennzahlen für Heatmap, „Heute" und Verlauf.
import { CATEGORY_KEYS, FILTERS, STATUS_KEYS } from './sports.js';
import { addDays, yearDays, weekStart } from './dates.js';

/**
 * @param sessions [{ day, category, duration_s, distance_m }]
 * @param statuses [{ day, status }]
 * @returns Map<day, { cats: Set, duration_s, distance_m, byCat: {cat: {duration_s, distance_m, count}}, status }>
 */
export function buildDayMap(sessions = [], statuses = []) {
  const map = new Map();
  const get = day => {
    if (!map.has(day)) map.set(day, { cats: new Set(), duration_s: 0, distance_m: 0, byCat: {}, status: null });
    return map.get(day);
  };
  for (const s of sessions) {
    const d = get(s.day);
    d.cats.add(s.category);
    d.duration_s += Number(s.duration_s) || 0;
    d.distance_m += Number(s.distance_m) || 0;
    const c = (d.byCat[s.category] ||= { duration_s: 0, distance_m: 0, count: 0 });
    c.duration_s += Number(s.duration_s) || 0;
    c.distance_m += Number(s.distance_m) || 0;
    c.count++;
  }
  for (const st of statuses) { const d = get(st.day); d.status = st.status || null; d.note = st.note || null; }
  return map;
}

/** Kategorien, die ein Satz Filter-Chips abdeckt. Leere Auswahl = alles. */
export function filterCategories(filterKeys) {
  if (!filterKeys || !filterKeys.length) return new Set(CATEGORY_KEYS);
  const out = new Set();
  for (const k of filterKeys) (FILTERS.find(f => f.key === k)?.cats || []).forEach(c => out.add(c));
  return out;
}

export const isActive = d => !!d && d.cats.size > 0;

/**
 * Kennzahlen für ein Jahr bis einschließlich `today`.
 * Ruhetag = Tag ohne Session (egal ob Status gesetzt). Ruhetage werden nach Status aufgeschlüsselt.
 */
export function computeStats(dayMap, { year, today, filter = [] }) {
  const cats = filterCategories(filter);
  const days = yearDays(year).filter(d => d <= today);
  let active = 0, matching = 0, longest = 0, run = 0, longestMatch = 0, runMatch = 0;
  const rest = { total: 0, ohne: 0, ...Object.fromEntries(STATUS_KEYS.map(k => [k, 0])) };
  const statusDays = Object.fromEntries(STATUS_KEYS.map(k => [k, 0]));   // auch Tage mit Mini-Einheit
  const perCat = Object.fromEntries(CATEGORY_KEYS.map(c => [c, 0]));
  for (const day of days) {
    const d = dayMap.get(day);
    if (d?.status) statusDays[d.status]++;
    if (isActive(d)) {
      active++; run++; longest = Math.max(longest, run);
      d.cats.forEach(c => perCat[c]++);
    } else {
      run = 0; rest.total++;
      rest[d?.status && d.status in rest ? d.status : 'ohne']++;
    }
    if (d && [...d.cats].some(c => cats.has(c))) { matching++; runMatch++; longestMatch = Math.max(longestMatch, runMatch); }
    else runMatch = 0;
  }
  return {
    days: days.length, active, rest, statusDays, perCat,
    longestStreak: longest,
    currentStreak: currentStreak(dayMap, today),
    matching, longestMatch
  };
}

/** Aktuelle Serie. Ein heute noch offener Tag bricht die Serie nicht. */
export function currentStreak(dayMap, today) {
  let day = isActive(dayMap.get(today)) ? today : addDays(today, -1), n = 0;
  while (isActive(dayMap.get(day))) { n++; day = addDays(day, -1); }
  return n;
}

/** Umfang je Woche (Montag) für die letzten `weeks` Wochen, gefiltert. */
export function weeklyVolume(dayMap, { today, weeks = 8, filter = [] }) {
  const cats = filterCategories(filter);
  const out = [];
  let ws = weekStart(today);
  for (let i = 0; i < weeks; i++) {
    let duration_s = 0, distance_m = 0, activeDays = 0;
    for (let k = 0; k < 7; k++) {
      const d = dayMap.get(addDays(ws, k));
      if (!d) continue;
      let any = false;
      for (const [c, v] of Object.entries(d.byCat)) if (cats.has(c)) { duration_s += v.duration_s; distance_m += v.distance_m; any = true; }
      if (any) activeDays++;
    }
    out.unshift({ week: ws, duration_s, distance_m, activeDays });
    ws = addDays(ws, -7);
  }
  return out;
}
