// Datenzugriff. Zwei Modi:
//  - live: Supabase (Login nötig, RLS schützt alles)
//  - demo: synthetische Daten im Speicher, wenn noch kein Supabase eingerichtet ist
import { config } from './config.js';
import { demoData } from './demo.js';
import { localDay } from './lib/dates.js';
import { splitActivity, mergeSessions } from './lib/manual.js';
import { buildSessions } from './lib/merge.js';
import { DEFAULT_EXERCISES } from './lib/strength.js';
import { addDays } from './lib/dates.js';
import { sheetToRows } from './lib/sheet.js';
import { toRow, fromRow, toActivity } from './lib/rolle.js';
import { sseEvents } from './lib/sse.js';

const SUPABASE_JS = 'https://esm.sh/@supabase/supabase-js@2.120.0';

let sb = null;
let demo = null;
export const state = { mode: null, user: null };

export const isConfigured = () => !!(config.supabaseUrl && config.supabaseKey);

export async function init() {
  if (!isConfigured() || localStorage.getItem('fitness.demo') === '1') return startDemo();
  const { createClient } = await import(SUPABASE_JS);
  sb = createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true }, global: { fetch: cachedFetch } });
  const { data } = await sb.auth.getSession();
  state.mode = 'live';
  state.user = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, session) => { state.user = session?.user || null; cache.clear(); });
  return state;
}

// Kurzer Lese-Cache: Tab-Wechsel zeigen sofort die letzten Daten, statt jedes Mal
// alles neu zu laden. Jedes Schreiben auf eine Tabelle verwirft deren Einträge;
// RPC-/Function-Aufrufe (Sync, Import) verwerfen alles.
const CACHE_MS = 60_000;
const cache = new Map();
export function clearCache() { cache.clear(); }
async function cachedFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  const method = (init.method || (typeof input === 'string' ? 'GET' : input.method) || 'GET').toUpperCase();
  const path = new URL(url).pathname;
  const rest = path.match(/\/rest\/v1\/([^/?]+)/);
  if (method !== 'GET' && method !== 'HEAD') {
    if (rest && rest[1] !== 'rpc') { for (const k of cache.keys()) if (k.includes(rest[1])) cache.delete(k); }
    else if (!path.includes('/auth/')) cache.clear();
    return fetch(input, init);
  }
  if (!rest || rest[1] === 'rpc') return fetch(input, init);
  const h = new Headers(init.headers || {});
  const key = `${url}|${h.get('Authorization') || ''}|${h.get('Accept') || ''}|${h.get('Prefer') || ''}|${h.get('Range') || ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return new Response(hit.body, { status: hit.status, headers: hit.headers });
  const res = await fetch(input, init);
  if (res.ok) {
    const body = await res.clone().text();
    cache.set(key, { at: Date.now(), body, status: res.status, headers: [...res.headers] });
  }
  return res;
}

function startDemo() {
  state.mode = 'demo';
  state.user = { email: 'demo' };
  demo = demoData(config.year, localDay(new Date()));
  return state;
}

export function enterDemo() { localStorage.setItem('fitness.demo', '1'); location.reload(); }
export function leaveDemo() { localStorage.removeItem('fitness.demo'); location.reload(); }

export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message === 'Invalid login credentials' ? 'E-Mail oder Passwort falsch.' : error.message);
}
export async function signOut() {
  if (state.mode === 'demo') return leaveDemo();
  await sb.auth.signOut();
  location.reload();
}

const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

// ---------- Sessions ----------
export async function sessions(from, to) {
  if (state.mode === 'demo') return demo.sessions.filter(s => s.day >= from && s.day <= to).sort((a, b) => b.start_at.localeCompare(a.start_at));
  const rows = must(await sb.from('sessions')
    .select('*, activities(id, source, category, subtype, name, sport_type, distance_m, moving_s, duration_s, hr_avg, hr_max, strain, calories, start_at, end_at, deleted_at)')
    .gte('day', from).lte('day', to).order('start_at', { ascending: false }).range(0, 4999));
  return rows.map(s => {
    const activities = (s.activities || []).filter(a => !a.deleted_at);
    return { ...s, activities, sources: [...new Set(activities.map(a => a.source))] };
  });
}

// ---------- Manuell trennen / zusammenführen ----------
const noDemo = () => { if (state.mode === 'demo') throw new Error('Im Demo-Modus nicht verfügbar.'); };

/** Eine Quelle aus einer Session lösen → eigene Session. Beide bleiben danach gesperrt. */
export async function splitSession(session, activityId) {
  noDemo();
  const { rest, split } = splitActivity(session, activityId);
  must(await sb.from('sessions').update(rest).eq('id', session.id));
  const ins = must(await sb.from('sessions').insert(split).select('id').single());
  must(await sb.from('activities').update({ session_id: ins.id }).eq('id', activityId));
}

/** Weitere Sessions in `main` aufgehen lassen. */
export async function joinSessions(main, others) {
  noDemo();
  const { keep, drop } = mergeSessions(main, others);
  must(await sb.from('activities').update({ session_id: main.id }).in('session_id', drop));
  must(await sb.from('sessions').update(keep).eq('id', main.id));
  must(await sb.from('sessions').delete().in('id', drop));
}

/** Sperre aufheben: beim nächsten Abgleich wird die Session wieder automatisch zusammengeführt. */
export async function unlockSession(id) {
  noDemo();
  must(await sb.from('sessions').update({ merge_locked: false }).eq('id', id));
}

export async function statuses(from, to) {
  if (state.mode === 'demo') return demo.statuses.filter(s => s.day >= from && s.day <= to);
  return must(await sb.from('day_status').select('day, status, note').gte('day', from).lte('day', to));
}

export async function deleteSession(id) {
  if (state.mode === 'demo') { demo.sessions = demo.sessions.filter(s => s.id !== id); return; }
  // Nur manuelle Einträge löschen; Strava/WHOOP-Einheiten kommen sonst beim nächsten Sync wieder.
  must(await sb.from('activities').delete().eq('session_id', id).eq('source', 'manual'));
  must(await sb.from('sessions').delete().eq('id', id));
}

/** Tageseintrag: Status (optional) + Notiz. Beides leer → Eintrag löschen. */
export async function setDay(day, status, note) {
  note = note?.trim() || null;
  if (state.mode === 'demo') {
    demo.statuses = demo.statuses.filter(s => s.day !== day);
    if (status || note) demo.statuses.push({ day, status, note });
    return;
  }
  if (!status && !note) return must(await sb.from('day_status').delete().eq('day', day));
  must(await sb.from('day_status').upsert({ day, status: status || null, note }, { onConflict: 'user_id,day' }));
}

// ---------- Verletzungen ----------
export async function injuries() {
  if (state.mode === 'demo') return demo.injuries.slice().sort((a, b) => b.start_day.localeCompare(a.start_day));
  const q = cols => sb.from('injuries').select(`*, injury_updates(${cols})`).order('start_day', { ascending: false }).limit(100);
  const r = await q('day, trend, severity, note, exercises');
  return r.error ? must(await q('day, trend, severity, note')) : r.data;   // Spalte exercises gibt es erst nach der Migration
}
export async function addInjury(inj) {
  if (state.mode === 'demo') { demo.injuries.push({ end_day: null, ...inj, id: `demo-i${Date.now()}`, injury_updates: [] }); return; }
  must(await sb.from('injuries').insert(inj));
}
export async function updateInjury(id, fields) {
  if (state.mode === 'demo') { Object.assign(demo.injuries.find(i => i.id === id), fields); return; }
  must(await sb.from('injuries').update(fields).eq('id', id));
}
export async function deleteInjury(id) {
  if (state.mode === 'demo') { demo.injuries = demo.injuries.filter(i => i.id !== id); return; }
  must(await sb.from('injuries').delete().eq('id', id));
}
/** Übungen dagegen an einem Tag gemacht (true) oder nicht (false). Ein Check-in desselben Tages bleibt erhalten. */
export async function injuryExercises(injury, day, exercises) {
  if (state.mode !== 'demo') must(await sb.from('injury_updates').upsert({ injury_id: injury.id, day, exercises }, { onConflict: 'injury_id,day' }));
  const old = (injury.injury_updates || []).find(u => u.day === day);
  injury.injury_updates = (injury.injury_updates || []).filter(u => u.day !== day).concat({ trend: null, severity: null, note: null, ...old, day, exercises });
}
/** Check-in: besser / gleich / schlechter / abgeheilt */
export async function injuryCheckin(injury, day, trend, severity, note = null) {
  const upd = { injury_id: injury.id, day, trend, severity: severity ?? null, note };
  if (state.mode === 'demo') {
    const old = (injury.injury_updates || []).find(u => u.day === day);
    injury.injury_updates = (injury.injury_updates || []).filter(u => u.day !== day).concat({ ...old, ...upd });
    if (severity) injury.severity = severity;
    if (trend === 'abgeheilt') injury.end_day = day;
    return;
  }
  must(await sb.from('injury_updates').upsert(upd, { onConflict: 'injury_id,day' }));
  const fields = {};
  if (severity) fields.severity = severity;
  if (trend === 'abgeheilt') fields.end_day = day;
  if (Object.keys(fields).length) await updateInjury(injury.id, fields);
}

// ---------- Notizen (Tageseinträge mit Text) ----------
export async function notes(limit = 30) {
  if (state.mode === 'demo') return demo.statuses.filter(s => s.note).sort((a, b) => b.day.localeCompare(a.day)).slice(0, limit);
  return must(await sb.from('day_status').select('day, status, note').not('note', 'is', null).order('day', { ascending: false }).limit(limit));
}

// ---------- Recovery & Verbindungen ----------
export async function latestRecovery() {
  if (state.mode === 'demo') return demo.recovery;
  return must(await sb.from('recovery_daily').select('*').order('day', { ascending: false }).limit(1))[0] || null;
}
const REC_COLS = 'day, recovery_score, hrv_ms, rhr, sleep_hours, sleep_performance, day_strain';
let hasRhrSleep = true;   // Spalte rhr_sleep (eigener Ruhepuls) gibt es erst nach der Migration
export async function recovery(from, to) {
  if (state.mode === 'demo') return demo.recoveryRows.filter(r => r.day >= from && r.day <= to);
  const q = cols => sb.from('recovery_daily').select(cols).gte('day', from).lte('day', to).order('day').range(0, 999);
  if (hasRhrSleep) {
    const r = await q(`${REC_COLS}, rhr_sleep`);
    if (!r.error) return r.data;
    hasRhrSleep = false;
  }
  return must(await q(REC_COLS));
}
/** Verlauf für Ruhepuls/HRV-Blatt */
export const recoveryHistory = (from, to) => recovery(from, to);
export async function connections() {
  if (state.mode === 'demo') return [];
  return must(await sb.rpc('connection_status'));
}

// ---------- Verbindungen (Edge Functions) ----------
async function invoke(name, body) {
  if (state.mode === 'demo') throw new Error('Im Demo-Modus nicht verfügbar.');
  const { data, error } = await sb.functions.invoke(name, { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return data;
}
export async function connect(provider) {
  const { url } = await invoke(`${provider}-auth`, { return_to: location.href.split('#')[0] });
  location.href = url;
}
export const disconnect = provider => invoke(`${provider}-auth`, { action: 'disconnect' });
export const syncNow = (opts = {}) => invoke('sync', opts);
export const PROVIDER = { strava: 'Strava', whoop: 'WHOOP', garmin: 'Garmin', bestzeiten: 'Bestzeiten' };

// ---------- Garmin & Workouts auf die Uhr (über Intervals.icu) ----------
export const garminStatus = () => state.mode === 'demo'
  ? Promise.resolve({ garmin: { eingerichtet: false, gueltig_bis: null }, intervals: { eingerichtet: false } })
  : invoke('garmin', { action: 'status' });
export const setGarminExpiry = date => invoke('garmin', { action: 'expiry', date });
export const garminRelayKey = () => invoke('garmin', { action: 'relay_key' });
export const watchWorkouts = (from, to) => invoke('garmin', { action: 'workouts', from, to }).then(r => r.workouts);
export const createWatchWorkout = w => invoke('garmin', { action: 'create', ...w }).then(r => r.workout);
export const deleteWatchWorkout = id => invoke('garmin', { action: 'delete', id });
/** Garmin-Tageswerte (VO2max, Wettkampfprognose) der letzten `days` Tage */
export async function garminDaily(days = 400) {
  if (state.mode === 'demo') return demo.garminRows || [];
  return must(await sb.from('garmin_daily').select('*').gte('day', localDay(new Date(Date.now() - days * 86400000))).order('day').range(0, 999));
}
/** Google-Sheet-Backup „Sport <Jahr>" jetzt schreiben (legt den Tab beim ersten Mal an). */
export const sheetBackup = year => invoke('sheet-backup', { year });

/**
 * Historien-Import monatsweise ab 1.1. des Vorjahres (kurze Aufrufe statt eines langen Jobs).
 * `onStep(done, total, label)` meldet den Fortschritt. Bricht beim ersten Fehler ab.
 */
export async function importHistory(onStep, fromDay = `${new Date().getFullYear() - 1}-01-01`) {
  const today = localDay(new Date());
  const months = [];
  for (let d = fromDay; d <= today; ) {
    const [y, m] = d.split('-').map(Number);
    const n = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    months.push([d, n]);
    d = n;
  }
  const total = { strava: 0, whoop: 0, garmin: 0 };
  for (let i = 0; i < months.length; i++) {
    const [since, until] = months[i];
    onStep?.(i, months.length, since.slice(0, 7));
    const r = await syncNow({ since, until });
    for (const [k, v] of Object.entries(r.result || {})) {
      if (typeof v !== 'number') {
        if (k === 'garmin') { total.garminFehler = `${since.slice(0, 7)}: ${v}`; continue; }   // Garmin reicht evtl. nicht so weit zurück
        throw new Error(`${PROVIDER[k] || k} ${since.slice(0, 7)}: ${v}`);
      }
      if (k in total) total[k] += v;
    }
  }
  onStep?.(months.length, months.length, '');
  return total;
}
// ---------- Push-Benachrichtigungen ----------
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
/** 'unsupported' | 'install' (iPhone: erst zum Home-Bildschirm) | 'denied' | 'on' | 'off' */
export async function pushState() {
  if (state.mode === 'demo') return 'unsupported';
  if (!pushSupported()) return isIOS() && !standalone() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ? 'on' : 'off';
}
export async function pushEnable() {
  if (await Notification.requestPermission() !== 'granted') throw new Error('Benachrichtigungen nicht erlaubt');
  const reg = await navigator.serviceWorker.ready;
  const { publicKey } = await invoke('push', { action: 'key' });
  const raw = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((publicKey.length + 3) % 4)), c => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
  const device = isIOS() ? 'iPhone' : /Android/.test(navigator.userAgent) ? 'Android' : 'Browser';
  await invoke('push', { action: 'subscribe', subscription: sub.toJSON(), device });
}
export async function pushDisable() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub) return;
  await invoke('push', { action: 'unsubscribe', endpoint: sub.endpoint }).catch(() => {});
  await sub.unsubscribe();
}
export const pushTest = () => invoke('push', { action: 'test' });

export async function lastBackup() {
  if (state.mode === 'demo') return null;
  return must(await sb.from('sync_log').select('status, detail, created_at').eq('kind', 'sheet-backup').order('created_at', { ascending: false }).limit(1))[0] || null;
}
export async function syncLog(limit = 8) {
  if (state.mode === 'demo') return [];
  return must(await sb.from('sync_log').select('kind, status, detail, created_at').order('created_at', { ascending: false }).limit(limit));
}

// ---------- Kraft ----------
// Sätze hängen an einer manuellen Rohaktivität (subtype 'logger'). Die Session entsteht beim
// Zusammenführen und verbindet sich über die Zeit automatisch mit dem WHOOP-Workout.

export async function exercises() {
  if (state.mode === 'demo') return demo.strength.exercises;
  let rows = must(await sb.from('exercises').select('*').eq('archived', false).order('name'));
  if (!rows.length) {
    must(await sb.from('exercises').insert(DEFAULT_EXERCISES));
    rows = must(await sb.from('exercises').select('*').eq('archived', false).order('name'));
  }
  return rows;
}
export async function addExercise(ex) {
  if (state.mode === 'demo') { const e = { ...ex, id: `demo-e${Date.now()}` }; demo.strength.exercises.push(e); return e; }
  return must(await sb.from('exercises').insert(ex).select('*').single());
}

export async function templates() {
  if (state.mode === 'demo') return demo.strength.templates;
  return must(await sb.from('templates').select('id, name, sort, template_exercises(exercise_id, position, target_sets, target_reps)').order('sort'));
}
export async function saveTemplate(name, exerciseIds) {
  const items = exerciseIds.map((exercise_id, position) => ({ exercise_id, position, target_sets: 3 }));
  if (state.mode === 'demo') { demo.strength.templates.push({ id: `demo-t${Date.now()}`, name, template_exercises: items }); return; }
  const t = must(await sb.from('templates').insert({ name }).select('id').single());
  must(await sb.from('template_exercises').insert(items.map(i => ({ ...i, template_id: t.id }))));
}
export async function deleteTemplate(id) {
  if (state.mode === 'demo') { demo.strength.templates = demo.strength.templates.filter(t => t.id !== id); return; }
  must(await sb.from('templates').delete().eq('id', id));
}

/** Alle Kraftsätze seit `sinceDay` (für Vorwerte und Fortschritt). */
export async function strengthSets(sinceDay = addDays(localDay(new Date()), -400)) {
  if (state.mode === 'demo') return demo.strength.sets.filter(s => s.done_at >= sinceDay);
  return must(await sb.from('strength_sets').select('id, activity_id, exercise_id, set_no, reps, weight_kg, is_warmup, done_at')
    .gte('done_at', sinceDay).order('done_at').range(0, 19999));
}

/** Laufbestzeiten (Strava best_efforts), schnellste je Distanz zuerst. Vor der Migration leer statt Fehler. */
export async function bestEfforts() {
  if (state.mode === 'demo') {
    const d = (n, days) => new Date(Date.now() - days * 86400000).toISOString();
    return [
      { name: '1k', elapsed_s: 212, start_at: d(1, 6), activity_external_id: 'demo1' },
      { name: '5k', elapsed_s: 1145, start_at: d(1, 6), activity_external_id: 'demo1' },
      { name: '5k', elapsed_s: 1201, start_at: d(1, 40), activity_external_id: 'demo2' },
      { name: '10k', elapsed_s: 2480, start_at: d(1, 40), activity_external_id: 'demo2' },
      ...[[1290, 420], [1262, 360], [1275, 300], [1238, 240], [1250, 180], [1219, 120], [1230, 80]].map(([s, days], i) =>
        ({ name: '5k', elapsed_s: s, start_at: d(1, days), activity_external_id: `demo5k${i}` }))
    ];
  }
  const { data, error } = await sb.from('best_efforts').select('name, elapsed_s, start_at, activity_external_id').order('elapsed_s').range(0, 4999);
  return error ? [] : data;
}

export async function setsForSession(session) {
  const ids = (session.activities || []).map(a => a.id);
  if (state.mode === 'demo') return demo.strength.sets.filter(s => s.activity_id === session.id);
  if (!ids.length) return [];
  return must(await sb.from('strength_sets').select('*').in('activity_id', ids).order('done_at'));
}

/** Sessions eines Tages im Browser neu zusammenführen (wie merge-db.ts in der Edge Function). */
async function remergeDay(day) {
  const from = addDays(day, -1), to = addDays(day, 1);
  const locked = must(await sb.from('sessions').select('id').eq('merge_locked', true).gte('day', from).lte('day', to)).map(s => s.id);
  const acts = must(await sb.from('activities')
    .select('id, source, category, subtype, name, start_at, end_at, duration_s, moving_s, distance_m, hr_avg, hr_max, strain, calories, session_id, deleted_at')
    .gte('start_at', `${from}T00:00:00+01:00`).lt('start_at', `${addDays(to, 1)}T00:00:00+01:00`));
  const free = acts.filter(a => !a.deleted_at && (!a.session_id || !locked.includes(a.session_id)));
  must(await sb.from('sessions').delete().eq('merge_locked', false).gte('day', from).lte('day', to));
  for (const s of buildSessions(free)) {
    const { activities, sources: _s, ...row } = s;
    const ins = must(await sb.from('sessions').insert(row).select('id').single());
    must(await sb.from('activities').update({ session_id: ins.id }).in('id', activities.map(a => a.id)));
  }
}

/**
 * Training speichern. workout = { name, started_at, items: [{ exercise_id, sets: [{ weight_kg, reps, done_at, is_warmup }] }] }
 * Nur erledigte Sätze (done_at) werden gespeichert.
 */
export async function saveWorkout(w) {
  const sets = w.items.flatMap(it => it.sets.filter(s => s.done_at && s.reps).map((s, i) => ({
    exercise_id: it.exercise_id, set_no: i + 1, reps: Number(s.reps), weight_kg: s.weight_kg === '' || s.weight_kg == null ? null : Number(s.weight_kg),
    is_warmup: !!s.is_warmup, done_at: s.done_at
  })));
  if (!sets.length) throw new Error('Noch kein Satz abgehakt.');
  const start = w.started_at, end = new Date(Math.max(Date.now() - 1000, Date.parse(sets.at(-1).done_at))).toISOString();
  const act = {
    source: 'manual', category: 'kraft', subtype: 'logger', sport_type: 'Kraft-Logger', name: w.name || 'Krafttraining',
    start_at: start, end_at: end, duration_s: Math.round((Date.parse(end) - Date.parse(start)) / 1000)
  };
  if (state.mode === 'demo') {
    const id = `demo-${Date.now()}`;
    demo.sessions.push({ ...act, id, day: localDay(start), sources: ['manual'], activities: [] });
    demo.strength.sets.push(...sets.map(s => ({ ...s, activity_id: id })));
    return id;
  }
  const a = must(await sb.from('activities').insert(act).select('id').single());
  must(await sb.from('strength_sets').insert(sets.map(s => ({ ...s, activity_id: a.id }))));
  await remergeDay(localDay(start));
  return a.id;
}

/** Krafttraining (Logger-Aktivität samt Sätzen) löschen. */
export async function deleteWorkout(activityId, day) {
  if (state.mode === 'demo') {
    demo.sessions = demo.sessions.filter(s => s.id !== activityId);
    demo.strength.sets = demo.strength.sets.filter(s => s.activity_id !== activityId);
    return;
  }
  must(await sb.from('activities').delete().eq('id', activityId));
  await remergeDay(day);
}

// ---------- Sheet-Historie ----------
/**
 * Einmaliger Import aus dem Google Sheet. Vorhandene Tagesstatus aus der App werden nicht überschrieben.
 * Danach werden die betroffenen Monate serverseitig neu zusammengeführt.
 */
export async function importSheet(days, logs, onStep) {
  noDemo();
  const { activities, statuses } = sheetToRows(days, logs);
  for (let i = 0; i < activities.length; i += 200) {
    must(await sb.from('activities').upsert(activities.slice(i, i + 200), { onConflict: 'user_id,source,external_id' }));
  }
  const allDays = [...activities.map(a => localDay(a.start_at)), ...statuses.map(s => s.day)].sort();
  if (!allDays.length) return { activities: 0, statuses: 0 };
  const have = new Set(must(await sb.from('day_status').select('day').gte('day', allDays[0]).lte('day', allDays.at(-1))).map(r => r.day));
  const newStatuses = statuses.filter(s => !have.has(s.day));
  if (newStatuses.length) must(await sb.from('day_status').insert(newStatuses));
  const months = [...new Set(allDays.map(d => d.slice(0, 7)))];
  for (let i = 0; i < months.length; i++) {
    onStep?.(i, months.length, months[i]);
    const [y, m] = months[i].split('-').map(Number);
    const until = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    await invoke('sync', { since: `${months[i]}-01`, until, remerge_only: true });
  }
  return { activities: activities.length, statuses: newStatuses.length };
}

// ---------- Coach ----------
export async function coachHistory(conversation_id) {
  if (state.mode === 'demo') return { conversation_id: 'demo', messages: demo.coach || [] };
  return invoke('coach', { action: 'history', conversation_id });
}
export async function coachNew() {
  if (state.mode === 'demo') { demo.coach = []; return { conversation_id: 'demo', messages: [] }; }
  return invoke('coach', { action: 'new' });
}
/** Gespräche, neuestes zuerst: { conversation_id, title, last_at, count } */
export async function coachList() {
  if (state.mode === 'demo') return demo.coach?.length ? [{ conversation_id: 'demo', title: demo.coach[0].content.text, last_at: demo.coach.at(-1).created_at, count: demo.coach.length / 2 }] : [];
  return (await invoke('coach', { action: 'list' })).conversations;
}
/**
 * Nachricht an den Coach, Antwort kommt laufend über onEvent ({type:'start'|'text'|'tool'}).
 * Fehler mit final=true kommen vom Server; sonst ist nur die Verbindung weg (started = Antwort lief schon).
 */
export async function coachStream(message, conversation_id, cid, onEvent) {
  if (state.mode === 'demo') return demoCoach(message, cid, onEvent);
  const { data, error } = await sb.functions.invoke('coach', { body: { message, conversation_id, cid, stream: true } });
  if (error) {
    const server = error.name === 'FunctionsHttpError';
    let msg = server ? error.message : 'Keine Verbindung zum Coach.';
    if (server) try { msg = (await error.context.json()).error || msg; } catch {}
    throw Object.assign(new Error(msg), { final: server });
  }
  if (!(data instanceof Response)) return data; // ältere Server-Version ohne Streaming
  try {
    for await (const ev of sseEvents(data.body)) {
      if (ev.type === 'done') return ev;
      if (ev.type === 'error') throw Object.assign(new Error(ev.error), { final: true });
      onEvent(ev);
    }
  } catch (e) { throw Object.assign(e, { started: true }); }
  throw Object.assign(new Error('Verbindung unterbrochen'), { started: true });
}
async function demoCoach(message, cid, onEvent) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const reply = 'Im **Demo-Modus** antworte ich nicht wirklich, so sähe eine Antwort aus:\n\n- Dienstag locker, 45 min Zone 2\n- Donnerstag Fußballtraining\n- Samstag 5 × 1000 m\n\nMit Supabase und API-Key schaue ich mir deine echten Daten an.';
  await wait(400); onEvent({ type: 'tool', name: 'tage_abfragen' }); await wait(700);
  for (const w of reply.match(/\S+\s*/g)) { onEvent({ type: 'text', text: w }); await wait(25); }
  const created_at = new Date().toISOString();
  demo.coach = [...(demo.coach || []), { role: 'user', content: { text: message, cid }, created_at }, { role: 'assistant', content: { text: reply }, created_at }];
  return { reply, conversation_id: 'demo' };
}
export async function coachSpend() {
  if (state.mode === 'demo') return { month_usd: 0.42, limit: 100, warn: false };
  return invoke('coach', { action: 'spend' });
}

// ---------- Plan ----------
// Feste Fußballtermine: recurring_events (wöchentlich) oder planned_sessions kind 'fixed' (einmalig).
// Eine planned_sessions-Zeile mit recurring_event_id überschreibt das Vorkommen an diesem Tag (abgesagt/verschoben).
function demoPlan() {
  if (!demo.recurring) {
    demo.recurring = [
      { id: 'demo-r1', category: 'fussball', kind: 'training', weekday: 2, start_time: '19:00', duration_min: 90, valid_from: `${config.year}-01-01` },
      { id: 'demo-r2', category: 'fussball', kind: 'training', weekday: 4, start_time: '19:00', duration_min: 90, valid_from: `${config.year}-01-01` },
      { id: 'demo-r3', category: 'fussball', kind: 'spiel', weekday: 5, start_time: '19:30', duration_min: 120, valid_from: `${config.year}-01-01` }
    ];
    demo.planned = [];
  }
  return demo;
}
let demoId = 0;

export async function planData(from, to) {
  if (state.mode === 'demo') {
    const d = demoPlan();
    return { recurring: d.recurring.filter(r => !r.valid_to || r.valid_to >= from), planned: d.planned.filter(p => p.day >= from && p.day <= to) };
  }
  const [recurring, planned] = await Promise.all([
    sb.from('recurring_events').select('*').or(`valid_to.is.null,valid_to.gte.${from}`).lte('valid_from', to),
    sb.from('planned_sessions').select('*').gte('day', from).lte('day', to).order('sort')
  ]);
  return { recurring: must(recurring), planned: must(planned) };
}

export async function addRecurring(row) {
  if (state.mode === 'demo') { demoPlan().recurring.push({ id: `demo-r${++demoId + 10}`, ...row }); return; }
  must(await sb.from('recurring_events').insert(row));
}
/** Serie ab einem Tag beenden (Vorkommen davor bleiben) */
export async function endRecurring(id, lastDay) {
  if (state.mode === 'demo') { const r = demoPlan().recurring.find(x => x.id === id); if (r) r.valid_to = lastDay; return; }
  must(await sb.from('recurring_events').update({ valid_to: lastDay }).eq('id', id));
}
export async function addPlanned(rows) {
  const list = (Array.isArray(rows) ? rows : [rows]).map(r => ({ kind: 'flexible', status: 'geplant', ...r }));
  if (state.mode === 'demo') { demoPlan().planned.push(...list.map(r => ({ id: `demo-p${++demoId}`, ...r }))); return; }
  must(await sb.from('planned_sessions').insert(list));
}
export async function updatePlanned(id, patch) {
  if (state.mode === 'demo') { Object.assign(demoPlan().planned.find(p => p.id === id) || {}, patch); return; }
  must(await sb.from('planned_sessions').update(patch).eq('id', id));
}
export async function deletePlanned(id) {
  if (state.mode === 'demo') { demoPlan().planned = demo.planned.filter(p => p.id !== id); return; }
  must(await sb.from('planned_sessions').delete().eq('id', id));
}
/** Claude schlägt flexible Einheiten für die Woche vor (nichts wird gespeichert) */
export async function proposeWeek(week_start, wishes) {
  if (state.mode === 'demo') {
    return {
      begruendung: 'Demo: Zwei lockere Läufe, ein Intervall-Tag mit Abstand zum Spiel und Oberkörper-Kraft.',
      einheiten: [
        { tag: week_start, sportart: 'kraft', titel: 'Kraft Oberkörper', intensitaet: 'mittel', details: '45 min' },
        { tag: addDays(week_start, 2), sportart: 'laufen', titel: 'Intervalle 5×1000 m', intensitaet: 'hart', details: 'Ein- und Auslaufen je 10 min' },
        { tag: addDays(week_start, 5), sportart: 'laufen', titel: 'Lauf - Zone 2', intensitaet: 'locker', details: '50 min' },
        { tag: addDays(week_start, 6), sportart: 'rad', titel: 'Rolle locker', intensitaet: 'locker', details: '60 min' }
      ]
    };
  }
  return invoke('coach', { action: 'plan', week_start, wishes });
}

// ---------- Rolle ----------
/** Rolle-Trainings, neueste zuerst */
export async function rolleList() {
  if (state.mode === 'demo') return (demo.rolle ||= []).slice().sort((a, b) => b.start - a.start);
  return must(await sb.from('rolle_workouts').select('*').order('start_at', { ascending: false }).limit(200)).map(fromRow);
}
/** Training speichern (Rohdaten + Aktivität, Tag neu zusammenführen). Gibt die gespeicherte Version zurück. */
export async function saveRolle(w) {
  if (state.mode === 'demo') {
    (demo.rolle ||= []).push({ ...w, dbId: `demo-rolle-${w.start}` });
    const a = toActivity(w);
    demo.sessions.push({ ...a, id: `demo-rolle-${w.start}`, title: a.name, day: localDay(a.start_at), sources: ['rolle'], activities: [] });
    return { ...w, dbId: `demo-rolle-${w.start}` };
  }
  const act = must(await sb.from('activities').upsert(toActivity(w), { onConflict: 'user_id,source,external_id' }).select('id').single());
  const row = must(await sb.from('rolle_workouts').upsert({ ...toRow(w), activity_id: act.id }, { onConflict: 'user_id,start_at' }).select('*').single());
  await remergeDay(localDay(w.start));
  return fromRow(row);
}
export async function deleteRolle(w) {
  if (state.mode === 'demo') { demo.rolle = (demo.rolle || []).filter(x => x.start !== w.start); demo.sessions = demo.sessions.filter(s => s.id !== `demo-rolle-${w.start}`); return; }
  must(await sb.from('activities').update({ deleted_at: new Date().toISOString() }).eq('source', 'rolle').eq('external_id', String(w.start)));
  must(await sb.from('rolle_workouts').delete().eq('start_at', new Date(w.start).toISOString()));
  await remergeDay(localDay(w.start));
}
/** Training per Strava-Upload-API hochladen (Strava muss verbunden sein) */
export async function uploadRolle(w) {
  if (state.mode === 'demo') throw new Error('Im Demo-Modus nicht verfügbar.');
  return invoke('strava-upload', { id: w.dbId });
}
