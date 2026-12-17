// Rolle: Rollentraining mit Trainer (Bluetooth Cycling Power / CSC) und Pulsgurt aufzeichnen.
// Übernommen aus joernsvw/Rollentrainer. Neu: Speichern in Supabase, Upload zu Strava, TCX bleibt als Notlösung.
// Der Zustand lebt im Modul: Wechselt man den Tab, läuft Aufzeichnung und Verbindung weiter.
import { $, $$, esc, toast } from '../ui/dom.js';
import { parseCP, parseCSC, parseHR, summarize, buildTCX, parseTCX, tcxName } from '../lib/rolle.js';
import * as db from '../db.js';

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
// Einstellungen teilt sich die neue Rolle mit der alten App (gleiche Domain)
const settings = Object.assign({ circ: 164, pf: 100 }, store.get('rolle.settings', {}));
const CUR = 'fitness.rolle.current';

const S = {
  device: null, connected: false, demoTimer: null, manualDisconnect: false,
  recording: false, paused: false, startedAt: null, activeMs: 0, lastTick: null, distance: 0, samples: [],
  power: 0, lastPowerAt: 0, powerBuf: [], battery: null,
  speed: 0, lastWheelAt: 0, wheelSrc: null, prevWheel: {}, revHist: [], sensT: 0, revTotal: 0,
  cadence: 0, lastCrankAt: 0, crankSrc: null, prevCrank: {},
  spark: [], sparkHr: [], wakeLock: null, lastSampleAt: 0,
  hrDevice: null, hrConnected: false, hr: 0, lastHrAt: 0,
  status: 'Nicht verbunden', statusMode: '', error: '', last: null, ticker: null
};
let el = null;      // aktuelle Ansicht (null, wenn ein anderer Tab offen ist)
let list = [];      // gespeicherte Trainings

const fmt = (n, d = 0) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtTime = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const q = id => (el ? $(`#r-${id}`, el) : null);
const set = (id, v) => { const n = q(id); if (n) n.textContent = v; };

// ---------- Messwerte ----------
function onPower(p) {
  const now = Date.now();
  S.lastPowerAt = now;
  p = Math.max(0, Math.round(p * settings.pf / 100));
  S.powerBuf = S.powerBuf.filter(x => now - x.t <= 3000).concat({ t: now, p });
  S.power = S.powerBuf.reduce((a, x) => a + x.p, 0) / S.powerBuf.length;
  record(now);
}
function onWheel(src, w) {
  if (!S.wheelSrc) S.wheelSrc = src;
  if (src !== S.wheelSrc) return;
  const p = S.prevWheel[src];
  S.prevWheel[src] = w;
  if (!p) return;
  const dRevs = (w.revs - p.revs) >>> 0, dt = (w.time - p.time) & 0xFFFF;
  if (dRevs === 0 || dt === 0 || dRevs > 200) return;
  const meters = dRevs * settings.circ / 1000, sec = dt / w.unit;
  // Geglättet über ~5 s Sensor-Zeit: der Misuro schickt Werte gebündelt
  if (sec > 4) S.revHist = [];
  S.sensT += sec; S.revTotal += dRevs;
  S.revHist = S.revHist.concat({ s: S.sensT, n: S.revTotal }).filter(x => S.sensT - x.s <= 5);
  const first = S.revHist[0], span = S.sensT - first.s;
  S.speed = span >= 1.5 ? (S.revTotal - first.n) * settings.circ / 1000 / span : meters / sec;
  S.lastWheelAt = Date.now();
  if (S.recording && !S.paused) S.distance += meters;
  record(Date.now());
}
function onCrank(src, c) {
  if (!S.crankSrc) S.crankSrc = src;
  if (src !== S.crankSrc) return;
  const p = S.prevCrank[src];
  S.prevCrank[src] = c;
  if (!p) return;
  const dRevs = (c.revs - p.revs) & 0xFFFF, dt = (c.time - p.time) & 0xFFFF;
  if (dRevs === 0 || dt === 0 || dRevs > 20) return;
  S.cadence = dRevs / (dt / c.unit) * 60;
  S.lastCrankAt = Date.now();
}

// ---------- Verbindung ----------
function setStatus(text, mode = '') { S.status = text; S.statusMode = mode; paintStatus(); }
function showError(msg) { S.error = msg; paintStatus(); }

async function connect() {
  if (!navigator.bluetooth) return showError('Dieser Browser kann kein Bluetooth. Öffne die App in Chrome auf Android oder am Rechner.');
  try {
    S.device = await navigator.bluetooth.requestDevice({
      filters: [{ services: ['cycling_power'] }, { services: ['cycling_speed_and_cadence'] }],
      optionalServices: ['cycling_power', 'cycling_speed_and_cadence', 'battery_service', 'device_information']
    });
    S.device.addEventListener('gattserverdisconnected', onDisconnected);
    S.manualDisconnect = false; S.error = '';
    await openGatt();
  } catch (e) { if (e.name !== 'NotFoundError') { setStatus('Nicht verbunden'); showError('Verbindung fehlgeschlagen: ' + e.message); } }
}
async function openGatt() {
  setStatus('Verbinde …', 'wait');
  const server = await S.device.gatt.connect();
  S.prevWheel = {}; S.prevCrank = {};
  let any = false;
  try {
    const ch = await (await server.getPrimaryService('cycling_power')).getCharacteristic('cycling_power_measurement');
    ch.addEventListener('characteristicvaluechanged', e => {
      const d = parseCP(e.target.value);
      onPower(d.power);
      if (d.wheel) onWheel('cp', d.wheel);
      if (d.crank) onCrank('cp', d.crank);
    });
    await ch.startNotifications(); any = true;
  } catch (e) { console.warn('Kein Cycling Power', e); }
  try {
    const ch = await (await server.getPrimaryService('cycling_speed_and_cadence')).getCharacteristic('csc_measurement');
    ch.addEventListener('characteristicvaluechanged', e => {
      const d = parseCSC(e.target.value);
      if (d.wheel) onWheel('csc', d.wheel);
      if (d.crank) onCrank('csc', d.crank);
    });
    await ch.startNotifications(); any = true;
  } catch (e) { console.warn('Kein CSC', e); }
  readBattery(server);
  if (!any) throw new Error('Der Sensor sendet weder Leistung noch Geschwindigkeit.');
  S.connected = true;
  setStatus(S.device.name || 'Sensor', 'on');
  paint();
}
async function readBattery(server) {
  try {
    const ch = await (await server.getPrimaryService('battery_service')).getCharacteristic('battery_level');
    S.battery = (await ch.readValue()).getUint8(0); paintStatus();
    try { ch.addEventListener('characteristicvaluechanged', e => { S.battery = e.target.value.getUint8(0); paintStatus(); }); await ch.startNotifications(); } catch {}
  } catch { S.battery = null; }
}
async function onDisconnected() {
  S.connected = false; paint();
  if (S.manualDisconnect) return setStatus('Nicht verbunden');
  for (let i = 1; i <= 10; i++) {
    setStatus(`Verbindung verloren, Versuch ${i} von 10 …`, 'wait');
    await new Promise(r => setTimeout(r, Math.min(1000 * i, 5000)));
    try { await openGatt(); return; } catch {}
  }
  setStatus('Verbindung verloren');
  showError('Tritt kurz an, um den Sensor zu wecken, und verbinde neu.');
}
async function connectHr() {
  if (!navigator.bluetooth) return showError('Dieser Browser kann kein Bluetooth.');
  try {
    S.hrDevice = await navigator.bluetooth.requestDevice({ filters: [{ services: ['heart_rate'] }] });
    S.hrDevice.addEventListener('gattserverdisconnected', onHrDisconnected);
    await openHr();
  } catch (e) { if (e.name !== 'NotFoundError') showError('Herzfrequenz: ' + e.message); }
}
async function openHr() {
  const server = await S.hrDevice.gatt.connect();
  const ch = await (await server.getPrimaryService('heart_rate')).getCharacteristic('heart_rate_measurement');
  ch.addEventListener('characteristicvaluechanged', e => { const bpm = parseHR(e.target.value); if (bpm > 0) { S.hr = bpm; S.lastHrAt = Date.now(); record(Date.now()); } });
  await ch.startNotifications();
  S.hrConnected = true; paint();
}
async function onHrDisconnected() {
  S.hrConnected = false; paint();
  for (let i = 1; i <= 10; i++) {
    await new Promise(r => setTimeout(r, Math.min(1000 * i, 5000)));
    try { await openHr(); return; } catch {}
  }
}

// ---------- Demo ----------
function startDemo() {
  if (S.demoTimer) return;
  let wheelF = 0, crankF = 0, t = 0, wt = 0;
  S.connected = true; S.error = '';
  setStatus('Demo-Modus', 'on');
  S.demoTimer = setInterval(() => {
    t++;
    const kmh = 28 + 4 * Math.sin(t / 20), now = Math.round(t * 0.5 * 1024) & 0xFFFF, w0 = Math.floor(wheelF);
    wheelF += kmh / 3.6 * 0.5 / (settings.circ / 1000);
    crankF += 88 / 60 * 0.5;
    if (Math.floor(wheelF) > w0) wt = now;
    const ct = Math.round(Math.floor(crankF) / (88 / 60) * 1024) & 0xFFFF;
    S.hr = Math.round(138 + 8 * Math.sin(t / 30)); S.lastHrAt = Date.now();
    onPower(Math.round(160 + 25 * Math.sin(t / 20) + (Math.random() - .5) * 20));
    onWheel('demo', { revs: Math.floor(wheelF), time: wt, unit: 1024 });
    onCrank('demo', { revs: Math.floor(crankF) & 0xFFFF, time: ct, unit: 1024 });
  }, 500);
  paint();
}

// ---------- Aufzeichnung ----------
async function keepAwake() { try { if ('wakeLock' in navigator && S.recording) S.wakeLock = await navigator.wakeLock.request('screen'); } catch {} }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });
window.addEventListener('beforeunload', e => { if (S.recording) { e.preventDefault(); e.returnValue = ''; } });

function start() {
  Object.assign(S, { recording: true, paused: false, startedAt: Date.now(), activeMs: 0, lastTick: Date.now(), lastSampleAt: 0, distance: 0, samples: [], last: null });
  if (!matchMedia('(display-mode: standalone)').matches) document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
  keepAwake(); paint();
}
function togglePause() { S.paused = !S.paused; S.lastTick = Date.now(); paint(); }

async function stop() {
  if (!confirm('Training beenden und speichern?')) return;
  S.recording = false;
  try { S.wakeLock && S.wakeLock.release(); } catch {}
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (!S.samples.length) { store.del(CUR); paint(); return; }
  const w = summarize(S.samples, S.startedAt, S.activeMs, S.distance);
  store.set(CUR, w);   // bleibt als Sicherung, bis Supabase bestätigt
  S.last = w; paint();
  await saveAndUpload(w);
}

async function saveAndUpload(w) {
  try {
    const saved = await db.saveRolle(w);
    store.del(CUR);
    S.last = saved; toast('Training gespeichert');
    await loadList(); paintSummary();
    await upload(saved, true);
    S.last = list.find(x => x.start === saved.start) || saved; paintSummary();
  } catch (e) {
    showError(`Speichern fehlgeschlagen (${e.message}). Das Training bleibt auf diesem Gerät, „Erneut speichern“ versucht es noch mal.`);
    paint();
  }
}

async function upload(w, auto = false) {
  try {
    const r = await db.uploadRolle(w);
    toast(r.status === 'hochgeladen' ? 'Zu Strava hochgeladen' : r.status === 'wird verarbeitet' ? 'Strava verarbeitet das Training noch' : `Strava: ${r.status}`);
    await loadList();
  } catch (e) {
    if (!auto) toast(e.message);
    else if (!/Demo|nicht verbunden/i.test(e.message)) showError(`Strava-Upload: ${e.message}`);
  }
}

function staleCheck(now) {
  if (now - S.lastPowerAt > 5000) { S.power = 0; S.powerBuf = []; }
  if (now - S.lastWheelAt > 4000) { S.speed = 0; S.revHist = []; }
  if (now - S.lastCrankAt > 3000) S.cadence = 0;
  if (now - S.lastHrAt > 5000) S.hr = 0;
}
// Vom Sekundentakt UND von jedem Messwert aufgerufen, falls Android den Takt im Hintergrund drosselt
function record(now) {
  if (!S.recording || S.paused || now - S.lastSampleAt < 1000) return;
  staleCheck(now);
  S.activeMs += now - S.lastTick;
  S.lastTick = now; S.lastSampleAt = now;
  S.samples.push([now, Math.round(S.power), +S.speed.toFixed(2), Math.round(S.cadence), Math.round(S.distance), S.hr]);
  if (S.samples.length % 30 === 0) store.set(CUR, summarize(S.samples, S.startedAt, S.activeMs, S.distance));
}
function tick() {
  const now = Date.now();
  staleCheck(now); record(now);
  if (!S.recording || S.paused) S.lastTick = now;
  S.spark.push(S.speed * 3.6); S.sparkHr.push(S.hr);
  if (S.spark.length > 120) S.spark.shift();
  if (S.sparkHr.length > 120) S.sparkHr.shift();
  if (el && document.body.contains(el) && document.visibilityState === 'visible') paintLive();
}

// ---------- Anzeige ----------
function sparkPath(vals, w, h, slots, color, fill, minMax = 200, lo, hi) {
  if (vals.length < 2) return '';
  const step = w / (slots - 1), off = slots - vals.length;
  if (lo !== undefined) {
    if (!vals.some(v => v > 0)) return '';
    const pts = vals.map((v, i) => v > 0 ? `${((i + off) * step).toFixed(1)},${(h - (Math.min(Math.max(v, lo), hi) - lo) / (hi - lo) * h).toFixed(1)}` : null).filter(Boolean);
    return `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="3.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`;
  }
  const max = Math.max(minMax, ...vals) * 1.1;
  const pts = vals.map((v, i) => `${((i + off) * step).toFixed(1)},${(h - v / max * h).toFixed(1)}`);
  return (fill ? `<path d="M${(off * step).toFixed(1)},${h} L${pts.join(' L')} L${w},${h} Z" fill="rgba(163,199,173,.14)"/>` : '') +
    `<polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
}

function paintStatus() {
  set('status', S.status);
  const dot = q('dot'); if (dot) dot.className = 'rdot ' + S.statusMode;
  const parts = [];
  if (S.connected && S.battery != null) parts.push(`Sensor-Batterie ${S.battery} %`);
  if (S.hrConnected) parts.push(`Puls: ${S.hrDevice?.name || 'verbunden'}`);
  set('sub', parts.join(', '));
  const err = q('err'); if (err) { err.textContent = S.error; err.hidden = !S.error; }
}

function paintLive() {
  const live = S.connected;
  set('hrbig', S.hr || '–');
  set('speed', live ? fmt(S.speed * 3.6, 1) : '–');
  set('cad', live ? Math.round(S.cadence) : '–');
  set('power', live ? Math.round(S.power) : '–');
  const hrs = S.samples.map(x => x[5]).filter(h => h > 0);
  set('avghr', hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : '–');
  set('dist', fmt(S.distance / 1000, 2));
  set('time', fmtTime(S.activeMs));
  set('lgs', live ? fmt(S.speed * 3.6, 1) : '–');
  set('lgh', S.hr || '–');
  const sp = q('spark');
  if (sp) sp.innerHTML = sparkPath(S.spark, 300, 80, 120, '#A3C7AD', true, 40) + sparkPath(S.sparkHr, 300, 80, 120, '#6A9A78', false, 0, 80, 190);
}

function paint() {
  if (!el || !document.body.contains(el)) return;
  const b = (id, show) => { const n = q(id); if (n) n.hidden = !show; };
  b('connect', !S.connected); b('hr', !S.hrConnected);
  b('start', S.connected && !S.recording); b('pause', S.recording); b('stop', S.recording);
  const p = q('pause'); if (p) { p.textContent = S.paused ? 'Weiter' : 'Pause'; p.classList.toggle('primary', S.paused); }
  set('hint', !S.connected ? 'Tritt kurz in die Pedale, damit der Sensor aufwacht, und tippe dann auf „Trainer verbinden“.'
    : S.recording ? (S.paused ? 'Pausiert. Zeit und Distanz laufen nicht weiter.' : 'Training läuft. Der Bildschirm bleibt an, du kannst auch den Tab wechseln.')
    : 'Verbunden. Starte das Training, sobald du loslegen willst.');
  paintStatus(); paintLive(); paintSummary(); paintList();
}

function paintSummary() {
  const box = q('summary'); if (!box) return;
  const w = S.last;
  box.hidden = !w;
  if (!w) return;
  const kmh = w.activeMs ? w.distance / (w.activeMs / 1000) * 3.6 : 0;
  const items = [[fmtTime(w.activeMs), 'Zeit'], [fmt(w.distance / 1000, 2), 'km'], [fmt(kmh, 1), 'km/h im Schnitt'],
    [Math.round(w.avgP), 'Watt im Schnitt'], [Math.round(w.maxP), 'Watt maximal'], [Math.round(w.avgC), 'U/min im Schnitt'],
    [w.avgHr ? Math.round(w.avgHr) : '–', 'Puls im Schnitt'], [w.maxHr || '–', 'Puls maximal']];
  $('.rsum', box).innerHTML = items.map(([v, l]) => `<div><div class="v">${v}</div><div class="l">${l}</div></div>`).join('');
  const pw = w.samples.map(s => s[1]), bucket = Math.max(1, Math.ceil(pw.length / 150)), smooth = [];
  for (let i = 0; i < pw.length; i += bucket) { const sl = pw.slice(i, i + bucket); smooth.push(sl.reduce((a, x) => a + x, 0) / sl.length); }
  $('svg', box).innerHTML = sparkPath(smooth, 300, 120, smooth.length, '#6A9A78', true);
  $('[data-r=retry]', box).hidden = !!w.dbId;
  $('[data-r=strava]', box).hidden = !w.dbId || !!w.stravaId;
  set('sumstate', w.stravaId ? 'Auf Strava ✓' : w.dbId ? 'In der App gespeichert' : 'Nur auf diesem Gerät gesichert');
}

function paintList() {
  const ul = q('list'); if (!ul) return;
  const old = store.get('rolle.history', []).filter(o => !list.some(w => w.start === o.start));
  const imp = q('import-old'); if (imp) { imp.hidden = !old.length; imp.textContent = `${old.length} Training${old.length === 1 ? '' : 's'} aus der alten Rolle-App übernehmen`; }
  ul.innerHTML = list.length ? list.map(w => {
    const d = new Date(w.start);
    return `<li><span class="main"><div class="t">${d.toLocaleDateString('de-DE')} um ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}${w.stravaId ? ' <span class="small" style="color:var(--accent-2)">Strava ✓</span>' : ''}</div>
      <div class="m">${fmtTime(w.activeMs)}, ${fmt(w.distance / 1000, 1)} km, ${Math.round(w.avgP)} W${w.avgHr ? ', ' + Math.round(w.avgHr) + ' bpm' : ''}</div></span>
      <span class="row" style="flex:none;gap:6px">${w.stravaId ? '' : `<button class="btn ghost rsm" data-up="${w.start}">Strava</button>`}<button class="btn ghost rsm" data-tcx="${w.start}">TCX</button><button class="btn ghost rsm" data-del="${w.start}" aria-label="Löschen">×</button></span></li>`;
  }).join('') : '<li class="muted small">Noch keine Rolle-Trainings gespeichert.</li>';
}

function downloadTCX(w) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buildTCX(w)], { type: 'application/vnd.garmin.tcx+xml' }));
  a.download = tcxName(w);
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function loadList() { try { list = await db.rolleList(); } catch (e) { console.warn(e); } paintList(); }

async function importOld() {
  const old = store.get('rolle.history', []).filter(o => !list.some(w => w.start === o.start));
  let n = 0;
  for (const w of old) { try { await db.saveRolle(w); n++; } catch (e) { toast(`Fehler: ${e.message}`); break; } }
  toast(`${n} Trainings übernommen`);
  await loadList();
}

export async function render(view) {
  el = view;
  // Absturz-Sicherung: unfertiges Training von früher übernehmen
  const unfinished = store.get(CUR, null);
  if (unfinished && !S.recording && !S.last) S.last = unfinished;

  el.innerHTML = `
    <section class="card">
      <div class="row" style="justify-content:space-between"><span class="muted small" id="r-sub"></span><span class="row small"><span id="r-status"></span><span class="rdot" id="r-dot"></span></span></div>
      <div class="rbig"><div class="v" id="r-hrbig">–</div><div class="muted small">Puls, bpm</div></div>
      <div class="rlegend"><span>km/h <b id="r-lgs" style="color:var(--accent-2)">–</b></span><span class="muted">letzte 2 Minuten</span><span>Puls <b id="r-lgh" style="color:var(--accent)">–</b></span></div>
      <svg class="rspark" id="r-spark" viewBox="0 0 300 80" preserveAspectRatio="none" aria-label="Geschwindigkeit und Puls der letzten zwei Minuten"></svg>
      <div class="rgrid">
        <div><div class="v" id="r-speed">–</div><div class="l">km/h</div></div>
        <div><div class="v" id="r-cad">–</div><div class="l">Trittfrequenz, U/min</div></div>
        <div><div class="v" id="r-dist">0,00</div><div class="l">km</div></div>
        <div><div class="v" id="r-time">0:00:00</div><div class="l">Trainingszeit</div></div>
        <div><div class="v" id="r-avghr">–</div><div class="l">Puls im Schnitt</div></div>
        <div><div class="v muted" id="r-power">–</div><div class="l">Watt, geschätzt</div></div>
      </div>
      <div class="rctl">
        <button class="btn primary full" id="r-connect">Trainer verbinden</button>
        <button class="btn primary full" id="r-start" hidden>Training starten</button>
        <button class="btn" id="r-pause" hidden>Pause</button>
        <button class="btn danger" id="r-stop" hidden>Beenden</button>
        <button class="btn full" id="r-hr">Herzfrequenz verbinden</button>
      </div>
      <p class="muted small" id="r-hint"></p>
      <p class="error small" id="r-err" hidden></p>
    </section>

    <section class="card" id="r-summary" hidden>
      <h2>Training beendet</h2>
      <p class="muted small" id="r-sumstate" style="margin-top:-6px"></p>
      <div class="rsum"></div>
      <svg class="rchart" viewBox="0 0 300 120" preserveAspectRatio="none" aria-label="Leistungsverlauf"></svg>
      <div class="row">
        <button class="btn primary" data-r="retry" style="flex:1">Erneut speichern</button>
        <button class="btn primary" data-r="strava" style="flex:1">Zu Strava hochladen</button>
        <button class="btn ghost" data-r="tcx" style="flex:1">Als TCX speichern</button>
        <button class="btn ghost" data-r="close" style="flex:1">Schließen</button>
      </div>
    </section>

    <section class="card">
      <h2>Verlauf</h2>
      <ul class="list" id="r-list"></ul>
      <button class="btn ghost block" id="r-import-old" hidden style="margin-top:10px"></button>
      <button class="btn ghost block" id="r-import" style="margin-top:8px">TCX-Datei importieren</button>
      <input type="file" id="r-file" accept=".tcx,application/xml,text/xml" hidden>
    </section>

    <section class="card">
      <details><summary><b>Einstellungen</b></summary>
        <label class="field" style="margin-top:12px"><span>Radumfang in mm (für Geschwindigkeit und Distanz)</span><input type="number" id="r-circ" min="100" max="4000" step="1" value="${settings.circ}"></label>
        <label class="field"><span>Watt-Korrekturfaktor in % (100 = Werte vom Sensor unverändert)</span><input type="number" id="r-pf" min="30" max="200" step="1" value="${settings.pf}"></label>
        <p class="muted small">Beim Turbo Muin: Radumfang geteilt durch 13,2 eintragen, z. B. 2170 ÷ 13,2 = 164. Stimmen die km/h nicht, ist dieser Wert die Stellschraube. Sind die Watt unplausibel, ist am Misuro B+ vermutlich das falsche Rollenmodell eingestellt.</p>
        <button class="btn ghost block" id="r-demo">Demo ohne Trainer starten</button>
      </details>
    </section>`;

  q('connect').onclick = connect;
  q('hr').onclick = connectHr;
  q('start').onclick = start;
  q('pause').onclick = togglePause;
  q('stop').onclick = stop;
  q('demo').onclick = startDemo;
  q('import').onclick = () => q('file').click();
  q('import-old').onclick = importOld;
  q('file').onchange = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const w = parseTCX(await file.text());
      if (list.some(x => x.start === w.start)) return toast('Dieses Training ist schon gespeichert.');
      await db.saveRolle(w); await loadList();
      toast(`Importiert: ${fmt(w.distance / 1000, 2)} km, ${fmtTime(w.activeMs)}`);
    } catch (err) { toast('Import fehlgeschlagen: ' + err.message); }
  };
  const num = (id, key, lo, hi) => q(id).onchange = e => {
    const v = parseInt(e.target.value, 10);
    if (v >= lo && v <= hi) { settings[key] = v; store.set('rolle.settings', settings); } else e.target.value = settings[key];
  };
  num('circ', 'circ', 100, 4000); num('pf', 'pf', 30, 200);
  $$('[data-r]', el).forEach(btn => btn.onclick = () => ({
    retry: () => saveAndUpload(S.last),
    strava: () => upload(S.last).then(() => { S.last = list.find(w => w.start === S.last.start) || S.last; paintSummary(); }),
    tcx: () => downloadTCX(S.last),
    close: () => { if (!S.last.dbId && !confirm('Das Training ist noch nicht gespeichert. Trotzdem verwerfen?')) return; if (!S.last.dbId) store.del(CUR); S.last = null; paintSummary(); }
  })[btn.dataset.r]());
  q('list').onclick = async e => {
    const t = e.target.closest('[data-up],[data-tcx],[data-del]'); if (!t) return;
    const w = list.find(x => String(x.start) === (t.dataset.up || t.dataset.tcx || t.dataset.del));
    if (!w) return;
    if (t.dataset.tcx) downloadTCX(w);
    if (t.dataset.up) { t.disabled = true; await upload(w); }
    if (t.dataset.del && confirm('Dieses Training löschen? Auf Strava bleibt es erhalten.')) { await db.deleteRolle(w); toast('Gelöscht'); await loadList(); }
  };

  if (!S.ticker) S.ticker = setInterval(tick, 1000);
  paint();
  await loadList();
}
