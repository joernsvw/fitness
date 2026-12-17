// Backup in Jörns Google Sheet, Tab „Sport <Jahr>" (ab 2027). Gleiches Layout wie „Sport 2026":
// pro Monat ein Block aus 4 Spalten (Datum, Tätigkeit, Distanz, Zeit), Januar = B:E, Februar = F:I … Dezember = AT:AW.
// Kopfzeile in Zeile 2, Tag 1 in Zeile 3. Distanz und Zeit stehen als Formel in der Form, die Jörn selbst tippt
// (Laufen + Fahrrad + Schwimmen + Fußball, bei Kraft als 5. Teil nur in der Zeit), weil die Monatssummen
// die Formeltexte auswerten.
// Die Eingaben werden wie von Hand getippt (USER_ENTERED, deutsches Gebietsschema: Komma, Semikolon).

/** Reihenfolge der Teile in den Distanz-/Zeit-Formeln */
export const PARTS = ['laufen', 'rad', 'schwimmen', 'fussball'];
/** Werte, die das Dropdown „Tätigkeit" kennt */
export const LABEL = { laufen: 'Laufen', rad: 'Fahrrad', schwimmen: 'Schwimmen', fussball: 'Fußball', kraft: 'Kraft' };
/** Kraft zählt als 5. Teil (nur Zeit, keine Distanz) */
export const KRAFT = 'kraft';
export const OTHER = 'anderer Sport';
export const COMBI = 'Kombination';
export const STATUS_LABEL = { nichts: 'Nix', krank: 'Krank', kater: 'Kater', daydrinking: 'Kater', ausgebucht: 'Nix' };

export const FIRST_YEAR = 2027;          // „Sport 2026" und älter werden nie beschrieben
export const tabName = year => `Sport ${year}`;
export const FIRST_ROW = 3;

/** 0-basierte Spaltennummer → Buchstaben (0 → A, 26 → AA) */
export function colName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A1-Bereich eines Monatsblocks, z. B. 'Sport 2027'!B3:E33 */
export function monthRange(year, month) {
  const c0 = 1 + 4 * (month - 1);
  return `'${tabName(year)}'!${colName(c0)}${FIRST_ROW}:${colName(c0 + 3)}${FIRST_ROW + daysInMonth(year, month) - 1}`;
}

/** 6050 m → „6,05", 0 → „0" */
export function kmText(m) {
  const km = Math.round((Number(m) || 0) / 10) / 100;
  return km ? km.toFixed(2).replace('.', ',') : '0';
}
/** 2152 s → „TIME(0;35;52)" */
export function timeText(s) {
  let t = Math.round(Number(s) || 0);
  const h = Math.floor(t / 3600); t -= h * 3600;
  const m = Math.floor(t / 60);
  return `TIME(${h};${m};${t - m * 60})`;
}

/**
 * Ein Tag aus der Tageskarte (stats.buildDayMap) → [Tätigkeit, Distanz, Zeit].
 * Mehrere von Laufen/Fahrrad/Schwimmen/Fußball/Kraft → „Kombination"; Kraft steht dann als 5. TIME-Teil
 * in der Zeit (die Distanz hat immer 4 Teile). Nur Kraft → „Kraft" (nur Zeit). Nur Sonstiges → „anderer Sport".
 * Kein Sport → Tagesstatus (Nix/Krank/Kater) oder leer.
 */
export function dayCells(d) {
  if (!d || !d.cats || !d.cats.size) return [d?.status ? STATUS_LABEL[d.status] || '' : '', '', ''];
  const secsOf = cats => cats.reduce((a, c) => a + (Number(d.byCat?.[c]?.duration_s) || 0), 0);
  const kraft = d.cats.has(KRAFT);
  const main = PARTS.filter(p => d.cats.has(p));
  if (!main.length) {
    if (kraft) {
      const secs = secsOf([KRAFT]);
      return [LABEL.kraft, '', secs ? '=' + timeText(secs) : ''];
    }
    const secs = secsOf(Object.keys(d.byCat || {}));
    return [OTHER, '', secs ? '=' + timeText(secs) : ''];
  }
  const part = (p, k) => d.byCat?.[p]?.[k] || 0;
  const times = PARTS.map(p => timeText(part(p, 'duration_s')));
  if (kraft) times.push(timeText(part(KRAFT, 'duration_s')));
  return [
    main.length > 1 || kraft ? COMBI : LABEL[main[0]],
    '=' + PARTS.map(p => kmText(part(p, 'distance_m'))).join('+'),
    '=' + times.join('+')
  ];
}

/** „2027-01-05" → „05.01.2027" */
const deDate = (y, m, d) => `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
const isoDate = (y, m, d) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * Alle Monatsblöcke eines Jahres als Sheets-API-Daten (values.batchUpdate).
 * Tage nach `today` bleiben leer (nur Datum), damit nichts Vorläufiges im Backup steht.
 * @param dayMap Map<'YYYY-MM-DD', Tag> aus buildDayMap
 */
export function yearData(year, dayMap, today) {
  if (year < FIRST_YEAR) throw new Error(`Backup schreibt nur ab ${FIRST_YEAR}`);
  const data = [];
  for (let m = 1; m <= 12; m++) {
    const values = [];
    for (let d = 1; d <= daysInMonth(year, m); d++) {
      const iso = isoDate(year, m, d);
      values.push([deDate(year, m, d), ...(iso <= today ? dayCells(dayMap.get(iso)) : ['', '', ''])]);
    }
    data.push({ range: monthRange(year, m), values });
  }
  return data;
}

/** Montag der Woche, in der der 1. Januar liegt (Startdatum der Wochen-Liste rechts im Sheet) */
export function firstMonday(year) {
  const d = new Date(Date.UTC(year, 0, 1));
  d.setUTCDate(1 - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/**
 * Monatslinien im Wochenkalender (7 Spalten Mo–So, eine Woche pro Zeile, erste Zeile = Woche mit Neujahr).
 * Liefert die Zellen (0-basiert ab der linken oberen Kalenderecke), die oben bzw. links eine Linie brauchen,
 * damit jeder Monatswechsel als Treppenlinie am Monatsende abgetrennt ist.
 */
export function calendarMonthLines(year, weeks = 53) {
  const start = Date.parse(firstMonday(year) + 'T00:00:00Z');
  const key = (r, c) => { const d = new Date(start + (r * 7 + c) * 86400000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
  const top = [], left = [];
  for (let r = 0; r < weeks; r++) for (let c = 0; c < 7; c++) {
    if (r > 0 && key(r - 1, c) !== key(r, c)) top.push([r, c]);
    if (c > 0 && key(r, c - 1) !== key(r, c)) left.push([r, c]);
  }
  return { top, left };
}
