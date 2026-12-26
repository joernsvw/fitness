// Pop-ups beim Öffnen der App: fehlende Tage nachtragen, Verletzungs-Check-in.
// Jede Frage kommt höchstens einmal pro Tag; „Später" blendet sie für heute aus.
import { openSheet, toast, $, $$, esc } from './dom.js';
import { DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { addDays, dayLabel, localDay, daysBetween } from '../lib/dates.js';
import { injuryName } from './forms.js';
import { exerciseOn } from '../lib/injuries.js';
import * as db from '../db.js';

const seen = key => localStorage.getItem('fitness.prompt.' + key) === '1';
const markSeen = key => localStorage.setItem('fitness.prompt.' + key, '1');

export async function collectPrompts(today = localDay(new Date())) {
  const from = addDays(today, -2), to = addDays(today, -1);
  const [sessions, statuses, injuries] = await Promise.all([db.sessions(from, to), db.statuses(from, to), db.injuries()]);
  const out = [];
  for (const day of [from, to]) {
    if (sessions.some(s => s.day === day) || statuses.some(s => s.day === day && s.status)) continue;
    if (!seen(`day.${day}`)) out.push({ type: 'day', day, key: `day.${day}` });
  }
  for (const inj of injuries.filter(i => !i.end_day && i.start_day < today)) {
    if ((inj.injury_updates || []).some(u => u.day === today && u.trend)) continue;
    if (!seen(`inj.${inj.id}.${today}`)) out.push({ type: 'injury', injury: inj, key: `inj.${inj.id}.${today}` });
  }
  // Coach-Kosten über der Warnschwelle (einmal pro Monat)
  const month = today.slice(0, 7);
  if (!seen(`spend.${month}`)) {
    try {
      const sp = await db.coachSpend();
      if (sp.warn) out.push({ type: 'spend', spend: sp, key: `spend.${month}` });
    } catch { /* Coach noch nicht eingerichtet */ }
  }
  return out;
}

export async function runPrompts(onDone) {
  let prompts;
  try { prompts = await collectPrompts(); } catch { return; }
  if (!prompts.length) return;
  const today = localDay(new Date());
  let changed = false;
  const next = () => {
    const p = prompts.shift();
    if (!p) { if (changed) onDone?.(); return; }
    if (p.type === 'day') {
      openSheet(daysBetween(p.day, today) === 1 ? 'Was war gestern?' : `Was war ${dayLabel(p.day)}?`, (el, close) => {
        el.classList.add('prompt');
        el.innerHTML = `
          <p class="muted" style="margin-top:0">${dayLabel(p.day, true)}: kein Training gefunden.</p>
          <div class="statusgrid">${STATUS_KEYS.map(k => `<button data-s="${k}"><span class="dot" style="background:${DAY_STATUS[k].color || 'var(--empty)'}"></span><b>${DAY_STATUS[k].label}</b><small>${DAY_STATUS[k].hint}</small></button>`).join('')}</div>
          <div class="row" style="margin-top:12px"><button class="btn ghost" data-sport style="flex:1">Hatte Sport</button><button class="btn ghost" data-later style="flex:1">Später</button></div>
          <p class="muted small">„Hatte Sport": Die Einheit kommt über Strava/WHOOP nach.</p>`;
        $$('[data-s]', el).forEach(b => b.onclick = async () => {
          await db.setDay(p.day, b.dataset.s, null); markSeen(p.key); changed = true;
          toast(`${DAY_STATUS[b.dataset.s].label} eingetragen`); close(); next();
        });
        $('[data-sport]', el).onclick = () => { markSeen(p.key); close(); next(); };
        $('[data-later]', el).onclick = () => { markSeen(p.key); close(); next(); };
      });
    } else if (p.type === 'spend') {
      openSheet('Coach-Kosten', (el, close) => {
        el.classList.add('prompt');
        el.innerHTML = `<p>Der Coach hat diesen Monat schon <b>${p.spend.month_usd.toFixed(2)} $</b> verbraucht (Warnschwelle ${p.spend.limit} $).</p>
          <p class="muted small">Stand unter Mehr → Bereiche → Coach-Kosten.</p><button class="btn primary block" data-ok>Verstanden</button>`;
        $('[data-ok]', el).onclick = () => { markSeen(p.key); close(); next(); };
      });
    } else {
      const i = p.injury;
      openSheet(`${injuryName(i)}: wie ist es heute?`, (el, close) => {
        el.classList.add('prompt');
        el.innerHTML = `
          <p class="muted" style="margin-top:0">Seit ${dayLabel(i.start_day)}, Tag ${daysBetween(i.start_day, today) + 1}${i.note ? ' · ' + esc(i.note) : ''}</p>
          <h3>Heute schon Übungen dagegen gemacht?</h3>
          <div class="seg">${[['1', 'Ja'], ['0', 'Noch nicht']].map(([v, l]) => `<button data-ex="${v}">${l}</button>`).join('')}</div>
          <h3>Wie fühlt es sich an?</h3>
          <div class="trend">${['besser', 'gleich', 'schlechter', 'abgeheilt'].map(t => `<button data-t="${t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
          <button class="btn ghost block" data-later style="margin-top:12px">Später</button>`;
        // Fertig, sobald beide Fragen beantwortet sind. Nur eine beantwortet: der Knopf unten speichert sie.
        let ex = exerciseOn(i, today) ? true : null, trend = null, saving = false;
        const later = $('[data-later]', el);
        const mark = () => {
          $$('[data-ex]', el).forEach(b => b.setAttribute('aria-pressed', ex !== null && (b.dataset.ex === '1') === ex));
          $$('[data-t]', el).forEach(b => b.setAttribute('aria-pressed', b.dataset.t === trend));
          later.textContent = ex === null && !trend ? 'Später' : 'Nur das speichern';
        };
        const save = async () => {
          if (saving) return;
          saving = true;
          try {
            if (ex !== null) { await db.injuryExercises(i, today, ex); changed = true; }
            if (trend) {
              const sev = trend === 'besser' ? Math.max(1, i.severity - 1) : trend === 'schlechter' ? Math.min(3, i.severity + 1) : null;
              await db.injuryCheckin(i, today, trend, sev); changed = true;
            }
          } catch (e) { saving = false; toast(e.message); return; }
          markSeen(p.key);
          if (ex !== null || trend) toast(trend === 'abgeheilt' ? 'Abgeheilt 💪' : 'Notiert');
          close(); next();
        };
        const pick = () => { mark(); if (trend === 'abgeheilt' || (trend && ex !== null)) save(); };
        $$('[data-ex]', el).forEach(b => b.onclick = () => { ex = b.dataset.ex === '1'; pick(); });
        $$('[data-t]', el).forEach(b => b.onclick = () => { trend = b.dataset.t; pick(); });
        later.onclick = save;
        mark();
      });
    }
  };
  next();
}
