import { esc, $, $$ } from '../ui/dom.js';
import { journalSheet } from '../ui/forms.js';
import { dayLabel, localDay } from '../lib/dates.js';
import * as db from '../db.js';

export async function render(el, rerender) {
  const [conns, journal] = await Promise.all([db.connections().catch(() => []), db.journal(10)]);
  const conn = p => conns.find(c => c.provider === p);
  const connRow = (p, label, stage) => {
    const c = conn(p);
    return `<li><span class="main"><div class="t">${label}</div><div class="m">${c ? `verbunden${c.last_sync_at ? ', letzter Abgleich ' + new Date(c.last_sync_at).toLocaleString('de-DE') : ''}` : `nicht verbunden · kommt in Etappe ${stage}`}</div></span>
      <span class="r" style="color:${c ? 'var(--accent-2)' : 'var(--muted)'}">${c ? '●' : '○'}</span></li>`;
  };
  el.innerHTML = `
    <section class="card">
      <h2>Bereiche</h2>
      <ul class="list">
        <li><span class="main"><div class="t">Kraft-Fortschritt</div><div class="m">1RM, Volumen je Muskelgruppe, Bestwerte · Etappe 4</div></span></li>
        <li><a href="https://joernsvw.github.io/Rollentrainer/" target="_blank" rel="noopener"><span class="main"><div class="t">Rolle</div><div class="m">Bis Etappe 7 öffnet das die bisherige Rolle-App</div></span><span class="r">↗</span></a></li>
        <li><span class="main"><div class="t">Trends</div><div class="m">Recovery, HRV, Umfang · ab Etappe 2</div></span></li>
        <li><span class="main"><div class="t">Ernährung</div><div class="m">Platzhalter, kommt später</div></span></li>
      </ul>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Journal</h2><button class="btn ghost" data-j>Neu</button></div>
      <ul class="list">${journal.map(j => `<li><span class="main"><div class="t">${esc(j.text || '(ohne Text)')}</div>
        <div class="m">${dayLabel(j.day)}${j.mood ? ` · Stimmung ${j.mood}` : ''}${j.energy ? ` · Energie ${j.energy}` : ''}${(j.tags || []).length ? ' · ' + j.tags.map(esc).join(', ') : ''}</div></span></li>`).join('') || '<li class="muted">Noch keine Einträge.</li>'}</ul>
    </section>

    <section class="card">
      <h2>Verbindungen</h2>
      <ul class="list">${connRow('strava', 'Strava', 2)}${connRow('whoop', 'WHOOP', 2)}${connRow('google', 'Google-Sheet-Backup', 8)}</ul>
    </section>

    <section class="card">
      <h2>Konto</h2>
      <p class="muted small">${db.state.mode === 'demo' ? 'Demo-Modus: synthetische Daten, nichts wird gespeichert.' : 'Angemeldet als ' + esc(db.state.user?.email || '')}</p>
      <button class="btn ghost block" data-out>${db.state.mode === 'demo' ? (db.isConfigured() ? 'Demo verlassen' : 'Demo (Supabase noch nicht eingerichtet)') : 'Abmelden'}</button>
    </section>
    <p class="muted small" style="text-align:center">Fitness · Version 0.1 (Etappe 1)</p>`;
  $('[data-j]', el).onclick = () => journalSheet(localDay(new Date()), rerender);
  $('[data-out]', el).onclick = () => db.isConfigured() || db.state.mode !== 'demo' ? db.signOut() : null;
}
