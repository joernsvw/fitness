import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runForm, runEfforts, threshold, bestTimes, fmtPace } from '../js/lib/form.js';
import { garminToActivity, garminBestSplits, garminListItem, garminLaps } from '../js/lib/garmin.js';

const now = new Date('2026-06-30T12:00:00Z');
const run = (day, km, s, extra = {}) => ({ source: 'garmin', name: 'Laufen', start_at: `${day}T10:00:00Z`, distance_m: km * 1000, duration_s: s, hr_avg: 145, hr_max: 170, raw: {}, ...extra });
const easy = ['2026-06-10', '2026-06-14', '2026-06-20', '2026-06-25'].map(d => run(d, 10, 3200));

test('Schwelle kommt aus der stärksten Leistung, nicht aus lockeren Läufen', () => {
  const t = threshold(runEfforts([...easy, run('2026-06-12', 5.02, 1205)]), now);
  assert.equal(fmtPace(t.pace), '4:15/km');           // 5 km in 20:00 → 4:15 für eine Stunde
  assert.equal(t.from.name, '5k');
  assert.equal(t.from.elapsed_s, 1200);               // Zeit anteilig auf genau 5 km
});

test('Alte Bestleistung zählt nur, wenn es nichts aus den letzten 90 Tagen gibt', () => {
  const old = run('2026-02-10', 5, 1100);
  assert.equal(threshold(runEfforts([old, run('2026-06-12', 5, 1200)]), now).from.elapsed_s, 1200);
  assert.equal(threshold(runEfforts([old]), now).days, 180);
  assert.equal(threshold(runEfforts([run('2025-06-12', 5, 1100)]), now), null);
});

test('Messfehler und kurze Läufe verfälschen die Schwelle nicht', () => {
  assert.equal(runEfforts([run('2026-06-12', 5, 600)]).length, 0);
  assert.equal(threshold(runEfforts([run('2026-06-12', 1.61, 330)]), now), null);
});

test('Schnellste Teilstücke aus einem Intervalltraining schlagen den Durchschnitt', () => {
  const t = threshold(runEfforts([run('2026-06-12', 12, 3400, { raw: { bestzeiten: { '5k': 1260, '10k': 2700 } } })]), now);
  assert.equal(t.from.elapsed_s, 1260);
});

test('runForm: kompakte Stats', () => {
  const f = runForm([...easy, run('2026-06-12', 5, 1200, { hr_max: 188 })], [], now);
  assert.match(f.schwelle.grundlage, /5k in 20:00 am 2026-06-12 \(Garmin\)/);
  assert.deepEqual(f.lockere_laeufe, { tempo: '5:20/km', puls: 145, anzahl_6_wochen: 4 });
  assert.equal(f.intervall_tempo_5k, '4:00/km');
  assert.equal(f.prognosen.find(p => p.distanz === '5k').zeit, '20:00');
  assert.match(f.bestzeiten_12_monate['5k'], /^20:00 am 2026-06-12/);
  assert.equal(f.bestzeiten_12_monate['10k'], undefined);             // lockere 10er sind keine Bestzeit
  assert.equal(f.prognosen.some(p => p.distanz === 'Marathon'), false);  // und keine Grundlage für den Marathon
  assert.equal(f.hoechster_puls_12_monate, 188);
  assert.equal(runForm([], [], now), null);
});

test('Derselbe Lauf aus Strava und Garmin zählt einmal, Strava-Messung gewinnt', () => {
  const e = runEfforts([run('2026-06-12', 5.01, 1205)], [{ name: '5k', elapsed_s: 1198, start_at: '2026-06-12T10:00:20Z' }]);
  const top = bestTimes(e, '5k');
  assert.equal(top.length, 1);
  assert.equal(top[0].elapsed_s, 1198);
  assert.equal(bestTimes(e, '5k', { year: 2025 }).length, 0);
});

test('Garmin: Teilstücke, Pulszonen und Runden', () => {
  const a = { activityId: 7, activityName: 'Intervalle', startTimeGMT: '2026-06-12 10:00:00', activityType: { typeKey: 'running' }, duration: 3000, distance: 10000,
    averageHR: 160, fastestSplit_1000: 230.4, fastestSplit_5000: 1260.2, hrTimeInZone_1: 60, hrTimeInZone_4: 1200 };
  assert.deepEqual(garminBestSplits(a), { '1k': 230, '5k': 1260 });
  assert.deepEqual(garminBestSplits({}), {});
  const item = garminListItem(garminToActivity(a));
  assert.equal(item.tempo, '5:00/km');
  assert.deepEqual(item.schnellste_teilstuecke, { '1k': '3:50', '5k': '21:00' });
  assert.deepEqual(item.minuten_je_pulszone, [1, 0, 0, 20, 0]);
  assert.deepEqual(garminLaps({ lapDTOs: [{ lapIndex: 1, distance: 1000, duration: 230, averageHR: 171.4, maxHR: 178, intensityType: 'ACTIVE' }] }),
    [{ nr: 1, km: 1, zeit: '3:50', tempo: '3:50/km', puls: 171, puls_max: 178, art: 'ACTIVE' }]);
  assert.deepEqual(garminLaps(null), []);
});
