import { esc, $, $$ } from '../ui/dom.js';
import { injurySheet, injuryLine, dayEntrySheet } from '../ui/forms.js';
import { DAY_STATUS } from '../lib/sports.js';
import { dayLabel } from '../lib/dates.js';
import * as db from '../db.js';

export async function render(el, rerender) {
  const [injuries, notes, conns] = await Promise.all([db.injuries(), db.notes(15), db.connections().catch(() => [])]);
  const active = injuries.filter(i => !i.end_day), past = injuries.filter(i => i.end_day);
  const connected = ['strava', 'whoop', 'garmin'].filter(p => conns.some(c => c.provider === p)).map(p => db.PROVIDER?.[p] || p);
  el.innerHTML = `
    <section class="card">
      <ul class="list">
        <li><a href="#/einstellungen"><span class="main"><div class="t">Einstellungen</div><div class="m">${db.state.mode === 'demo' ? 'Demo-Modus' : connected.length ? 'Verbunden: ' + esc(connected.join(', ')) : 'Verbindungen einrichten'} · Benachrichtigungen · Konto</div></span><span class="r">›</span></a></li>
      </ul>
    </section>

    <section class="card">
      <h2>Bereiche</h2>
      <ul class="list">
        <li><a href="#/fortschritt"><span class="main"><div class="t">Leistung</div><div class="m">Laufbestzeiten, Prognose</div></span><span class="r">›</span></a></li>
        <li><a href="#/rolle"><span class="main"><div class="t">Rolle</div><div class="m">Rollentraining aufzeichnen, Upload zu Strava</div></span><span class="r">›</span></a></li>
        <li><a href="#/trends"><span class="main"><div class="t">Trends</div><div class="m">Erholung, Belastung, Umfang, Vorjahresvergleich</div></span><span class="r">›</span></a></li>
        <li><span class="main"><div class="t">Coach-Kosten</div><div class="m" data-spend>…</div></span></li>
        <li><span class="main"><div class="t">Ernährung</div><div class="m">Platzhalter, kommt später</div></span></li>
      </ul>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Verletzungen</h2><button class="btn ghost" data-inj>Neu</button></div>
      <ul class="list">${active.map(i => injuryLine(i)).join('') || (past.length ? '' : '<li class="muted">Noch keine Verletzungen eingetragen.</li>')}</ul>
      ${past.length ? `<details style="margin-top:6px"><summary class="muted small">Vergangene (${past.length})</summary><ul class="list">${past.map(i => injuryLine(i)).join('')}</ul></details>` : ''}
      <p class="muted small" style="margin:8px 0 0">Auch alte Verletzungen nachtragen: „Neu“ → „Schon vorbei“.</p>
    </section>

    <section class="card">
      <h2>Notizen</h2>
      <ul class="list">${notes.map(n => `<li><button class="link" data-day="${n.day}"><span class="main"><div class="t">${esc(n.note)}</div>
        <div class="m">${dayLabel(n.day)}${n.status ? ' · ' + DAY_STATUS[n.status].label : ''}</div></span></button></li>`).join('') || '<li class="muted">Notizen schreibst du beim Eintragen eines Tages.</li>'}</ul>
    </section>`;
  db.coachSpend().then(sp => { const m = $('[data-spend]', el); if (m) m.innerHTML = `${sp.month_usd.toFixed(2)} $ diesen Monat · Warnung ab ${sp.limit} $${sp.warn ? ' <span class="error">überschritten</span>' : ''}`; })
    .catch(() => { const m = $('[data-spend]', el); if (m) m.textContent = 'Coach noch nicht eingerichtet'; });
  $('[data-inj]', el).onclick = () => injurySheet(null, rerender);
  $$('[data-injury]', el).forEach(b => b.onclick = () => injurySheet(injuries.find(i => String(i.id) === b.dataset.injury), rerender));
  $$('[data-day]', el).forEach(b => b.onclick = () => dayEntrySheet(b.dataset.day, notes.find(n => n.day === b.dataset.day), rerender));
}
