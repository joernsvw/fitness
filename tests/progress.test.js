import test from 'node:test';
import assert from 'node:assert/strict';
import { weeklySeries, sleepRestingHr, rolling } from '../js/lib/progress.js';
import { streakRuns, runDays, restDays } from '../js/lib/streaks.js';
import { buildDayMap } from '../js/lib/stats.js';

test('weeklySeries: Wochen ab Montag, nur gewählte Sportart, laufende Woche zuletzt', () => {
  const s = [
    { day: '2026-12-14', category: 'laufen', duration_s: 3600, distance_m: 10000 },
    { day: '2026-12-16', category: 'laufen', duration_s: 1800, distance_m: 5000 },
    { day: '2026-12-16', category: 'kraft', duration_s: 1800, distance_m: 0 },
    { day: '2026-12-06', category: 'laufen', duration_s: 1200, distance_m: 4000 }
  ];
  const w = weeklySeries(s, { today: '2026-12-17', weeks: 3, cats: ['laufen'] });
  assert.deepEqual(w.map(x => x.week), ['2026-11-30', '2026-12-07', '2026-12-14']);
  assert.equal(w[2].distance_m, 15000);
  assert.equal(w[2].count, 2);
  assert.equal(w[2].days, 2);
  assert.equal(w[0].distance_m, 4000);
  assert.equal(w[1].count, 0);
});

test('sleepRestingHr: niedrigere Hälfte ohne tiefste 5 %, Mittelwert', () => {
  // 200 Werte: 100× 50, 100× 70 → untere Hälfte = 100× 50; 5 tiefste weg → 95× 50
  const v = [...Array(100).fill(70), ...Array(100).fill(50)];
  assert.deepEqual(sleepRestingHr(v), { value: 50, used: 95, total: 200 });
  // Ausreißer nach unten fliegen raus
  const w = [...Array(5).fill(30), ...Array(95).fill(52), ...Array(100).fill(60)];
  assert.equal(sleepRestingHr(w).value, 52);
  assert.equal(sleepRestingHr([50, 51]), null);
  assert.equal(sleepRestingHr([...Array(40).fill(0), ...Array(10).fill(50)]), null);  // ungültige Werte zählen nicht
});

test('rolling: gleitender Schnitt überspringt Lücken', () => {
  assert.deepEqual(rolling([2, null, 4, 6], 2), [2, 2, 4, 5]);
});

const day = (d, c) => ({ day: d, category: c, duration_s: 1800, distance_m: 0 });
test('streakRuns: längste zuerst, laufende Serie trotz offenem heute', () => {
  const map = buildDayMap([day('2026-12-01', 'laufen'), day('2026-12-02', 'kraft'), day('2026-12-03', 'laufen'),
    day('2026-12-05', 'laufen'), day('2026-12-15', 'kraft'), day('2026-12-16', 'laufen')], [{ day: '2026-12-04', status: 'krank' }]);
  const runs = streakRuns(map, { from: '2026-12-01', to: '2026-12-17', today: '2026-12-17' });
  assert.deepEqual(runs.map(r => [r.start, r.days, r.current]), [['2026-12-01', 3, false], ['2026-12-15', 2, true], ['2026-12-05', 1, false]]);
  assert.deepEqual(runDays(map, runs[0]).map(d => d.cats), [['laufen'], ['kraft'], ['laufen']]);
  const rest = restDays(map, { year: 2026, today: '2026-12-17' });
  assert.equal(rest.byMonth[11].total, 17 - 6);
  assert.equal(rest.byMonth[11].byStatus.krank, 1);
  assert.equal(rest.days.find(d => d.day === '2026-12-04').status, 'krank');
});
