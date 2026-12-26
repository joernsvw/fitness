// Übungen gegen eine Verletzung: an welchen Tagen gemacht, wie oft seit dem ersten Eintrag.
import { daysBetween } from './dates.js';

/** Eintrag eines Tages: true = gemacht, false = nicht gemacht, null = nichts eingetragen. */
export const exerciseOn = (injury, day) => (injury.injury_updates || []).find(u => u.day === day)?.exercises ?? null;

/**
 * Gezählt wird ab dem ersten Tag mit Übungen, nicht ab Beginn der Verletzung.
 * Ein heute noch offener Tag zählt nicht als ausgelassen.
 * @returns {{ done: string[], days: number, missed: number, pct: number, first: string|null }}
 */
export function exerciseStats(injury, today) {
  const end = injury.end_day && injury.end_day < today ? injury.end_day : today;
  const done = (injury.injury_updates || []).filter(u => u.exercises && u.day <= end).map(u => u.day).sort();
  if (!done.length) return { done, days: 0, missed: 0, pct: 0, first: null };
  const open = end === today && done.at(-1) !== today;
  const days = daysBetween(done[0], end) + (open ? 0 : 1);
  return { done, days, missed: days - done.length, pct: Math.round(done.length / days * 100), first: done[0] };
}
