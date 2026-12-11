import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorizeStrava, categorizeWhoop, categorizeSheet, sheetActivity, footballSubtype } from '../js/lib/sports.js';

test('Strava: Grundsportarten', () => {
  assert.equal(categorizeStrava({ sport_type: 'Run', name: 'Z2' }).category, 'laufen');
  assert.equal(categorizeStrava({ sport_type: 'Swim', name: 'Schwimmen' }).category, 'schwimmen');
  assert.deepEqual(categorizeStrava({ sport_type: 'Ride', name: 'Fahrrad' }), { category: 'rad', subtype: null });
  assert.equal(categorizeStrava({ sport_type: 'WeightTraining', name: 'Push' }).category, 'kraft');
  assert.equal(categorizeStrava({ sport_type: 'Yoga', name: 'Yoga' }).category, 'sonstiges');
});

test('Strava: Footbar wird Fußball mit Untertyp', () => {
  assert.deepEqual(categorizeStrava({ sport_type: 'Soccer', name: 'Training by Footbar' }), { category: 'fussball', subtype: 'training' });
  assert.deepEqual(categorizeStrava({ sport_type: 'Soccer', name: 'Aufwärmen vs. Team A by Footbar' }), { category: 'fussball', subtype: 'aufwaermen' });
  assert.deepEqual(categorizeStrava({ sport_type: 'Soccer', name: 'Spiel vs. Team A by Footbar' }), { category: 'fussball', subtype: 'spiel' });
  assert.equal(categorizeStrava({ sport_type: 'Workout', name: '11-gegen-11 in X by Footbar' }).category, 'fussball');
});

test('Strava: Rolle / Indoor', () => {
  assert.deepEqual(categorizeStrava({ sport_type: 'Ride', name: 'Indoor Fahrrad' }), { category: 'rad', subtype: 'rolle' });
  assert.deepEqual(categorizeStrava({ sport_type: 'Ride', name: 'Abend', trainer: true }), { category: 'rad', subtype: 'rolle' });
  assert.deepEqual(categorizeStrava({ sport_type: 'VirtualRide', name: 'Zwift' }), { category: 'rad', subtype: 'rolle' });
  // Schwimmen im Hallenbad hat trainer=true, bleibt aber Schwimmen
  assert.equal(categorizeStrava({ sport_type: 'Swim', name: 'Schwimmen', trainer: true }).category, 'schwimmen');
});

test('Strava: Workout mit Kraft-Namen wird Kraft', () => {
  assert.equal(categorizeStrava({ sport_type: 'Workout', name: 'Krafttraining Beine' }).category, 'kraft');
  assert.equal(categorizeStrava({ sport_type: 'Workout', name: 'Dehnen' }).category, 'sonstiges');
});

test('WHOOP: Namen und IDs', () => {
  assert.equal(categorizeWhoop({ sport_name: 'Running' }).category, 'laufen');
  assert.equal(categorizeWhoop({ sport_name: 'Soccer' }).category, 'fussball');
  assert.equal(categorizeWhoop({ sport_name: 'Weightlifting' }).category, 'kraft');
  assert.equal(categorizeWhoop({ sport_name: 'strength-trainer' }).category, 'kraft');
  assert.deepEqual(categorizeWhoop({ sport_name: 'Spin' }), { category: 'rad', subtype: 'rolle' });
  assert.equal(categorizeWhoop({ sport_name: 'Swimming' }).category, 'schwimmen');
  assert.equal(categorizeWhoop({ sport_id: 123 }).category, 'kraft');
  assert.equal(categorizeWhoop({ sport_name: 'Yoga' }).category, 'sonstiges');
});

test('Sheet: Tätigkeiten und Tagesstatus', () => {
  assert.deepEqual(categorizeSheet('Laufen'), { category: 'laufen' });
  assert.deepEqual(categorizeSheet('Fahrrad'), { category: 'rad' });
  assert.deepEqual(categorizeSheet('Fußball'), { category: 'fussball' });
  assert.deepEqual(categorizeSheet('anderer Sport'), { category: 'sonstiges' });
  assert.deepEqual(categorizeSheet('Kombination'), { combination: true });
  assert.deepEqual(categorizeSheet('Nix'), { status: 'nichts' });
  assert.deepEqual(categorizeSheet('Nichts'), { status: 'nichts' });
  assert.deepEqual(categorizeSheet(' Krank '), { status: 'krank' });
  assert.deepEqual(categorizeSheet('Kater'), { status: 'kater' });
  assert.equal(categorizeSheet(''), null);
});

test('Sheet-Backup: Tätigkeit aus Kategorien', () => {
  assert.equal(sheetActivity(['laufen']), 'Laufen');
  assert.equal(sheetActivity(['laufen', 'kraft']), 'Laufen');
  assert.equal(sheetActivity(['laufen', 'fussball']), 'Kombination');
  assert.equal(sheetActivity(['fussball', 'fussball']), 'Fußball');
  assert.equal(sheetActivity([], 'kater'), 'Kater');
  assert.equal(sheetActivity([], 'nichts'), 'Nix');
  assert.equal(sheetActivity(['kraft']), '');
});

test('Footbar-Untertypen', () => {
  assert.equal(footballSubtype('Spiel, aber von der Bank by Footbar'), 'spiel');
  assert.equal(footballSubtype('Aufwärmen by Footbar'), 'aufwaermen');
  assert.equal(footballSubtype('Irgendwas by Footbar'), null);
});

test('Sheet: neue Status hin und zurück', () => {
  assert.deepEqual(categorizeSheet('Daydrinking'), { status: 'daydrinking' });
  assert.deepEqual(categorizeSheet('Ausgebucht'), { status: 'ausgebucht' });
  assert.equal(sheetActivity([], 'ausgebucht'), 'Ausgebucht');
});
