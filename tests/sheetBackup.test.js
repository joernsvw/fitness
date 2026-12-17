import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colName, monthRange, kmText, timeText, dayCells, yearData, firstMonday, calendarMonthLines } from '../js/lib/sheetBackup.js';
import { buildDayMap } from '../js/lib/stats.js';

test('Spaltennamen und Monatsbereiche wie in „Sport 2026"', () => {
  assert.equal(colName(0), 'A'); assert.equal(colName(25), 'Z'); assert.equal(colName(26), 'AA'); assert.equal(colName(48), 'AW');
  assert.equal(monthRange(2027, 1), "'Sport 2027'!B3:E33");
  assert.equal(monthRange(2027, 2), "'Sport 2027'!F3:I30");
  assert.equal(monthRange(2027, 12), "'Sport 2027'!AT3:AW33");
  assert.equal(monthRange(2028, 2), "'Sport 2028'!F3:I31");
});

test('Zahlen wie von Hand getippt', () => {
  assert.equal(kmText(6050), '6,05'); assert.equal(kmText(0), '0'); assert.equal(kmText(102700), '102,70');
  assert.equal(timeText(2152), 'TIME(0;35;52)'); assert.equal(timeText(20309), 'TIME(5;38;29)');
});

test('Tätigkeit, Distanz und Zeit pro Tag', () => {
  const map = buildDayMap([
    { day: '2027-01-01', category: 'laufen', distance_m: 6050, duration_s: 2152 },
    { day: '2027-01-01', category: 'fussball', distance_m: 6940, duration_s: 5400 },
    { day: '2027-01-02', category: 'laufen', distance_m: 9990, duration_s: 3000 },
    { day: '2027-01-02', category: 'kraft', duration_s: 1800 },
    { day: '2027-01-03', category: 'kraft', duration_s: 1800 },
    { day: '2027-01-04', category: 'schwimmen', distance_m: 1700, duration_s: 2949 },
    { day: '2027-01-07', category: 'sonstiges', duration_s: 2700 }
  ], [{ day: '2027-01-05', status: 'kater' }, { day: '2027-01-06', status: 'ausgebucht' }]);
  assert.deepEqual(dayCells(map.get('2027-01-01')), ['Kombination', '=6,05+0+0+6,94', '=TIME(0;35;52)+TIME(0;0;0)+TIME(0;0;0)+TIME(1;30;0)']);
  // Kraft als 5. Teil der Kombination (nur in der Zeit)
  assert.deepEqual(dayCells(map.get('2027-01-02')), ['Kombination', '=9,99+0+0+0', '=TIME(0;50;0)+TIME(0;0;0)+TIME(0;0;0)+TIME(0;0;0)+TIME(0;30;0)']);
  assert.deepEqual(dayCells(map.get('2027-01-03')), ['Kraft', '', '=TIME(0;30;0)']);
  assert.deepEqual(dayCells(map.get('2027-01-07')), ['anderer Sport', '', '=TIME(0;45;0)']);
  assert.equal(dayCells(map.get('2027-01-04'))[0], 'Schwimmen');
  assert.deepEqual(dayCells(map.get('2027-01-05')), ['Kater', '', '']);
  assert.deepEqual(dayCells(map.get('2027-01-06')), ['Nix', '', '']);
  assert.deepEqual(dayCells(undefined), ['', '', '']);
});

test('Jahr: 12 Blöcke, Zukunft leer, nie vor 2027', () => {
  const map = buildDayMap([{ day: '2027-03-10', category: 'rad', distance_m: 30010, duration_s: 3730 }], []);
  const data = yearData(2027, map, '2027-03-10');
  assert.equal(data.length, 12);
  assert.equal(data[1].values.length, 28);
  assert.deepEqual(data[2].values[9], ['10.03.2027', 'Fahrrad', '=0+30,01+0+0', '=TIME(0;0;0)+TIME(1;2;10)+TIME(0;0;0)+TIME(0;0;0)']);
  assert.deepEqual(data[2].values[10], ['11.03.2027', '', '', '']);
  assert.throws(() => yearData(2026, map, '2026-12-17'));
});

test('Wochenliste startet am Montag vor Neujahr', () => {
  assert.equal(firstMonday(2026), '2025-12-29');
  assert.equal(firstMonday(2027), '2026-12-28');
});

test('Monatslinien im Kalender 2027 als Treppe am Monatsende', () => {
  const { top, left } = calendarMonthLines(2027);
  // Zeile 0: 28.–31.12.2026 | 1.–3.1.2027 → Linie links vom 1.1. (Freitag = Spalte 4)
  assert.ok(left.some(([r, c]) => r === 0 && c === 4));
  // 1.2.2027 ist ein Montag (Zeile 5): ganze Zeile oben abgetrennt, keine Linie links
  assert.deepEqual(top.filter(([r]) => r === 5).map(([, c]) => c), [0, 1, 2, 3, 4, 5, 6]);
  assert.ok(!left.some(([r]) => r === 5));
  // 1.3.2027 auch Montag (Zeile 9); 1.4.2027 Donnerstag (Zeile 13, Spalte 3)
  assert.deepEqual(top.filter(([r]) => r === 13).map(([, c]) => c), [3, 4, 5, 6]);
  assert.deepEqual(top.filter(([r]) => r === 14).map(([, c]) => c), [0, 1, 2]);
  assert.ok(left.some(([r, c]) => r === 13 && c === 3));
  // 12 Monatswechsel innerhalb von 53 Wochen + Neujahr 2028 → 13 senkrechte Stücke höchstens
  assert.ok(left.length <= 13);
});
