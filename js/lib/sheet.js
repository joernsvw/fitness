// Historien-Import aus Jörns Google Sheet (Tabs „Sport 2026", „Laufen 2025", „Fahrrad 2025").
// Eingabe sind bereits ausgelesene Tageszeilen; hier passiert nur die Zuordnung zu Aktivitäten/Status.
// Echte Daten kommen nie ins Repo (öffentlich), nur diese Logik.

/** „7,92 km" / „26,29" → Meter */
export function parseKm(v) {
  const n = parseFloat(String(v ?? '').replace(/km/i, '').trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : null;
}
/** „1:20:32" / „01:06:01" / „35:52" → Sekunden */
export function parseTime(v) {
  const p = String(v ?? '').replace(/h/i, '').trim().split(':').map(Number);
  if (!p.length || p.some(x => !Number.isFinite(x))) return null;
  const s = p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p.length === 2 ? p[0] * 60 + p[1] : null;
  return s > 0 ? s : null;
}
/** „06.12.2024" → „2024-12-06" */
export function parseDate(v) {
  const m = String(v ?? '').match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

const STATUS = { nix: 'nichts', nichts: 'nichts', krank: 'krank', kater: 'kater', daydrinking: 'daydrinking', ausgebucht: 'ausgebucht' };

/** Ein Teil der Tätigkeit → Kategorie (+ Untertyp) */
function partToItem(part) {
  const p = part.trim(), l = p.toLowerCase();
  if (!l) return null;
  if (l === 'kombination') return { category: 'sonstiges', subtype: 'kombination', name: 'Kombination' };
  if (/lauf|^z2$|zone ?2|intervall/.test(l)) return { category: 'laufen', subtype: null, name: p.startsWith('Lauf') ? p : `Lauf - ${p}` };
  if (/^training$/.test(l)) return { category: 'fussball', subtype: 'training', name: 'Fußball-Training' };
  if (/^spiel$/.test(l)) return { category: 'fussball', subtype: 'spiel', name: 'Fußball-Spiel' };
  if (/fu(ß|ss)ball/.test(l)) return { category: 'fussball', subtype: null, name: 'Fußball' };
  if (/fahrrad|rad/.test(l)) return { category: 'rad', subtype: null, name: 'Fahrrad' };
  if (/schwimm/.test(l)) return { category: 'schwimmen', subtype: null, name: 'Schwimmen' };
  return { category: 'sonstiges', subtype: null, name: p };
}

/** Tätigkeit-Text → { status } oder { items } */
export function parseLabel(label) {
  const t = String(label ?? '').trim();
  if (!t) return { items: [] };
  const st = STATUS[t.toLowerCase()];
  if (st) return { status: st, items: [] };
  return { items: t.split('+').map(partToItem).filter(Boolean) };
}

/**
 * Tageszeilen + Detail-Logs → Zeilen für `activities` (source sheet) und `day_status`.
 * days: [{ day, label, km, time }]   aus den Monatsblöcken
 * logs: [{ day, category, km, time, hr, note }]   aus Lauf-/Rad-Tabellen (genauere Werte)
 */
export function sheetToRows(days, logs = []) {
  const logBy = new Map(logs.map(l => [`${l.day}|${l.category}`, l]));
  const acts = new Map(), statuses = new Map();
  for (const d of days) {
    if (!d.day) continue;
    const { status, items } = parseLabel(d.label);
    if (status) { statuses.set(d.day, { day: d.day, status }); continue; }
    items.forEach(it => {
      const log = logBy.get(`${d.day}|${it.category}`);
      const own = items.length === 1;
      const distance_m = log ? parseKm(log.km) : own ? parseKm(d.km) : null;
      const duration_s = log ? parseTime(log.time) : own ? parseTime(d.time) : null;
      const start = new Date(`${d.day}T12:00:00+01:00`);
      acts.set(`${d.day}|${it.category}`, {
        source: 'sheet', external_id: `sheet-${d.day}-${it.category}`, category: it.category, subtype: it.subtype,
        sport_type: d.label, name: it.name,
        start_at: start.toISOString(), end_at: new Date(start.getTime() + (duration_s || 3600) * 1000).toISOString(),
        duration_s, distance_m, hr_avg: log?.hr ? Math.round(Number(log.hr)) || null : null,
        raw: log?.note ? { note: log.note } : null
      });
    });
  }
  // Log-Einträge ohne Tageszeile (z. B. vor Beginn der Monatsblöcke)
  for (const l of logs) {
    const k = `${l.day}|${l.category}`;
    if (acts.has(k) || statuses.has(l.day)) continue;
    const start = new Date(`${l.day}T12:00:00+01:00`), duration_s = parseTime(l.time);
    acts.set(k, {
      source: 'sheet', external_id: `sheet-${l.day}-${l.category}`, category: l.category, subtype: null,
      sport_type: l.category === 'rad' ? 'Fahrrad' : 'Laufen', name: l.category === 'rad' ? 'Fahrrad' : 'Laufen',
      start_at: start.toISOString(), end_at: new Date(start.getTime() + (duration_s || 3600) * 1000).toISOString(),
      duration_s, distance_m: parseKm(l.km), hr_avg: l.hr ? Math.round(Number(l.hr)) || null : null, raw: l.note ? { note: l.note } : null
    });
  }
  return { activities: [...acts.values()], statuses: [...statuses.values()] };
}
