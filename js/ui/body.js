// Ruhepuls, HRV und VO2max: Kacheln für „Heute" und ein Verlaufsblatt (4 Wochen bis 1 Jahr).
// Ruhepuls zweifach: WHOOP (nur Tiefschlaf) und die eigene Rechnung über den ganzen Schlaf (rhr_sleep).
import { $, $$, openSheet } from './dom.js';
import { lineChart, bindChart, monthLabels } from './chart.js';
import { rolling } from '../lib/progress.js';
import { vsBaseline } from '../lib/today.js';
import { addDays, dayLabel } from '../lib/dates.js';

const C_WHOOP = '#E8C35A', C_OWN = '#E07A5F', C_HRV = '#7BC47F', C_VO2 = '#5FA8E8';
const de = (v, d = 0) => v == null ? '–' : Number(v).toLocaleString('de-DE', { maximumFractionDigits: d, minimumFractionDigits: d });
const RANGES = [[28, '4 W'], [84, '12 W'], [182, '6 M'], [365, '1 J']];

const KIND = {
  rhr: { title: 'Ruhepuls', unit: 'bpm', higherIsGood: false, series: [['rhr', 'WHOOP (Tiefschlaf)', C_WHOOP], ['rhr_sleep', 'Eigene Rechnung (ganzer Schlaf)', C_OWN]] },
  hrv: { title: 'HRV', unit: 'ms', higherIsGood: true, series: [['hrv_ms', 'WHOOP', C_HRV]] },
  vo2: { title: 'VO2max', unit: '', dec: 1, step: true, higherIsGood: true, series: [['vo2max', 'Garmin', C_VO2]] }
};

/** Garmin meldet VO2max nur an manchen Tagen; der Wert gilt bis zum nächsten. Liefert je Tag einen Wert. */
export function vo2Daily(garminRows, from, to) {
  const known = garminRows.filter(r => r.vo2max != null).sort((a, b) => a.day.localeCompare(b.day));
  const out = [];
  let j = 0, cur = null;
  while (j < known.length && known[j].day < from) cur = Number(known[j++].vo2max);
  for (let d = from; d <= to; d = addDays(d, 1)) {
    while (j < known.length && known[j].day <= d) cur = Number(known[j++].vo2max);
    out.push({ day: d, vo2max: cur });
  }
  return out;
}

function deltaHtml(b, unit, higherIsGood) {
  if (!b || b.diff == null) return '';
  if (Math.abs(b.diff) < 0.5) return '<span class="delta">wie üblich</span>';
  const good = (b.diff > 0) === higherIsGood;
  return `<span class="delta ${good ? 'up' : 'down'}">${b.diff > 0 ? '↑' : '↓'} ${de(Math.abs(b.diff))} ${unit}</span>`;
}

/** Zwei Kacheln (Ruhepuls, HRV) mit letztem Wert und Abweichung vom 7-Tage-Schnitt. */
export function bodyTiles(rows, garminRows = [], today = null) {
  const vRows = garminRows.filter(r => r.vo2max != null).sort((a, b) => a.day.localeCompare(b.day));
  if (!rows.length && !vRows.length) return '';
  let vo2 = null;
  if (vRows.length) {
    const last = vRows.at(-1), end = today || last.day;
    const series = vo2Daily(vRows, addDays(end, -89), end);
    const before = series[series.length - 29]?.vo2max;
    vo2 = { value: Number(last.vo2max), day: last.day, diff: before != null ? Number(last.vo2max) - before : null, series };
  }
  const rhr = vsBaseline(rows, 'rhr'), own = vsBaseline(rows, 'rhr_sleep'), hrv = vsBaseline(rows, 'hrv_ms');
  const last = rows.filter(r => r.rhr != null || r.hrv_ms != null).at(-1);
  return `<section class="card body">
    <div class="row" style="justify-content:space-between;align-items:baseline"><h2 style="margin:0">Körper</h2><span class="muted small">${last ? dayLabel(last.day) : ''}</span></div>
    <div class="btiles">
      <button class="btile" data-body="rhr"><span class="l">Ruhepuls</span><b class="num">${de(rhr?.value)}</b><span class="u">bpm</span>
        ${own ? `<span class="own">eigen ${de(own.value, 1)}</span>` : ''}${deltaHtml(rhr, 'bpm', false)}${spark(rows.map(r => r.rhr), C_WHOOP)}</button>
      <button class="btile" data-body="hrv"><span class="l">HRV</span><b class="num">${de(hrv?.value)}</b><span class="u">ms</span>
        ${deltaHtml(hrv, 'ms', true)}${spark(rows.map(r => r.hrv_ms), C_HRV)}</button>
      ${vo2 ? `<button class="btile" data-body="vo2"><span class="l">VO2max</span><b class="num">${de(vo2.value, 1)}</b><span class="u"></span>
        ${vo2.diff == null || Math.abs(vo2.diff) < 0.05 ? '<span class="delta">stabil (4 W)</span>' : `<span class="delta ${vo2.diff > 0 ? 'up' : 'down'}">${vo2.diff > 0 ? '↑' : '↓'} ${de(Math.abs(vo2.diff), 1)} in 4 W</span>`}${spark(vo2.series.map(r => r.vo2max), C_VO2)}</button>` : ''}
    </div>
  </section>`;
}

function spark(vals, color) {
  const v = vals.map(x => x == null ? null : Number(x)), ok = v.filter(x => x != null);
  if (ok.length < 2) return '';
  const lo = Math.min(...ok), hi = Math.max(...ok), w = 100, h = 22;
  const pts = v.map((x, i) => x == null ? null : `${(i / (v.length - 1) * w).toFixed(1)},${(h - 2 - (x - lo) / (hi - lo || 1) * (h - 4)).toFixed(1)}`).filter(Boolean).join(' ');
  return `<svg class="bspark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" vector-effect="non-scaling-stroke"/></svg>`;
}

/**
 * Verlaufsblatt. loadRows(from, to) liefert Zeilen { day, rhr, rhr_sleep, hrv_ms } aufsteigend.
 */
export function bodySheet(kind, today, loadRows) {
  const k = KIND[kind];
  let range = Number(localStorage.getItem(`fitness.body.${kind}`) || 84), sel = null, rows = null;
  openSheet(k.title, async inner => {
    inner.innerHTML = '<p class="muted small">Lädt …</p>';
    rows = await loadRows(addDays(today, -365), today).catch(() => []);
    const draw = () => {
      const from = addDays(today, -range + 1);
      const days = [];
      for (let d = from; d <= today; d = addDays(d, 1)) days.push(d);
      const byDay = new Map(rows.map(r => [r.day, r]));
      const present = k.series.filter(([key]) => rows.some(r => r[key] != null));
      const series = present.flatMap(([key, , color]) => {
        const vals = days.map(d => byDay.get(d)?.[key] == null ? null : Number(byDay.get(d)[key]));
        const long = range > 84;
        if (k.step) return [{ values: vals, color, width: 2.5, dots: false }];
        return long
          ? [{ values: vals, color, width: 1, dashed: false, dots: false }, { values: rolling(vals, 7), color, width: 2.5 }]
          : [{ values: vals, color, dots: true, width: 2 }];
      });
      const i = sel ?? days.length - 1, day = days[i], r = byDay.get(day) || {};
      const summary = present.map(([key, label, color]) => {
        const v = days.map(d => byDay.get(d)?.[key]).filter(x => x != null).map(Number);
        if (!v.length) return '';
        const avg = v.reduce((a, b) => a + b, 0) / v.length;
        return `<li><span class="bar" style="background:${color}"></span><span class="main"><div class="t">${label}</div>
          <div class="m">Ø ${de(avg, 1)} · min ${de(Math.min(...v), k.dec || 0)} · max ${de(Math.max(...v), k.dec || 0)} ${k.unit}</div></span></li>`;
      }).join('');
      inner.innerHTML = `
        <div class="seg compact" role="group" aria-label="Zeitraum" style="margin-bottom:10px">${RANGES.map(([v, l]) => `<button data-r="${v}" aria-pressed="${v === range}">${l}</button>`).join('')}</div>
        <p class="small muted" style="margin:0">${dayLabel(day, true)}</p>
        <div class="pstats">${present.map(([key, label, color]) => `<div><b style="color:${color}">${de(r[key], key === 'rhr_sleep' ? 1 : k.dec || 0)}</b><span>${label.split(' (')[0]}</span></div>`).join('') || '<div><b>–</b><span>keine Daten</span></div>'}</div>
        ${lineChart(series, { labels: monthLabels(days), sel: i, zero: false, fmt: v => de(v, k.dec || 0), height: 170 })}
        ${range > 84 && !k.step ? '<p class="small muted" style="margin:4px 0 0">Dicke Linie = 7-Tage-Schnitt.</p>' : ''}
        <ul class="list" style="margin-top:8px">${summary}</ul>
        ${kind === 'vo2' ? '<p class="small muted">Von der Garmin-Uhr, geschätzt aus Läufen mit Puls. Garmin aktualisiert den Wert nur nach passenden Einheiten, dazwischen gilt der letzte.</p>' : ''}
        ${kind === 'rhr' ? `<p class="small muted">WHOOP misst den Ruhepuls im Tiefschlaf. Die eigene Rechnung nimmt alle Werte der Nacht, davon die niedrigere Hälfte ohne die tiefsten 5 %, und bildet den Mittelwert.${present.length < 2 ? ' Sie erscheint, sobald Herzfrequenzdaten aus dem Schlaf da sind.' : ''}</p>` : ''}`;
      $$('[data-r]', inner).forEach(b => b.onclick = () => { range = Number(b.dataset.r); localStorage.setItem(`fitness.body.${kind}`, range); sel = null; draw(); });
      bindChart(inner, x => { if (x !== sel) { sel = x; draw(); } });
    };
    draw();
  });
}
