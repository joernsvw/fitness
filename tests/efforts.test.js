import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effortName, stravaBestEfforts, fmtEffort, topEfforts } from '../js/lib/efforts.js';

test('Distanz-Eingaben werden erkannt', () => {
  assert.equal(effortName('5k'), '5k');
  assert.equal(effortName('5 km'), '5k');
  assert.equal(effortName('5000'), '5k');
  assert.equal(effortName('10 KM'), '10k');
  assert.equal(effortName('1 km'), '1k');
  assert.equal(effortName('Halbmarathon'), 'Half-Marathon');
  assert.equal(effortName('HM'), 'Half-Marathon');
  assert.equal(effortName('21,1 km'), 'Half-Marathon');
  assert.equal(effortName('Marathon'), 'Marathon');
  assert.equal(effortName('Meile'), '1 mile');
  assert.equal(effortName('400m'), '400m');
  assert.equal(effortName('7 km'), null);
  assert.equal(effortName(''), null);
});

test('Strava-Details → Zeilen', () => {
  const rows = stravaBestEfforts({
    id: 21235458460, start_date: '2026-12-05T09:00:00Z',
    best_efforts: [
      { name: '1k', elapsed_time: 200, moving_time: 199, distance: 1000, start_date: '2026-12-05T09:01:00Z', pr_rank: 2 },
      { name: '5k', elapsed_time: 1088, moving_time: 1085, distance: 5000, start_date: '2026-12-05T09:02:00Z', pr_rank: 1 },
      { name: '5k', elapsed_time: 1200, distance: 5000 },
      { name: '10k', elapsed_time: 0 }
    ]
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[1], { activity_external_id: '21235458460', name: '5k', distance_m: 5000, elapsed_s: 1088, moving_s: 1085, start_at: '2026-12-05T09:02:00.000Z', pr_rank: 1 });
  assert.deepEqual(stravaBestEfforts({ id: 1 }), []);
});

test('Formatierung und Bestenliste', () => {
  assert.equal(fmtEffort(1088), '18:08');
  assert.equal(fmtEffort(5525), '1:32:05');
  const rows = [
    { name: '5k', elapsed_s: 1213, start_at: '2026-11-01T10:00:00Z' },
    { name: '5k', elapsed_s: 1088, start_at: '2026-12-05T10:00:00Z' },
    { name: '5k', elapsed_s: 1150, start_at: '2025-06-01T10:00:00Z' },
    { name: '10k', elapsed_s: 2500, start_at: '2026-12-05T10:00:00Z' }
  ];
  assert.deepEqual(topEfforts(rows, '5k').map(r => r.elapsed_s), [1088, 1150, 1213]);
  assert.deepEqual(topEfforts(rows, '5k', { year: 2025 }).map(r => r.elapsed_s), [1150]);
  assert.deepEqual(topEfforts(rows, '5k', { limit: 1 }).map(r => r.elapsed_s), [1088]);
});

test('Prognose nach Riegel aus aktuellen Bestleistungen', async () => {
  const { predictRaces } = await import('../js/lib/efforts.js');
  const now = new Date('2027-03-01T12:00:00Z');
  const rows = [
    { name: '5k', elapsed_s: 1200, start_at: '2027-02-10T10:00:00Z' },
    { name: '10k', elapsed_s: 2600, start_at: '2027-01-10T10:00:00Z' },
    { name: '1k', elapsed_s: 180, start_at: '2027-02-20T10:00:00Z' },        // zu kurz, zählt nicht
    { name: '5k', elapsed_s: 1000, start_at: '2026-05-01T10:00:00Z' }       // zu alt
  ];
  const p = Object.fromEntries(predictRaces(rows, { now }).map(x => [x.target, x]));
  assert.equal(p['5k'].seconds, 1200, 'echte 5 km schlagen die Hochrechnung aus 10 km');
  assert.equal(p['5k'].from.name, '5k');
  assert.equal(p['10k'].seconds, Math.min(2600, Math.round(1200 * 2 ** 1.06)));
  assert.equal(p['Half-Marathon'].seconds, Math.round(1200 * (21097.5 / 5000) ** 1.06));
  assert.equal(p['Marathon'].from.name, '10k', '5 km sind zu kurz für den Marathon (unter einem Fünftel)');
  assert.deepEqual(predictRaces([], { now }), []);
});
