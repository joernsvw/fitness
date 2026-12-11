import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlapRatio, shouldMerge, groupActivities, combineGroup, buildSessions } from '../js/lib/merge.js';

const t = (hhmm, day = '2027-01-12') => `${day}T${hhmm}:00+01:00`;
const act = (o) => ({ duration_s: null, moving_s: null, distance_m: null, hr_avg: null, hr_max: null, strain: null, calories: null, ...o });

test('Überlappung relativ zur kürzeren Einheit', () => {
  const a = { start_at: t('18:00'), end_at: t('19:00') };
  assert.equal(overlapRatio(a, { start_at: t('18:30'), end_at: t('19:30') }), 0.5);
  assert.equal(overlapRatio(a, { start_at: t('18:10'), end_at: t('18:20') }), 1);
  assert.equal(overlapRatio(a, { start_at: t('19:00'), end_at: t('20:00') }), 0);
});

test('Strava-Lauf + WHOOP-Lauf werden eine Session, Werte aus der richtigen Quelle', () => {
  const strava = act({ source: 'strava', category: 'laufen', name: 'Z2', start_at: t('16:00'), end_at: t('16:50'), moving_s: 2900, duration_s: 3000, distance_m: 9000, hr_avg: 150, calories: 600 });
  const whoop = act({ source: 'whoop', category: 'laufen', start_at: t('15:59'), end_at: t('16:52'), duration_s: 3180, hr_avg: 145, hr_max: 171, strain: 11.2, calories: 650 });
  const [s, ...rest] = buildSessions([strava, whoop]);
  assert.equal(rest.length, 0);
  assert.equal(s.distance_m, 9000);
  assert.equal(s.duration_s, 2900);
  assert.equal(s.hr_avg, 145);       // WHOOP vor Strava
  assert.equal(s.hr_max, 171);
  assert.equal(s.strain, 11.2);
  assert.equal(s.calories, 650);
  assert.equal(s.title, 'Z2');
  assert.deepEqual(s.sources.sort(), ['strava', 'whoop']);
  assert.equal(s.day, '2027-01-12');
});

test('Verschiedene Sportarten werden nicht zusammengeführt', () => {
  const a = act({ source: 'strava', category: 'laufen', start_at: t('18:00'), end_at: t('19:00') });
  const b = act({ source: 'whoop', category: 'kraft', start_at: t('18:00'), end_at: t('19:00') });
  assert.equal(shouldMerge(a, b), false);
  assert.equal(groupActivities([a, b]).length, 2);
});

test('Zu wenig Überlappung (< 50 %) → zwei Sessions', () => {
  const a = act({ source: 'strava', category: 'laufen', start_at: t('18:00'), end_at: t('19:00') });
  const b = act({ source: 'whoop', category: 'laufen', start_at: t('18:40'), end_at: t('19:40') });
  assert.equal(groupActivities([a, b]).length, 2);
});

test('Zwei Strava-Läufe (Warmup + 5 km) bleiben getrennt', () => {
  const a = act({ source: 'strava', category: 'laufen', start_at: t('11:07'), end_at: t('11:17') });
  const b = act({ source: 'strava', category: 'laufen', start_at: t('11:16'), end_at: t('11:35') });
  assert.equal(groupActivities([a, b]).length, 2);
});

test('Fußballabend: Aufwärmen + Spiel (Footbar) + eine WHOOP-Einheit → eine Session, Distanz summiert', () => {
  const warm = act({ source: 'strava', category: 'fussball', subtype: 'aufwaermen', name: 'Aufwärmen vs. A by Footbar', start_at: t('18:51'), end_at: t('19:24'), moving_s: 1600, distance_m: 2600 });
  const game = act({ source: 'strava', category: 'fussball', subtype: 'spiel', name: 'Spiel vs. A by Footbar', start_at: t('19:29'), end_at: t('21:33'), moving_s: 6000, distance_m: 11700 });
  const whoop = act({ source: 'whoop', category: 'fussball', start_at: t('18:50'), end_at: t('21:35'), duration_s: 9900, hr_avg: 140, strain: 16.1 });
  const sessions = buildSessions([warm, game, whoop]);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].distance_m, 14300);
  assert.equal(sessions[0].duration_s, 7600);
  assert.equal(sessions[0].title, 'Spiel vs. A by Footbar');
  assert.equal(sessions[0].subtype, 'spiel');
  assert.equal(sessions[0].strain, 16.1);
  assert.equal(sessions[0].activities.length, 3);
});

test('Fußballabend ohne WHOOP: zwei Sessions, aber gleicher Fußballtag', () => {
  const warm = act({ source: 'strava', category: 'fussball', subtype: 'aufwaermen', start_at: t('18:51'), end_at: t('19:24') });
  const game = act({ source: 'strava', category: 'fussball', subtype: 'spiel', start_at: t('19:29'), end_at: t('21:33') });
  const other = act({ source: 'strava', category: 'fussball', subtype: 'training', start_at: t('18:50', '2027-01-14'), end_at: t('20:40', '2027-01-14') });
  const s = buildSessions([warm, game, other]);
  assert.equal(s.length, 3);
  assert.equal(s[0].football_day_key, s[1].football_day_key);
  assert.notEqual(s[1].football_day_key, s[2].football_day_key);
});

test('Rolle + Strava-Rücklauf: gleiche Startzeit ± 5 min → eine Session, Rolle-Distanz wird nicht doppelt gezählt', () => {
  const rolle = act({ source: 'rolle', category: 'rad', subtype: 'rolle', start_at: t('18:00'), end_at: t('21:00'), moving_s: 10800, distance_m: 75000, hr_avg: 130 });
  const strava = act({ source: 'strava', category: 'rad', subtype: 'rolle', name: 'Indoor Fahrrad', start_at: t('18:02'), end_at: t('21:02'), moving_s: 10800, distance_m: 75100 });
  const s = buildSessions([rolle, strava]);
  assert.equal(s.length, 1);
  assert.equal(s[0].distance_m, 75100);
  assert.equal(s[0].hr_avg, 130);
});

test('Gesperrte (manuell getrennte) Aktivitäten werden nicht automatisch zusammengeführt', () => {
  const a = act({ source: 'strava', category: 'laufen', start_at: t('18:00'), end_at: t('19:00') });
  const b = act({ source: 'whoop', category: 'laufen', start_at: t('18:00'), end_at: t('19:00'), locked: true });
  assert.equal(groupActivities([a, b]).length, 2);
});

test('Gelöschte Aktivitäten fallen raus', () => {
  const a = act({ source: 'strava', category: 'laufen', start_at: t('18:00'), end_at: t('19:00'), deleted_at: '2027-01-13' });
  assert.equal(groupActivities([a]).length, 0);
});

test('Lokaler Tag: Einheit kurz vor Mitternacht Berliner Zeit', () => {
  const a = act({ source: 'strava', category: 'laufen', start_at: '2027-01-12T22:30:00Z', end_at: '2027-01-12T22:50:00Z' });
  assert.equal(combineGroup([a]).day, '2027-01-12');
  const b = act({ source: 'strava', category: 'laufen', start_at: '2027-01-12T23:30:00Z', end_at: '2027-01-12T23:50:00Z' });
  assert.equal(combineGroup([b]).day, '2027-01-13');
});

test('Nur WHOOP: Dauer aus WHOOP, keine Distanz', () => {
  const w = act({ source: 'whoop', category: 'kraft', start_at: t('07:00'), end_at: t('08:00'), duration_s: 3600, hr_avg: 110, strain: 8 });
  const s = combineGroup([w]);
  assert.equal(s.duration_s, 3600);
  assert.equal(s.distance_m, null);
  assert.equal(s.strain, 8);
});

test('Sheet-Eintrag geht in der WHOOP-Einheit desselben Tages auf und liefert Distanz + Name', () => {
  const whoop = act({ source: 'whoop', category: 'laufen', start_at: t('17:00'), end_at: t('18:00'), duration_s: 3600, hr_avg: 150 });
  const shortW = act({ source: 'whoop', category: 'laufen', start_at: t('07:00'), end_at: t('07:20'), duration_s: 1200 });
  const sheet = act({ source: 'sheet', category: 'laufen', name: 'Lauf - Zone 2', start_at: t('12:00'), end_at: t('12:55'), duration_s: 3300, distance_m: 10040 });
  const ss = buildSessions([whoop, shortW, sheet]);
  assert.equal(ss.length, 2);
  const big = ss.find(s => s.sources.includes('sheet'));
  assert.equal(big.distance_m, 10040);
  assert.equal(big.hr_avg, 150);
  assert.equal(big.title, 'Lauf - Zone 2');
  assert.equal(big.category, 'laufen');
});

test('Sheet ohne passende Daten bleibt eigene Einheit, Kombination entfällt bei echten Daten', () => {
  const sheetRun = act({ source: 'sheet', category: 'laufen', name: 'Laufen', start_at: t('12:00'), end_at: t('12:50'), distance_m: 8000 });
  assert.equal(buildSessions([sheetRun]).length, 1);
  const kombi = act({ source: 'sheet', category: 'sonstiges', subtype: 'kombination', name: 'Kombination', start_at: t('12:00'), end_at: t('13:20') });
  const ride = act({ source: 'whoop', category: 'rad', start_at: t('09:00'), end_at: t('10:00') });
  assert.deepEqual(buildSessions([kombi, ride]).map(s => s.category), ['rad']);
  assert.deepEqual(buildSessions([kombi]).map(s => s.category), ['sonstiges']);
});

test('Sheet-Platzhalterzeit verschiebt die Session nicht', () => {
  const whoop = act({ source: 'whoop', category: 'laufen', start_at: t('17:00'), end_at: t('18:00'), duration_s: 3600 });
  const sheet = act({ source: 'sheet', category: 'laufen', start_at: t('12:00'), end_at: t('12:55'), duration_s: 3300, distance_m: 10040 });
  const [s] = buildSessions([whoop, sheet]);
  assert.equal(s.start_at, new Date(t('17:00')).toISOString());
  assert.equal(s.duration_s, 3300);
});
