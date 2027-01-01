// Strava-API: Tokens, Aktivitäten laden, Webhook-Abo.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { env, log } from './env.ts';
import { stravaToActivity } from './lib/importers.js';
import { localDay } from './lib/dates.js';
import { stravaBestEfforts } from './lib/efforts.js';
import { remerge } from './merge-db.ts';

// Die neue Basis-URL wird https://v3.api.strava.com; Strava nennt den Termin noch (Anfang 2027).
// Erst dann umstellen, bewusst ohne Datumsautomatik. Per Secret STRAVA_API_BASE überschreibbar.
const API_BASE = 'https://www.strava.com/api/v3';

export async function stravaApi(path: string, token: string, init: RequestInit = {}) {
  const base = Deno.env.get('STRAVA_API_BASE') || API_BASE;
  let res: Response;
  try {
    res = await fetch(base + path, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  } catch (_) { throw new Error('Strava nicht erreichbar'); }
  if (res.status === 429) throw new Error('Strava-Limit erreicht (100 Abrufe/15 min), bitte später weitermachen');
  if (!res.ok) throw new Error(`Strava ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

export async function exchangeCode(code: string) {
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('STRAVA_CLIENT_ID'), client_secret: env('STRAVA_CLIENT_SECRET'), code, grant_type: 'authorization_code' })
  });
  if (!res.ok) throw new Error(`Strava-Token: ${res.status} ${await res.text()}`);
  return res.json();
}

/** Gültigen Access-Token holen (bei Bedarf erneuern und speichern). */
export async function stravaToken(db: SupabaseClient, userId: string): Promise<string> {
  const { data: c } = await db.from('connections').select('*').eq('user_id', userId).eq('provider', 'strava').single();
  if (!c) throw new Error('Strava nicht verbunden');
  if (c.expires_at && Date.parse(c.expires_at) - Date.now() > 120_000) return c.access_token;
  const res = await fetch('https://www.strava.com/oauth/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('STRAVA_CLIENT_ID'), client_secret: env('STRAVA_CLIENT_SECRET'), refresh_token: c.refresh_token, grant_type: 'refresh_token' })
  });
  if (!res.ok) throw new Error(`Strava-Refresh: ${res.status}`);
  const t = await res.json();
  await db.from('connections').update({ access_token: t.access_token, refresh_token: t.refresh_token, expires_at: new Date(t.expires_at * 1000).toISOString() })
    .eq('user_id', userId).eq('provider', 'strava');
  return t.access_token;
}

async function upsert(db: SupabaseClient, userId: string, rows: Record<string, unknown>[]) {
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from('activities').upsert(rows.slice(i, i + 200).map(r => ({ ...r, user_id: userId })), { onConflict: 'user_id,source,external_id' });
    if (error) throw error;
  }
}

/** Alle Aktivitäten seit `sinceMs` laden, speichern, Tage neu zusammenführen. */
export async function syncStrava(db: SupabaseClient, userId: string, sinceMs: number, untilMs?: number) {
  const token = await stravaToken(db, userId);
  const rows: Record<string, unknown>[] = [];
  for (let page = 1; page < 30; page++) {
    const list = await stravaApi(`/athlete/activities?after=${Math.floor(sinceMs / 1000)}${untilMs ? `&before=${Math.floor(untilMs / 1000)}` : ''}&per_page=200&page=${page}`, token);
    rows.push(...list.map(stravaToActivity));
    if (list.length < 200) break;
  }
  await upsert(db, userId, rows);
  const days = rows.map(r => localDay(r.start_at as string));
  const n = await remerge(db, userId, days);
  await db.from('connections').update({ last_sync_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', 'strava');
  await log(db, userId, 'strava-sync', 'ok', { von: new Date(sinceMs).toISOString().slice(0, 10), activities: rows.length, sessions: n });
  return rows.length;
}

/** Einzelne Aktivität (Webhook) laden oder als gelöscht markieren. */
export async function stravaActivityEvent(db: SupabaseClient, userId: string, id: string, aspect: string) {
  if (aspect === 'delete') {
    const { data } = await db.from('activities').update({ deleted_at: new Date().toISOString() })
      .eq('user_id', userId).eq('source', 'strava').eq('external_id', id).select('start_at');
    if (data?.length) await remerge(db, userId, [localDay(data[0].start_at)]);
    return;
  }
  const token = await stravaToken(db, userId);
  const a = await stravaApi(`/activities/${id}`, token);
  const row = stravaToActivity(a);
  await upsert(db, userId, [row]);
  if (row.category === 'laufen') await saveBestEfforts(db, userId, a);
  await remerge(db, userId, [localDay(row.start_at)]);
}

/** Bestleistungen eines Laufs (aus dem Detail-Abruf) speichern und Lauf als „Details geladen" markieren. */
export async function saveBestEfforts(db: SupabaseClient, userId: string, detail: Record<string, unknown>) {
  const id = String(detail.id_str || detail.id);
  const rows = stravaBestEfforts(detail).map(r => ({ ...r, user_id: userId }));
  await db.from('best_efforts').delete().eq('user_id', userId).eq('activity_external_id', id);
  if (rows.length) {
    const { error } = await db.from('best_efforts').insert(rows);
    if (error) throw error;
  }
  await db.from('activities').update({ details_at: new Date().toISOString() }).eq('user_id', userId).eq('source', 'strava').eq('external_id', id);
  return rows.length;
}

/**
 * Laufdetails nachladen, die noch fehlen (neueste zuerst). Strava erlaubt 100 Abrufe pro 15 min,
 * deshalb pro Aufruf nur eine Handvoll; die nächtliche Synchronisierung arbeitet den Rest ab.
 */
export async function backfillBestEfforts(db: SupabaseClient, userId: string, max = 40) {
  const { data } = await db.from('activities').select('external_id').eq('user_id', userId).eq('source', 'strava')
    .eq('category', 'laufen').is('details_at', null).is('deleted_at', null).order('start_at', { ascending: false }).limit(max);
  if (!data?.length) return { geladen: 0, offen: 0 };
  const token = await stravaToken(db, userId);
  let done = 0, efforts = 0;
  for (const r of data as { external_id: string }[]) {
    try { efforts += await saveBestEfforts(db, userId, await stravaApi(`/activities/${r.external_id}`, token)); done++; }
    catch (e) {
      if (String(e).includes('Limit')) break;
      // gelöschte/private Aktivität: nicht endlos neu versuchen
      await db.from('activities').update({ details_at: new Date().toISOString() }).eq('user_id', userId).eq('source', 'strava').eq('external_id', r.external_id);
    }
  }
  const { count } = await db.from('activities').select('id', { count: 'exact', head: true }).eq('user_id', userId).eq('source', 'strava')
    .eq('category', 'laufen').is('details_at', null).is('deleted_at', null);
  await log(db, userId, 'strava-bestzeiten', 'ok', { geladen: done, bestleistungen: efforts, offen: count ?? 0 });
  return { geladen: done, offen: count ?? 0 };
}

/** Webhook-Abo einrichten. Strava erlaubt eins pro API-App: ein altes Abo mit anderer Adresse (frühere Trainings-App) wird ersetzt. */
export async function ensureStravaSubscription(callbackUrl: string) {
  const q = new URLSearchParams({ client_id: env('STRAVA_CLIENT_ID'), client_secret: env('STRAVA_CLIENT_SECRET') });
  const existing = await fetch(`${API_BASE}/push_subscriptions?${q}`).then(r => r.json()).catch(() => []);
  if (Array.isArray(existing) && existing.some((s: { callback_url: string }) => s.callback_url === callbackUrl)) return 'vorhanden';
  if (Array.isArray(existing)) for (const s of existing as { id: number }[]) await fetch(`${API_BASE}/push_subscriptions/${s.id}?${q}`, { method: 'DELETE' });
  const res = await fetch(`${API_BASE}/push_subscriptions`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env('STRAVA_CLIENT_ID'), client_secret: env('STRAVA_CLIENT_SECRET'), callback_url: callbackUrl, verify_token: verifyToken() })
  });
  return res.ok ? 'angelegt' : `Fehler ${res.status}: ${await res.text()}`;
}

export const verifyToken = () => env('APP_SECRET').slice(0, 16);
