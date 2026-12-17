// Kraft-Fortschritt: Sätze je Muskelgruppe pro Woche, Übungen mit geschätztem 1RM und Bestwerten.
import { esc, $$, openSheet } from '../ui/dom.js';
import { exerciseHistory, records, muscleVolume, setsSummary } from '../lib/strength.js';
import { dayLabel, localDay, parseDay } from '../lib/dates.js';
import * as db from '../db.js';
import { fmtEffort, topEfforts, predictRaces, effortHistory, EFFORT_NAMES, EFFORT_DIST } from '../lib/efforts.js';
import { latestGarmin } from '../lib/garmin.js';

const EFFORT_KM = { '5k': 5, '10k': 10, 'Half-Marathon': 21.0975, Marathon: 42.195 };
const kg = v => (v == null ? '–' : `${String(v).replace('.', ',')} kg`);

/** Kleine Linie für den 1RM-Verlauf. */
function spark(values, w = 90, h = 26) {
  const v = values.filter(x => x != null);
  if (v.length < 2) return '';
  const min = Math.min(...v), max = Math.max(...v), span = max - min || 1;
  const pts = v.map((x, i) => `${(i / (v.length - 1) * (w - 4) + 2).toFixed(1)},${(h - 3 - (x - min) / span * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg width="${w}" height="${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--c-kraft)" stroke-width="2" stroke-linejoin="round"/></svg>`;
}

export async function render(el) {
  const today = localDay(new Date());
  const [exercises, sets, efforts, garminRows] = await Promise.all([db.exercises(), db.strengthSets(), db.bestEfforts(), db.garminDaily().catch(() => [])]);
  const year = Number(today.slice(0, 4));
  const runPRs = [['1k', '1 km'], ['5k', '5 km'], ['10k', '10 km'], ['Half-Marathon', 'Halbmarathon']].map(([n, label]) => ({
    label, all: topEfforts(efforts, n, { limit: 1 })[0], yr: topEfforts(efforts, n, { year, limit: 1 })[0]
  })).filter(x => x.all);
  const LABEL = { '400m': '400 m', '1/2 mile': '½ Meile', '1k': '1 km', '1 mile': '1 Meile', '2 mile': '2 Meilen', '5k': '5 km', '10k': '10 km', '15k': '15 km', '10 mile': '10 Meilen', '20k': '20 km', 'Half-Marathon': 'Halbmarathon', Marathon: 'Marathon' };
  const preds = predictRaces(efforts);
  const garmin = latestGarmin(garminRows);
  const vo2 = garminRows.filter(r => r.vo2max != null);
  const targets = ['5k', '10k', 'Half-Marathon', 'Marathon'].map(t => ({ t, own: preds.find(p => p.target === t), gar: garmin.race?.[t] || null })).filter(x => x.own || x.gar);
  const pace = (sec, t) => `${fmtEffort(sec / EFFORT_KM[t])}/km`;
  const exById = new Map(exercises.map(e => [e.id, e]));
  const vol = muscleVolume(sets, exById, { today, weeks: 8 });
  const maxCell = Math.max(1, ...vol.rows.flatMap(r => r.counts));

  const perEx = exercises.map(e => {
    const h = exerciseHistory(sets.filter(s => s.exercise_id === e.id));
    return { e, h, rec: records(h) };
  }).filter(x => x.h.length).sort((a, b) => b.h.at(-1).day.localeCompare(a.h.at(-1).day));

  const effDay = r => dayLabel(localDay(new Date(r.start_at)));
  el.innerHTML = `
    <section class="card">
      <h2>Laufbestzeiten</h2>
      ${runPRs.length ? `<ul class="list">${runPRs.map(p => `<li><button class="link" data-pr="${p.all.name}"><span class="main"><div class="t">${p.label}: ${fmtEffort(p.all.elapsed_s)}</div>
        <div class="m">${effDay(p.all)}${p.yr && p.yr !== p.all ? ` · ${year}: ${fmtEffort(p.yr.elapsed_s)}` : ''}</div></span><span class="r">›</span></button></li>`).join('')}</ul>
        <p class="small muted" style="margin:8px 0 0">Von Strava gemessen, auch schnellste Teilstücke längerer Läufe.</p>`
      : '<p class="muted small">Kommen von Strava, sobald es verbunden ist.</p>'}
    </section>

    <section class="card">
      <h2>Prognose</h2>
      ${targets.length ? `<ul class="list">${targets.map(({ t, own, gar }) => `<li><span class="main"><div class="t">${LABEL[t]}: ${own ? fmtEffort(own.seconds) : fmtEffort(gar)}</div>
        <div class="m">${own ? `aus ${LABEL[own.from.name] || own.from.name} in ${fmtEffort(own.from.elapsed_s)} am ${effDay(own.from)}` : 'Garmin-Prognose'}</div>
        ${own && gar ? `<div class="m">Garmin: ${fmtEffort(gar)}</div>` : ''}</span>
        <span class="r small muted">${pace(own ? own.seconds : gar, t)}</span></li>`).join('')}</ul>
        <p class="small muted" style="margin:8px 0 0">Eigene Hochrechnung nach Riegel aus deinen Strava-Bestleistungen der letzten 6 Monate, für Halbmarathon und Marathon eher optimistisch, wenn dir die langen Läufe fehlen.${garmin.race ? ` Garmin-Prognose vom ${dayLabel(garmin.race.day)}.` : ''}</p>`
      : '<p class="muted small">Braucht Bestleistungen der letzten 6 Monate von Strava oder die Prognose von Garmin.</p>'}
      ${garmin.vo2max ? `<div class="row" style="justify-content:space-between;margin-top:10px"><span><b>VO2max ${String(garmin.vo2max.value).replace('.', ',')}</b> <span class="small muted">Garmin, ${dayLabel(garmin.vo2max.day)}</span></span>${spark(vo2.slice(-20).map(r => Number(r.vo2max)))}</div>` : ''}
    </section>

    <section class="card">
      <h2>Sätze je Muskelgruppe</h2>
      ${vol.rows.length ? `<div class="mvol" style="grid-template-columns:90px repeat(${vol.weeks.length},1fr)">
        <span></span>${vol.weeks.map(wk => `<span class="small muted">${parseDay(wk).getUTCDate()}.${parseDay(wk).getUTCMonth() + 1}.</span>`).join('')}
        ${vol.rows.map(r => `<span class="small">${esc(r.muscle)}</span>${r.counts.map(c => `<span class="cell" style="background:${c ? `color-mix(in srgb, var(--c-kraft) ${Math.round(25 + 75 * c / maxCell)}%, transparent)` : 'var(--empty)'}" title="${c} Sätze">${c ? Math.round(c) : ''}</span>`).join('')}`).join('')}
      </div><p class="small muted" style="margin:8px 0 0">Arbeitssätze pro Woche, Hauptmuskel zählt voll, Nebenmuskeln halb.</p>`
      : '<p class="muted small">Noch keine Kraftsätze. Starte ein Training über „Heute“.</p>'}
    </section>

    <section class="card">
      <h2>Übungen</h2>
      <ul class="list">${perEx.map(({ e, h, rec }) => `<li><button class="link" data-ex="${esc(e.id)}"><span class="main"><div class="t">${esc(e.name)}</div>
        <div class="m">${rec.e1rm ? `1RM ≈ ${kg(rec.e1rm.value)}` : rec.reps ? `max. ${rec.reps.value} Wdh.` : ''} · zuletzt ${dayLabel(h.at(-1).day)}</div></span>
        <span class="r">${spark(h.slice(-12).map(x => x.e1rm ?? x.maxReps))}</span></button></li>`).join('') || '<li class="muted small">Noch nichts geloggt.</li>'}</ul>
    </section>
    <p class="small muted" style="text-align:center"><a href="#/kraft">Zum Kraft-Logger</a></p>`;

  $$('[data-pr]', el).forEach(b => b.onclick = () => effortSheet(efforts, b.dataset.pr, LABEL));
  $$('[data-ex]', el).forEach(b => b.onclick = () => {
    const { e, h, rec } = perEx.find(x => String(x.e.id) === b.dataset.ex);
    openSheet(e.name, inner => {
      inner.innerHTML = `
        <div class="kpis" style="margin-bottom:12px">
          <div class="kpi"><div class="v">${rec.e1rm ? kg(rec.e1rm.value) : '–'}</div><div class="l">Bestes 1RM (geschätzt)${rec.e1rm ? '<br>' + dayLabel(rec.e1rm.day) : ''}</div></div>
          <div class="kpi"><div class="v">${rec.weight ? kg(rec.weight.value) : '–'}</div><div class="l">Schwerstes Gewicht</div></div>
          <div class="kpi"><div class="v">${rec.reps ? rec.reps.value : '–'}</div><div class="l">Meiste Wdh.</div></div>
        </div>
        <ul class="list small">${h.slice().reverse().slice(0, 30).map(x => `<li><span class="main"><div class="t">${dayLabel(x.day)}</div>
          <div class="m">${esc(x.sets.map(s => `${s.weight_kg ? String(s.weight_kg).replace('.', ',') + ' × ' : ''}${s.reps}`).join(' · '))}</div></span>
          <span class="r">${x.e1rm ? '≈ ' + kg(x.e1rm) : esc(setsSummary(x.sets))}</span></li>`).join('')}</ul>
        <p class="small muted">1RM geschätzt nach Epley aus dem besten Satz des Tages.</p>`;
    });
  });
}

const paceOf = (r) => `${fmtEffort(r.elapsed_s / (EFFORT_DIST[r.name] / 1000))}/km`;

/** Linie der Zeiten über die Zeit, Bestzeiten markiert. Schneller = oben. */
function effortChart(points) {
  if (points.length < 2) return '';
  const W = 320, H = 130, L = 40, R = 8, T = 10, B = 20;
  const xs = points.map(p => Date.parse(p.start_at)), ys = points.map(p => p.elapsed_s);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const X = t => L + (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0)) * (W - L - R);
  const Y = v => T + (y1 === y0 ? 0.5 : (v - y0) / (y1 - y0)) * (H - T - B);
  const fmtD = t => { const d = new Date(t); return `${d.getUTCMonth() + 1}/${String(d.getUTCFullYear()).slice(2)}`; };
  return `<svg class="effchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verlauf der Zeiten">
    <line class="grid" x1="${L}" x2="${W - R}" y1="${Y(y0)}" y2="${Y(y0)}"/><line class="grid" x1="${L}" x2="${W - R}" y1="${Y(y1)}" y2="${Y(y1)}"/>
    <text x="${L - 6}" y="${Y(y0) + 4}" text-anchor="end">${fmtEffort(y0)}</text><text x="${L - 6}" y="${Y(y1) + 4}" text-anchor="end">${fmtEffort(y1)}</text>
    <text x="${L}" y="${H - 4}">${fmtD(x0)}</text><text x="${W - R}" y="${H - 4}" text-anchor="end">${fmtD(x1)}</text>
    <polyline class="ln" points="${points.map(p => `${X(Date.parse(p.start_at)).toFixed(1)},${Y(p.elapsed_s).toFixed(1)}`).join(' ')}"/>
    ${points.map(p => `<circle class="pt${p.pr ? ' pr' : ''}" cx="${X(Date.parse(p.start_at)).toFixed(1)}" cy="${Y(p.elapsed_s).toFixed(1)}" r="${p.pr ? 4.5 : 3}"/>`).join('')}
  </svg>`;
}

/** Bestzeiten je Distanz wie bei Strava: Distanz wählen, Allzeit-Bestzeit, Verlauf, Zeiten je Jahr */
function effortSheet(efforts, start, LABEL) {
  const names = EFFORT_NAMES.filter(n => efforts.some(r => r.name === n));
  openSheet('Laufbestzeiten', inner => {
    let cur = start;
    const draw = () => {
      const { points, byYear } = effortHistory(efforts, cur);
      const best = points.filter(p => p.pr).at(-1);
      const day = r => dayLabel(localDay(new Date(r.start_at)));
      inner.innerHTML = `
        <div class="chips" role="group" aria-label="Distanz">${names.map(n => `<button class="chip" data-d="${n}" aria-pressed="${n === cur}">${LABEL[n] || n}</button>`).join('')}</div>
        ${best ? `<p class="small muted" style="margin:12px 0 2px">Allzeit</p>
        <div class="prbig"><span class="medal" aria-hidden="true">PR</span><b>${fmtEffort(best.elapsed_s)}</b><span class="muted">${paceOf(best)} · ${day(best)}</span></div>
        ${effortChart(points)}
        <p class="small muted" style="margin:0 0 6px">${points.length} ${points.length === 1 ? 'Zeit' : 'Zeiten'}, gelb = neue Bestzeit zu dem Zeitpunkt.</p>
        ${byYear.map(y => `<h3 style="margin:14px 0 2px">${y.year} · beste ${fmtEffort(y.best.elapsed_s)}</h3>
          <ul class="list small">${y.runs.slice(0, 8).map(r => `<li><span class="main">${day(r)}</span>
            <span class="r">${r === y.best ? '<span class="medal" style="width:18px;height:18px;font-size:.6rem" aria-label="Jahresbestzeit">' + String(y.year).slice(2) + '</span> ' : ''}<b>${fmtEffort(r.elapsed_s)}</b> <span class="muted">${paceOf(r)}</span></span></li>`).join('')}</ul>`).join('')}` : '<p class="muted small">Keine Zeiten.</p>'}`;
      inner.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { cur = b.dataset.d; draw(); });
      inner.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    };
    draw();
  });
}
