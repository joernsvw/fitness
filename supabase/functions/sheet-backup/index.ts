// Backup aller Tage eines Jahres in den Tab „Sport <Jahr>" von Jörns Google Sheet (ab 2027).
// Aufruf aus der App (eingeloggt, Body { year? }) oder nachts per GitHub Action (x-app-secret-sha256).
// Fehlt der Tab, wird er als Kopie des Vorjahres-Tabs angelegt (Formeln, Dropdowns, Farben bleiben) und auf das neue
// Jahr umgestellt. Tabs vor 2027 werden nie beschrieben. Idempotent: schreibt jedes Mal das ganze Jahr neu.
import { admin, handle, json, requireUser, isCron, log, HttpError } from '../_shared/env.ts';
import { sheetsApi } from '../_shared/google.ts';
import { buildDayMap } from '../_shared/lib/stats.js';
import { yearData, tabName, firstMonday, calendarMonthLines, FIRST_YEAR } from '../_shared/lib/sheetBackup.js';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

const berlinDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
const DATES_COL = 'AX';      // versteckte Datumsliste für den Wochenkalender
const NOTES = 'BN3:BN14';    // „Bemerkung" je Monat
const CALENDAR = 'BR3:BX55'; // Wochenkalender: ein Datum pro Zelle (Mo–So), erste Woche in Zeile 3

/** Datum → Seriennummer der Tabellenkalkulation (Tage seit 30.12.1899) */
const serial = (iso: string) => Math.round((Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000);

/**
 * Wochenkalender auf das Jahr schieben: Die Zellen enthalten feste Daten (aus der Vorlage kopiert). Steht oben links
 * nicht der Montag vor Neujahr, werden alle festen Daten um dieselbe Anzahl Tage verschoben (Vielfaches von 7,
 * Wochentage bleiben). Formeln bleiben unberührt. Läuft bei jedem Backup, ändert aber nur, wenn nötig.
 */
async function alignCalendar(year: number) {
  const range = `'${tabName(year)}'!${CALENDAR}`;
  const cur = await sheetsApi(`/values/${encodeURIComponent(range)}`, { query: { valueRenderOption: 'FORMULA' } });
  const rows: unknown[][] = cur.values || [];
  const first = rows[0]?.[0];
  if (typeof first !== 'number') return 0;
  const shift = serial(firstMonday(year)) - first;
  if (!shift || shift % 7) return 0;
  const values = rows.map(r => r.map(v => typeof v === 'number' && v > 40000 ? v + shift : v));
  await sheetsApi(`/values/${encodeURIComponent(range)}`, { method: 'PUT', query: { valueInputOption: 'USER_ENTERED' }, body: { values } });
  return shift;
}

/** A1-Spalte → 0-basierter Index (BR → 69) */
const colIndex = (a: string) => [...a].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/**
 * Monatslinien im Wochenkalender neu ziehen: alle inneren Linien entfernen, dann an jedem Monatswechsel
 * eine Treppenlinie (oben über den ersten Tagen des neuen Monats, links vom 1.). Außenrahmen bleibt.
 */
async function drawMonthLines(year: number, sheetId: number) {
  const m = CALENDAR.match(/^([A-Z]+)(\d+):([A-Z]+)(\d+)$/)!;
  const c0 = colIndex(m[1]), r0 = +m[2] - 1, c1 = colIndex(m[3]) + 1, r1 = +m[4];
  const line = { style: 'SOLID', color: { red: 0, green: 0, blue: 0 } };
  const cell = (r: number, c: number) => ({ sheetId, startRowIndex: r0 + r, endRowIndex: r0 + r + 1, startColumnIndex: c0 + c, endColumnIndex: c0 + c + 1 });
  const { top, left } = calendarMonthLines(year, r1 - r0);
  const requests = [
    { updateBorders: { range: { sheetId, startRowIndex: r0, endRowIndex: r1, startColumnIndex: c0, endColumnIndex: c1 }, innerHorizontal: { style: 'NONE' }, innerVertical: { style: 'NONE' } } },
    ...top.map(([r, c]) => ({ updateBorders: { range: cell(r, c), top: line } })),
    ...left.map(([r, c]) => ({ updateBorders: { range: cell(r, c), left: line } }))
  ];
  await sheetsApi(':batchUpdate', { method: 'POST', body: { requests } });
  return top.length + left.length;
}

type SheetProps = { sheetId: number; title: string; index: number };

async function ensureTab(year: number): Promise<{ created: boolean; sheetId: number }> {
  const meta = await sheetsApi('', { query: { fields: 'sheets.properties(sheetId,title,index)' } });
  const tabs: SheetProps[] = meta.sheets.map((s: { properties: SheetProps }) => s.properties);
  const existing = tabs.find(t => t.title === tabName(year));
  if (existing) return { created: false, sheetId: existing.sheetId };
  const src = tabs.find(t => t.title === tabName(year - 1));
  if (!src) throw new HttpError(409, `Vorlage „${tabName(year - 1)}" nicht gefunden`);
  const dup = await sheetsApi(':batchUpdate', { method: 'POST', body: { requests: [{ duplicateSheet: {
    sourceSheetId: src.sheetId, insertSheetIndex: src.index, newSheetName: tabName(year) } }] } });
  const sheetId: number = dup.replies[0].duplicateSheet.properties.sheetId;
  const t = `'${tabName(year)}'`;
  // Bemerkungen des Vorjahres leeren
  await sheetsApi(`/values/${encodeURIComponent(`${t}!${NOTES}`)}:clear`, { method: 'POST', body: {} });
  // Datumsliste: steht dort ein fester Startwert (keine Formel), auf den Montag vor Neujahr setzen
  const col = await sheetsApi(`/values/${encodeURIComponent(`${t}!${DATES_COL}2:${DATES_COL}3`)}`, { query: { valueRenderOption: 'FORMULA' } });
  const [first, second] = (col.values || []).map((r: unknown[]) => r[0]);
  const literal = (v: unknown) => v != null && v !== '' && !String(v).startsWith('=');
  if (literal(first)) {
    const [y, m, d] = firstMonday(year).split('-');
    const rows = literal(second) ? 400 : 1;   // ganze Liste fest eingetragen → komplett neu schreiben
    const values = Array.from({ length: rows }, (_, i) => {
      const x = new Date(Date.UTC(+y, +m - 1, +d + i));
      return [x.toLocaleDateString('de-DE', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' })];
    });
    if (rows > 1) {
      const all = await sheetsApi(`/values/${encodeURIComponent(`${t}!${DATES_COL}2:${DATES_COL}500`)}`);
      values.length = (all.values || []).length || 371;
    }
    await sheetsApi(`/values/${encodeURIComponent(`${t}!${DATES_COL}2`)}`, {
      method: 'PUT', query: { valueInputOption: 'USER_ENTERED' }, body: { values } });
  }
  return { created: true, sheetId };
}

async function backupYear(db: SupabaseClient, user: string, year: number) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const [{ data: sessions, error: e1 }, { data: statuses, error: e2 }] = await Promise.all([
    db.from('sessions').select('day, category, duration_s, distance_m').eq('user_id', user).gte('day', from).lte('day', to).range(0, 4999),
    db.from('day_status').select('day, status').eq('user_id', user).gte('day', from).lte('day', to)
  ]);
  if (e1 || e2) throw new Error((e1 || e2)!.message);
  const { created, sheetId } = await ensureTab(year);
  const kalender = await alignCalendar(year);
  await drawMonthLines(year, sheetId);   // idempotent, hält die Monatslinien passend zum Jahr
  const data = yearData(year, buildDayMap(sessions || [], statuses || []), berlinDay());
  const res = await sheetsApi('/values:batchUpdate', { method: 'POST', body: { valueInputOption: 'USER_ENTERED', data } });
  const filled = data.reduce((n, b) => n + b.values.filter(r => r[1]).length, 0);
  return { tab: tabName(year), angelegt: created, tage: filled, zellen: res.totalUpdatedCells, ...(kalender ? { kalender_tage: kalender } : {}) };
}

Deno.serve(handle(async req => {
  const db = admin();
  const body = await req.json().catch(() => ({}));
  const cron = await isCron(req);
  const now = new Date(), thisYear = +berlinDay(now).slice(0, 4);
  let users: string[], years: number[];
  if (cron) {
    const { data } = await db.from('sessions').select('user_id').limit(1);
    users = [...new Set((data || []).map((r: { user_id: string }) => r.user_id))];
    // Im Januar auch das Vorjahr nachziehen (letzte Dezembertage)
    years = [thisYear, ...(berlinDay(now).slice(5, 7) === '01' ? [thisYear - 1] : [])].filter(y => y >= FIRST_YEAR);
  } else {
    users = [await requireUser(req)];
    years = [Number(body.year) || Math.max(thisYear, FIRST_YEAR)];
  }
  if (years.some(y => y < FIRST_YEAR)) throw new HttpError(400, `Backup schreibt nur ab ${FIRST_YEAR}`);
  if (!years.length) return json({ ok: true, cron, skipped: `Backup startet ${FIRST_YEAR}` });
  const result: unknown[] = [];
  for (const u of users) for (const y of years) {
    try {
      const r = await backupYear(db, u, y);
      await log(db, u, 'sheet-backup', 'ok', r);
      result.push(r);
    } catch (e) {
      await log(db, u, 'sheet-backup', 'error', { message: String((e as Error).message) });
      if (!cron) throw e;
      result.push({ year: y, error: (e as Error).message });
    }
  }
  return json({ ok: true, cron, result });
}));
