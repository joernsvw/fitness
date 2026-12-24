// Aktivitäts-Raster: ein Punkt je Tag (Spalten = Wochen Mo–So), farbig = aktiv, grau = nichts gemacht.
// Skaliert auf die volle Kartenbreite, damit 6 Monate oder ein ganzes Jahr ohne Scrollen auf einen Blick passen.
import { addDays, weekStart, parseDay } from '../lib/dates.js';

const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

/**
 * @param dayMap Map aus buildDayMap
 * @param {{ from: string, to: string, today: string, cats: Set<string>, color: string, selected?: string, min?: string }} o  min: Tage davor nur als Umriss
 * @returns {{ svg: string, active: number, days: number }}
 */
export function dotGrid(dayMap, { from, to, today, cats, color, selected, min = from }) {
  const start = weekStart(from), weeks = Math.round((Date.parse(weekStart(to)) - Date.parse(start)) / (7 * 864e5)) + 1;
  const LEFT = 20, TOP = 14, W = 340;
  const step = (W - LEFT) / weeks, r = Math.max(1.6, Math.min(5.2, step * 0.36));
  const H = TOP + 7 * step;
  let out = '', active = 0, days = 0, lastM = -1;
  for (let c = 0; c < weeks; c++) {
    const ws = addDays(start, 7 * c);
    for (let k = 0; k < 7; k++) {
      const day = addDays(ws, k);
      const m = parseDay(day).getUTCMonth();
      // Monatsname über der Spalte mit dem 1. (bzw. am Anfang, wenn der Zeitraum mitten im Monat startet)
      if (day >= from && day <= to && m !== lastM && (day.slice(8) === '01' || (lastM < 0 && Number(day.slice(8)) <= 10)) && c < weeks - 1) {
        out += `<text x="${(LEFT + c * step).toFixed(1)}" y="9">${MON[m]}</text>`;
        lastM = m;
      }
      if (day < from || day > to) continue;
      const cx = (LEFT + c * step + step / 2).toFixed(1), cy = (TOP + k * step + step / 2).toFixed(1);
      const d = dayMap.get(day);
      const on = !!d && [...d.cats].some(x => cats.has(x));
      if (day >= min && day <= today) { days++; if (on) active++; }
      const cls = day > today || day < min ? 'fut' : on ? 'on' : 'off';
      out += `<circle class="dot ${cls}${day === today ? ' today' : ''}${day === selected ? ' sel' : ''}" data-day="${day}" cx="${cx}" cy="${cy}" r="${r.toFixed(2)}"${on ? ` fill="${color}"` : ''}/>`;
    }
  }
  ['Mo', '', 'Mi', '', 'Fr', '', 'So'].forEach((l, k) => { if (l) out += `<text x="0" y="${(TOP + k * step + step / 2 + 3).toFixed(1)}">${l}</text>`; });
  return { svg: `<svg class="dots" viewBox="0 0 ${W} ${H.toFixed(1)}" role="img" aria-label="Aktive Tage">${out}</svg>`, active, days };
}
