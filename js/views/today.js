import { esc, $, $$, toast } from '../ui/dom.js';
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { buildDayMap, computeStats } from '../lib/stats.js';
import { dayLabel, localDay, weekStart } from '../lib/dates.js';
import { loadWeek, itemLine, itemSheet } from './plan.js';
import { dayEntrySheet, injurySheet, injuryLine, sessionLine, sessionSheet } from '../ui/forms.js';
import * as db from '../db.js';
import { config } from '../config.js';

export async function render(el, rerender) {
  const today = localDay(new Date());
  const year = config.year;
  const [sessions, statuses, recovery, injuries] = await Promise.all([
    db.sessions(`${year}-01-01`, `${year}-12-31`), db.statuses(`${year}-01-01`, `${year}-12-31`), db.latestRecovery(), db.injuries()
  ]);
  const active = injuries.filter(i => !i.end_day);
  const week = await loadWeek(weekStart(today)).catch(() => []);
  const todayPlan = week.find(x => x.day === today);
  const planned = todayPlan?.items || [], planWarn = todayPlan?.warnings || [];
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
  const sub = [done ? cats.map(c => CATEGORIES[c].label).join(' + ') : (d?.status ? '' : 'Ein Training, und der Tag zählt.'),
    done && d?.status ? DAY_STATUS[d.status].label : '', d?.note ? esc(d.note) : ''].filter(Boolean).join(' · ');

  el.innerHTML = `
    <section class="card today">
      <svg class="ring" viewBox="0 0 96 96" aria-hidden="true"><circle class="bg" cx="48" cy="48" r="${R}"/>${segs}</svg>
      <div>
        <div class="muted small">${dayLabel(today, true)}</div>
        <div class="state">${statusTxt}</div>
        <div class="muted small">${sub}</div>
      </div>
    </section>

    <div class="kpis" style="margin-bottom:14px">
      <div class="kpi hero alert"><div><div class="l">Ruhetage ${year}</div><div class="v">${st.rest.total}</div></div>
        <div class="l" style="text-align:right">${STATUS_KEYS.filter(k => k !== 'nichts' && st.statusDays[k]).map(k => `${DAY_STATUS[k].label} ${st.statusDays[k]}`).join('<br>') || 'keine Ausreden 💪'}</div></div>
      <div class="kpi"><div class="v">${st.currentStreak}</div><div class="l">Serie (Tage)</div></div>
      <div class="kpi"><div class="v">${st.longestStreak}</div><div class="l">Längste Serie</div></div>
      <div class="kpi"><div class="v">${st.active}</div><div class="l">Aktive Tage</div></div>
    </div>

    <section class="card">
      <div class="actions">
        <button class="btn" data-a="kraft"><span class="ic" style="background:${CATEGORIES.kraft.color}"></span>Krafttraining starten</button>
        <button class="btn" data-a="rolle"><span class="ic" style="background:${CATEGORIES.rad.color}"></span>Rolle starten</button>
        <button class="btn" data-a="day"><span class="ic" style="background:${d?.status ? DAY_STATUS[d.status].color || 'var(--muted)' : 'var(--muted)'}"></span>${d?.status || d?.note ? 'Tag bearbeiten' : 'Tag eintragen'}</button>
      </div>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Verletzungen</h2><button class="btn ghost" data-a="injury">Neu</button></div>
      ${active.length ? `<ul class="list">${active.map(i => injuryLine(i, today)).join('')}</ul>` : '<p class="muted small" style="margin:8px 0 0">Alles heil.</p>'}
    </section>

    ${todays.length ? `<section class="card"><h2>Heute</h2><ul class="list">${todays.map(sessionLine).join('')}</ul></section>` : ''}

    <section class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Heute geplant</h2><a class="btn ghost" href="#/plan" style="padding:6px 12px;text-decoration:none">Woche</a></div>
      ${planned.length ? `<ul class="list">${planned.map(itemLine).join('')}</ul>` : '<p class="muted small" style="margin:8px 0 0">Nichts geplant. Ein Training, und der Tag zählt.</p>'}
      ${planWarn.map(w => `<p class="small" style="color:var(--warn);margin:6px 0 0">⚠ ${esc(w)}</p>`).join('')}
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
    kraft: () => { location.hash = '#/kraft'; },
    rolle: () => { location.hash = '#/rolle'; },
    day: () => dayEntrySheet(today, d, rerender),
    injury: () => injurySheet(null, rerender, today)
  };
  $$('[data-a]', el).forEach(b => b.onclick = actions[b.dataset.a]);
  $$('[data-injury]', el).forEach(b => b.onclick = () => injurySheet(injuries.find(i => String(i.id) === b.dataset.injury), rerender));
  $$('[data-session]', el).forEach(b => b.onclick = () => sessionSheet(todays.find(s => String(s.id) === b.dataset.session), rerender, todays));
  $$('[data-item]', el).forEach(b => b.onclick = () => itemSheet(planned.find(i => i.key === b.dataset.item), rerender));
}
