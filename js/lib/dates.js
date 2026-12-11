// Datums-Hilfen. Ein „Tag" ist immer das lokale Datum in Europe/Berlin als 'YYYY-MM-DD'.
export const TZ = 'Europe/Berlin';

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });

/** Lokales Datum (Europe/Berlin) eines Zeitpunkts als 'YYYY-MM-DD'. */
export function localDay(t) {
  return dayFmt.format(t instanceof Date ? t : new Date(t));
}

/** 'YYYY-MM-DD' → Date um 12:00 UTC (stabil für Kalender-Rechnungen ohne Zeitzonen-Sprünge). */
export function parseDay(day) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}

export function formatDay(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(day, n) {
  const d = parseDay(day);
  d.setUTCDate(d.getUTCDate() + n);
  return formatDay(d);
}

/** Wochentag 1 = Montag … 7 = Sonntag */
export function weekday(day) {
  const w = parseDay(day).getUTCDay();
  return w === 0 ? 7 : w;
}

export function weekStart(day) {
  return addDays(day, 1 - weekday(day));
}

export function daysBetween(a, b) {
  return Math.round((parseDay(b) - parseDay(a)) / 86400000);
}

/** Alle Tage eines Jahres. */
export function yearDays(year) {
  const out = [];
  for (let d = `${year}-01-01`; d.startsWith(String(year)); d = addDays(d, 1)) out.push(d);
  return out;
}

const longFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
export const dayLabel = (day, long = false) => (long ? longFmt : shortFmt).format(parseDay(day));

export function fmtDuration(s) {
  if (!s) return '0:00';
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  return h ? `${h}:${String(m).padStart(2, '0')} h` : `${m} min`;
}

export const fmtKm = m => (m / 1000).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
