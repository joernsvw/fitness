import { esc, $, $$, toast } from '../ui/dom.js';
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { buildDayMap, computeStats } from '../lib/stats.js';
import { addDays, dayLabel, localDay, weekStart, daysBetween } from '../lib/dates.js';
import { weekStrip, weekActive } from '../lib/today.js';
import { bodyTiles, bodySheet, vo2Daily } from '../ui/body.js';
import { progressCard } from '../ui/progress.js';
import { streakSheet, restSheet } from '../ui/streaks.js';
import { loadWeek, itemLine, itemSheet } from './plan.js';
import { dayEntrySheet, injurySheet, injuryLine, sessionLine, sessionSheet } from '../ui/forms.js';
import * as db from '../db.js';
import { config } from '../config.js';

// Gewählter Tag im Kopf (bleibt beim Neuzeichnen nach dem Speichern erhalten)
let selDay = null, selFor = null;

export async function render(el, rerender) {
  const today = localDay(new Date());
  const year = config.year;
  const [sessions, statuses, injuries, recRows, garminRows] = await Promise.all([
    db.sessions(`${year - 1}-01-01`, `${year}-12-31`), db.statuses(`${year - 1}-01-01`, `${year}-12-31`), db.injuries(),
    db.recovery(addDays(today, -27), today).catch(() => []), db.garminDaily(400).catch(() => [])
  ]);
  const active = injuries.filter(i => !i.end_day);
  const week = await loadWeek(weekStart(today)).catch(() => []);
  const todayPlan = week.find(x => x.day === today);
  const planned = todayPlan?.items || [], planWarn = todayPlan?.warnings || [];
  const map = buildDayMap(sessions, statuses);
  const st = computeStats(map, { year, today });
  const d = map.get(today);
  const BACK = 13; // bis 14 Tage zurück
  const minDay = addDays(today, -BACK);
  if (!selDay || selDay > today || selDay < minDay || selFor !== today) { selDay = today; selFor = today; }
  const R = 40, C = 2 * Math.PI * R;

  /** Kopf: Ring, Datum, Status des gewählten Tages + Wochenleiste. Tippen auf Ring/Status öffnet „Tag eintragen“. */
  const headHtml = day => {
    const dd = map.get(day);
    const daySessions = sessions.filter(s => s.day === day);
    const did = daySessions.length > 0;
    const cats = did ? CATEGORY_KEYS.filter(c => dd.cats.has(c)) : [];
    const segs = cats.map((c, i) => {
      const len = C / cats.length;
      return `<circle class="fg" cx="48" cy="48" r="${R}" stroke="${CATEGORIES[c].color}" stroke-dasharray="${len - (cats.length > 1 ? 4 : 0)} ${C}" stroke-dashoffset="${-i * len}"/>`;
    }).join('');
    const isToday = day === today;
    const statusTxt = did ? (isToday ? 'Tag erledigt' : 'Aktiv') : dd?.status ? DAY_STATUS[dd.status].label : isToday ? 'Noch offen' : 'Nichts eingetragen';
    const sub = [did ? cats.map(c => CATEGORIES[c].label).join(' + ') : (dd?.status ? '' : 'Tippen zum Eintragen'),
      did && dd?.status ? DAY_STATUS[dd.status].label : '', dd?.note ? esc(dd.note) : ''].filter(Boolean).join(' · ');
    const dot = !did && dd?.status ? DAY_STATUS[dd.status].color : null;
    const strip = weekStrip(map, today, day);
    const stripHtml = `<ol class="weekstrip" aria-label="Woche, ${weekActive(strip)} von 7 Tagen aktiv">${strip.map(x => {
      const fill = x.kind === 'done' ? (x.cats.length > 1
        ? `conic-gradient(${x.cats.map((c, i) => `${CATEGORIES[c].color} ${i / x.cats.length * 360}deg ${(i + 1) / x.cats.length * 360}deg`).join(',')})`
        : CATEGORIES[x.cats[0]].color) : x.kind === 'status' ? DAY_STATUS[x.status]?.color || 'var(--empty)' : '';
      const what = x.kind === 'done' ? x.cats.map(c => CATEGORIES[c].label).join(' + ') : x.kind === 'status' ? DAY_STATUS[x.status]?.label
        : x.kind === 'future' ? 'kommt noch' : x.kind === 'open' ? 'offen' : 'Ruhetag';
      const pick = x.day <= today && x.day >= minDay;
      return `<li class="wd ${x.kind}${x.isToday ? ' is-today' : ''}${x.isSel ? ' is-sel' : ''}">${pick ? `<button data-pick="${x.day}" aria-pressed="${x.isSel}"` : '<span class="np"'} title="${esc(`${dayLabel(x.day)}: ${what}`)}"><i style="${fill ? `background:${fill}` : ''}"></i><span>${x.label}</span>${pick ? '</button>' : '</span>'}</li>`;
    }).join('')}</ol>`;
    return `
      <div class="daynav">
        <button class="navbtn" data-nav="-1" ${day <= minDay ? 'disabled' : ''} aria-label="Tag zurück">‹</button>
        <span class="muted small">${isToday ? 'Heute' : day === addDays(today, -1) ? 'Gestern' : `vor ${daysBetween(day, today)} Tagen`}</span>
        <button class="navbtn" data-nav="1" ${day >= today ? 'disabled' : ''} aria-label="Tag vor">›</button>
      </div>
      <button class="today tap" data-edit aria-label="${esc(dayLabel(day, true))}: Tag eintragen">
        <svg class="ring" viewBox="0 0 96 96" aria-hidden="true"><circle class="bg${!did && !dd?.status ? ' empty' : ''}" cx="48" cy="48" r="${R}" ${dot ? `style="stroke:${dot}"` : ''}/>${segs}${!did && !dd?.status ? '<text x="48" y="56" text-anchor="middle" class="plus">+</text>' : ''}</svg>
        <div>
          <div class="muted small">${dayLabel(day, true)}</div>
          <div class="state">${statusTxt} <span class="edit" aria-hidden="true">✎</span></div>
          <div class="muted small">${sub}</div>
        </div>
      </button>
      ${stripHtml}`;
  };
  const doneHtml = day => {
    const list = sessions.filter(s => s.day === day);
    return list.length ? `<h2>${day === today ? 'Heute gemacht' : `Gemacht am ${dayLabel(day)}`}</h2><ul class="list">${list.map(sessionLine).join('')}</ul>` : '';
  };

  // Frage an den Coach direkt von hier (wie „Ask a question" bei WHOOP)
  const asks = ['Was soll ich heute trainieren?', 'Wie war meine Woche?'];
  const coachHtml = `<section class="card ask">
      <a class="askbar" href="#/coach"><span>Frag den Coach …</span><span aria-hidden="true">›</span></a>
      <div class="chipset">${asks.map(q => `<a class="chip" href="#/coach?f=${encodeURIComponent(q)}">${esc(q)}</a>`).join('')}</div>
    </section>`;

  el.innerHTML = `
    <section class="card dayhead" id="dayHead">${headHtml(selDay)}</section>

    ${bodyTiles(recRows, garminRows, today)}

    <section class="card" id="weekProg"></section>

    ${coachHtml}

    <section class="card" id="dayDone" ${doneHtml(selDay) ? '' : 'hidden'}>${doneHtml(selDay)}</section>

    <section class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Heute geplant</h2><a class="btn ghost" href="#/plan" style="padding:6px 12px;text-decoration:none">Woche</a></div>
      ${planned.length ? `<ul class="list">${planned.map(itemLine).join('')}</ul>` : '<p class="muted small" style="margin:8px 0 0">Nichts geplant. Ein Training, und der Tag zählt.</p>'}
      ${planWarn.map(w => `<p class="small" style="color:var(--warn);margin:6px 0 0">⚠ ${esc(w)}</p>`).join('')}
    </section>

    <section class="card">
      <div class="actions">
        <button class="btn" data-a="rolle"><span class="ic" style="background:${CATEGORIES.rad.color}"></span>Rolle starten</button>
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
    rolle: () => { location.hash = '#/rolle'; },
    injury: () => injurySheet(null, rerender, today)
  };
  $$('[data-a]', el).forEach(b => b.onclick = actions[b.dataset.a]);
  progressCard($('#weekProg', el), sessions, { id: 'heute', title: 'Fortschritt', today, options: ['laufen', 'kraft', 'fussball', 'rad', 'schwimmen'] });
  $$('[data-body]', el).forEach(b => b.onclick = () => bodySheet(b.dataset.body, today, b.dataset.body === 'vo2' ? async (from, to) => vo2Daily(garminRows, from, to) : db.recoveryHistory));
  const kpi = {
    rest: () => restSheet(map, { year, today }),
    current: () => streakSheet('current', map, { from: `${year - 1}-01-01`, to: today, today }),
    longest: () => streakSheet('longest', map, { from: `${year}-01-01`, to: today, today })
  };
  $$('[data-k]', el).forEach(b => b.onclick = kpi[b.dataset.k]);
  $$('[data-injury]', el).forEach(b => b.onclick = () => injurySheet(injuries.find(i => String(i.id) === b.dataset.injury), rerender));
  const headEl = $('#dayHead', el), doneEl = $('#dayDone', el);
  const bindDone = () => $$('[data-session]', doneEl).forEach(b => b.onclick = () => {
    const list = sessions.filter(s => s.day === selDay);
    sessionSheet(list.find(s => String(s.id) === b.dataset.session), rerender, list);
  });
  const show = (day, dir = 0) => {
    if (day < minDay || day > today || day === selDay) return;
    selDay = day;
    headEl.innerHTML = headHtml(day);
    const dh = doneHtml(day);
    doneEl.innerHTML = dh; doneEl.hidden = !dh;
    bindHead(); bindDone();
    if (dir) { headEl.classList.remove('slide-l', 'slide-r'); void headEl.offsetWidth; headEl.classList.add(dir > 0 ? 'slide-l' : 'slide-r'); }
  };
  const bindHead = () => {
    $('[data-edit]', headEl).onclick = () => dayEntrySheet(selDay, map.get(selDay), rerender);
    $$('[data-nav]', headEl).forEach(b => b.onclick = () => show(addDays(selDay, Number(b.dataset.nav)), Number(b.dataset.nav)));
    $$('[data-pick]', headEl).forEach(b => b.onclick = () => show(b.dataset.pick, b.dataset.pick > selDay ? 1 : -1));
  };
  // Wischen: links = Tag vor, rechts = Tag zurück
  let sx = null, sy = 0;
  headEl.addEventListener('touchstart', e => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  headEl.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) show(addDays(selDay, dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  }, { passive: true });
  bindHead(); bindDone();
  $$('[data-item]', el).forEach(b => b.onclick = () => itemSheet(planned.find(i => i.key === b.dataset.item), rerender));
}
