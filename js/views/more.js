import { esc, $, $$, toast, openSheet } from '../ui/dom.js';
import { injurySheet, injuryLine, dayEntrySheet } from '../ui/forms.js';
import { DAY_STATUS } from '../lib/sports.js';
import { dayLabel, localDay } from '../lib/dates.js';
import * as db from '../db.js';
import { keyExpiry } from '../lib/garmin.js';

export async function render(el, rerender) {
  const [conns, injuries, notes, logs, backup, push] = await Promise.all([db.connections().catch(() => []), db.injuries(), db.notes(15), db.syncLog().catch(() => []), db.lastBackup().catch(() => null), db.pushState().catch(() => 'unsupported')]);
  const gs = await db.garminStatus().catch(() => null);
  const conn = p => conns.find(c => c.provider === p);
  const fmtTs = t => new Date(t).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const connRow = (p, label, stage) => {
    const c = conn(p);
    const btn = stage ? '' : c ? `<button class="btn ghost" data-dis="${p}">Trennen</button>` : `<button class="btn primary" data-con="${p}">Verbinden</button>`;
    return `<li><span class="main"><div class="t">${label} <span style="color:${c ? 'var(--accent-2)' : 'var(--muted)'}">${c ? '●' : '○'}</span></div>
      <div class="m">${c ? `verbunden${c.last_sync_at ? ', zuletzt ' + fmtTs(c.last_sync_at) : ''}` : stage ? `kommt in Etappe ${stage}` : 'nicht verbunden'}</div></span>${btn}</li>`;
  };
  const LOGNAME = { 'strava-sync': 'Strava-Abgleich', 'whoop-sync': 'WHOOP-Abgleich', 'strava-webhook': 'Strava neu', 'whoop-webhook': 'WHOOP neu', 'strava-connect': 'Strava verbunden', 'strava-upload': 'Rolle → Strava', 'strava-bestzeiten': 'Bestzeiten', 'whoop-connect': 'WHOOP verbunden', 'garmin-sync': 'Garmin-Abgleich', 'garmin-connect': 'Garmin-Schlüssel', 'sheet-backup': 'Sheet-Backup', push: 'Benachrichtigung' };
  const backupYear = Math.max(new Date().getFullYear(), 2027);
  const backupRow = `<li><span class="main"><div class="t">Google-Sheet-Backup <span style="color:${backup?.status === 'ok' ? 'var(--accent-2)' : 'var(--muted)'}">${backup?.status === 'ok' ? '●' : '○'}</span></div>
      <div class="m">${!backup ? `Tab „Sport ${backupYear}", jede Nacht` : backup.status === 'ok' ? `${esc(backup.detail?.tab || '')}, ${backup.detail?.tage ?? 0} Tage, zuletzt ${fmtTs(backup.created_at)}` : `<span class="error">${esc(backup.detail?.message || 'Fehler')}</span>`}</div></span>
      ${db.state.mode === 'demo' ? '' : '<button class="btn ghost" data-backup>Jetzt</button>'}</li>`;
  const gExp = keyExpiry(gs?.garmin?.gueltig_bis);
  const gConn = conn('garmin');
  const garminRow = gs ? `<li><span class="main"><div class="t">Garmin <span style="color:${gs.garmin.eingerichtet && gExp?.level !== 'abgelaufen' ? 'var(--accent-2)' : 'var(--muted)'}">${gs.garmin.eingerichtet ? '●' : '○'}</span></div>
      <div class="m">${!gs.garmin.eingerichtet ? 'GitHub-Secret GARMIN_API_KEY fehlt noch'
        : `${gConn?.last_sync_at ? 'zuletzt ' + fmtTs(gConn.last_sync_at) + ' · ' : ''}<span class="${gExp && gExp.level !== 'ok' ? 'error' : ''}">Schlüssel ${gExp?.level === 'abgelaufen' ? 'abgelaufen am' : 'gültig bis'} ${gExp ? new Date(gExp.day + 'T12:00:00Z').toLocaleDateString('de-DE') : '?'}${gExp?.level === 'bald' ? ` (noch ${gExp.days} Tage)` : ''}</span>`}</div>
      ${gs.garmin.eingerichtet ? `<div class="m">${gs.garmin.token_bis && Date.parse(gs.garmin.token_bis) > Date.now() ? `Token vom Apps Script bis ${fmtTs(gs.garmin.token_bis)}` : `<span class="error">Kein Token vom Apps Script</span>${gs.garmin.relay ? '' : ' · Relay noch nicht eingerichtet'}`} · <button class="link" data-relay style="background:none;border:0;padding:0;color:var(--accent-2)">Relay-Schlüssel</button></div>` : ''}
      ${gExp && gExp.level !== 'ok' ? '<div class="m small">Neuen Schlüssel in Garmin Connect erstellen (Einstellungen → Personal API) und als GitHub-Secret GARMIN_API_KEY sowie im Apps Script ersetzen.</div>' : ''}</span>
      ${gs.garmin.eingerichtet ? `<label class="btn ghost" style="position:relative">Ablauf<input type="date" data-gexp value="${gExp?.day || ''}" style="position:absolute;inset:0;opacity:0"></label>` : ''}</li>
    <li><span class="main"><div class="t">Intervals.icu <span style="color:${gs.intervals.eingerichtet ? 'var(--accent-2)' : 'var(--muted)'}">${gs.intervals.eingerichtet ? '●' : '○'}</span></div>
      <div class="m">${gs.intervals.eingerichtet ? 'Workouts gehen über Intervals auf die Garmin-Uhr' : 'Für Workouts auf der Uhr: Secrets INTERVALS_API_KEY und INTERVALS_ATHLETE_ID'}</div></span></li>` : '';
  const PUSH_INFO = {
    on: 'An auf diesem Gerät · 21 Uhr, wenn noch nichts eingetragen ist',
    off: 'Abends um 21 Uhr erinnern, wenn noch kein Training eingetragen ist',
    install: 'Auf dem iPhone: erst über Teilen → „Zum Home-Bildschirm“ installieren, dann hier einschalten',
    denied: 'Im System für diese App blockiert. In den Einstellungen erlauben, dann neu laden',
    unsupported: db.state.mode === 'demo' ? 'Im Demo-Modus nicht verfügbar' : 'Dieser Browser kann keine Push-Nachrichten'
  };
  const pushRow = `<li><span class="main"><div class="t">Benachrichtigungen <span style="color:${push === 'on' ? 'var(--accent-2)' : 'var(--muted)'}">${push === 'on' ? '●' : '○'}</span></div>
      <div class="m">${PUSH_INFO[push]}</div></span>
      ${push === 'on' ? '<button class="btn ghost" data-ptest>Test</button><button class="btn ghost" data-poff>Aus</button>' : push === 'off' ? '<button class="btn primary" data-pon>Einschalten</button>' : ''}</li>`;
  el.innerHTML = `
    <section class="card">
      <h2>Bereiche</h2>
      <ul class="list">
        <li><a href="#/fortschritt"><span class="main"><div class="t">Leistung</div><div class="m">Laufbestzeiten, Prognose, Kraft (1RM, Sätze)</div></span><span class="r">›</span></a></li>
        <li><a href="#/rolle"><span class="main"><div class="t">Rolle</div><div class="m">Rollentraining aufzeichnen, Upload zu Strava</div></span><span class="r">›</span></a></li>
        <li><a href="#/trends"><span class="main"><div class="t">Trends</div><div class="m">Erholung, Belastung, Umfang, Vorjahresvergleich</div></span><span class="r">›</span></a></li>
        <li><span class="main"><div class="t">Coach-Kosten</div><div class="m" data-spend>…</div></span></li>
        <li><span class="main"><div class="t">Ernährung</div><div class="m">Platzhalter, kommt später</div></span></li>
      </ul>
    </section>

    <section class="card">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Verletzungen</h2><button class="btn ghost" data-inj>Neu</button></div>
      <ul class="list">${injuries.map(i => injuryLine(i)).join('') || '<li class="muted">Noch keine Verletzungen eingetragen.</li>'}</ul>
    </section>

    <section class="card">
      <h2>Notizen</h2>
      <ul class="list">${notes.map(n => `<li><button class="link" data-day="${n.day}"><span class="main"><div class="t">${esc(n.note)}</div>
        <div class="m">${dayLabel(n.day)}${n.status ? ' · ' + DAY_STATUS[n.status].label : ''}</div></span></button></li>`).join('') || '<li class="muted">Notizen schreibst du beim Eintragen eines Tages.</li>'}</ul>
    </section>

    <section class="card">
      <h2>Verbindungen</h2>
      <ul class="list">${connRow('strava', 'Strava')}${connRow('whoop', 'WHOOP')}${garminRow}${backupRow}${pushRow}</ul>
      ${conns.length || gs?.garmin?.eingerichtet ? `<div class="row" style="margin-top:10px;gap:8px"><button class="btn" data-sync style="flex:1">Jetzt synchronisieren</button><button class="btn ghost" data-hist style="flex:1">Verlauf importieren</button></div>
        <p class="small muted" data-histinfo style="margin:6px 0 0">Verlauf: holt alles ab 1.1.${new Date().getFullYear() - 1} Monat für Monat. Kann ein paar Minuten dauern, App dabei offen lassen.</p>` : ''}
      ${logs.length ? `<details style="margin-top:10px"><summary class="muted small">Protokoll</summary><ul class="list small">${logs.map(l => `<li><span class="main"><div>${esc(LOGNAME[l.kind] || l.kind)}${l.status === 'error' ? ' <span class="error">Fehler</span>' : ''}</div>
        <div class="m">${fmtTs(l.created_at)}${l.detail ? ' · ' + esc(l.status === 'error' ? l.detail.message || '' : Object.entries(l.detail).map(([k, v]) => `${k} ${v}`).join(', ')) : ''}</div></span></li>`).join('')}</ul></details>` : ''}
    </section>

    <section class="card">
      <h2>Konto</h2>
      <p class="muted small">${db.state.mode === 'demo' ? 'Demo-Modus: synthetische Daten, nichts wird gespeichert.' : 'Angemeldet als ' + esc(db.state.user?.email || '')}</p>
      <button class="btn ghost block" data-out>${db.state.mode === 'demo' ? (db.isConfigured() ? 'Demo verlassen' : 'Demo (Supabase noch nicht eingerichtet)') : 'Abmelden'}</button>
    </section>
    <p class="muted small" style="text-align:center">Fitness · Version 0.14</p>`;
  db.coachSpend().then(sp => { const m = $('[data-spend]', el); if (m) m.innerHTML = `${sp.month_usd.toFixed(2)} $ diesen Monat · Warnung ab ${sp.limit} $${sp.warn ? ' <span class="error">überschritten</span>' : ''}`; })
    .catch(() => { const m = $('[data-spend]', el); if (m) m.textContent = 'Coach noch nicht eingerichtet'; });
  const busy = (b, txt) => { b.disabled = true; b.textContent = txt; };
  $$('[data-con]', el).forEach(b => b.onclick = async () => {
    busy(b, '…');
    try { await db.connect(b.dataset.con); } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Verbinden'; }
  });
  $$('[data-dis]', el).forEach(b => b.onclick = async () => {
    busy(b, '…');
    try { await db.disconnect(b.dataset.dis); toast('Getrennt'); } catch (e) { toast(e.message); }
    rerender();
  });
  const sb = $('[data-sync]', el);
  if (sb) sb.onclick = async () => {
    busy(sb, 'Synchronisiere …');
    try {
      const r = await db.syncNow({ days: 7 });
      toast(Object.entries(r.result || {}).map(([k, v]) => `${db.PROVIDER[k] || k}: ${typeof v === 'number' ? v + (k === 'bestzeiten' ? '' : ' Einheiten') : v}`).join(' · ') || 'Fertig');
    } catch (e) { toast(e.message); }
    rerender();
  };
  const rl = $('[data-relay]', el);
  if (rl) rl.onclick = () => openSheet('Garmin-Token-Relay', (box, close) => {
    box.innerHTML = `<p class="small" style="margin-top:0">Garmin gibt Cloud-Servern keinen Token. Ein Google Apps Script holt ihn alle 12 Stunden und gibt ihn an die App.
      Der Code steht in <a href="https://github.com/joernsvw/fitness/blob/main/tools/garmin-token-relay.gs" target="_blank" rel="noopener">tools/garmin-token-relay.gs</a>.</p>
      <p class="small">${gs.garmin.relay ? 'Ein neuer Schlüssel macht den bisherigen ungültig.' : 'Erzeuge den Schlüssel und trag ihn im Apps Script als RELAY_KEY ein.'}</p>
      <button class="btn primary block" data-rk>${gs.garmin.relay ? 'Neuen Relay-Schlüssel erzeugen' : 'Relay-Schlüssel erzeugen'}</button>
      <div data-rkout></div>`;
    $('[data-rk]', box).onclick = async e => {
      e.target.disabled = true;
      try {
        const { key } = await db.garminRelayKey();
        $('[data-rkout]', box).innerHTML = `<p class="small">Nur jetzt sichtbar. Kopieren und im Apps Script unter Script-Properties als <b>RELAY_KEY</b> eintragen:</p>
          <input readonly value="${esc(key)}" style="width:100%;font-family:monospace" data-rkv><button class="btn ghost block" data-rkc style="margin-top:8px">Kopieren</button>`;
        $('[data-rkc]', box).onclick = async () => { await navigator.clipboard.writeText(key).catch(() => {}); toast('Kopiert'); };
        $('[data-rkv]', box).select();
      } catch (err) { toast(err.message); e.target.disabled = false; }
    };
  });
  const ge = $('[data-gexp]', el);
  if (ge) ge.onchange = async () => {
    if (!ge.value) return;
    try { await db.setGarminExpiry(ge.value); toast('Ablaufdatum gespeichert'); } catch (e) { toast(e.message); }
    rerender();
  };
  const bb = $('[data-backup]', el);
  if (bb) bb.onclick = async () => {
    busy(bb, '…');
    try {
      const r = await db.sheetBackup(backupYear);
      const x = r.result?.[0] || {};
      toast(`${x.tab}: ${x.angelegt ? 'Tab angelegt, ' : ''}${x.tage} Tage gesichert`);
    } catch (e) { toast(e.message); }
    rerender();
  };
  const pon = $('[data-pon]', el), poff = $('[data-poff]', el), ptest = $('[data-ptest]', el);
  if (pon) pon.onclick = async () => { busy(pon, '…'); try { await db.pushEnable(); toast('Benachrichtigungen an'); } catch (e) { toast(e.message); } rerender(); };
  if (poff) poff.onclick = async () => { busy(poff, '…'); try { await db.pushDisable(); toast('Benachrichtigungen aus'); } catch (e) { toast(e.message); } rerender(); };
  if (ptest) ptest.onclick = async () => {
    busy(ptest, '…');
    try { const r = (await db.pushTest()).result; toast(r.gesendet ? `Test an ${r.gesendet} Gerät${r.gesendet > 1 ? 'e' : ''} gesendet` : 'Kein Gerät erreicht'); } catch (e) { toast(e.message); }
    ptest.disabled = false; ptest.textContent = 'Test';
  };
  const hb = $('[data-hist]', el);
  if (hb) hb.onclick = async () => {
    const info = $('[data-histinfo]', el);
    busy(hb, 'Importiere …'); sb.disabled = true;
    try {
      const t = await db.importHistory((i, n, label) => { info.textContent = i < n ? `Monat ${i + 1} von ${n} (${label}) …` : 'Fertig.'; });
      toast(`Import fertig: ${[t.strava && `Strava ${t.strava}`, t.whoop && `WHOOP ${t.whoop}`, t.garmin && `Garmin ${t.garmin}`].filter(Boolean).join(' · ') || 'keine neuen Einheiten'}${t.garminFehler ? ` · Garmin ab ${t.garminFehler.slice(0, 7)}` : ''}`);
      rerender();
    } catch (e) { info.innerHTML = `<span class="error">${esc(e.message)}</span> Einfach noch mal starten, schon importierte Monate werden nur aktualisiert.`; hb.disabled = false; hb.textContent = 'Verlauf importieren'; sb.disabled = false; }
  };
  $('[data-inj]', el).onclick = () => injurySheet(null, rerender);
  $$('[data-injury]', el).forEach(b => b.onclick = () => injurySheet(injuries.find(i => String(i.id) === b.dataset.injury), rerender));
  $$('[data-day]', el).forEach(b => b.onclick = () => dayEntrySheet(b.dataset.day, notes.find(n => n.day === b.dataset.day), rerender));
  $('[data-out]', el).onclick = () => db.isConfigured() || db.state.mode !== 'demo' ? db.signOut() : null;
}
