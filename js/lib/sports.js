// Sportart-Zuordnung für Strava, WHOOP, Sheet und manuelle Einträge.
// Läuft im Browser, in Node-Tests und in den Edge Functions (Deno).

export const CATEGORIES = {
  kraft:     { label: 'Kraft',     color: '#E07A5F' },
  laufen:    { label: 'Laufen',    color: '#7BC47F' },
  fussball:  { label: 'Fußball',   color: '#E8C35A' },
  rad:       { label: 'Rad',       color: '#5FA8E8' },
  schwimmen: { label: 'Schwimmen', color: '#A48FE0' },
  sonstiges: { label: 'Sonstiges', color: '#9AA5A0' }
};
export const CATEGORY_KEYS = Object.keys(CATEGORIES);
export const CARDIO = ['laufen', 'fussball', 'rad', 'schwimmen'];

/** Filter-Chips im Verlauf. 'cardio' steht für alle Cardio-Kategorien. */
export const FILTERS = [
  { key: 'kraft', label: 'Kraft', cats: ['kraft'] },
  { key: 'cardio', label: 'Cardio gesamt', cats: CARDIO },
  { key: 'laufen', label: 'Laufen', cats: ['laufen'] },
  { key: 'fussball', label: 'Fußball', cats: ['fussball'] },
  { key: 'rad', label: 'Rad', cats: ['rad'] },
  { key: 'schwimmen', label: 'Schwimmen', cats: ['schwimmen'] }
];

/**
 * Tagesstatus. Sagt, warum an einem Tag kein (oder kaum) Sport lief.
 * „ausgebucht" und „daydrinking" können auch neben einer Mini-Einheit stehen (ein paar Liegestütze):
 * dann zählt der Tag als aktiv, ist aber als „keine Chance auf Cardio" markiert.
 */
export const DAY_STATUS = {
  nichts:      { label: 'Ruhetag',     color: null,      hint: 'Bewusst frei' },
  krank:       { label: 'Krank',       color: '#6b4a44', hint: 'Krank oder angeschlagen' },
  kater:       { label: 'Kater',       color: '#5c5238', hint: 'Abend davor zu lang' },
  daydrinking: { label: 'Daydrinking', color: '#5e4363', hint: 'Ab mittags (oder früher) unterwegs' },
  ausgebucht:  { label: 'Ausgebucht',  color: '#3e5068', hint: 'Ganzen Tag verplant, keine Chance auf Cardio' }
};
export const STATUS_KEYS = Object.keys(DAY_STATUS);

/** Verletzungen: Körperstellen und Schweregrade */
export const BODY_PARTS = ['Knie', 'Wade', 'Oberschenkel', 'Achilles', 'Sprunggelenk', 'Fuß', 'Leiste', 'Hüfte', 'Rücken', 'Schulter', 'Sonstiges'];
export const SIDES = { links: 'links', rechts: 'rechts', beide: 'beide' };
export const SEVERITY = { 1: 'leicht', 2: 'mittel', 3: 'stark' };

const STRAVA = {
  Run: 'laufen', TrailRun: 'laufen', VirtualRun: 'laufen',
  Ride: 'rad', VirtualRide: 'rad', GravelRide: 'rad', MountainBikeRide: 'rad', EBikeRide: 'rad', EMountainBikeRide: 'rad', Velomobile: 'rad', Handcycle: 'rad',
  Swim: 'schwimmen',
  Soccer: 'fussball',
  WeightTraining: 'kraft', Crossfit: 'kraft'
};
const STRENGTH_WORDS = /kraft|strength|gym|hantel|weights?|pull|push|beine|legs|oberkörper|upper|lower/i;

/** Strava-Aktivität → { category, subtype } */
export function categorizeStrava({ sport_type, type, name = '', trainer = false } = {}) {
  const st = sport_type || type || '';
  const n = name || '';
  if (/by Footbar/i.test(n) || st === 'Soccer') return { category: 'fussball', subtype: footballSubtype(n) };
  if (/indoor fahrrad|rollenstats|\brolle\b/i.test(n) || st === 'VirtualRide' || (STRAVA[st] === 'rad' && trainer)) {
    return { category: 'rad', subtype: 'rolle' };
  }
  if (STRAVA[st]) return { category: STRAVA[st], subtype: null };
  if ((st === 'Workout' || st === 'HighIntensityIntervalTraining') && STRENGTH_WORDS.test(n)) return { category: 'kraft', subtype: null };
  return { category: 'sonstiges', subtype: st || null };
}

/** Footbar-Namen: „Aufwärmen vs. X by Footbar", „Spiel vs. X by Footbar", „Training by Footbar" */
export function footballSubtype(name = '') {
  if (/aufw[äa]rm/i.test(name)) return 'aufwaermen';
  if (/\bspiel\b|\bvs\.?\s|gegen/i.test(name)) return 'spiel';
  if (/training/i.test(name)) return 'training';
  return null;
}

// Nur Fallback für alte Daten ohne sport_name; WHOOP v2 liefert sport_name.
const WHOOP_IDS = { 0: 'laufen', 1: 'rad', 45: 'kraft', 123: 'kraft' };

/** WHOOP-Workout (API v2: sport_name, ältere Daten: sport_id) → { category, subtype } */
export function categorizeWhoop({ sport_name, sport_id } = {}) {
  const n = (sport_name || '').toLowerCase();
  if (n) {
    if (/running|run\b|treadmill|track/.test(n)) return { category: 'laufen', subtype: null };
    if (/spin|indoor cycling|assault bike/.test(n)) return { category: 'rad', subtype: 'rolle' };
    if (/cycling|bike|biking/.test(n)) return { category: 'rad', subtype: null };
    if (/swim/.test(n)) return { category: 'schwimmen', subtype: null };
    if (/soccer|football|fußball/.test(n)) return { category: 'fussball', subtype: null };
    if (/weightlifting|strength|powerlifting|functional fitness|crossfit|resistance/.test(n)) return { category: 'kraft', subtype: null };
    return { category: 'sonstiges', subtype: n };
  }
  if (sport_id != null && WHOOP_IDS[sport_id]) return { category: WHOOP_IDS[sport_id], subtype: null };
  return { category: 'sonstiges', subtype: null };
}

/**
 * Tätigkeit aus dem alten Sheet / der alten Erfassungs-App.
 * Liefert { category } für Sport, { status } für Ruhetage, { combination: true } für „Kombination", sonst null.
 */
export function categorizeSheet(taetigkeit) {
  const t = String(taetigkeit || '').trim().toLowerCase();
  if (!t) return null;
  if (t.startsWith('lauf')) return { category: 'laufen' };
  if (t.startsWith('fahrrad') || t === 'rad' || t.startsWith('rolle')) return { category: 'rad' };
  if (t.startsWith('schwimm')) return { category: 'schwimmen' };
  if (t.startsWith('fußball') || t.startsWith('fussball')) return { category: 'fussball' };
  if (t.startsWith('kraft')) return { category: 'kraft' };
  if (t.startsWith('kombi')) return { combination: true };
  if (t.startsWith('ander')) return { category: 'sonstiges' };
  if (t === 'nix' || t.startsWith('nicht')) return { status: 'nichts' };
  if (t.startsWith('krank')) return { status: 'krank' };
  if (t.startsWith('kater')) return { status: 'kater' };
  if (t.startsWith('daydrink')) return { status: 'daydrinking' };
  if (t.startsWith('ausgebucht')) return { status: 'ausgebucht' };
  return null;
}

/** Kategorie → Tätigkeit im Sheet-Backup. Mehrere Sportarten an einem Tag → „Kombination". */
const SHEET_NAMES = { laufen: 'Laufen', rad: 'Fahrrad', schwimmen: 'Schwimmen', fussball: 'Fußball', sonstiges: 'anderer Sport' };
export function sheetActivity(categories, status) {
  const cardio = [...new Set(categories)].filter(c => c !== 'kraft');
  if (cardio.length > 1) return 'Kombination';
  if (cardio.length === 1) return SHEET_NAMES[cardio[0]];
  if (status) return { nichts: 'Nix', krank: 'Krank', kater: 'Kater', daydrinking: 'Daydrinking', ausgebucht: 'Ausgebucht' }[status];
  return '';
}
