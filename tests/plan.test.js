import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandRecurring, buildWeek, replacementFor, weekForPrompt, isLegs, isHardRun } from '../js/lib/plan.js';

const rec = [
  { id: 'tr', category: 'fussball', kind: 'training', weekday: 2, start_time: '19:00:00', duration_min: 90, valid_from: '2026-01-01' },
  { id: 'tr2', category: 'fussball', kind: 'training', weekday: 4, start_time: '19:00:00', valid_from: '2026-01-01' },
  { id: 'sp', category: 'fussball', kind: 'spiel', weekday: 6, start_time: '15:00:00', valid_from: '2026-01-01', valid_to: '2026-12-31' }
];
const MON = '2026-12-14';

test('Wiederkehrende Termine werden aufgefaltet', () => {
  const v = expandRecurring(rec, MON, '2026-12-20');
  assert.deepEqual(v.map(x => [x.day, x.title, x.start_time]), [
    ['2026-12-15', 'Fußball-Training', '19:00'], ['2026-12-17', 'Fußball-Training', '19:00'], ['2026-12-19', 'Fußball-Spiel', '15:00']
  ]);
  assert.equal(expandRecurring(rec, '2027-01-02', '2027-01-02').length, 0, 'Spiel-Serie endet am 31.12.');
});

test('Absage ersetzt das Vorkommen, Ist hakt ab', () => {
  const planned = [
    { id: 'a', recurring_event_id: 'tr2', day: '2026-12-17', category: 'fussball', kind: 'fixed', title: 'Fußball-Training', status: 'abgesagt' },
    { id: 'b', day: '2026-12-16', category: 'laufen', kind: 'flexible', title: 'Lauf - Zone 2', intensity: 'locker', status: 'geplant' },
    { id: 'c', day: '2026-12-18', category: 'laufen', kind: 'flexible', title: 'Intervalle 6×800', intensity: 'hart', status: 'geplant' },
    { id: 'd', day: '2026-12-20', category: 'kraft', kind: 'flexible', title: 'Kraft Beine', intensity: 'mittel', status: 'geplant' }
  ];
  const sessions = [
    { day: '2026-12-15', category: 'fussball', subtype: 'aufwaermen', title: 'Aufwärmen' },
    { day: '2026-12-15', category: 'fussball', subtype: 'training', title: 'Training' },
    { day: '2026-12-16', category: 'laufen', title: 'Morgenlauf' },
    { day: '2026-12-16', category: 'kraft', title: 'Kraft' }
  ];
  const w = buildWeek({ from: MON, recurring: rec, planned, sessions });
  assert.equal(w.length, 7);
  const tue = w[1], wed = w[2], thu = w[3], fri = w[4], sun = w[6];
  assert.equal(tue.items[0].done, true);
  assert.deepEqual(tue.extra, [], 'Aufwärmen zählt nicht extra');
  assert.equal(wed.items[0].done, true);
  assert.deepEqual(wed.extra.map(s => s.title), ['Kraft']);
  assert.equal(thu.items.length, 1);
  assert.equal(thu.items[0].status, 'abgesagt');
  assert.equal(thu.items[0].subtype, 'training');
  assert.deepEqual(fri.warnings, ['Hartes Laufen am Tag vor dem Spiel']);
  assert.deepEqual(sun.warnings, ['Nach dem Spieltag besser locker']);
  const p = weekForPrompt(w);
  assert.equal(p[3].termine[0].status, 'abgesagt');
  assert.equal(p[1].termine[0].erledigt, true);
});

test('Regel-Erkennung und Ersatz', () => {
  assert.ok(isLegs({ category: 'kraft', title: 'Unterkörper' }));
  assert.ok(!isLegs({ category: 'kraft', title: 'Oberkörper Push' }));
  assert.ok(isHardRun({ category: 'laufen', title: 'Tempodauerlauf' }));
  assert.ok(!isHardRun({ category: 'laufen', title: 'Lauf - Zone 2', intensity: 'locker' }));
  assert.equal(replacementFor({ category: 'fussball', subtype: 'spiel' }).intensity, 'mittel');
  assert.equal(replacementFor({ category: 'fussball', subtype: 'training' }).category, 'laufen');
});
