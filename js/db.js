// Datenzugriff. Zwei Modi:
//  - live: Supabase (Login nötig, RLS schützt alles)
//  - demo: synthetische Daten im Speicher, wenn noch kein Supabase eingerichtet ist
import { config } from './config.js';
import { demoData } from './demo.js';
import { localDay } from './lib/dates.js';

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
    .select('*, activities(id, source, name, sport_type, distance_m, moving_s, duration_s, hr_avg, hr_max, strain, calories, start_at)')
    .gte('day', from).lte('day', to).order('start_at', { ascending: false }).range(0, 4999));
  return rows.map(s => ({ ...s, sources: [...new Set((s.activities || []).map(a => a.source))] }));
}

export async function statuses(from, to) {
  if (state.mode === 'demo') return demo.statuses.filter(s => s.day >= from && s.day <= to);
  return must(await sb.from('day_status').select('day, status, note').gte('day', from).lte('day', to));
}

/** Manuelle Einheit: Rohaktivität (source = manual) + eigene Session. */
export async function addManual({ day, time = '12:00', category, minutes, km, title }) {
  const start = new Date(`${day}T${time}:00`);
  const end = new Date(start.getTime() + minutes * 60000);
  const base = {
    category, day, start_at: start.toISOString(), end_at: end.toISOString(), title: title || null,
    duration_s: Math.round(minutes * 60), distance_m: km ? Math.round(km * 1000) : null
  };
  if (state.mode === 'demo') {
    demo.sessions.push({ ...base, id: `demo-${Date.now()}`, sources: ['manual'], activities: [] });
    demo.statuses = demo.statuses.filter(s => s.day !== day);
    return;
  }
  const session = must(await sb.from('sessions').insert(base).select('id').single());
  const { day: _d, ...act } = base;
  must(await sb.from('activities').insert({ ...act, name: title || null, moving_s: base.duration_s, source: 'manual', session_id: session.id }));
  await sb.from('day_status').delete().eq('day', day);
}

export async function deleteSession(id) {
  if (state.mode === 'demo') { demo.sessions = demo.sessions.filter(s => s.id !== id); return; }
  // Nur manuelle Einträge löschen; Strava/WHOOP-Einheiten kommen sonst beim nächsten Sync wieder.
  must(await sb.from('activities').delete().eq('session_id', id).eq('source', 'manual'));
  must(await sb.from('sessions').delete().eq('id', id));
}

export async function setStatus(day, status) {
  if (state.mode === 'demo') {
    demo.statuses = demo.statuses.filter(s => s.day !== day);
    if (status) demo.statuses.push({ day, status });
    return;
  }
  if (!status) return must(await sb.from('day_status').delete().eq('day', day));
  must(await sb.from('day_status').upsert({ day, status }, { onConflict: 'user_id,day' }));
}

// ---------- Journal ----------
export async function addJournal(entry) {
  if (state.mode === 'demo') { demo.journal.unshift({ ...entry, id: `demo-j${Date.now()}` }); return; }
  must(await sb.from('journal_entries').insert(entry));
}
export async function journal(limit = 30) {
  if (state.mode === 'demo') return demo.journal.slice(0, limit);
  return must(await sb.from('journal_entries').select('*').order('day', { ascending: false }).order('created_at', { ascending: false }).limit(limit));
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
