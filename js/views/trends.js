// Trends: Erholung (WHOOP), Belastung, Umfang je Woche und Sportart, Jahr bis heute gegen Vorjahr.
import { esc } from '../ui/dom.js';
import { CATEGORIES, CATEGORY_KEYS } from '../lib/sports.js';
import { buildDayMap } from '../lib/stats.js';
import { recoveryTrends, weeklyByCategory, loadRatio, yearToDate } from '../lib/trends.js';
import { addDays, localDay, parseDay, dayLabel, fmtDuration } from '../lib/dates.js';
import * as db from '../db.js';

const de = (v, digits = 0) => (v == null ? '–' : Number(v).toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const RATING_COLOR = { gut: 'var(--accent-2)', schlecht: 'var(--warn)', neutral: 'var(--muted)' };

/** Linie der Tageswerte mit gestrichelter 28-Tage-Linie. Lücken werden übersprungen. */
function spark(series, ref, color, w = 150, h = 40) {
  const vals = series.map(p => p.value).filter(v => v != null);
  if (vals.length < 2) return '';
  const all = ref != null ? [...vals, ref] : vals;
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const x = i => (i / (series.length - 1) * (w - 4) + 2).toFixed(1);
  const y = v => (h - 3 - (v - min) / span * (h - 6)).toFixed(1);
  const segs = [];
  let cur = [];
  series.forEach((p, i) => { if (p.value == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(`${x(i)},${y(p.value)}`); });
  if (cur.length) segs.push(cur);
  return `<svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    ${ref != null ? `<line x1="2" x2="${w - 2}" y1="${y(ref)}" y2="${y(ref)}" stroke="var(--muted)" stroke-dasharray="3 3" stroke-width="1"/>` : ''}
    ${segs.map(s => s.length > 1 ? `<polyline points="${s.join(' ')}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>` : '').join('')}
  </svg>`;
}

function metricTile(m) {
  const arrow = m.delta == null ? '' : m.delta > 0 ? '▲' : m.delta < 0 ? '▼' : '';
  return `<div class="kpi">
    <div class="l">${m.label}</div>
    <div class="v" style="font-size:1.7rem">${de(m.last, m.digits)}<span class="small muted"> ${m.unit}</span></div>
    <div class="small" style="color:${RATING_COLOR[m.rating]}">${arrow} Ø7 ${de(m.avg7, m.digits)} · Ø28 ${de(m.avg28, m.digits)}</div>
    ${spark(m.series, m.avg28, 'var(--accent)')}
  </div>`;
}

const LOAD_TEXT = {
  hoch: 'Deutlich mehr als in den letzten 4 Wochen üblich. Auf Erholung achten.',
  normal: 'Im Rahmen der letzten 4 Wochen.',
  niedrig: 'Deutlich weniger als üblich. Da geht wieder mehr.',
  unbekannt: 'Noch zu wenig Daten aus den letzten 4 Wochen.'
};

function ytdRow(label, now, prev, fmt, moreIsBetter = true) {
  const d = now - prev;
  const good = d === 0 ? null : (d > 0) === moreIsBetter;
  return `<li><span class="main"><div class="t">${label}</div><div class="m">Vorjahr: ${fmt(prev)}</div></span>
    <span class="r">${fmt(now)}${d ? ` <span class="small" style="color:${good ? 'var(--accent-2)' : 'var(--warn)'}">${d > 0 ? '+' : '−'}${fmt(Math.abs(d))}</span>` : ''}</span></li>`;
}

export async function render(el) {
  const today = localDay(new Date());
  const year = Number(today.slice(0, 4));
  const [rec, sessions, statuses] = await Promise.all([
    db.recovery(addDays(today, -90), today),
    db.sessions(`${year - 1}-01-01`, today),
    db.statuses(`${year - 1}-01-01`, today)
  ]);
  const map = buildDayMap(sessions, statuses);
  const t = recoveryTrends(rec, today, { days: 60 });
  const hasRec = Object.values(t).some(m => m.last != null);
  const weeks = weeklyByCategory(map, { today, weeks: 12 });
  const maxW = Math.max(1, ...weeks.map(w => w.total_s));
  const load = loadRatio(map, today);
  const ytd = yearToDate(map, today);
  const usedCats = CATEGORY_KEYS.filter(c => weeks.some(w => w.byCat[c] > 0));

  el.innerHTML = `
    <section class="card">
      <h2>Erholung</h2>
      ${hasRec ? `<div class="kpis" style="grid-template-columns:repeat(2,1fr)">${['recovery_score', 'hrv_ms', 'rhr', 'sleep_hours'].map(k => metricTile(t[k])).join('')}</div>
        <p class="small muted" style="margin:8px 0 0">Großer Wert: letzter Tag${t.hrv_ms.lastDay ? ` (${dayLabel(t.hrv_ms.lastDay)})` : ''}. Linie: 60 Tage, gestrichelt der 28-Tage-Schnitt. Grün/rot ab 5 % Abweichung der letzten 7 Tage.</p>`
      : '<p class="muted small">Kommt von WHOOP, sobald Recovery-Daten da sind.</p>'}
    </section>

    <section class="card">
      <h2>Belastung</h2>
      <div class="kpis">
        <div class="kpi"><div class="v">${fmtDuration(load.acute)}</div><div class="l">letzte 7 Tage</div></div>
        <div class="kpi"><div class="v">${fmtDuration(Math.round(load.chronic))}</div><div class="l">Ø Woche (28 Tage)</div></div>
        <div class="kpi ${load.level === 'hoch' ? 'alert' : ''}"><div class="v">${load.ratio == null ? '–' : de(load.ratio, 2)}</div><div class="l">Verhältnis</div></div>
      </div>
      <p class="small muted" style="margin:8px 0 0">${LOAD_TEXT[load.level]}</p>
    </section>

    <section class="card">
      <h2>Umfang je Woche</h2>
      <div class="bars" style="height:140px">${weeks.map(w => `<div class="b" title="${esc(`${fmtDuration(w.total_s)} · ${de(w.km, 1)} km · ${w.activeDays} aktive Tage`)}">
        <div style="display:flex;flex-direction:column-reverse;height:${Math.round(w.total_s / maxW * 88)}%;border-radius:4px 4px 0 0;overflow:hidden;min-height:2px;background:var(--empty)">
          ${usedCats.map(c => w.byCat[c] ? `<i style="display:block;border-radius:0;height:${(w.byCat[c] / w.total_s * 100).toFixed(1)}%;background:${CATEGORIES[c].color}"></i>` : '').join('')}
        </div><span>${parseDay(w.week).getUTCDate()}.${parseDay(w.week).getUTCMonth() + 1}.</span></div>`).join('')}</div>
      <div class="row small muted" style="flex-wrap:wrap;gap:10px;margin-top:8px">${usedCats.map(c => `<span><span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${CATEGORIES[c].color}"></span> ${CATEGORIES[c].label}</span>`).join('')}</div>
      <ul class="list small" style="margin-top:8px">
        <li><span class="main">Diese Woche</span><span class="r">${fmtDuration(weeks.at(-1).total_s)} · ${de(weeks.at(-1).km, 1)} km</span></li>
        <li><span class="main">Ø der 11 Wochen davor</span><span class="r">${fmtDuration(Math.round(weeks.slice(0, -1).reduce((a, w) => a + w.total_s, 0) / 11))} · ${de(weeks.slice(0, -1).reduce((a, w) => a + w.km, 0) / 11, 1)} km</span></li>
      </ul>
    </section>

    <section class="card">
      <h2>${year} bis heute</h2>
      <ul class="list">
        ${ytdRow('Aktive Tage', ytd.now.active, ytd.prev.active, v => de(v))}
        ${ytdRow('Ruhetage', ytd.now.rest, ytd.prev.rest, v => de(v), false)}
        ${ytdRow('Trainingszeit', ytd.now.hours, ytd.prev.hours, v => `${de(v)} h`)}
        ${ytdRow('Laufen', ytd.now.runKm, ytd.prev.runKm, v => `${de(v)} km`)}
      </ul>
      <p class="small muted" style="margin:8px 0 0">Gleicher Zeitraum: 1.1. bis ${parseDay(today).getUTCDate()}.${parseDay(today).getUTCMonth() + 1}.</p>
    </section>`;
}
