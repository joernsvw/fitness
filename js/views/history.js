import { esc, $, $$, toast } from '../ui/dom.js';
import { CATEGORIES, FILTERS, CATEGORY_KEYS, DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { buildDayMap, computeStats, filterCategories } from '../lib/stats.js';
import { weekLog, bubbleLabel } from '../lib/weeklog.js';
import { dayLabel, localDay, fmtDuration, fmtKm, parseDay, addDays } from '../lib/dates.js';
import { heatmapSvg, legendHtml, columnX } from '../ui/heatmap.js';
import { sessionLine, sessionSheet, dayEntrySheet } from '../ui/forms.js';
import * as db from '../db.js';
import { config } from '../config.js';
import { explainDisabled } from '../ui/buttons.js';
import { progressCard } from '../ui/progress.js';
import { streakSheet, restSheet } from '../ui/streaks.js';

const ui = { filter: JSON.parse(localStorage.getItem('fitness.filter') || '[]'), selected: null, year: null, weeks: 6 };
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const dm = d => { const x = parseDay(d); return `${x.getUTCDate()}.${x.getUTCMonth() + 1}.`; };
const sumLine = (s, m) => [s ? fmtDuration(s) : null, m >= 100 ? `${fmtKm(m)} km` : null].filter(Boolean).join(' · ') || '–';

/** Wochen-Log: eine Zeile je Woche, sieben Blasen nach Dauer */
function weekRows(log, today) {
  return log.map(w => `<div class="wk${w.start <= today && w.end >= today ? ' now' : ''}">
    <div class="wkhead"><span>${dm(w.start)} – ${dm(w.end)}</span><span class="muted">${sumLine(w.duration_s, w.distance_m)}</span></div>
    <div class="wkdays">${w.days.map(d => {
      const px = Math.round(14 + 26 * d.size);
      const ring = d.cats.length > 1 ? `;box-shadow:0 0 0 2px var(--panel),0 0 0 4px ${CATEGORIES[d.cats.find(c => c !== d.main)].color}` : '';
      return d.main
        ? `<button class="bub" data-wday="${d.day}" aria-label="${dayLabel(d.day, true)}: ${sumLine(d.duration_s, d.distance_m)}"><i style="--s:${px}px;background:${CATEGORIES[d.main].color}${ring}">${px >= 26 ? bubbleLabel(d) : ''}</i></button>`
        : `<span class="bub${d.future ? ' fut' : ''}"><i></i></span>`;
    }).join('')}</div></div>`).join('');
}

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
  const cats = filterCategories(ui.filter);
  const endDay = year < +today.slice(0, 4) ? `${year}-12-31` : today;
  const st = computeStats(map, { year, today: endDay, filter: ui.filter });
  const log = weekLog(map, { today: endDay, weeks: ui.weeks, filter: ui.filter });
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
      <h2>Wochen</h2>
      <div class="wkdays wklabels" aria-hidden="true">${['M', 'D', 'M', 'D', 'F', 'S', 'S'].map(x => `<span>${x}</span>`).join('')}</div>
      <div class="wklog">${weekRows(log, today)}</div>
      ${log.at(-1).start > `${year}-01-01` ? '<button class="btn ghost block" data-more style="margin-top:10px">Ältere Wochen</button>' : ''}
    </section>

    <section class="card">
      <h2>Einheiten</h2>
      <ul class="list">${groupedSessions(filtered.slice(0, 60)) || '<li class="muted">Keine Einheiten für diese Auswahl.</li>'}</ul>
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
  $$('[data-wday]', el).forEach(b => b.onclick = () => {
    ui.selected = b.dataset.wday;
    rerender();
    requestAnimationFrame(() => document.getElementById('dayDetail')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  });
  const more = $('[data-more]', el);
  if (more) more.onclick = () => { ui.weeks += 8; rerender(); };
  $$('[data-y]', el).forEach(b => b.onclick = () => { if (b.getAttribute('aria-disabled') === 'true') return; ui.year += +b.dataset.y; ui.selected = null; ui.weeks = 6; rerender(); });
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
