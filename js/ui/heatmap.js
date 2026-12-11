// Jahres-Heatmap im GitHub-Stil: Spalten = Wochen (Mo–So), Felder nach Sportart eingefärbt.
// Mehrere Sportarten an einem Tag → Feld in Streifen geteilt.
import { CATEGORIES, CATEGORY_KEYS, DAY_STATUS, STATUS_KEYS } from '../lib/sports.js';
import { yearDays, weekday, parseDay } from '../lib/dates.js';

const CELL = 13, GAP = 3, TOP = 16, LEFT = 22;
const STATUS_COLOR = Object.fromEntries(STATUS_KEYS.map(k => [k, DAY_STATUS[k].color]));
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

/**
 * @param dayMap Map aus buildDayMap
 * @param opts { year, today, cats: Set der sichtbaren Kategorien, selected }
 */
export function heatmapSvg(dayMap, { year, today, cats, selected }) {
  const days = yearDays(year);
  const offset = weekday(days[0]) - 1;               // leere Felder vor dem 1.1.
  const weeks = Math.ceil((days.length + offset) / 7);
  const W = LEFT + weeks * (CELL + GAP), H = TOP + 7 * (CELL + GAP);
  let out = '';
  // Monatsbeschriftung
  let lastMonth = -1;
  days.forEach((day, i) => {
    const m = parseDay(day).getUTCMonth();
    if (m !== lastMonth) {
      const col = Math.floor((i + offset) / 7);
      out += `<text x="${LEFT + col * (CELL + GAP)}" y="10">${MONTHS[m]}</text>`;
      lastMonth = m;
    }
  });
  ['Mo', '', 'Mi', '', 'Fr', '', 'So'].forEach((l, r) => { if (l) out += `<text x="0" y="${TOP + r * (CELL + GAP) + 10}">${l}</text>`; });

  days.forEach((day, i) => {
    const col = Math.floor((i + offset) / 7), row = (i + offset) % 7;
    const x = LEFT + col * (CELL + GAP), y = TOP + row * (CELL + GAP);
    const d = dayMap.get(day);
    const shown = d ? CATEGORY_KEYS.filter(c => d.cats.has(c) && cats.has(c)) : [];
    const future = day > today;
    let title = day;
    if (shown.length) {
      const w = CELL / shown.length;
      shown.forEach((c, k) => {
        out += `<rect class="cell" data-day="${day}" x="${(x + k * w).toFixed(2)}" y="${y}" width="${(w + (k < shown.length - 1 ? .3 : 0)).toFixed(2)}" height="${CELL}" rx="${shown.length === 1 ? 2.5 : 0}" fill="${CATEGORIES[c].color}"/>`;
      });
      title += ': ' + shown.map(c => CATEGORIES[c].label).join(', ');
    } else {
      const fill = future ? 'transparent' : (d?.status && STATUS_COLOR[d.status]) || 'var(--empty)';
      out += `<rect class="cell" data-day="${day}" x="${x}" y="${y}" width="${CELL}" height="${CELL}" rx="2.5" fill="${fill}"${future ? ' stroke="var(--empty)"' : ''}/>`;
      if (d?.status) title += ': ' + DAY_STATUS[d.status].label;
    }
    if (day === today) out += `<rect class="today" x="${x - 1}" y="${y - 1}" width="${CELL + 2}" height="${CELL + 2}" rx="3"/>`;
    if (day === selected) out += `<rect class="sel" x="${x - 1.5}" y="${y - 1.5}" width="${CELL + 3}" height="${CELL + 3}" rx="3.5"/>`;
  });
  return `<svg class="heat" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Jahresübersicht ${year}">${out}</svg>`;
}

/** x-Position der Spalte eines Tages (zum Scrollen auf „heute"). */
export function columnX(year, day) {
  const days = yearDays(year);
  const offset = weekday(days[0]) - 1;
  const i = days.indexOf(day);
  return i < 0 ? 0 : LEFT + Math.floor((i + offset) / 7) * (CELL + GAP);
}

export function legendHtml() {
  return `<div class="legend">${CATEGORY_KEYS.map(c => `<span><i style="background:${CATEGORIES[c].color}"></i>${CATEGORIES[c].label}</span>`).join('')}
    <span><i style="background:var(--empty)"></i>Ruhetag</span>${STATUS_KEYS.filter(k => STATUS_COLOR[k]).map(k => `<span><i style="background:${STATUS_COLOR[k]}"></i>${DAY_STATUS[k].label}</span>`).join('')}</div>`;
}
