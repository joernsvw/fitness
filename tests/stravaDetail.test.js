import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tempo, compactDetail, compactStats, compactListItem, compactStreams } from '../js/lib/stravaDetail.js';

test('Tempo für Laufen und Rad', () => {
  assert.equal(tempo(1000 / 312, 'Run'), '5:12/km');
  assert.equal(tempo(7.9, 'Ride'), '28,4 km/h');
  assert.equal(tempo(7.9, 'VirtualRide'), '28,4 km/h');
  assert.equal(tempo(0, 'Run'), undefined);
});

test('Detail wird kompakt', () => {
  const d = compactDetail({
    id: 42, name: 'Zone 2', sport_type: 'Run', start_date_local: '2026-12-05T10:00:00Z', distance: 10040, elapsed_time: 3715, moving_time: 3700,
    average_speed: 2.714, average_heartrate: 145.4, max_heartrate: 160, total_elevation_gain: 37.6, average_cadence: 82, description: 'locker',
    splits_metric: [
      { split: 1, distance: 1000, elapsed_time: 370, average_speed: 2.7, average_heartrate: 140, elevation_difference: 3 },
      { split: 2, distance: 1000, elapsed_time: 365, average_speed: 2.74, average_heartrate: 146, elevation_difference: -2 }
    ],
    laps: [{ lap_index: 1, distance: 10040, elapsed_time: 3715 }],
    best_efforts: [{ name: '5k', elapsed_time: 1088, pr_rank: 1 }]
  }, [{ type: 'heartrate', distribution_buckets: [{ min: 0, max: 120, time: 60 }, { min: 120, max: 150, time: 3000 }, { min: 150, max: -1, time: 600 }] }]);
  assert.equal(d.km, 10.04);
  assert.equal(d.tempo, '6:08/km');
  assert.equal(d.kadenz, 164);
  assert.equal(d.puls, 145);
  assert.equal(d.splits.length, 2);
  assert.deepEqual(d.splits[1], { km: 2, m: 1000, zeit: '6:05', tempo: '6:05/km', puls: 146, hm: -2 });
  assert.equal(d.runden, undefined, 'eine einzige Runde ist keine Info');
  assert.equal(d.bestzeiten_im_lauf['5k'], '18:08 (PR-Rang 1)');
  assert.deepEqual(d.pulszonen.map(z => z.bereich), ['0–120', '120–150', 'ab 150']);
  assert.deepEqual(d.pulszonen.map(z => z.min), [1, 50, 10]);
  assert.ok(!('watt' in d));
});

test('Statistik und Suchtreffer', () => {
  const s = compactStats({ recent_run_totals: { count: 12, distance: 98000, moving_time: 36000, elevation_gain: 400 }, ytd_run_totals: { count: 0 }, all_ride_totals: { count: 3, distance: 90000, moving_time: 10800 } });
  assert.deepEqual(s.laufen.letzte_4_wochen, { anzahl: 12, km: 98, stunden: 10, hm: 400 });
  assert.equal(s.laufen.dieses_jahr, undefined);
  assert.equal(s.rad.gesamt.km, 90);
  assert.ok(!s.schwimmen);
  const li = compactListItem({ external_id: '7', name: 'Lauf', sport_type: 'Run', start_at: '2026-12-05T09:00:00Z', distance_m: 5000, duration_s: 1500, hr_avg: 150, raw: { average_speed: 1000 / 300 } });
  assert.deepEqual(li, { id: '7', start: '2026-12-05T09:00:00Z', name: 'Lauf', sport: 'Run', km: 5, zeit: '25:00', tempo: '5:00/km', puls: 150 });
});

test('Verlauf wird in Zeitabschnitte zusammengefasst', () => {
  const time = Array.from({ length: 601 }, (_, i) => i);
  const st = {
    time: { data: time }, distance: { data: time.map(s => (s <= 300 ? s * 4 : 1200 + (s - 300) * 2.5)) },
    heartrate: { data: time.map(s => (s <= 300 ? 170 : 140)) }, cadence: { data: time.map(() => 85) }
  };
  const v = compactStreams(st, 'Run', { teile: 2 });
  assert.deepEqual(v, [
    { von: '0:00', bis: '5:00', km: 1.2, tempo: '4:10/km', puls: 170, kadenz: 170 },
    { von: '5:00', bis: '10:00', km: 1.95, tempo: '6:40/km', puls: 140, kadenz: 170 }
  ]);
  const part = compactStreams(st, 'Run', { von: 5, bis: 7, teile: 4 });
  assert.equal(part.length, 4);
  assert.equal(part[0].von, '5:00');
  assert.equal(part.at(-1).bis, '7:00');
  assert.deepEqual(compactStreams({}, 'Run'), []);
  assert.deepEqual(compactStreams(st, 'Run', { von: 20 }), []);
  // Lücke in der Aufzeichnung darf nicht hängen bleiben
  assert.equal(compactStreams({ time: { data: [0, 1, 500, 501] }, distance: { data: [0, 3, 3, 6] } }, 'Run', { teile: 5 }).at(-1).bis, '8:21');
});
