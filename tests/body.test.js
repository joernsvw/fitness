import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vo2Daily } from '../js/ui/body.js';

test('vo2Daily: letzter bekannter Wert gilt bis zum nächsten', () => {
  const rows = [{ day: '2026-11-28', vo2max: 55.1 }, { day: '2026-12-02', vo2max: 55.9 }, { day: '2026-12-01', vo2max: null }];
  const out = vo2Daily(rows, '2026-11-30', '2026-12-03');
  assert.deepEqual(out.map(r => r.vo2max), [55.1, 55.1, 55.9, 55.9]);
  assert.equal(vo2Daily(rows, '2026-11-01', '2026-11-01')[0].vo2max, null);
});
