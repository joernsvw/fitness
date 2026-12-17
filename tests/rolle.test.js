import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCP, parseCSC, parseHR, summarize, toRow, fromRow, toActivity, buildTCX, parseTCX, tcxName } from '../js/lib/rolle.js';

const dv = bytes => new DataView(new Uint8Array(bytes).buffer);

test('Bluetooth-Pakete', () => {
  // Flags 0x30 (Rad + Kurbel), 200 W, Rad 1000 Umdr. @ 2048, Kurbel 50 @ 1024
  const cp = parseCP(dv([0x30, 0x00, 200, 0, 0xE8, 0x03, 0, 0, 0x00, 0x08, 50, 0, 0x00, 0x04]));
  assert.equal(cp.power, 200);
  assert.deepEqual(cp.wheel, { revs: 1000, time: 2048, unit: 2048 });
  assert.deepEqual(cp.crank, { revs: 50, time: 1024, unit: 1024 });
  const csc = parseCSC(dv([0x01, 10, 0, 0, 0, 0x00, 0x04]));
  assert.deepEqual(csc, { wheel: { revs: 10, time: 1024, unit: 1024 }, crank: null });
  assert.equal(parseHR(dv([0x00, 142])), 142);
  assert.equal(parseHR(dv([0x01, 0x2C, 0x01])), 300);
});

const t0 = Date.parse('2026-12-17T18:00:00Z');
const samples = [[t0 + 1000, 150, 7.5, 85, 8, 0], [t0 + 2000, 170, 8.0, 0, 16, 140], [t0 + 3000, 160, 8.2, 90, 24, 144]];

test('Zusammenfassung, DB-Zeile, Aktivität', () => {
  const w = summarize(samples, t0, 3000, 24);
  assert.equal(Math.round(w.avgP), 160);
  assert.equal(w.maxP, 170);
  assert.equal(Math.round(w.avgC), 88);
  assert.equal(w.avgHr, 142);
  const row = toRow(w);
  assert.equal(row.start_at, '2026-12-17T18:00:00.000Z');
  assert.equal(row.avg_hr, 142);
  const back = fromRow({ ...row, id: 'x' });
  assert.equal(back.start, t0);
  assert.equal(back.dbId, 'x');
  const a = toActivity(w);
  assert.equal(a.source, 'rolle');
  assert.equal(a.external_id, String(t0));
  assert.equal(a.category, 'rad');
  assert.equal(a.subtype, 'rolle');
  assert.equal(a.moving_s, 3);
  assert.equal(a.hr_avg, 142);
});

test('TCX hin und zurück', () => {
  const w = summarize(samples, t0, 3000, 24);
  const x = buildTCX(w);
  assert.match(x, /<Activity Sport="Biking">/);
  assert.match(x, /<ns3:Watts>170<\/ns3:Watts>/);
  const back = parseTCX(x);
  assert.equal(back.start, t0);
  assert.equal(back.activeMs, 3000);
  assert.equal(back.distance, 24);
  assert.deepEqual(back.samples, samples);
  assert.match(tcxName(w), /^rolle-2026-12-17-\d{4}\.tcx$/);
  assert.throws(() => parseTCX('<x/>'), /keine Messpunkte/);
});
