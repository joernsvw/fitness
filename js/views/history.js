import { esc, $, $$, toast } from '../ui/dom.js';
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { buildDayMap, computeStats, filterCategories } from '../lib/stats.js';
import { dayLabel, localDay, addDays, weekStart } from '../lib/dates.js';
import { dotGrid } from '../ui/dotgrid.js';
import { menuHtml, bindMenu } from '../ui/menu.js';
import { sessionLine, sessionSheet, dayEntrySheet } from '../ui/forms.js';
import * as db from '../db.js';
import { config } from '../config.js';
import { explainDisabled } from '../ui/buttons.js';
import { progressCard } from '../ui/progress.js';
import { streakSheet, restSheet } from '../ui/streaks.js';

const ui = { sel: localStorage.getItem('fitness.verlauf.sel') || 'gesamt', range: localStorage.getItem('fitness.verlauf.range') || '6m', selected: null, year: null };
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const OPTIONS = [{ value: 'gesamt', label: 'Sport gesamt', color: '#A3C7AD' },
  ...['laufen', 'kraft', 'fussball', 'rad', 'schwimmen'].map(c => ({ value: c, label: CATEGORIES[c].label, color: CATEGORIES[c].color }))];

/** Einheiten mit Monats-Überschriften */
function groupedSessions(list) {
  let cur = '';
  return list.map(s => {
    const m = s.day.slice(0, 7);
    const head = m !== cur ? `<li class="mhead">${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}</li>` : '';
    cur = m;
    return head + sessionLine(s);
  }).join('');
}

export async function render(el, rerender) {
  const today = localDay(new Date());
  ui.year ||= config.year;
  const year = ui.year;
  const [sessions, statuses, lastYear] = await Promise.all([db.sessions(`${year}-01-01`, `${year}-12-31`), db.statuses(`${year}-01-01`, `${year}-12-31`),
    db.sessions(addDays(today, -371), today)]);
  const map = buildDayMap(sessions, statuses);
  const filter = ui.sel === 'gesamt' ? [] : [ui.sel];
  const cats = filterCategories(filter);
  const endDay = year < +today.slice(0, 4) ? `${year}-12-31` : today;
  const st = computeStats(map, { year, today: endDay, filter });
  const filtered = sessions.filter(s => cats.has(s.category));
  const filterOn = filter.length > 0;
  // Punkte-Raster: 6 Monate (rollierend bis heute) oder ein Kalenderjahr
  const six = ui.range === '6m' && year === +today.slice(0, 4);
  const color = (OPTIONS.find(o => o.value === ui.sel) || OPTIONS[0]).color;
  // Jahr = zwei Halbjahre untereinander, gleich groß wie die 6-Monats-Ansicht
  const parts = six
    ? [dotGrid(buildDayMap(lastYear, []), { from: addDays(today, -182), to: addDays(weekStart(today), 6), today, cats, color, selected: ui.selected })]
    : [[`${year}-01-01`, `${year}-06-30`], [`${year}-07-01`, `${year}-12-31`]].map(([from, to]) => dotGrid(map, { from, to, today, cats, color, selected: ui.selected }));
  const grid = { svg: parts.map(x => x.svg).join(''), active: parts.reduce((a, x) => a + x.active, 0), days: parts.reduce((a, x) => a + x.days, 0) };
  const pct = grid.days ? Math.round(grid.active / grid.days * 100) : 0;

  el.innerHTML = `
    <section class="card">
      <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:nowrap">
        <h2 style="margin:0">${six ? 'Letzte 6 Monate' : year}</h2>
        ${menuHtml('sel', OPTIONS, ui.sel)}
      </div>
      <div class="pstats" style="margin:8px 0 2px"><div><b>${grid.active}</b><span>aktive Tage</span></div><div><b>${grid.days - grid.active}</b><span>ohne</span></div><div><b>${pct} %</b><span>der Tage</span></div></div>
      <div class="dotwrap">${grid.svg}</div>
      <div class="row" style="justify-content:space-between;align-items:center;margin-top:6px">
        <div class="seg compact" role="group" aria-label="Zeitraum"><button data-range="6m" aria-pressed="${six}">6 M</button><button data-range="jahr" aria-pressed="${!six}">Jahr</button></div>
        ${six ? '' : `<div class="row" style="flex-wrap:nowrap"><button class="chip" data-y="-1" aria-label="Vorjahr">‹</button><button class="chip" data-y="1" aria-label="Nächstes Jahr" ${year >= +today.slice(0, 4) ? `aria-disabled="true" data-why="${year + 1} hat noch nicht angefangen."` : ''}>›</button></div>`}
      </div>
      <div id="dayDetail"></div>
    </section>

    <div class="kpis" style="margin-bottom:14px">
      <button class="kpi hero alert" data-k="rest"><div><div class="l">Ruhetage ›</div><div class="v">${st.rest.total}</div></div>
        <div class="l" style="text-align:right">${[['ohne Grund', st.rest.ohne + st.rest.nichts], ...STATUS_KEYS.filter(k => k !== 'nichts').map(k => [DAY_STATUS[k].label, st.statusDays[k]])].filter(([, n]) => n).map(([l, n]) => `${l} ${n}`).join(' · ')}<br>von ${st.days} Tagen</div></button>
      <div class="kpi"><div class="v">${filterOn ? st.matching : st.active}</div><div class="l">${filterOn ? 'Tage mit Auswahl' : 'Aktive Tage'}</div></div>
      <button class="kpi" data-k="longest"><div class="v">${filterOn ? st.longestMatch : st.longestStreak}</div><div class="l">Längste Serie ›</div></button>
      <button class="kpi" data-k="current"><div class="v">${st.currentStreak}</div><div class="l">Aktuelle Serie ›</div></button>
    </div>

    <section class="card" id="progLaufen"></section>
    <section class="card" id="progKraft"></section>
    <section class="card" id="progSport"></section>

    <section class="card">
      <h2>Tage pro Sportart</h2>
      <ul class="list">${CATEGORY_KEYS.filter(c => st.perCat[c]).map(c => `<li><span class="bar" style="background:${CATEGORIES[c].color}"></span><span class="main">${CATEGORIES[c].label}</span><span class="r">${st.perCat[c]}</span></li>`).join('') || '<li class="muted">Noch keine Einheiten.</li>'}</ul>
    </section>

    <section class="card">
      <h2>Einheiten</h2>
      <ul class="list" data-units>${groupedSessions(filtered.slice(0, 15)) || '<li class="muted">Keine Einheiten für diese Auswahl.</li>'}</ul>
      ${filtered.length > 15 ? `<button class="btn ghost block" data-more style="margin-top:8px">Weitere anzeigen (${Math.min(filtered.length, 100) - 15})</button>` : ''}
    </section>`;

  bindMenu(el, 'sel', v => { ui.sel = v; localStorage.setItem('fitness.verlauf.sel', v); rerender(); });
  $$('[data-range]', el).forEach(b => b.onclick = () => {
    ui.range = b.dataset.range; localStorage.setItem('fitness.verlauf.range', ui.range);
    if (ui.range === '6m') ui.year = +today.slice(0, 4);
    rerender();
  });
  $$('[data-y]', el).forEach(b => b.onclick = () => { if (b.getAttribute('aria-disabled') === 'true') return; ui.year += +b.dataset.y; ui.selected = null; ui.range = 'jahr'; rerender(); });
  explainDisabled(el, toast);
  progressCard($('#progLaufen', el), lastYear, { id: 'laufen', title: 'Laufen', today, cat: 'laufen' });
  progressCard($('#progKraft', el), lastYear, { id: 'kraft', title: 'Kraft', today, cat: 'kraft' });
  progressCard($('#progSport', el), lastYear, { id: 'sport', title: 'Sport', today, options: ['fussball', 'rad', 'schwimmen', 'sonstiges'] });
  const kpi = {
    rest: () => restSheet(map, { year, today: endDay }),
    current: () => streakSheet('current', map, { from: `${year}-01-01`, to: endDay, today }),
    longest: () => streakSheet('longest', map, { from: `${year}-01-01`, to: endDay, today })
  };
  $$('[data-k]', el).forEach(b => b.onclick = kpi[b.dataset.k]);
  const bySession = id => sessions.find(s => String(s.id) === id);
  const bindSessions = root => $$('[data-session]', root).forEach(b => b.onclick = () => { const x = bySession(b.dataset.session); sessionSheet(x, rerender, sessions.filter(o => o.day === x.day)); });
  bindSessions(el);
  const more = $('[data-more]', el);
  if (more) more.onclick = () => { $('[data-units]', el).innerHTML = groupedSessions(filtered.slice(0, 100)); bindSessions($('[data-units]', el)); more.remove(); };

  const showDay = day => {
    const list = sessions.filter(s => s.day === day);
    const d = map.get(day);
    $('#dayDetail', el).innerHTML = `
      <h3 style="margin-top:14px">${dayLabel(day, true)}${d?.status ? ` · ${DAY_STATUS[d.status].label}` : ''}</h3>
      ${d?.note ? `<p class="small" style="margin:0 0 6px">${esc(d.note)}</p>` : ''}
      ${list.length ? `<ul class="list">${list.map(sessionLine).join('')}</ul>` : '<p class="muted small">Ruhetag.</p>'}
      ${day <= today ? `<button class="btn ghost" data-st>${d?.status || d?.note ? 'Tag bearbeiten' : 'Tag eintragen'}</button>` : ''}`;
    bindSessions($('#dayDetail', el));
    const stb = $('[data-st]', el);
    if (stb) stb.onclick = () => dayEntrySheet(day, d, rerender);
  };
  $$('svg.dots', el).forEach(svg => svg.addEventListener('click', e => {
    const day = e.target.dataset?.day; if (!day) return;
    ui.selected = day;
    $$('svg.dots .sel', el).forEach(n => n.classList.remove('sel'));
    e.target.classList.add('sel');
    showDay(day);
  }));
  if (ui.selected) showDay(ui.selected);
}
