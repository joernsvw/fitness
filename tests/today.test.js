import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekStrip, weekActive, vsBaseline, recoveryZone } from '../js/lib/today.js';
import { buildDayMap } from '../js/lib/stats.js';

test('weekStrip: Montag bis Sonntag mit Training, Status, Ruhetag und Zukunft', () => {
  // 2026-12-17 ist ein Donnerstag
  const map = buildDayMap(
    [{ day: '2026-12-14', category: 'laufen' }, { day: '2026-12-14', category: 'kraft' }, { day: '2026-12-17', category: 'fussball' }],
    [{ day: '2026-12-15', status: 'krank' }, { day: '2026-12-16', status: 'nichts' }]
  );
  const s = weekStrip(map, '2026-12-17');
  assert.equal(s.length, 7);
  assert.deepEqual(s.map(x => x.label), ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So']);
  assert.deepEqual(s.map(x => x.kind), ['done', 'status', 'rest', 'done', 'future', 'future', 'future']);
  assert.deepEqual(s[0].cats, ['kraft', 'laufen']);
  assert.equal(s[3].isToday, true);
  assert.equal(weekActive(s), 2);
});

test('weekStrip: heute ohne Eintrag ist offen, nicht Ruhetag', () => {
  const s = weekStrip(new Map(), '2026-12-14');
  assert.equal(s[0].kind, 'open');
  assert.equal(s[1].kind, 'future');
});

test('vsBaseline: Abweichung vom Schnitt der 7 Tage davor', () => {
  const rows = [60, 62, 64, 66, 68, 70, 72, 80].map((v, i) => ({ day: `2026-12-${String(10 + i).padStart(2, '0')}`, hrv_ms: v }));
  const r = vsBaseline(rows, 'hrv_ms');
  assert.equal(r.value, 80);
  assert.equal(r.avg, 66);
  assert.equal(r.diff, 14);
  assert.ok(Math.abs(r.pct - 21.21) < 0.01);
});

test('vsBaseline: zu wenig Verlauf gibt nur den Wert', () => {
  assert.deepEqual(vsBaseline([{ day: '2026-12-10', rhr: 50 }, { day: '2026-12-11', rhr: 48 }], 'rhr'), { value: 48, avg: null, diff: null, pct: null });
  assert.equal(vsBaseline([], 'rhr'), null);
});

test('recoveryZone', () => {
  assert.equal(recoveryZone(80), 'green');
  assert.equal(recoveryZone(50), 'yellow');
  assert.equal(recoveryZone(20), 'red');
  assert.equal(recoveryZone(null), 'none');
});
