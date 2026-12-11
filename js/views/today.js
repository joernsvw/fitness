import { esc, $, $$, toast } from '../ui/dom.js';
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS } from '../lib/sports.js';
import { buildDayMap, computeStats } from '../lib/stats.js';
import { dayLabel, localDay } from '../lib/dates.js';
import { manualEntrySheet, statusSheet, journalSheet, sessionLine, sessionSheet } from '../ui/forms.js';
import * as db from '../db.js';
import { config } from '../config.js';

export async function render(el, rerender) {
  const today = localDay(new Date());
  const year = config.year;
  const [sessions, statuses, recovery] = await Promise.all([
    db.sessions(`${year}-01-01`, `${year}-12-31`), db.statuses(`${year}-01-01`, `${year}-12-31`), db.latestRecovery()
  ]);
  const map = buildDayMap(sessions, statuses);
  const st = computeStats(map, { year, today });
  const d = map.get(today);
  const todays = sessions.filter(s => s.day === today);
  const done = todays.length > 0;
  const cats = done ? CATEGORY_KEYS.filter(c => d.cats.has(c)) : [];

  // Ring: ein Segment je Sportart des Tages
  const R = 40, C = 2 * Math.PI * R;
  const segs = cats.length ? cats.map((c, i) => {
    const len = C / cats.length;
    return `<circle class="fg" cx="48" cy="48" r="${R}" stroke="${CATEGORIES[c].color}" stroke-dasharray="${len - (cats.length > 1 ? 4 : 0)} ${C}" stroke-dashoffset="${-i * len}"/>`;
  }).join('') : '';
  const statusTxt = done ? 'Tag erledigt' : d?.status ? DAY_STATUS[d.status].label : 'Noch offen';

  el.innerHTML = `
    <section class="card today">
      <svg class="ring" viewBox="0 0 96 96" aria-hidden="true"><circle class="bg" cx="48" cy="48" r="${R}"/>${segs}</svg>
      <div>
        <div class="muted small">${dayLabel(today, true)}</div>
        <div class="state">${statusTxt}</div>
        <div class="muted small">${done ? cats.map(c => CATEGORIES[c].label).join(' + ') : 'Ein Training, und der Tag zählt.'}</div>
      </div>
    </section>

    <div class="kpis" style="margin-bottom:14px">
      <div class="kpi hero alert"><div><div class="l">Ruhetage ${year}</div><div class="v">${st.rest.total}</div></div>
        <div class="l" style="text-align:right">davon krank ${st.rest.krank}<br>Kater ${st.rest.kater}</div></div>
      <div class="kpi"><div class="v">${st.currentStreak}</div><div class="l">Serie (Tage)</div></div>
      <div class="kpi"><div class="v">${st.longestStreak}</div><div class="l">Längste Serie</div></div>
      <div class="kpi"><div class="v">${st.active}</div><div class="l">Aktive Tage</div></div>
    </div>

    <section class="card">
      <h2>Schnellaktionen</h2>
      <div class="actions">
        <button class="btn" data-a="kraft"><span class="ic" style="background:${CATEGORIES.kraft.color}"></span>Krafttraining starten</button>
        <button class="btn" data-a="manual"><span class="ic" style="background:${CATEGORIES.laufen.color}"></span>Einheit eintragen</button>
        <button class="btn" data-a="journal"><span class="ic" style="background:var(--accent-2)"></span>Journal</button>
        <button class="btn" data-a="status"><span class="ic" style="background:var(--muted)"></span>Tagesstatus</button>
      </div>
    </section>

    ${todays.length ? `<section class="card"><h2>Heute</h2><ul class="list">${todays.map(sessionLine).join('')}</ul></section>` : ''}

    <section class="card">
      <h2>Heute geplant</h2>
      <div class="soon">Der flexible Wochenplan mit deinen Fußballterminen kommt in <b>Etappe 6</b>.</div>
    </section>

    <section class="card">
      <h2>Recovery</h2>
      ${recovery ? `<div class="kpis">
          <div><div class="big" style="color:${recovery.recovery_score >= 67 ? CATEGORIES.laufen.color : recovery.recovery_score >= 34 ? CATEGORIES.fussball.color : 'var(--warn)'}">${recovery.recovery_score ?? '–'}%</div><div class="muted small">Recovery</div></div>
          <div><div class="big">${recovery.hrv_ms ? Math.round(recovery.hrv_ms) : '–'}</div><div class="muted small">HRV ms</div></div>
          <div><div class="big">${recovery.rhr ?? '–'}</div><div class="muted small">Ruhepuls</div></div></div>
          <p class="muted small" style="margin:8px 0 0">${dayLabel(recovery.day)} · WHOOP</p>`
        : '<div class="soon">Noch keine Recovery-Daten. WHOOP wird in <b>Etappe 2</b> verbunden.</div>'}
    </section>`;

  const actions = {
    kraft: () => toast('Der Kraft-Logger kommt in Etappe 4. Bis dahin: Einheit eintragen.'),
    manual: () => manualEntrySheet(today, rerender, 'laufen'),
    journal: () => journalSheet(today, rerender),
    status: () => statusSheet(today, d?.status || null, rerender)
  };
  $$('[data-a]', el).forEach(b => b.onclick = actions[b.dataset.a]);
  $$('[data-session]', el).forEach(b => b.onclick = () => sessionSheet(todays.find(s => String(s.id) === b.dataset.session), rerender));
}
