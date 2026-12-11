// Kraft: Übungskatalog, geschätztes 1RM, Bestwerte, Volumen je Muskelgruppe.
// Reine Funktionen (Browser + Node-Tests).
import { localDay, weekStart, addDays } from './dates.js';

export const MUSCLES = ['Brust', 'Rücken', 'Schultern', 'Bizeps', 'Trizeps', 'Quadrizeps', 'Beinbeuger', 'Po', 'Waden', 'Core'];

/** Startkatalog, wird beim ersten Öffnen angelegt. [Name, Muskelgruppen, Gerät, Körpergewicht] */
export const DEFAULT_EXERCISES = [
  ['Bankdrücken', ['Brust', 'Trizeps', 'Schultern'], 'Langhantel'],
  ['Schrägbankdrücken Kurzhantel', ['Brust', 'Schultern'], 'Kurzhantel'],
  ['Liegestütze', ['Brust', 'Trizeps', 'Core'], null, true],
  ['Dips', ['Trizeps', 'Brust'], null, true],
  ['Schulterdrücken', ['Schultern', 'Trizeps'], 'Kurzhantel'],
  ['Seitheben', ['Schultern'], 'Kurzhantel'],
  ['Klimmzüge', ['Rücken', 'Bizeps'], null, true],
  ['Rudern Langhantel', ['Rücken', 'Bizeps'], 'Langhantel'],
  ['Latzug', ['Rücken', 'Bizeps'], 'Kabel'],
  ['Bizepscurls', ['Bizeps'], 'Kurzhantel'],
  ['Trizepsdrücken Kabel', ['Trizeps'], 'Kabel'],
  ['Kniebeugen', ['Quadrizeps', 'Po', 'Core'], 'Langhantel'],
  ['Kreuzheben', ['Beinbeuger', 'Po', 'Rücken'], 'Langhantel'],
  ['Rumänisches Kreuzheben', ['Beinbeuger', 'Po'], 'Langhantel'],
  ['Bulgarian Split Squats', ['Quadrizeps', 'Po'], 'Kurzhantel'],
  ['Ausfallschritte', ['Quadrizeps', 'Po'], 'Kurzhantel'],
  ['Beinpresse', ['Quadrizeps', 'Po'], 'Maschine'],
  ['Beinbeuger Maschine', ['Beinbeuger'], 'Maschine'],
  ['Nordic Curls', ['Beinbeuger'], null, true],
  ['Hip Thrust', ['Po', 'Beinbeuger'], 'Langhantel'],
  ['Wadenheben', ['Waden'], 'Maschine'],
  ['Copenhagen Plank', ['Core'], null, true],
  ['Plank', ['Core'], null, true],
  ['Hängendes Beinheben', ['Core'], null, true]
].map(([name, muscle_groups, equipment, bw]) => ({ name, muscle_groups, equipment, is_bodyweight: !!bw }));

/** Geschätztes 1RM nach Epley; bei Körpergewicht ohne Zusatzlast null. */
export function e1rm(weight, reps) {
  const w = Number(weight), r = Number(reps);
  if (!w || !r) return null;
  if (r === 1) return w;
  return Math.round(w * (1 + Math.min(r, 15) / 30) * 10) / 10;
}

const working = s => !s.is_warmup && s.reps;
const t = s => new Date(s.done_at).getTime();

/** Sätze einer Übung → Trainings (je Aktivität), älteste zuerst, mit Kennzahlen. */
export function exerciseHistory(sets) {
  const by = new Map();
  for (const s of sets.filter(working)) {
    const k = s.activity_id || localDay(s.done_at);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(s);
  }
  return [...by.entries()].map(([key, list]) => {
    list.sort((a, b) => t(a) - t(b));
    const best = Math.max(0, ...list.map(s => e1rm(s.weight_kg, s.reps) || 0)) || null;
    return {
      key, day: localDay(list[0].done_at), sets: list,
      e1rm: best,
      maxWeight: Math.max(0, ...list.map(s => Number(s.weight_kg) || 0)) || null,
      maxReps: Math.max(...list.map(s => s.reps)),
      volume: Math.round(list.reduce((v, s) => v + (Number(s.weight_kg) || 0) * s.reps, 0)),
      totalReps: list.reduce((v, s) => v + s.reps, 0)
    };
  }).sort((a, b) => a.day.localeCompare(b.day));
}

/** Bestwerte über alle Trainings einer Übung. */
export function records(history) {
  const best = (f) => history.reduce((b, h) => (h[f] != null && (!b || h[f] > b[f]) ? h : b), null);
  const e = best('e1rm'), w = best('maxWeight'), r = best('maxReps');
  return {
    e1rm: e ? { value: e.e1rm, day: e.day } : null,
    weight: w ? { value: w.maxWeight, day: w.day } : null,
    reps: r ? { value: r.maxReps, day: r.day } : null
  };
}

/**
 * Neue Bestwerte im aktuellen Training gegenüber allen früheren Sätzen der Übung.
 * @returns {string[]} z. B. ['1RM', 'Gewicht']
 */
export function newRecords(previousSets, currentSets) {
  const prev = records(exerciseHistory(previousSets));
  const cur = records(exerciseHistory(currentSets));
  const out = [];
  if (cur.e1rm && prev.e1rm && cur.e1rm.value > prev.e1rm.value) out.push('1RM');
  if (cur.weight && prev.weight && cur.weight.value > prev.weight.value) out.push('Gewicht');
  if (cur.reps && prev.reps && cur.reps.value > prev.reps.value && !cur.weight) out.push('Wiederholungen');
  return out;
}

/**
 * Arbeitssätze je Muskelgruppe und Woche (die erste Muskelgruppe zählt voll, weitere halb).
 * @returns {{ weeks: string[], rows: { muscle: string, counts: number[], total: number }[] }}
 */
export function muscleVolume(sets, exercisesById, { today, weeks = 8 }) {
  const first = addDays(weekStart(today), -(weeks - 1) * 7);
  const weekList = Array.from({ length: weeks }, (_, i) => addDays(first, i * 7));
  const counts = new Map(MUSCLES.map(m => [m, Array(weeks).fill(0)]));
  for (const s of sets.filter(working)) {
    const day = localDay(s.done_at);
    if (day < first || day > today) continue;
    const w = Math.floor((Date.parse(weekStart(day)) - Date.parse(first)) / (7 * 86400000));
    const ex = exercisesById.get(s.exercise_id);
    (ex?.muscle_groups || []).forEach((m, i) => {
      if (!counts.has(m)) counts.set(m, Array(weeks).fill(0));
      counts.get(m)[w] += i === 0 ? 1 : 0.5;
    });
  }
  const rows = [...counts.entries()].map(([muscle, c]) => ({ muscle, counts: c, total: c.reduce((a, b) => a + b, 0) }))
    .filter(r => r.total > 0).sort((a, b) => b.total - a.total);
  return { weeks: weekList, rows };
}

/** Vorschlag für die Sätze einer Übung aus dem letzten Training (Gewicht und Wdh. übernehmen). */
export function suggestSets(lastSets, fallbackCount = 3) {
  const w = (lastSets || []).filter(working).sort((a, b) => a.set_no - b.set_no);
  if (!w.length) return Array.from({ length: fallbackCount }, () => ({ weight_kg: null, reps: null }));
  return w.map(s => ({ weight_kg: s.weight_kg != null ? Number(s.weight_kg) : null, reps: s.reps }));
}

/** „3 × 8 · 60 kg" für die Anzeige. */
export function setsSummary(sets) {
  const w = sets.filter(working);
  if (!w.length) return '';
  const reps = [...new Set(w.map(s => s.reps))];
  const kg = Math.max(0, ...w.map(s => Number(s.weight_kg) || 0));
  return `${w.length} × ${reps.length === 1 ? reps[0] : reps.join('/')}${kg ? ` · ${String(kg).replace('.', ',')} kg` : ''}`;
}
