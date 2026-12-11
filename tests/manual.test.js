import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitActivity, mergeSessions } from '../js/lib/manual.js';

const t = (hhmm, day = '2027-01-12') => `${day}T${hhmm}:00+01:00`;
const act = o => ({ duration_s: null, moving_s: null, distance_m: null, hr_avg: null, hr_max: null, strain: null, calories: null, ...o });

const strava = act({ id: 'a1', source: 'strava', category: 'laufen', name: 'Z2', start_at: t('16:00'), end_at: t('16:50'), moving_s: 2900, distance_m: 9000, hr_avg: 150 });
const whoop = act({ id: 'a2', source: 'whoop', category: 'kraft', start_at: t('15:55'), end_at: t('16:55'), duration_s: 3600, hr_avg: 140, strain: 9.1 });

test('Trennen: WHOOP-Teil wird eigene, gesperrte Session', () => {
  const s = { id: 's1', category: 'laufen', activities: [strava, whoop] };
  const { rest, split } = splitActivity(s, 'a2');
  assert.equal(rest.category, 'laufen');
  assert.equal(rest.hr_avg, 150);
  assert.equal(rest.strain, null);
  assert.equal(split.category, 'kraft');
  assert.equal(split.strain, 9.1);
  assert.equal(rest.merge_locked && split.merge_locked, true);
  assert.equal('sources' in rest, false);
});

test('Trennen geht nicht bei nur einer Quelle', () => {
  assert.throws(() => splitActivity({ activities: [strava] }, 'a1'));
});

test('Zusammenführen: erste Session behält Sportart, Werte aus allen Quellen', () => {
  const a = { id: 's1', category: 'laufen', activities: [strava] };
  const b = { id: 's2', category: 'kraft', activities: [whoop] };
  const { keep, drop } = mergeSessions(a, [b]);
  assert.equal(keep.category, 'laufen');
  assert.equal(keep.distance_m, 9000);
  assert.equal(keep.hr_avg, 140);
  assert.equal(keep.strain, 9.1);
  assert.deepEqual(drop, ['s2']);
  assert.equal(keep.merge_locked, true);
});
