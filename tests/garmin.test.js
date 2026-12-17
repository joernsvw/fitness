import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorizeGarmin, garminToActivity, garminVo2, garminRacePredictions, latestGarmin, keyExpiry, keyExpiryMessage, intervalsEvent, intervalsSummary } from '../js/lib/garmin.js';
import { buildSessions } from '../js/lib/merge.js';

test('Garmin-Sportarten', () => {
  assert.equal(categorizeGarmin('running').category, 'laufen');
  assert.deepEqual(categorizeGarmin('treadmill_running'), { category: 'laufen', subtype: 'laufband' });
  assert.deepEqual(categorizeGarmin('indoor_cycling'), { category: 'rad', subtype: 'rolle' });
  assert.equal(categorizeGarmin('road_biking').category, 'rad');
  assert.equal(categorizeGarmin('lap_swimming').category, 'schwimmen');
  assert.equal(categorizeGarmin('soccer').category, 'fussball');
  assert.equal(categorizeGarmin('strength_training').category, 'kraft');
  assert.equal(categorizeGarmin('yoga').category, 'sonstiges');
});

const run = { activityId: 1234567, activityName: 'Hamburg Laufen', startTimeGMT: '2026-12-17 06:00:00', activityType: { typeKey: 'running' },
  duration: 1800.4, movingDuration: 1790, distance: 6012.5, averageHR: 148.2, maxHR: 171, calories: 420, vO2MaxValue: 53 };

test('Garmin-Aktivität → activities-Zeile', () => {
  const a = garminToActivity(run);
  assert.equal(a.source, 'garmin');
  assert.equal(a.external_id, '1234567');
  assert.equal(a.start_at, '2026-12-17T06:00:00.000Z');
  assert.equal(a.end_at, '2026-12-17T06:30:00.000Z');
  assert.equal(a.duration_s, 1800);
  assert.equal(a.distance_m, 6012.5);
  assert.equal(a.hr_avg, 148);
  assert.equal(a.raw.vo2max, 53);
  assert.equal(garminToActivity({ activityId: 1 }), null);
  assert.equal(garminToActivity({ ...run, beginTimestamp: Date.parse('2026-12-17T07:00:00Z') }).start_at, '2026-12-17T07:00:00.000Z');
});

test('Garmin + Strava + WHOOP werden eine Session, Strava-Name und -Distanz gewinnen', () => {
  const strava = { id: 's', source: 'strava', category: 'laufen', name: '6 km locker', start_at: '2026-12-17T06:00:05Z', end_at: '2026-12-17T06:30:00Z', distance_m: 6000, moving_s: 1785, hr_avg: 147 };
  const whoop = { id: 'w', source: 'whoop', category: 'laufen', name: 'Running', start_at: '2026-12-17T05:59:00Z', end_at: '2026-12-17T06:31:00Z', hr_avg: 150, strain: 11.2 };
  const sessions = buildSessions([{ id: 'g', ...garminToActivity(run) }, strava, whoop]);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].title, '6 km locker');
  assert.equal(sessions[0].distance_m, 6000);
  assert.equal(sessions[0].hr_avg, 150);
  // nur Garmin: Garmin-Werte
  const only = buildSessions([{ id: 'g', ...garminToActivity(run) }]);
  assert.equal(only[0].distance_m, 6012.5);
  assert.equal(only[0].title, 'Hamburg Laufen');
});

test('VO2max und Wettkampfprognose', () => {
  const v = garminVo2([{ generic: { calendarDate: '2026-12-10', vo2MaxPreciseValue: 53.4, vo2MaxValue: 53 }, cycling: null },
    { generic: { calendarDate: '2026-12-12', vo2MaxValue: 54 }, cycling: { calendarDate: '2026-12-12', vo2MaxValue: 51 } }, { generic: {} }]);
  assert.deepEqual(v, { '2026-12-10': { vo2max: 53.4 }, '2026-12-12': { vo2max: 54, vo2max_rad: 51 } });
  const r = garminRacePredictions({ calendarDate: '2026-12-12', time5K: 1210.4, time10K: 2520, timeHalfMarathon: 5600, timeMarathon: 11900 });
  assert.deepEqual(r, { '2026-12-12': { race_5k_s: 1210, race_10k_s: 2520, race_hm_s: 5600, race_m_s: 11900 } });
  const l = latestGarmin([{ day: '2026-12-10', vo2max: 53.4 }, { day: '2026-12-12', vo2max: 54, ...r['2026-12-12'] }, { day: '2026-12-14', vo2max: null }]);
  assert.deepEqual(l.vo2max, { value: 54, day: '2026-12-12' });
  assert.equal(l.race['5k'], 1210);
  assert.equal(latestGarmin([]).race, null);
});

test('Ablauf des Garmin-Schlüssels', () => {
  const now = new Date('2027-12-03T20:00:00Z');
  assert.deepEqual(keyExpiry('2027-12-17T00:00:00+01:00', now), { days: 14, day: '2027-12-17', level: 'bald' });
  assert.equal(keyExpiry('2028-01-30T00:00:00+01:00', now).level, 'ok');
  assert.equal(keyExpiry('2027-12-01T00:00:00+01:00', now).level, 'abgelaufen');
  assert.equal(keyExpiry(null), null);
  assert.match(keyExpiryMessage('2027-12-17T00:00:00+01:00', now).title, /14 Tagen/);
  assert.equal(keyExpiryMessage('2027-12-16T00:00:00+01:00', now), null);   // 13 Tage: kein Stichtag
  assert.match(keyExpiryMessage('2027-12-04T00:00:00+01:00', now).title, /1 Tag ab/);
  assert.match(keyExpiryMessage('2027-12-03T00:00:00+01:00', now).title, /heute/);
});

test('Intervals-Event', () => {
  const ev = intervalsEvent({ datum: '2026-12-18', name: '5x1 km', sport: 'laufen', beschreibung: 'Warmup\n- 15m Z2 Pace\n\n5x\n- 1km 95-100% Pace\n- 2m Z1 Pace' });
  assert.deepEqual({ ...ev, description: undefined }, { category: 'WORKOUT', start_date_local: '2026-12-18T00:00:00', type: 'Run', name: '5x1 km', description: undefined });
  assert.equal(intervalsEvent({ datum: '2026-12-18', name: 'Rolle', sport: 'rolle', beschreibung: '- 60m Z2', uhrzeit: '18:30' }).start_date_local, '2026-12-18T18:30:00');
  assert.throws(() => intervalsEvent({ datum: '18.12.', name: 'x', beschreibung: '- 10m Z2' }), /datum/);
  assert.throws(() => intervalsEvent({ datum: '2026-12-18', name: 'x', sport: 'kraft2', beschreibung: '- 10m' }), /sport/);
  assert.throws(() => intervalsEvent({ datum: '2026-12-18', name: 'x', beschreibung: 'locker laufen' }), /Schritt/);
  assert.deepEqual(intervalsSummary({ id: 7, start_date_local: '2026-12-18T00:00:00', name: 'x', type: 'Run', moving_time: 2700, distance: 8450 }),
    { id: 7, tag: '2026-12-18', name: 'x', sport: 'Run', dauer_min: 45, km: 8.5, beschreibung: undefined });
});
