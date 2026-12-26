import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exerciseOn, exerciseStats } from '../js/lib/injuries.js';

const inj = (ups, end_day = null) => ({ start_day: '2026-12-01', end_day, injury_updates: ups.map(([day, exercises, trend = null]) => ({ day, exercises, trend })) });

test('exerciseStats: zählt ab dem ersten Tag mit Übungen, heute offen zählt nicht als ausgelassen', () => {
  const i = inj([['2026-12-05', null, 'gleich'], ['2026-12-20', true], ['2026-12-21', false], ['2026-12-23', true]]);
  assert.deepEqual(exerciseStats(i, '2026-12-24'), { done: ['2026-12-20', '2026-12-23'], days: 4, missed: 2, pct: 50, first: '2026-12-20' });
});

test('exerciseStats: heute gemacht zählt mit', () => {
  const s = exerciseStats(inj([['2026-12-23', true], ['2026-12-24', true]]), '2026-12-24');
  assert.equal(s.days, 2); assert.equal(s.missed, 0); assert.equal(s.pct, 100);
});

test('exerciseStats: abgeheilte Verletzung endet mit „Bis“', () => {
  const s = exerciseStats(inj([['2026-12-10', true], ['2026-12-12', true]], '2026-12-13'), '2026-12-24');
  assert.equal(s.days, 4); assert.equal(s.missed, 2);
});

test('exerciseStats: ohne Übungen leer', () => {
  assert.equal(exerciseStats(inj([['2026-12-23', false, 'besser']]), '2026-12-24').days, 0);
  assert.equal(exerciseStats({ start_day: '2026-12-01' }, '2026-12-24').first, null);
});

test('exerciseOn: gemacht, nicht gemacht, kein Eintrag', () => {
  const i = inj([['2026-12-22', true], ['2026-12-23', false]]);
  assert.deepEqual(['2026-12-22', '2026-12-23', '2026-12-24'].map(d => exerciseOn(i, d)), [true, false, null]);
});
