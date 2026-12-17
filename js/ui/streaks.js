// Detailblätter für Serien und Ruhetage: seit wann, wann war die längste, welche Tage, was lief.
import { $, $$, openSheet, esc } from './dom.js';
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS } from '../lib/sports.js';
import { streakRuns, runDays, restDays } from '../lib/streaks.js';
import { addDays, dayLabel, daysBetween, fmtDuration, fmtKm, weekStart, parseDay } from '../lib/dates.js';

const MON = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MON_S = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const dm = d => { const x = parseDay(d); return `${x.getUTCDate()}.${x.getUTCMonth() + 1}.${String(x.getUTCFullYear()).slice(2)}`; };
const catFill = cats => {
  const c = CATEGORY_KEYS.filter(k => cats.includes(k));
  if (!c.length) return '';
  return c.length === 1 ? CATEGORIES[c[0]].color
    : `conic-gradient(${c.map((k, i) => `${CATEGORIES[k].color} ${i / c.length * 360}deg ${(i + 1) / c.length * 360}deg`).join(',')})`;
};

/** Kalender je Monat (mit Überschrift), Mo–So. Tage der Serie farbig, andere Tage des Monats grau. Jeder Tag ist antippbar. */
function runCalendar(days, sel, map) {
  const byDay = new Map(days.map(d => [d.day, d]));
  const months = [];
  for (let m = days[0].day.slice(0, 7); m <= days.at(-1).day.slice(0, 7);) {
    months.push(m);
    const [y, mo] = m.split('-').map(Number);
    m = mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`;
  }
  return months.map(m => {
    const first = `${m}-01`, [y, mo] = m.split('-').map(Number);
    const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const lead = (parseDay(first).getUTCDay() + 6) % 7;
    const cells = Array.from({ length: lead }, () => '<span class="pad"></span>');
    for (let i = 1; i <= n; i++) {
      const d = `${m}-${String(i).padStart(2, '0')}`, x = byDay.get(d), o = !x && map.get(d), oc = o ? [...o.cats] : [];
      const fill = x?.cats.length ? catFill(x.cats) : oc.length ? catFill(oc) : '';
      cells.push(`<button class="${x ? 'in' : oc.length ? 'out other' : 'out'}${d === sel ? ' sel' : ''}" data-cd="${d}" aria-label="${esc(dayLabel(d))}${x ? ', Teil der Serie' : ''}" style="${fill ? `background:${fill}` : ''}">${i}</button>`);
    }
    return `<div class="rmonth"><h4>${MON[mo - 1]} ${y}</h4><div class="rcal"><span>Mo</span><span>Di</span><span>Mi</span><span>Do</span><span>Fr</span><span>Sa</span><span>So</span>${cells.join('')}</div></div>`;
  }).join('');
}

/** Kurzinfo zu einem Tag unter dem Kalender. */
function dayInfo(d, map) {
  const x = map.get(d);
  const cats = x ? CATEGORY_KEYS.filter(k => x.cats.has(k)) : [];
  const what = cats.length ? cats.map(k => CATEGORIES[k].label).join(' + ') : x?.status ? DAY_STATUS[x.status].label : 'kein Sport';
  const km = x?.distance_m >= 100 ? `${fmtKm(x.distance_m)} km` : '', t = x?.duration_s ? fmtDuration(x.duration_s) : '';
  return `<div class="cdinfo"><span class="dots">${cats.length ? cats.map(k => `<i style="background:${CATEGORIES[k].color}"></i>`).join('') : '<i class="off"></i>'}</span>
    <span class="main"><div class="t">${dayLabel(d, true)}</div><div class="m">${what}${x?.note ? ' · ' + esc(x.note) : ''}</div></span><span class="r">${[km, t].filter(Boolean).join(' · ')}</span></div>`;
}

function dayRows(days) {
  return `<ul class="list small">${days.slice().reverse().map(d => `<li><button class="link" data-day="${d.day}"><span class="dots">${d.cats.length ? CATEGORY_KEYS.filter(k => d.cats.includes(k)).map(k => `<i style="background:${CATEGORIES[k].color}"></i>`).join('') : '<i class="off"></i>'}</span>
    <span class="main"><div class="t">${dayLabel(d.day)}</div><div class="m">${d.cats.length ? CATEGORY_KEYS.filter(k => d.cats.includes(k)).map(k => CATEGORIES[k].label).join(' + ') : (d.status ? DAY_STATUS[d.status].label : 'frei')}</div></span>
    <span class="r">${d.distance_m >= 100 ? `${fmtKm(d.distance_m)} km · ` : ''}${d.duration_s ? fmtDuration(d.duration_s) : ''}</span></button></li>`).join('')}</ul>`;
}

function catMix(days) {
  const n = {};
  days.forEach(d => d.cats.forEach(c => { n[c] = (n[c] || 0) + 1; }));
  return CATEGORY_KEYS.filter(c => n[c]).map(c => `<span class="badge" style="border-color:${CATEGORIES[c].color}">${CATEGORIES[c].label} ${n[c]}</span>`).join(' ');
}

/** kind: 'current' | 'longest' */
export function streakSheet(kind, map, { from, to, today }) {
  const runs = streakRuns(map, { from, to, today });
  const longest = runs[0];
  openSheet(kind === 'current' ? 'Aktuelle Serie' : 'Längste Serie', inner => {
    let run = kind === 'current' ? runs.find(r => r.current) : longest, selDay = null;
    const draw = () => {
      if (!run) { inner.innerHTML = '<p class="muted">Gerade keine Serie. Ein Training heute, und sie startet.</p>'; return; }
      const days = runDays(map, run);
      if (!selDay || selDay < days[0].day.slice(0, 7) || selDay > days.at(-1).day.slice(0, 7) + '-31') selDay = run.end;
      const toRecord = longest.days - run.days;
      inner.innerHTML = `
        <div class="prbig"><b>${run.days}</b><span class="muted">${run.days === 1 ? 'Tag' : 'Tage'} · ${run.current ? `seit ${dayLabel(run.start, true)}` : `${dayLabel(run.start)} – ${dayLabel(run.end)} ${run.end.slice(0, 4)}`}</span></div>
        ${run.current && longest !== run && toRecord > 0 ? `<p class="small" style="margin:6px 0 0">Noch ${toRecord} ${toRecord === 1 ? 'Tag' : 'Tage'} bis zum Rekord (${longest.days}).</p>` : run.current && run === longest ? '<p class="small" style="margin:6px 0 0;color:var(--accent-2)">Das ist deine längste Serie.</p>' : ''}
        <p style="margin:10px 0 4px">${catMix(days)}</p>
        <div data-cal>${runCalendar(days, selDay, map)}</div>
        <p class="small muted" style="margin:6px 0 0">Kräftige Farben = Tage der Serie, blasse = Sport außerhalb. Tag antippen für Details.</p>
        <div data-info>${dayInfo(selDay, map)}</div>
        <h3 style="margin:14px 0 2px">Längste Serien</h3>
        <ul class="list small">${runs.slice(0, 5).map((r, i) => `<li><button class="link" data-run="${i}"><span class="main"><div class="t">${r.days} Tage${r.current ? ' · läuft' : ''}</div><div class="m">${dm(r.start)} – ${dm(r.end)}</div></span><span class="r">${r === run ? '●' : '›'}</span></button></li>`).join('')}</ul>
        <h3 style="margin:14px 0 2px">Tage</h3>
        ${dayRows(days)}`;
      $$('[data-run]', inner).forEach(b => b.onclick = () => { run = runs[Number(b.dataset.run)]; selDay = null; draw(); inner.closest('dialog')?.scrollTo?.(0, 0); });
      const pick = d => { selDay = d; $('[data-cal]', inner).innerHTML = runCalendar(days, d, map); $('[data-info]', inner).innerHTML = dayInfo(d, map); bindCal(); };
      const bindCal = () => $$('[data-cd]', inner).forEach(b => b.onclick = () => pick(b.dataset.cd));
      bindCal();
      $$('[data-day]', inner).forEach(b => b.onclick = () => { pick(b.dataset.day); $('[data-info]', inner).scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
    };
    draw();
  });
}

/** Ruhetage eines Jahres: Monatsbalken (nach Grund gestapelt), Antippen filtert die Liste. */
export function restSheet(map, { year, today }) {
  const { days, byMonth } = restDays(map, { year, today });
  openSheet(`Ruhetage ${year}`, inner => {
    let month = null;
    const keys = ['ohne', ...Object.keys(DAY_STATUS)];
    const color = k => k === 'ohne' || k === 'nichts' ? 'var(--line)' : DAY_STATUS[k].color;
    const label = k => k === 'ohne' ? 'ohne Grund' : DAY_STATUS[k].label;
    const draw = () => {
      const max = Math.max(1, ...byMonth.map(m => m.total));
      const list = days.filter(d => !month || Number(d.day.slice(5, 7)) === month).reverse();
      const totals = {};
      list.forEach(d => { const k = d.status || 'ohne'; totals[k] = (totals[k] || 0) + 1; });
      let cur = '';
      inner.innerHTML = `
        <div class="prbig"><b>${list.length}</b><span class="muted">${month ? MON[month - 1] : `von ${daysBetween(`${year}-01-01`, today < `${year}-12-31` ? today : `${year}-12-31`) + 1} Tagen`}</span></div>
        <div class="mbars" role="group" aria-label="Ruhetage je Monat">${byMonth.map(m => `<button data-m="${m.month}" aria-pressed="${month === m.month}" aria-label="${MON[m.month - 1]}: ${m.total}">
          <span class="stack">${keys.filter(k => m.byStatus[k]).map(k => `<i style="height:${m.byStatus[k] / max * 100}%;background:${color(k)}"></i>`).join('')}</span>
          <span class="n">${m.total || ''}</span><span class="ml">${MON_S[m.month - 1]}</span></button>`).join('')}</div>
        <p style="margin:8px 0">${keys.filter(k => totals[k]).map(k => `<span class="badge"><span class="dot" style="background:${color(k)}"></span> ${label(k)} ${totals[k]}</span>`).join(' ')}</p>
        ${month ? '<button class="chip" data-m="0">Alle Monate</button>' : ''}
        <ul class="list small">${list.map(d => {
          const m = d.day.slice(0, 7), head = m !== cur ? `<li class="mhead">${MON[Number(m.slice(5)) - 1]}</li>` : '';
          cur = m;
          return `${head}<li><span class="dots"><i style="background:${color(d.status || 'ohne')}"></i></span><span class="main"><div class="t">${dayLabel(d.day)}</div>${d.note ? `<div class="m">${esc(d.note)}</div>` : ''}</span><span class="r muted">${label(d.status || 'ohne')}</span></li>`;
        }).join('') || '<li class="muted">Keine Ruhetage.</li>'}</ul>`;
      $$('[data-m]', inner).forEach(b => b.onclick = () => { const v = Number(b.dataset.m); month = v && v !== month ? v : null; draw(); });
    };
    draw();
  });
}
