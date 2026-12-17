// Wochenfortschritt-Karte wie Strava („Diese Woche" + Verlauf der letzten Wochen), mit Sportauswahl und Zeitraum.
import { CATEGORIES } from '../lib/sports.js';
import { weeklySeries, METRIC } from '../lib/progress.js';
import { addDays, fmtDuration, fmtKm, parseDay } from '../lib/dates.js';
import { lineChart, bindChart, monthLabels } from './chart.js';
import { esc } from './dom.js';

export const RANGES = [['12', '12 W'], ['26', '6 M'], ['52', '1 J']];
const store = (k, v) => v === undefined ? localStorage.getItem(`fitness.prog.${k}`) : localStorage.setItem(`fitness.prog.${k}`, v);
const dm = d => { const x = parseDay(d); return `${x.getUTCDate()}.${x.getUTCMonth() + 1}.`; };

/**
 * Rendert die Karte in `host` und hält ihren Zustand (Sport, Zeitraum, gewählte Woche) selbst.
 * @param {HTMLElement} host
 * @param {object[]} sessions mindestens ein Jahr zurück
 * @param {{ id: string, title: string, today: string, options?: string[], cat?: string }} o
 *   options: wählbare Sportarten (Dropdown oben rechts); ohne options ist die Sportart fest (o.cat)
 */
export function progressCard(host, sessions, o) {
  let cat = (o.options && store(`${o.id}.cat`)) || o.cat || o.options?.[0];
  if (o.options && !o.options.includes(cat)) cat = o.options[0];
  let weeks = Number(store(`${o.id}.range`) || 12), sel = null;

  const draw = () => {
    const series = weeklySeries(sessions, { today: o.today, weeks, cats: [cat] });
    const metric = METRIC[cat] || 'duration';
    const vals = series.map(w => metric === 'distance' ? w.distance_m / 1000 : w.duration_s / 3600);
    const i = sel ?? series.length - 1;
    const w = series[i];
    const color = CATEGORIES[cat].color;
    const isNow = i === series.length - 1;
    const stats = metric === 'distance'
      ? [[`${fmtKm(w.distance_m)} km`, 'Distanz'], [fmtDuration(w.duration_s), 'Zeit'], [w.count, w.count === 1 ? 'Einheit' : 'Einheiten']]
      : [[fmtDuration(w.duration_s), 'Zeit'], [w.count, w.count === 1 ? 'Einheit' : 'Einheiten'], [w.days, w.days === 1 ? 'Tag' : 'Tage']];
    const avg = vals.slice(0, -1).reduce((a, b) => a + b, 0) / Math.max(1, vals.length - 1);
    host.innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">${esc(o.title)}</h2>
        ${o.options ? `<label class="pick"><span class="dot" style="background:${color}"></span><select aria-label="Sportart">${o.options.map(c => `<option value="${c}"${c === cat ? ' selected' : ''}>${CATEGORIES[c].label}</option>`).join('')}</select></label>` : ""}
      </div>
      <p class="small muted" style="margin:6px 0 2px">${isNow ? 'Diese Woche' : `${dm(w.week)} – ${dm(addDays(w.week, 6))}`}</p>
      <div class="pstats">${stats.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>
      ${lineChart([{ values: vals, color, area: true, dots: true }], {
        labels: monthLabels(series.map(x => x.week)), sel: i,
        fmt: v => metric === 'distance' ? `${Math.round(v)} km` : `${Math.round(v * 10) / 10} h`.replace('.', ',')
      })}
      <div class="row" style="justify-content:space-between;align-items:center;margin-top:6px">
        <span class="small muted">Ø ${metric === 'distance' ? `${avg.toFixed(1).replace('.', ',')} km` : fmtDuration(avg * 3600)} pro Woche</span>
        <div class="seg compact" role="group" aria-label="Zeitraum">${RANGES.map(([v, l]) => `<button data-r="${v}" aria-pressed="${Number(v) === weeks}">${l}</button>`).join('')}</div>
      </div>`;
    host.querySelector('select')?.addEventListener('change', e => { cat = e.target.value; store(`${o.id}.cat`, cat); sel = null; draw(); });
    host.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { weeks = Number(b.dataset.r); store(`${o.id}.range`, weeks); sel = null; draw(); });
    bindChart(host, k => { if (k !== sel) { sel = k; draw(); } });
  };
  draw();
}
