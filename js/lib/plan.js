// Flexibler Wochenplan: feste Fußballtermine (auch wöchentlich wiederkehrend) + flexible Einheiten,
// Plan-vs.-Ist-Abgleich und Regel-Hinweise. Läuft im Browser, in Tests und in den Edge Functions.
import { addDays, weekday } from './dates.js';

export const INTENSITY = { locker: 'locker', mittel: 'mittel', hart: 'hart' };

/** Ist das ein Fußballspiel (nicht Training)? */
export const isGame = it => it.category === 'fussball' && (it.subtype === 'spiel' || /spiel/i.test(it.title || ''));
/** Beintraining im Kraftplan? */
export const isLegs = it => it.category === 'kraft' && /bein|unterkörper|kniebeug|squat|ganzkörper|lower/i.test(`${it.title || ''} ${it.details || ''}`);
/** Hartes Laufen? */
export const isHardRun = it => it.category === 'laufen' && (it.intensity === 'hart' || /intervall|tempo|schwelle|hiit|sprint/i.test(`${it.title || ''} ${it.details || ''}`));

/** Wiederkehrende Termine → Vorkommen im Zeitraum [from, to]
 * @param {any[]} recurring @param {string} from @param {string} to @returns {any[]} */
export function expandRecurring(recurring, from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = weekday(d);
    for (const r of recurring) {
      if (r.weekday !== wd || (r.valid_from && d < r.valid_from) || (r.valid_to && d > r.valid_to)) continue;
      out.push({
        key: `r:${r.id}:${d}`, recurring_event_id: r.id, virtual: true, day: d, category: r.category || 'fussball', kind: 'fixed',
        subtype: r.kind, title: r.title || (r.kind === 'spiel' ? 'Fußball-Spiel' : 'Fußball-Training'),
        start_time: r.start_time ? String(r.start_time).slice(0, 5) : null, duration_min: r.duration_min, status: 'geplant'
      });
    }
  }
  return out;
}

/**
 * Woche zusammenbauen.
 * planned: Zeilen aus planned_sessions. Eine Zeile mit recurring_event_id ersetzt das Vorkommen dieses Termins am selben Tag
 * (z. B. status 'abgesagt' oder 'verschoben').
 * sessions: tatsächliche Einheiten (category, subtype, day, title …)
 * @param {{ from: string, recurring?: any[], planned?: any[], sessions?: any[] }} args
 * @returns {{ day: string, items: any[], extra: any[], warnings: string[] }[]}
 */
export function buildWeek({ from, recurring = [], planned = [], sessions = [] }) {
  const to = addDays(from, 6);
  const overrides = new Map(planned.filter(p => p.recurring_event_id).map(p => [`${p.recurring_event_id}:${p.day}`, p]));
  const virt = expandRecurring(recurring, from, to).filter(v => !overrides.has(`${v.recurring_event_id}:${v.day}`));
  const own = planned.filter(p => p.day >= from && p.day <= to).map(p => ({
    ...p, key: `p:${p.id}`, start_time: p.start_time ? String(p.start_time).slice(0, 5) : null,
    subtype: p.recurring_event_id ? (recurring.find(r => r.id === p.recurring_event_id)?.kind ?? null) : (p.subtype ?? null)
  }));
  const all = [...virt, ...own];
  const days = [];
  for (let i = 0; i < 7; i++) {
    const day = addDays(from, i);
    const items = all.filter(x => x.day === day)
      .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'fixed' ? -1 : 1) || String(a.start_time || '99').localeCompare(String(b.start_time || '99')) || (a.sort || 0) - (b.sort || 0));
    const real = sessions.filter(s => s.day === day && s.subtype !== 'aufwaermen');
    const used = new Set();
    for (const it of items) {
      it.done = false;
      if (it.status === 'abgesagt' || it.status === 'verschoben') continue;
      // Fußball: passender Untertyp zuerst, sonst irgendeine Einheit der Sportart
      const cands = real.filter(s => !used.has(s) && s.category === it.category);
      const hit = cands.find(s => !it.subtype || !s.subtype || s.subtype === it.subtype) || cands[0];
      if (hit) { used.add(hit); it.done = true; it.session = hit; }
    }
    days.push({ day, items, extra: real.filter(s => !used.has(s)), warnings: [] });
  }
  addWarnings(days, all);
  return days;
}

/** Regeln: kein hartes Laufen/keine Beine am Vortag eines Spiels, nach dem Spiel locker.
 * @param {{ day: string, items: any[], warnings: string[] }[]} days @param {any[]} all */
export function addWarnings(days, all) {
  const active = it => it.status !== 'abgesagt' && it.status !== 'verschoben';
  const gameOn = d => all.some(x => x.day === d && active(x) && isGame(x));
  for (const d of days) {
    const its = d.items.filter(active);
    if (gameOn(addDays(d.day, 1))) {
      if (its.some(isHardRun)) d.warnings.push('Hartes Laufen am Tag vor dem Spiel');
      if (its.some(isLegs)) d.warnings.push('Beintraining am Tag vor dem Spiel');
    }
    if (gameOn(addDays(d.day, -1)) && its.some(x => !isGame(x) && (x.intensity === 'hart' || isHardRun(x) || isLegs(x)))) {
      d.warnings.push('Nach dem Spieltag besser locker');
    }
  }
  return days;
}

/** Ersatz, wenn ein Fußballtermin ausfällt */
export function replacementFor(item) {
  return isGame(item)
    ? { category: 'laufen', title: 'Lauf - Zone 2', intensity: 'mittel', details: 'Ersatz fürs ausgefallene Spiel, 60–75 min' }
    : { category: 'laufen', title: 'Lauf - Zone 2', intensity: 'locker', details: 'Ersatz fürs ausgefallene Training, 45–60 min' };
}

/** Kompakte Wochenübersicht (für den Coach / „Woche neu planen")
 * @param {{ day: string, items: any[], extra: any[] }[]} days */
export function weekForPrompt(days) {
  return days.map(d => ({
    tag: d.day,
    termine: d.items.map(i => ({
      sportart: i.category, titel: i.title, fest: i.kind === 'fixed' || undefined, zeit: i.start_time || undefined,
      intensitaet: i.intensity || undefined, status: i.status !== 'geplant' ? i.status : undefined, erledigt: i.done || undefined
    })),
    ungeplant: d.extra.length ? d.extra.map(s => s.title || s.category) : undefined
  }));
}
