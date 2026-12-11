import { test } from 'node:test';
import assert from 'node:assert/strict';
import { e1rm, exerciseHistory, records, newRecords, muscleVolume, suggestSets, setsSummary, DEFAULT_EXERCISES } from '../js/lib/strength.js';

const set = (o) => ({ is_warmup: false, exercise_id: 'bank', ...o });

test('e1RM nach Epley', () => {
  assert.equal(e1rm(100, 1), 100);
  assert.equal(e1rm(100, 5), 116.7);
  assert.equal(e1rm(null, 10), null);
  assert.equal(e1rm(60, 0), null);
});

const old = [
  set({ activity_id: 'w1', done_at: '2027-01-04T18:00:00Z', set_no: 1, reps: 8, weight_kg: 60 }),
  set({ activity_id: 'w1', done_at: '2027-01-04T18:03:00Z', set_no: 2, reps: 8, weight_kg: 60 }),
  set({ activity_id: 'w1', done_at: '2027-01-04T17:58:00Z', set_no: 0, reps: 10, weight_kg: 40, is_warmup: true })
];
const now = [
  set({ activity_id: 'w2', done_at: '2027-01-11T18:00:00Z', set_no: 1, reps: 6, weight_kg: 70 }),
  set({ activity_id: 'w2', done_at: '2027-01-11T18:03:00Z', set_no: 2, reps: 5, weight_kg: 70 })
];

test('Verlauf je Training, Aufwärmsätze zählen nicht', () => {
  const h = exerciseHistory([...old, ...now]);
  assert.equal(h.length, 2);
  assert.equal(h[0].day, '2027-01-04');
  assert.equal(h[0].volume, 960);
  assert.equal(h[0].sets.length, 2);
  assert.equal(h[1].e1rm, 84);
  assert.deepEqual(records(h).weight, { value: 70, day: '2027-01-11' });
});

test('Neue Bestwerte erkennen', () => {
  assert.deepEqual(newRecords(old, now), ['1RM', 'Gewicht']);
  assert.deepEqual(newRecords([], now), []);
});

test('Volumen je Muskelgruppe: erste voll, weitere halb', () => {
  const ex = new Map([['bank', { muscle_groups: ['Brust', 'Trizeps'] }]]);
  const v = muscleVolume([...old, ...now], ex, { today: '2027-01-12', weeks: 2 });
  assert.deepEqual(v.weeks, ['2027-01-04', '2027-01-11']);
  assert.deepEqual(v.rows.find(r => r.muscle === 'Brust').counts, [2, 2]);
  assert.deepEqual(v.rows.find(r => r.muscle === 'Trizeps').counts, [1, 1]);
});

test('Vorschlag aus letztem Training, Anzeige', () => {
  assert.deepEqual(suggestSets(old), [{ weight_kg: 60, reps: 8 }, { weight_kg: 60, reps: 8 }]);
  assert.equal(suggestSets([], 3).length, 3);
  assert.equal(setsSummary(now), '2 × 6/5 · 70 kg');
});

test('Katalog: eindeutige Namen, bekannte Muskelgruppen', () => {
  assert.equal(new Set(DEFAULT_EXERCISES.map(e => e.name)).size, DEFAULT_EXERCISES.length);
});
