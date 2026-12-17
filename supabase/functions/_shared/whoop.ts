// WHOOP-API v2: Tokens, Workouts, Recovery, Schlaf, Zyklen.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { env, log } from './env.ts';
import { whoopWorkoutToActivity, whoopRecoveryToRow, whoopSleepFields, whoopCycleToStrain } from './lib/importers.js';
import { localDay } from './lib/dates.js';
import { remerge } from './merge-db.ts';

export const WHOOP_AUTH = 'https://api.prod.whoop.com/oauth/oauth2/auth';
export const WHOOP_TOKEN = 'https://api.prod.whoop.com/oauth/oauth2/token';
const API = 'https://api.prod.whoop.com/developer';
export const WHOOP_SCOPES = 'offline read:workout read:recovery read:sleep read:cycles read:profile';

export async function whoopTokenRequest(params: Record<string, string>) {
  const res = await fetch(WHOOP_TOKEN, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('WHOOP_CLIENT_ID'), client_secret: env('WHOOP_CLIENT_SECRET'), ...params })
  });
  if (!res.ok) throw new Error(`WHOOP-Token: ${res.status} ${await res.text()}`);
  return res.json();
}

/** Gültiger Access-Token. Achtung: Jeder Refresh macht den alten Refresh-Token ungültig → sofort speichern. */
export async function whoopToken(db: SupabaseClient, userId: string): Promise<string> {
  const { data: c } = await db.from('connections').select('*').eq('user_id', userId).eq('provider', 'whoop').single();
  if (!c) throw new Error('WHOOP nicht verbunden');
  if (c.expires_at && Date.parse(c.expires_at) - Date.now() > 120_000) return c.access_token;
  if (!c.refresh_token) throw new Error('WHOOP neu verbinden: kein Refresh-Token gespeichert');
  let t;
  try {
    t = await whoopTokenRequest({ grant_type: 'refresh_token', refresh_token: c.refresh_token, scope: 'offline' });
  } catch (e) {
    // Mehrere Webhooks/Syncs gleichzeitig: ein anderer Aufruf hat den Token schon erneuert und unseren entwertet.
    await new Promise(r => setTimeout(r, 1500));
    const { data: now } = await db.from('connections').select('access_token, refresh_token, expires_at').eq('user_id', userId).eq('provider', 'whoop').single();
    if (now && now.refresh_token !== c.refresh_token && now.expires_at && Date.parse(now.expires_at) > Date.now()) return now.access_token;
    throw new Error(`WHOOP neu verbinden (Mehr → WHOOP): Anmeldung abgelaufen. ${(e as Error).message.slice(0, 120)}`);
  }
  // Ein erfolgreicher Refresh entwertet den alten Token bei WHOOP, also immer sofort speichern
  await db.from('connections').update({
    access_token: t.access_token, refresh_token: t.refresh_token ?? c.refresh_token,
    expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString()
  }).eq('user_id', userId).eq('provider', 'whoop');
  return t.access_token;
}

export async function whoopApi(path: string, token: string) {
  let res = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
  // Rate-Limit (100/min): kurz warten und erneut versuchen
  for (let i = 0; res.status === 429 && i < 3; i++) {
    const wait = Math.min(60, Number(res.headers.get('retry-after')) || 20);
    await new Promise(r => setTimeout(r, wait * 1000));
    res = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`WHOOP ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function collection(path: string, token: string, startIso: string, endIso?: string) {
  const out: Record<string, unknown>[] = [];
  let next: string | null = null;
  for (let i = 0; i < 60; i++) {
    const q = new URLSearchParams({ limit: '25', start: startIso });
    if (endIso) q.set('end', endIso);
    if (next) q.set('nextToken', next);
    const page = await whoopApi(`${path}?${q}`, token);
    if (!page) break;
    out.push(...(page.records || []));
    next = page.next_token || null;
    if (!next) break;
  }
  return out;
}

async function upsertActivities(db: SupabaseClient, userId: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from('activities').upsert(rows.slice(i, i + 200).map(r => ({ ...r, user_id: userId })), { onConflict: 'user_id,source,external_id' });
    if (error) throw error;
  }
}

/** Workouts, Recovery, Schlaf und Tages-Strain zwischen `sinceMs` und `untilMs` (optional) laden. */
export async function syncWhoop(db: SupabaseClient, userId: string, sinceMs: number, untilMs?: number) {
  const token = await whoopToken(db, userId);
  const start = new Date(sinceMs).toISOString();
  const end = untilMs ? new Date(untilMs).toISOString() : undefined;

  const workouts = await collection('/v2/activity/workout', token, start, end);
  const rows = workouts.map(w => whoopWorkoutToActivity(w));
  await upsertActivities(db, userId, rows);
  const n = await remerge(db, userId, rows.map(r => localDay(r.start_at as string)));

  const [recoveries, sleeps, cycles] = await Promise.all([
    collection('/v2/recovery', token, start, end), collection('/v2/activity/sleep', token, start, end), collection('/v2/cycle', token, start, end)
  ]);
  const sleepById = new Map(sleeps.map(s => [String(s.id), s]));
  const daily = new Map<string, Record<string, unknown>>();
  for (const r of recoveries) {
    const row = whoopRecoveryToRow(r, sleepById.get(String(r.sleep_id)) || null);
    daily.set(row.day, { ...(daily.get(row.day) || {}), ...row });
  }
  for (const s of sleeps) {
    if ((s as { nap?: boolean }).nap) continue;
    const day = localDay((s as { end: string }).end);
    daily.set(day, { day, ...(daily.get(day) || {}), ...whoopSleepFields(s) });
  }
  const dayByCycle = new Map<string, string>();
  for (const r of recoveries) {
    const row = whoopRecoveryToRow(r, sleepById.get(String(r.sleep_id)) || null);
    if ((r as { cycle_id?: unknown }).cycle_id != null) dayByCycle.set(String((r as { cycle_id: unknown }).cycle_id), row.day);
  }
  for (const c of cycles) {
    const { day, day_strain } = whoopCycleToStrain(c, dayByCycle);
    if (day_strain != null) daily.set(day, { day, ...(daily.get(day) || {}), day_strain });
  }
  const recRows = [...daily.values()].map(r => ({ ...r, user_id: userId }));
  if (recRows.length) {
    const { error } = await db.from('recovery_daily').upsert(recRows, { onConflict: 'user_id,day' });
    if (error) throw error;
  }
  await db.from('connections').update({ last_sync_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', 'whoop');
  await log(db, userId, 'whoop-sync', 'ok', { von: start.slice(0, 10), workouts: rows.length, sessions: n, days: recRows.length });
  return rows.length;
}

export async function whoopWorkoutEvent(db: SupabaseClient, userId: string, id: string, type: string) {
  if (type === 'workout.deleted') {
    const { data } = await db.from('activities').update({ deleted_at: new Date().toISOString() })
      .eq('user_id', userId).eq('source', 'whoop').eq('external_id', id).select('start_at');
    if (data?.length) await remerge(db, userId, [localDay(data[0].start_at)]);
    return;
  }
  const token = await whoopToken(db, userId);
  const w = await whoopApi(`/v2/activity/workout/${id}`, token);
  if (!w) return;
  const row = whoopWorkoutToActivity(w);
  await upsertActivities(db, userId, [row]);
  await remerge(db, userId, [localDay(row.start_at)]);
}
