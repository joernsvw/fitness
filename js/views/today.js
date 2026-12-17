import { esc, $, $$, toast } from '../ui/dom.js';
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { buildDayMap, computeStats } from '../lib/stats.js';
import { addDays, dayLabel, localDay, weekStart } from '../lib/dates.js';
import { weekStrip, weekActive } from '../lib/today.js';
import { bodyTiles, bodySheet } from '../ui/body.js';
import { progressCard } from '../ui/progress.js';
import { streakSheet, restSheet } from '../ui/streaks.js';
import { loadWeek, itemLine, itemSheet } from './plan.js';
import { dayEntrySheet, injurySheet, injuryLine, sessionLine, sessionSheet } from '../ui/forms.js';
import * as db from '../db.js';
import { config } from '../config.js';

export async function render(el, rerender) {
  const today = localDay(new Date());
  const year = config.year;
  const [sessions, statuses, injuries, recRows] = await Promise.all([
    db.sessions(`${year - 1}-01-01`, `${year}-12-31`), db.statuses(`${year - 1}-01-01`, `${year}-12-31`), db.injuries(),
    db.recovery(addDays(today, -27), today).catch(() => [])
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

  const strip = weekStrip(map, today);
  const stripHtml = `<ol class="weekstrip" aria-label="Diese Woche, ${weekActive(strip)} von 7 Tagen aktiv">${strip.map(x => {
    const fill = x.kind === 'done' ? (x.cats.length > 1
      ? `conic-gradient(${x.cats.map((c, i) => `${CATEGORIES[c].color} ${i / x.cats.length * 360}deg ${(i + 1) / x.cats.length * 360}deg`).join(',')})`
      : CATEGORIES[x.cats[0]].color) : x.kind === 'status' ? DAY_STATUS[x.status]?.color || 'var(--empty)' : '';
    const what = x.kind === 'done' ? x.cats.map(c => CATEGORIES[c].label).join(' + ') : x.kind === 'status' ? DAY_STATUS[x.status]?.label
      : x.kind === 'future' ? 'kommt noch' : x.kind === 'open' ? 'offen' : 'Ruhetag';
    return `<li class="wd ${x.kind}${x.isToday ? ' is-today' : ''}" title="${esc(`${dayLabel(x.day)}: ${what}`)}"><i style="${fill ? `background:${fill}` : ''}"></i><span>${x.label}</span></li>`;
  }).join('')}</ol>`;

  // Frage an den Coach direkt von hier (wie „Ask a question" bei WHOOP)
  const asks = ['Was soll ich heute trainieren?', 'Wie war meine Woche?'];
  const coachHtml = `<section class="card ask">
      <a class="askbar" href="#/coach"><span>Frag den Coach …</span><span aria-hidden="true">›</span></a>
      <div class="chipset">${asks.map(q => `<a class="chip" href="#/coach?f=${encodeURIComponent(q)}">${esc(q)}</a>`).join('')}</div>
    </section>`;

  el.innerHTML = `
    <section class="card">
      <div class="today">
        <svg class="ring" viewBox="0 0 96 96" aria-hidden="true"><circle class="bg" cx="48" cy="48" r="${R}"/>${segs}</svg>
        <div>
          <div class="muted small">${dayLabel(today, true)}</div>
          <div class="state">${statusTxt}</div>
          <div class="muted small">${sub}</div>
        </div>
      </div>
      ${stripHtml}
    </section>

    ${bodyTiles(recRows)}

    <section class="card" id="weekProg"></section>

    ${coachHtml}

    ${todays.length ? `<section class="card"><h2>Heute gemacht</h2><ul class="list">${todays.map(sessionLine).join('')}</ul></section>` : ''}

    <section class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Heute geplant</h2><a class="btn ghost" href="#/plan" style="padding:6px 12px;text-decoration:none">Woche</a></div>
      ${planned.length ? `<ul class="list">${planned.map(itemLine).join('')}</ul>` : '<p class="muted small" style="margin:8px 0 0">Nichts geplant. Ein Training, und der Tag zählt.</p>'}
      ${planWarn.map(w => `<p class="small" style="color:var(--warn);margin:6px 0 0">⚠ ${esc(w)}</p>`).join('')}
    </section>

    <section class="card">
      <div class="actions">
        <button class="btn" data-a="kraft"><span class="ic" style="background:${CATEGORIES.kraft.color}"></span>Krafttraining starten</button>
        <button class="btn" data-a="rolle"><span class="ic" style="background:${CATEGORIES.rad.color}"></span>Rolle starten</button>
        <button class="btn" data-a="day"><span class="ic" style="background:${d?.status ? DAY_STATUS[d.status].color || 'var(--muted)' : 'var(--muted)'}"></span>${d?.status || d?.note ? 'Tag bearbeiten' : 'Tag eintragen'}</button>
        <button class="btn" data-a="injury"><span class="ic" style="background:var(--warn)"></span>Verletzung melden</button>
      </div>
    </section>

    ${active.length ? `<section class="card"><h2>Verletzungen</h2><ul class="list">${active.map(i => injuryLine(i, today)).join('')}</ul></section>` : ''}

    <div class="kpis" style="margin-bottom:14px">
      <button class="kpi hero alert" data-k="rest"><div><div class="l">Ruhetage ${year}</div><div class="v">${st.rest.total}</div></div>
        <div class="l" style="text-align:right">${STATUS_KEYS.filter(k => k !== 'nichts' && st.statusDays[k]).map(k => `${DAY_STATUS[k].label} ${st.statusDays[k]}`).join('<br>') || 'keine Ausreden 💪'}</div></button>
      <button class="kpi" data-k="current"><div class="v">${st.currentStreak}</div><div class="l">Serie (Tage) ›</div></button>
      <button class="kpi" data-k="longest"><div class="v">${st.longestStreak}</div><div class="l">Längste Serie ›</div></button>
      <div class="kpi"><div class="v">${st.active}</div><div class="l">Aktive Tage</div></div>
    </div>`;

  const actions = {
    kraft: () => { location.hash = '#/kraft'; },
    rolle: () => { location.hash = '#/rolle'; },
    day: () => dayEntrySheet(today, d, rerender),
    injury: () => injurySheet(null, rerender, today)
  };
  $$('[data-a]', el).forEach(b => b.onclick = actions[b.dataset.a]);
  progressCard($('#weekProg', el), sessions, { id: 'heute', title: 'Fortschritt', today, options: ['laufen', 'kraft', 'fussball', 'rad', 'schwimmen'] });
  $$('[data-body]', el).forEach(b => b.onclick = () => bodySheet(b.dataset.body, today, db.recoveryHistory));
  const kpi = {
    rest: () => restSheet(map, { year, today }),
    current: () => streakSheet('current', map, { from: `${year - 1}-01-01`, to: today, today }),
    longest: () => streakSheet('longest', map, { from: `${year}-01-01`, to: today, today })
  };
  $$('[data-k]', el).forEach(b => b.onclick = kpi[b.dataset.k]);
  $$('[data-injury]', el).forEach(b => b.onclick = () => injurySheet(injuries.find(i => String(i.id) === b.dataset.injury), rerender));
  $$('[data-session]', el).forEach(b => b.onclick = () => sessionSheet(todays.find(s => String(s.id) === b.dataset.session), rerender, todays));
  $$('[data-item]', el).forEach(b => b.onclick = () => itemSheet(planned.find(i => i.key === b.dataset.item), rerender));
}
