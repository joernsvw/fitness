import { esc, $, $$, toast } from '../ui/dom.js';
import { CATEGORIES, FILTERS, CATEGORY_KEYS, DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { buildDayMap, computeStats, filterCategories, weeklyVolume } from '../lib/stats.js';
import { dayLabel, localDay, fmtDuration, fmtKm, parseDay } from '../lib/dates.js';
import { heatmapSvg, legendHtml, columnX } from '../ui/heatmap.js';
import { sessionLine, sessionSheet, dayEntrySheet } from '../ui/forms.js';
import * as db from '../db.js';
import { config } from '../config.js';
import { explainDisabled } from '../ui/buttons.js';

const ui = { filter: JSON.parse(localStorage.getItem('fitness.filter') || '[]'), selected: null, year: null };

export async function render(el, rerender) {
  const today = localDay(new Date());
  ui.year ||= config.year;
  const year = ui.year;
  const [sessions, statuses] = await Promise.all([db.sessions(`${year}-01-01`, `${year}-12-31`), db.statuses(`${year}-01-01`, `${year}-12-31`)]);
  const map = buildDayMap(sessions, statuses);
  const cats = filterCategories(ui.filter);
  const endDay = year < +today.slice(0, 4) ? `${year}-12-31` : today;
  const st = computeStats(map, { year, today: endDay, filter: ui.filter });
  const weeks = weeklyVolume(map, { today: endDay, weeks: 10, filter: ui.filter });
  const maxW = Math.max(1, ...weeks.map(w => w.duration_s));
  const filtered = sessions.filter(s => cats.has(s.category));
  const filterOn = ui.filter.length > 0;

  el.innerHTML = `
    <div class="chips" role="group" aria-label="Sportarten filtern">
      ${FILTERS.map(f => {
        const color = f.key === 'cardio' ? 'linear-gradient(90deg,var(--c-laufen),var(--c-rad))' : CATEGORIES[f.key].color;
        return `<button class="chip" data-f="${f.key}" aria-pressed="${ui.filter.includes(f.key)}"><span class="dot" style="background:${color}"></span>${f.label}</button>`;
      }).join('')}
    </div>

    <section class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:8px">
        <h2 style="margin:0">${year}</h2>
        <div class="row"><button class="chip" data-y="-1" aria-label="Vorjahr">‹</button><button class="chip" data-y="1" aria-label="Nächstes Jahr" ${year >= +today.slice(0, 4) ? `aria-disabled="true" data-why="${year + 1} hat noch nicht angefangen."` : ''}>›</button></div>
      </div>
      <div class="heat-wrap" id="heatWrap">${heatmapSvg(map, { year, today, cats, selected: ui.selected })}</div>
      ${legendHtml()}
      <div id="dayDetail"></div>
    </section>

    <div class="kpis" style="margin-bottom:14px">
      <div class="kpi hero alert"><div><div class="l">Ruhetage</div><div class="v">${st.rest.total}</div></div>
        <div class="l" style="text-align:right">${[['ohne Grund', st.rest.ohne + st.rest.nichts], ...STATUS_KEYS.filter(k => k !== 'nichts').map(k => [DAY_STATUS[k].label, st.statusDays[k]])].filter(([, n]) => n).map(([l, n]) => `${l} ${n}`).join(' · ')}<br>von ${st.days} Tagen</div></div>
      <div class="kpi"><div class="v">${filterOn ? st.matching : st.active}</div><div class="l">${filterOn ? 'Tage mit Auswahl' : 'Aktive Tage'}</div></div>
      <div class="kpi"><div class="v">${filterOn ? st.longestMatch : st.longestStreak}</div><div class="l">Längste Serie</div></div>
      <div class="kpi"><div class="v">${st.currentStreak}</div><div class="l">Aktuelle Serie</div></div>
    </div>

    <section class="card">
      <h2>Tage pro Sportart</h2>
      <ul class="list">${CATEGORY_KEYS.filter(c => st.perCat[c]).map(c => `<li><span class="bar" style="background:${CATEGORIES[c].color}"></span><span class="main">${CATEGORIES[c].label}</span><span class="r">${st.perCat[c]}</span></li>`).join('') || '<li class="muted">Noch keine Einheiten.</li>'}</ul>
    </section>

    <section class="card">
      <h2>Wochenumfang</h2>
      <div class="bars">${weeks.map(w => `<div class="b" title="${fmtDuration(w.duration_s)}, ${fmtKm(w.distance_m)} km"><i style="height:${Math.round(w.duration_s / maxW * 88)}%"></i><span>${parseDay(w.week).getUTCDate()}.${parseDay(w.week).getUTCMonth() + 1}.</span></div>`).join('')}</div>
      <p class="small muted" style="margin:8px 0 0">Diese Woche: ${fmtDuration(weeks.at(-1).duration_s)}, ${fmtKm(weeks.at(-1).distance_m)} km, ${weeks.at(-1).activeDays} aktive Tage</p>
    </section>

    <section class="card">
      <h2>Einheiten</h2>
      <ul class="list">${filtered.slice(0, 40).map(sessionLine).join('') || '<li class="muted">Keine Einheiten für diese Auswahl.</li>'}</ul>
    </section>`;

  // Heatmap auf die aktuelle Woche scrollen
  const wrap = $('#heatWrap', el);
  wrap.scrollLeft = Math.max(0, columnX(year, ui.selected || endDay) - wrap.clientWidth + 60);

  $$('[data-f]', el).forEach(b => b.onclick = () => {
    const k = b.dataset.f;
    ui.filter = ui.filter.includes(k) ? ui.filter.filter(x => x !== k) : [...ui.filter, k];
    localStorage.setItem('fitness.filter', JSON.stringify(ui.filter));
    rerender();
  });
  $$('[data-y]', el).forEach(b => b.onclick = () => { if (b.getAttribute('aria-disabled') === 'true') return; ui.year += +b.dataset.y; ui.selected = null; rerender(); });
  explainDisabled(el, toast);
  const bySession = id => sessions.find(s => String(s.id) === id);
  const bindSessions = root => $$('[data-session]', root).forEach(b => b.onclick = () => { const x = bySession(b.dataset.session); sessionSheet(x, rerender, sessions.filter(o => o.day === x.day)); });
  bindSessions(el);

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
  $('.heat', el).addEventListener('click', e => {
    const day = e.target.dataset?.day; if (!day) return;
    ui.selected = day;
    $$('.heat .sel', el).forEach(n => n.remove());
    const first = $(`.heat rect[data-day="${day}"]`, el);
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    Object.entries({ class: 'sel', x: first.getAttribute('x') - 1.5, y: first.getAttribute('y') - 1.5, width: 16, height: 16, rx: 3.5 }).forEach(([k, v]) => r.setAttribute(k, v));
    $('.heat', el).appendChild(r);
    showDay(day);
  });
  if (ui.selected) showDay(ui.selected);
}
