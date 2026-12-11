// Manuelles Trennen und Zusammenführen von Sessions.
// Reine Funktionen: berechnen die neuen Session-Zeilen, die db.js dann speichert.
// Ergebnis-Sessions sind gesperrt (merge_locked), damit der automatische Merge sie nicht wieder ändert.
import { combineGroup } from './merge.js';

const row = (group, extra = {}) => {
  const { sources: _s, ...r } = combineGroup(group);
  return { ...r, merge_locked: true, ...extra };
};

/**
 * Eine Rohaktivität aus ihrer Session lösen.
 * @returns {{ rest: object, split: object }} neue Werte für die alte Session und die neue Session
 */
export function splitActivity(session, activityId) {
  const acts = session.activities || [];
  const one = acts.find(a => String(a.id) === String(activityId));
  const others = acts.filter(a => a !== one);
  if (!one || !others.length) throw new Error('Eine Einheit mit nur einer Quelle kann nicht getrennt werden.');
  const key = session.football_day_key || null;
  return {
    rest: row(others, { category: session.category, football_day_key: key }),
    split: row([one], { football_day_key: one.category === 'fussball' ? key : null })
  };
}

/**
 * Zwei (oder mehr) Sessions zu einer zusammenführen. Die erste bleibt bestehen und
 * behält ihre Sportart; die übrigen werden gelöscht.
 * @returns {{ keep: object, drop: string[] }}
 */
export function mergeSessions(main, others) {
  const acts = [main, ...others].flatMap(s => s.activities || []);
  if (!acts.length) throw new Error('Keine Rohdaten zum Zusammenführen.');
  return {
    keep: row(acts, { category: main.category, football_day_key: main.football_day_key || null }),
    drop: others.map(s => s.id)
  };
}
