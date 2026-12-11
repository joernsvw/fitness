// Datenzugriff. Zwei Modi:
//  - live: Supabase (Login nötig, RLS schützt alles)
//  - demo: synthetische Daten im Speicher, wenn noch kein Supabase eingerichtet ist
import { config } from './config.js';
import { demoData } from './demo.js';
import { localDay } from './lib/dates.js';
import { splitActivity, mergeSessions } from './lib/manual.js';

const SUPABASE_JS = 'https://esm.sh/@supabase/supabase-js@2.120.0';

let sb = null;
let demo = null;
export const state = { mode: null, user: null };

export const isConfigured = () => !!(config.supabaseUrl && config.supabaseKey);

export async function init() {
  if (!isConfigured() || localStorage.getItem('fitness.demo') === '1') return startDemo();
  const { createClient } = await import(SUPABASE_JS);
  sb = createClient(config.supabaseUrl, config.supabaseKey, { auth: { persistSession: true, autoRefreshToken: true } });
  const { data } = await sb.auth.getSession();
  state.mode = 'live';
  state.user = data.session?.user || null;
  sb.auth.onAuthStateChange((_e, session) => { state.user = session?.user || null; });
  return state;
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
  return must(await sb.from('injuries').select('*, injury_updates(day, trend, severity, note)').order('start_day', { ascending: false }).limit(100));
}
export async function addInjury(inj) {
  if (state.mode === 'demo') { demo.injuries.push({ ...inj, id: `demo-i${Date.now()}`, end_day: null, injury_updates: [] }); return; }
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
/** Check-in: besser / gleich / schlechter / abgeheilt */
export async function injuryCheckin(injury, day, trend, severity) {
  const upd = { injury_id: injury.id, day, trend, severity: severity ?? null };
  if (state.mode === 'demo') {
    injury.injury_updates = (injury.injury_updates || []).filter(u => u.day !== day).concat(upd);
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
  const total = { strava: 0, whoop: 0 };
  for (let i = 0; i < months.length; i++) {
    const [since, until] = months[i];
    onStep?.(i, months.length, since.slice(0, 7));
    const r = await syncNow({ since, until });
    for (const [k, v] of Object.entries(r.result || {})) {
      if (typeof v !== 'number') throw new Error(`${k === 'strava' ? 'Strava' : 'WHOOP'} ${since.slice(0, 7)}: ${v}`);
      total[k] += v;
    }
  }
  onStep?.(months.length, months.length, '');
  return total;
}
export async function syncLog(limit = 8) {
  if (state.mode === 'demo') return [];
  return must(await sb.from('sync_log').select('kind, status, detail, created_at').order('created_at', { ascending: false }).limit(limit));
}
