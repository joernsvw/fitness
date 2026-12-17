import test from 'node:test';
import assert from 'node:assert/strict';
import { weekLog, bubbleLabel } from '../js/lib/weeklog.js';
import { buildDayMap } from '../js/lib/stats.js';
import { effortHistory } from '../js/lib/efforts.js';

const sessions = [
  { day: '2026-12-14', category: 'laufen', duration_s: 3600, distance_m: 10000 },
  { day: '2026-12-14', category: 'kraft', duration_s: 1800, distance_m: 0 },
  { day: '2026-12-16', category: 'kraft', duration_s: 2700, distance_m: 0 },
  { day: '2026-12-09', category: 'fussball', duration_s: 5400, distance_m: 7000 }
];

test('weekLog: Wochen neueste zuerst, Hauptsportart, Summen, Zukunft', () => {
  const log = weekLog(buildDayMap(sessions), { today: '2026-12-17', weeks: 2 });
  assert.equal(log.length, 2);
  assert.equal(log[0].start, '2026-12-14');
  assert.equal(log[0].end, '2026-12-20');
  assert.equal(log[0].active, 2);
  assert.equal(log[0].duration_s, 8100);
  assert.equal(log[0].days[0].main, 'laufen');
  assert.deepEqual(log[0].days[0].cats.sort(), ['kraft', 'laufen']);
  assert.equal(log[0].days[4].future, true);
  assert.equal(log[1].days[2].size, 1);            // längster Tag (90 min)
  assert.ok(log[0].days[2].size > 0 && log[0].days[2].size < 1);
  assert.equal(log[0].days[1].size, 0);
});

test('weekLog: Filter blendet andere Sportarten aus', () => {
  const log = weekLog(buildDayMap(sessions), { today: '2026-12-17', weeks: 1, filter: ['kraft'] });
  assert.equal(log[0].days[0].main, 'kraft');
  assert.equal(log[0].distance_m, 0);
});

test('bubbleLabel: km bei Strecke, sonst Minuten', () => {
  assert.equal(bubbleLabel({ main: 'laufen', distance_m: 10040, duration_s: 3600 }), '10');
  assert.equal(bubbleLabel({ main: 'laufen', distance_m: 5550, duration_s: 1800 }), '5,6');
  assert.equal(bubbleLabel({ main: 'kraft', distance_m: 0, duration_s: 2700 }), "45'");
  assert.equal(bubbleLabel({ main: null }), '');
});

test('effortHistory: Bestzeit-Markierung und Jahre', () => {
  const rows = [
    { name: '5k', elapsed_s: 1300, start_at: '2025-05-01T08:00:00Z' },
    { name: '5k', elapsed_s: 1250, start_at: '2025-09-01T08:00:00Z' },
    { name: '5k', elapsed_s: 1280, start_at: '2026-03-01T08:00:00Z' },
    { name: '5k', elapsed_s: 1200, start_at: '2026-10-01T08:00:00Z' },
    { name: '10k', elapsed_s: 2600, start_at: '2026-10-01T08:00:00Z' }
  ];
  const h = effortHistory(rows, '5k');
  assert.deepEqual(h.points.map(p => p.pr), [true, true, false, true]);
  assert.deepEqual(h.byYear.map(y => y.year), [2026, 2025]);
  assert.equal(h.byYear[0].best.elapsed_s, 1200);
  assert.equal(h.byYear[0].runs[0].start_at, '2026-10-01T08:00:00Z');
});
