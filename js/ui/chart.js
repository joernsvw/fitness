// Linien-Diagramm im Stil von Strava „Fortschritt": Fläche unter der Linie, Punkte, gewählter Punkt hervorgehoben,
// Achsenwerte rechts, Monatsnamen unten. Antippen einer Spalte wählt den Punkt.

/**
 * @param {{ values: (number|null)[], color: string, name?: string, dashed?: boolean, area?: boolean, dots?: boolean, width?: number }[]} series
 * @param {{ labels?: string[], sel?: number, fmt?: (v:number)=>string, height?: number, zero?: boolean }} opts
 *   labels: Beschriftung je Index ('' = keine), sel: gewählter Index, zero: y-Achse bei 0 beginnen
 */
export function lineChart(series, { labels = [], sel = -1, fmt = v => String(Math.round(v)), height = 150, zero = true } = {}) {
  const n = Math.max(...series.map(s => s.values.length));
  if (!n) return '';
  const W = 340, H = height, L = 6, R = 40, T = 12, B = 22;
  const all = series.flatMap(s => s.values).filter(v => v != null);
  let lo = zero ? 0 : Math.min(...all), hi = Math.max(...all, zero ? 1 : -Infinity);
  if (!all.length) { lo = 0; hi = 1; }
  if (!zero) { const pad = (hi - lo) * 0.15 || 1; lo -= pad; hi += pad; }
  const X = i => L + (n === 1 ? 0.5 : i / (n - 1)) * (W - L - R);
  const Y = v => T + (1 - (v - lo) / (hi - lo || 1)) * (H - T - B);
  const ticks = zero ? [0, hi / 2, hi] : [lo + (hi - lo) * 0.15, (lo + hi) / 2, hi - (hi - lo) * 0.15];
  const grid = ticks.map(t => `<line class="g" x1="${L}" x2="${W - R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}"/>
    <text class="yl" x="${W - R + 6}" y="${(Y(t) + 4).toFixed(1)}">${fmt(t)}</text>`).join('');
  const xl = labels.map((l, i) => l ? `<text class="xl" x="${X(i).toFixed(1)}" y="${H - 5}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${l}</text>` : '').join('');
  const lines = series.map(s => {
    const pts = s.values.map((v, i) => v == null ? null : [X(i), Y(v)]);
    // Linie in Stücken, Lücken (null) unterbrechen sie
    const segs = []; let cur = [];
    pts.forEach(p => { if (p) cur.push(p); else if (cur.length) { segs.push(cur); cur = []; } });
    if (cur.length) segs.push(cur);
    const path = segs.map(sg => 'M' + sg.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')).join('');
    const area = s.area ? segs.map(sg => `<path class="a" fill="${s.color}" d="M${sg[0][0].toFixed(1)},${Y(lo).toFixed(1)}L${sg.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('L')}L${sg.at(-1)[0].toFixed(1)},${Y(lo).toFixed(1)}Z"/>`).join('') : '';
    const dense = n > 30;
    const dots = s.dots ? pts.map((p, i) => p && (!dense || i === sel) ? `<circle class="d${i === sel ? ' on' : ''}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${i === sel ? 5.5 : 3}" style="--c:${s.color}"/>` : '').join('') : '';
    return `${area}<path class="l${s.dashed ? ' dash' : ''}" stroke="${s.color}" stroke-width="${s.width || 2}" d="${path}"/>${dots}`;
  }).join('');
  const guide = sel >= 0 && sel < n ? `<line class="sel" x1="${X(sel).toFixed(1)}" x2="${X(sel).toFixed(1)}" y1="${T}" y2="${H - B}"/>` : '';
  const colW = (W - L - R) / Math.max(1, n - 1);
  const hits = Array.from({ length: n }, (_, i) => `<rect class="hit" data-i="${i}" x="${(X(i) - colW / 2).toFixed(1)}" y="0" width="${colW.toFixed(1)}" height="${H}"/>`).join('');
  return `<svg class="lchart" viewBox="0 0 ${W} ${H}" role="img">${grid}${guide}${lines}${xl}${hits}</svg>`;
}

/** Antippen/Ziehen über das Diagramm wählt einen Index. */
export function bindChart(root, onSelect) {
  const svg = root.querySelector('.lchart');
  if (!svg) return;
  const pick = e => {
    const t = document.elementFromPoint(e.clientX, e.clientY);
    const i = t?.dataset?.i;
    if (i != null) onSelect(Number(i));
  };
  svg.addEventListener('pointerdown', pick);
  svg.addEventListener('pointermove', e => { if (e.buttons) pick(e); });
}

const MON = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
/** x-Beschriftung: Monatsname beim ersten Eintrag eines Monats, höchstens ~6 Stück */
export function monthLabels(days) {
  const out = days.map(() => '');
  let last = '';
  const idx = [];
  days.forEach((d, i) => { const m = d.slice(0, 7); if (m !== last) { idx.push(i); last = m; } });
  const step = Math.ceil(idx.length / 6), gap = days.length / 8;
  let prev = -Infinity;
  idx.forEach((i, k) => {
    if (k % step || i - prev < gap || days.length - 1 - i < gap / 2) return;
    out[i] = MON[Number(days[i].slice(5, 7)) - 1]; prev = i;
  });
  return out;
}
