// Detailblätter für Serien und Ruhetage: seit wann, wann war die längste, welche Tage, was lief.
import { $$, openSheet, esc } from './dom.js';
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

/** Kalender-Raster Mo–So über den Zeitraum einer Serie, jede Zelle in den Farben der Sportarten des Tages. */
function runCalendar(days) {
  const first = weekStart(days[0].day), byDay = new Map(days.map(d => [d.day, d]));
  const cells = [];
  const end = addDays(weekStart(days.at(-1).day), 6);
  for (let d = first; d <= end; d = addDays(d, 1)) {
    const x = byDay.get(d);
    cells.push(`<i class="${x ? '' : 'out'}" title="${x ? esc(dayLabel(d)) : ''}" style="${x?.cats.length ? `background:${catFill(x.cats)}` : ''}">${parseDay(d).getUTCDate()}</i>`);
  }
  return `<div class="rcal"><span>M</span><span>D</span><span>M</span><span>D</span><span>F</span><span>S</span><span>S</span>${cells.join('')}</div>`;
}

function dayRows(days) {
  return `<ul class="list small">${days.slice().reverse().map(d => `<li><span class="dots">${d.cats.length ? CATEGORY_KEYS.filter(k => d.cats.includes(k)).map(k => `<i style="background:${CATEGORIES[k].color}"></i>`).join('') : '<i class="off"></i>'}</span>
    <span class="main"><div class="t">${dayLabel(d.day)}</div><div class="m">${d.cats.length ? CATEGORY_KEYS.filter(k => d.cats.includes(k)).map(k => CATEGORIES[k].label).join(' + ') : (d.status ? DAY_STATUS[d.status].label : 'frei')}</div></span>
    <span class="r">${d.distance_m >= 100 ? `${fmtKm(d.distance_m)} km · ` : ''}${d.duration_s ? fmtDuration(d.duration_s) : ''}</span></li>`).join('')}</ul>`;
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
    let run = kind === 'current' ? runs.find(r => r.current) : longest;
    const draw = () => {
      if (!run) { inner.innerHTML = '<p class="muted">Gerade keine Serie. Ein Training heute, und sie startet.</p>'; return; }
      const days = runDays(map, run);
      const toRecord = longest.days - run.days;
      inner.innerHTML = `
        <div class="prbig"><b>${run.days}</b><span class="muted">${run.days === 1 ? 'Tag' : 'Tage'} · ${run.current ? `seit ${dayLabel(run.start, true)}` : `${dayLabel(run.start)} – ${dayLabel(run.end)} ${run.end.slice(0, 4)}`}</span></div>
        ${run.current && longest !== run && toRecord > 0 ? `<p class="small" style="margin:6px 0 0">Noch ${toRecord} ${toRecord === 1 ? 'Tag' : 'Tage'} bis zum Rekord (${longest.days}).</p>` : run.current && run === longest ? '<p class="small" style="margin:6px 0 0;color:var(--accent-2)">Das ist deine längste Serie.</p>' : ''}
        <p style="margin:10px 0 4px">${catMix(days)}</p>
        ${runCalendar(days)}
        <h3 style="margin:14px 0 2px">Längste Serien</h3>
        <ul class="list small">${runs.slice(0, 5).map((r, i) => `<li><button class="link" data-run="${i}"><span class="main"><div class="t">${r.days} Tage${r.current ? ' · läuft' : ''}</div><div class="m">${dm(r.start)} – ${dm(r.end)}</div></span><span class="r">${r === run ? '●' : '›'}</span></button></li>`).join('')}</ul>
        <h3 style="margin:14px 0 2px">Tage</h3>
        ${dayRows(days)}`;
      $$('[data-run]', inner).forEach(b => b.onclick = () => { run = runs[Number(b.dataset.run)]; draw(); inner.closest('dialog')?.scrollTo?.(0, 0); });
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
