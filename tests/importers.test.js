import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stravaToActivity, whoopWorkoutToActivity, whoopRecoveryToRow, whoopCycleToStrain } from '../js/lib/importers.js';
import { buildSessions } from '../js/lib/merge.js';

const stravaRun = { id: 1234567890123, name: 'Z2', sport_type: 'Run', start_date: '2027-01-12T15:00:00Z', elapsed_time: 3000, moving_time: 2900, distance: 9000.4, average_heartrate: 148.6, max_heartrate: 171, trainer: false };
const whoopRun = { id: 'ecfc6a15-4661-442f-a9a4-f160dd7afae8', start: '2027-01-12T14:58:00Z', end: '2027-01-12T15:52:00Z', sport_name: 'running', score_state: 'SCORED',
  score: { strain: 11.2463, average_heart_rate: 145, max_heart_rate: 172, kilojoule: 2700, distance_meter: 8900, zone_durations: { zone_two_milli: 1800000 } } };

test('Strava → Aktivität', () => {
  const a = stravaToActivity(stravaRun);
  assert.equal(a.external_id, '1234567890123');
  assert.equal(a.category, 'laufen');
  assert.equal(a.end_at, '2027-01-12T15:50:00.000Z');
  assert.equal(a.hr_avg, 149);
  assert.equal(a.moving_s, 2900);
});

test('Strava Footbar + Rolle', () => {
  assert.equal(stravaToActivity({ ...stravaRun, sport_type: 'Soccer', name: 'Spiel vs. X by Footbar' }).subtype, 'spiel');
  assert.equal(stravaToActivity({ ...stravaRun, sport_type: 'Ride', name: 'Indoor Fahrrad' }).subtype, 'rolle');
});

test('WHOOP-Workout → Aktivität', () => {
  const a = whoopWorkoutToActivity(whoopRun);
  assert.equal(a.category, 'laufen');
  assert.equal(a.duration_s, 3240);
  assert.equal(a.strain, 11.2);
  assert.equal(a.calories, 645);
  assert.deepEqual(a.zones, { zone_two_milli: 1800000 });
});

test('Strava + WHOOP desselben Laufs ergeben eine Session', () => {
  const s = buildSessions([stravaToActivity(stravaRun), whoopWorkoutToActivity(whoopRun)]);
  assert.equal(s.length, 1);
  assert.equal(s[0].distance_m, 9000.4);
  assert.equal(s[0].hr_avg, 145);
  assert.equal(s[0].strain, 11.2);
});

test('WHOOP-Krafttraining (ohne sport_name, alte ID 123)', () => {
  assert.equal(whoopWorkoutToActivity({ ...whoopRun, sport_name: null, sport_id: 123, score: null }).category, 'kraft');
});

test('Recovery: Tag = Aufwachtag (lokal)', () => {
  const rec = { cycle_id: 1, sleep_id: 'abc', created_at: '2027-01-13T06:40:00Z', score_state: 'SCORED', score: { recovery_score: 64, hrv_rmssd_milli: 71.234, resting_heart_rate: 49 } };
  const sleep = { end: '2027-01-12T23:30:00Z', score: { sleep_performance_percentage: 88, stage_summary: { total_in_bed_time_milli: 8 * 3600000, total_awake_time_milli: 1800000 } } };
  const r = whoopRecoveryToRow(rec, sleep);
  assert.equal(r.day, '2027-01-13');
  assert.equal(r.hrv_ms, 71.2);
  assert.equal(r.sleep_hours, 7.5);
  assert.equal(r.sleep_performance, 88);
  assert.equal(whoopRecoveryToRow(rec).day, '2027-01-13');
});

test('Zyklus-Strain', () => {
  assert.deepEqual(whoopCycleToStrain({ start: '2027-01-12T06:00:00Z', score: { strain: 14.37 } }), { day: '2027-01-12', day_strain: 14.4 });
  // Einschlafen vor Mitternacht: Zyklus gehört zum Folgetag (Tag des Aufwachens)
  assert.equal(whoopCycleToStrain({ start: '2026-12-08T22:30:00Z', score: { strain: 12 } }).day, '2026-12-09');
  assert.equal(whoopCycleToStrain({ start: '2026-12-09T00:30:00Z', score: { strain: 12 } }).day, '2026-12-09');
  assert.equal(whoopCycleToStrain({ id: 7, start: '2026-12-08T22:30:00Z', score: { strain: 12 } }, new Map([['7', '2026-12-10']])).day, '2026-12-10');
});
