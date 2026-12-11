import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseKm, parseTime, parseDate, parseLabel, sheetToRows } from '../js/lib/sheet.js';

test('Zahlen und Daten aus dem Sheet', () => {
  assert.equal(parseKm('7,92 km'), 7920);
  assert.equal(parseKm('102,70 km'), 102700);
  assert.equal(parseKm(''), null);
  assert.equal(parseTime('1:20:32'), 4832);
  assert.equal(parseTime('35:52'), 2152);
  assert.equal(parseTime('0:00:00'), null);
  assert.equal(parseDate('06.12.2024'), '2024-12-06');
  assert.equal(parseDate('46025,00 km'), null);
});

test('Tätigkeiten zuordnen', () => {
  assert.deepEqual(parseLabel('Nix'), { status: 'nichts', items: [] });
  assert.deepEqual(parseLabel('Zone 2 + Training').items.map(i => i.category), ['laufen', 'fussball']);
  assert.deepEqual(parseLabel('Z2 + Fahrrad').items.map(i => i.category), ['laufen', 'rad']);
  assert.equal(parseLabel('Lauf - Intervall').items[0].name, 'Lauf - Intervall');
  assert.equal(parseLabel('Spiel').items[0].subtype, 'spiel');
  assert.equal(parseLabel('Kombination').items[0].subtype, 'kombination');
  assert.equal(parseLabel('anderer Sport').items[0].category, 'sonstiges');
  assert.equal(parseLabel('Schwimmen').items[0].category, 'schwimmen');
});

test('Tage + Logs → Aktivitäten und Status', () => {
  const { activities, statuses } = sheetToRows(
    [
      { day: '2025-01-02', label: 'Lauf - Zone 2', km: '7,88 km' },
      { day: '2025-01-03', label: 'Krank' },
      { day: '2025-01-04', label: 'Z2 + Fahrrad', km: '30 km' },
      { day: '2026-01-04', label: 'Kombination', km: '23,52 km', time: '1:20:32' }
    ],
    [
      { day: '2025-01-02', category: 'laufen', km: '7,88', time: '1:05:38', hr: '143', note: '35°' },
      { day: '2025-01-04', category: 'rad', km: '26,29', time: '01:06:01', hr: '142' },
      { day: '2024-12-06', category: 'laufen', km: '7,92', time: '1:11:32', hr: '148' }
    ]
  );
  assert.deepEqual(statuses, [{ day: '2025-01-03', status: 'krank' }]);
  const by = k => activities.find(a => a.external_id === k);
  assert.equal(by('sheet-2025-01-02-laufen').duration_s, 3938);
  assert.equal(by('sheet-2025-01-02-laufen').hr_avg, 143);
  assert.deepEqual(by('sheet-2025-01-02-laufen').raw, { note: '35°' });
  assert.equal(by('sheet-2025-01-04-rad').distance_m, 26290);
  assert.equal(by('sheet-2025-01-04-laufen').distance_m, null);
  assert.equal(by('sheet-2026-01-04-sonstiges').distance_m, 23520);
  assert.ok(by('sheet-2024-12-06-laufen'));
  assert.equal(activities.length, 5);
});
