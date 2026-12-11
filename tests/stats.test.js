import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildDayMap, computeStats, currentStreak, weeklyVolume, filterCategories } from '../js/lib/stats.js';
import { yearDays, weekStart, addDays } from '../js/lib/dates.js';

const sessions = [
  { day: '2027-01-01', category: 'laufen', duration_s: 3000, distance_m: 9000 },
  { day: '2027-01-02', category: 'kraft', duration_s: 3600 },
  { day: '2027-01-02', category: 'laufen', duration_s: 1800, distance_m: 6000 },
  { day: '2027-01-03', category: 'fussball', duration_s: 5400, distance_m: 8000 },
  { day: '2027-01-05', category: 'schwimmen', duration_s: 3000, distance_m: 2500 },
  { day: '2027-01-06', category: 'rad', duration_s: 7200, distance_m: 60000 },
  { day: '2027-01-07', category: 'laufen', duration_s: 2000, distance_m: 6000 }
];
const statuses = [{ day: '2027-01-04', status: 'kater' }];

test('Datumshelfer', () => {
  assert.equal(yearDays(2027).length, 365);
  assert.equal(yearDays(2028).length, 366);
  assert.equal(weekStart('2027-01-07'), '2027-01-04');
  assert.equal(addDays('2027-12-31', 1), '2028-01-01');
});

test('Kennzahlen: aktive Tage, Ruhetage nach Status, Serien', () => {
  const map = buildDayMap(sessions, statuses);
  const s = computeStats(map, { year: 2027, today: '2027-01-08' });
  assert.equal(s.days, 8);
  assert.equal(s.active, 6);
  assert.equal(s.rest.total, 2);
  assert.equal(s.rest.kater, 1);
  assert.equal(s.rest.ohne, 1);
  assert.equal(s.longestStreak, 3);
  assert.equal(s.perCat.laufen, 3);
  assert.equal(s.perCat.kraft, 1);
});

test('Aktuelle Serie: heute noch offen bricht nicht', () => {
  const map = buildDayMap(sessions, statuses);
  assert.equal(currentStreak(map, '2027-01-07'), 3);
  assert.equal(currentStreak(map, '2027-01-08'), 3);
  assert.equal(currentStreak(map, '2027-01-09'), 0);
});

test('Filter: Cardio gesamt umfasst Laufen, Fußball, Rad, Schwimmen', () => {
  assert.deepEqual([...filterCategories(['cardio'])].sort(), ['fussball', 'laufen', 'rad', 'schwimmen']);
  const map = buildDayMap(sessions, statuses);
  const s = computeStats(map, { year: 2027, today: '2027-01-08', filter: ['kraft'] });
  assert.equal(s.matching, 1);
  const c = computeStats(map, { year: 2027, today: '2027-01-08', filter: ['cardio'] });
  assert.equal(c.matching, 6);
});

test('Wochenumfang gefiltert', () => {
  const map = buildDayMap(sessions, statuses);
  const w = weeklyVolume(map, { today: '2027-01-08', weeks: 2, filter: ['laufen'] });
  assert.equal(w.length, 2);
  assert.equal(w[0].week, '2026-12-28');
  assert.equal(w[0].distance_m, 15000);   // 01.01. + 02.01.
  assert.equal(w[1].distance_m, 6000);
  assert.equal(w[1].activeDays, 1);
});

test('Neue Status: Daydrinking und Ausgebucht, auch neben Mini-Einheit', () => {
  const map = buildDayMap(
    [{ day: '2027-01-03', category: 'kraft', duration_s: 600 }],
    [{ day: '2027-01-02', status: 'daydrinking' }, { day: '2027-01-03', status: 'ausgebucht' }, { day: '2027-01-04', status: null, note: 'Wade zwickt' }]
  );
  const s = computeStats(map, { year: 2027, today: '2027-01-04' });
  assert.equal(s.rest.daydrinking, 1);
  assert.equal(s.rest.ausgebucht, 0);        // Tag mit Liegestützen zählt als aktiv …
  assert.equal(s.statusDays.ausgebucht, 1);  // … ist aber als ausgebucht markiert
  assert.equal(s.rest.ohne, 2);              // 01.01. und 04.01. (nur Notiz)
  assert.equal(map.get('2027-01-04').note, 'Wade zwickt');
});
