import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoveryTrends, weeklyByCategory, loadRatio, yearToDate } from '../js/lib/trends.js';
import { buildDayMap } from '../js/lib/stats.js';
import { addDays } from '../js/lib/dates.js';

const today = '2027-03-31';

test('Recovery: Schnitt 7/28 Tage, Abweichung und Bewertung je Richtung', () => {
  const rows = [];
  for (let i = 0; i < 28; i++) {
    const recent = i < 7;
    rows.push({ day: addDays(today, -i), recovery_score: recent ? 40 : 70, hrv_ms: recent ? 60 : 80, rhr: recent ? 55 : 48, sleep_hours: 7.5 });
  }
  const t = recoveryTrends(rows, today, { days: 30 });
  assert.equal(t.recovery_score.avg7, 40);
  assert.equal(t.recovery_score.avg28, (7 * 40 + 21 * 70) / 28);
  assert.equal(t.recovery_score.rating, 'schlecht');
  assert.equal(t.hrv_ms.rating, 'schlecht');
  assert.equal(t.rhr.rating, 'schlecht', 'höherer Ruhepuls ist schlecht');
  assert.equal(t.sleep_hours.rating, 'neutral');
  assert.equal(t.recovery_score.last, 40);
  assert.equal(t.recovery_score.lastDay, today);
  assert.equal(t.hrv_ms.series.length, 30);
  assert.equal(t.hrv_ms.series.at(-1).day, today);
});

test('Recovery: Lücken und leere Daten', () => {
  const t = recoveryTrends([{ day: addDays(today, -40), hrv_ms: 70 }], today);
  assert.equal(t.hrv_ms.avg7, null);
  assert.equal(t.hrv_ms.delta, null);
  assert.equal(t.hrv_ms.rating, 'neutral');
  assert.equal(t.hrv_ms.last, 70, 'letzter Wert auch außerhalb des Fensters');
  assert.equal(recoveryTrends([], today).recovery_score.last, null);
});

const sessions = [
  { day: '2027-03-29', category: 'laufen', duration_s: 3600, distance_m: 10000 },
  { day: '2027-03-30', category: 'kraft', duration_s: 1800 },
  { day: '2027-03-30', category: 'fussball', duration_s: 5400, distance_m: 8000 },
  { day: '2027-03-22', category: 'rad', duration_s: 7200, distance_m: 60000 }
];

test('Umfang je Woche und Sportart', () => {
  const w = weeklyByCategory(buildDayMap(sessions), { today, weeks: 3 });
  assert.deepEqual(w.map(x => x.week), ['2027-03-15', '2027-03-22', '2027-03-29']);
  const cur = w.at(-1);
  assert.equal(cur.byCat.laufen, 3600);
  assert.equal(cur.byCat.kraft, 1800);
  assert.equal(cur.total_s, 10800);
  assert.equal(cur.km, 18, 'Kraft zählt nicht zu den km');
  assert.equal(cur.activeDays, 2);
  assert.equal(w[1].km, 60);
  assert.equal(w[0].total_s, 0);
});

test('Belastung akut/chronisch', () => {
  const map = buildDayMap(sessions);
  const l = loadRatio(map, today);
  assert.equal(l.acute, 10800);
  assert.equal(l.chronic, 18000 / 4);
  assert.equal(l.level, 'hoch');
  assert.equal(loadRatio(buildDayMap([]), today).ratio, null);
  const even = [];
  for (let i = 0; i < 28; i++) even.push({ day: addDays(today, -i), category: 'laufen', duration_s: 1800 });
  assert.equal(loadRatio(buildDayMap(even), today).level, 'normal');
});

test('Jahr bis heute gegen Vorjahr', () => {
  const map = buildDayMap([
    ...sessions,
    { day: '2026-01-10', category: 'laufen', duration_s: 1800, distance_m: 5000 },
    { day: '2026-05-01', category: 'laufen', duration_s: 1800, distance_m: 5000 }
  ]);
  const y = yearToDate(map, today);
  assert.equal(y.now.days, 90);
  assert.equal(y.now.active, 3);
  assert.equal(y.now.rest, 87);
  assert.equal(y.now.runKm, 10);
  assert.equal(y.prev.active, 1, 'Mai im Vorjahr liegt nach dem Stichtag');
  assert.equal(y.prev.runKm, 5);
  assert.equal(yearToDate(map, '2028-02-29').prev.days, 59);
});
