// Garmin Personal API: Schlüssel (GitHub-Secret GARMIN_API_KEY) → 24-h-Token → Aktivitäten, VO2max, Wettkampfprognose.
// Nur Abruf (pull). Der Schlüssel läuft nach 30 Tagen bis 1 Jahr ab; das Ablaufdatum steht in connections.expires_at.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { log } from './env.ts';
import { garminToActivity, garminVo2, garminRacePredictions, garminLaps } from './lib/garmin.js';
import { localDay, addDays } from './lib/dates.js';
import { remerge } from './merge-db.ts';

const BASE = 'https://personal.connectapi.garmin.com';
const TOKEN_URL = `${BASE}/personalapitoken-service/personal-api/personal-api-key/token`;

/** Schlüssel bevorzugt aus GARMIN_API_KEY_B64 (übersteht die .env-artige Auswertung der Supabase-CLI unverändert). */
export function garminKey(): string {
  const b64 = (Deno.env.get('GARMIN_API_KEY_B64') || '').trim();
  if (b64) { try { return new TextDecoder().decode(Uint8Array.from(atob(b64), c => c.charCodeAt(0))).trim(); } catch { /* Klartext nehmen */ } }
  return (Deno.env.get('GARMIN_API_KEY') || '').trim();
}

async function fingerprint(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}

let cached: { token: string; until: number } | null = null;

/** Ablauf (ms) aus dem exp eines JWT, sonst null */
export function jwtExpiry(token: string): number | null {
  try {
    const p = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = Number(JSON.parse(atob(p + '='.repeat((4 - p.length % 4) % 4))).exp);
    return Number.isFinite(exp) ? exp * 1000 : null;
  } catch { return null; }
}

/**
 * Token vom Apps-Script-Relay speichern. Garmin gibt seit Dezember 2026 keine Tokens an Rechenzentrums-IPs
 * (Supabase, AWS, Azure) aus; ein woanders geholter Token funktioniert aber auch von hier.
 */
export async function saveRelayToken(db: SupabaseClient, token: string) {
  const exp = jwtExpiry(token);
  if (!exp || exp < Date.now() + 600_000) throw new Error('Token ungültig oder abgelaufen');
  const { error } = await db.from('app_keys').upsert({ name: 'garmin_token', value: { token, exp } });
  if (error) throw new Error(error.message);
  cached = { token, until: exp - 600_000 };
  return new Date(exp).toISOString();
}

/** Bearer-Token: zuerst vom Relay gespeicherter, sonst direkt tauschen (klappt von Supabase aus derzeit nicht). */
export async function garminToken(db?: SupabaseClient): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  if (db) {
    const { data } = await db.from('app_keys').select('value').eq('name', 'garmin_token').maybeSingle();
    const v = data?.value as { token: string; exp: number } | undefined;
    if (v && v.exp > Date.now() + 600_000) { cached = { token: v.token, until: v.exp - 600_000 }; return v.token; }
  }
  const key = garminKey();
  if (!key) throw new Error('GitHub-Secret GARMIN_API_KEY fehlt');
  const res = await fetch(TOKEN_URL, { method: 'POST', headers: { Authorization: `ApiKey ${key}`, Accept: '*/*' } });   // Accept wie Garmins eigener Client
  const text = (await res.text()).trim();
  if (res.status === 401 || res.status === 403) throw new Error(`Garmin-Schlüssel abgelehnt (${res.status}). Abgelaufen? Neuen Schlüssel als GARMIN_API_KEY eintragen.`);
  if (res.status === 500 && !text) throw new Error('Garmin gibt Cloud-Servern keinen Token. Läuft das Apps Script (Garmin-Token-Relay)? Kein gültiger Token vom Relay gespeichert.');
  if (!res.ok) throw new Error(`Garmin-Token: ${res.status} ${text.slice(0, 160)} (Schlüssel ${key.length} Zeichen)`);
  let token = text;
  if (text.startsWith('{')) { const j = JSON.parse(text); token = j.access_token || j.accessToken || j.token; }
  if (!token) throw new Error('Garmin-Token: leere Antwort');
  cached = { token, until: Date.now() + 20 * 3600_000 };
  return token;
}

export async function garminApi(path: string, token?: string) {
  const t = token || await garminToken();
  let res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' } });
  for (let i = 0; res.status === 429 && i < 2; i++) {
    await new Promise(r => setTimeout(r, 15_000));
    res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' } });
  }
  if (res.status === 404 || res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`Garmin ${path.split('?')[0]}: ${res.status} ${text.slice(0, 160)}`);
  return text ? JSON.parse(text) : null;
}

/**
 * Verbindungszeile anlegen/aktualisieren. Neuer Schlüssel (anderer Fingerabdruck) → Ablauf neu auf heute + 1 Jahr,
 * in der App unter Mehr → Verbindungen anpassbar. Der Fingerabdruck liegt in refresh_token (nicht für den Browser lesbar).
 */
export async function ensureGarminConnection(db: SupabaseClient, userId: string) {
  const fp = await fingerprint(garminKey());
  const { data: c } = await db.from('connections').select('refresh_token, expires_at').eq('user_id', userId).eq('provider', 'garmin').maybeSingle();
  if (c && c.refresh_token === fp) return c.expires_at as string | null;
  const expires = new Date(Date.now() + 365 * 86400000).toISOString();
  await db.from('connections').upsert({ user_id: userId, provider: 'garmin', refresh_token: fp, expires_at: expires, connected_at: new Date().toISOString() }, { onConflict: 'user_id,provider' });
  await log(db, userId, 'garmin-connect', 'ok', { neuer_schluessel: true, gueltig_bis: expires.slice(0, 10) });
  return expires;
}

async function activities(token: string, from: string, to: string) {
  const out: Record<string, unknown>[] = [];
  for (let start = 0; start < 2000; start += 100) {
    const q = new URLSearchParams({ startDate: from, endDate: to, start: String(start), limit: '100' });
    const page = await garminApi(`/activitylist-service/activities/search/activities?${q}`, token);
    const list = Array.isArray(page) ? page : (page?.activityList || []);
    out.push(...list);
    if (list.length < 100) break;
  }
  return out;
}

/** Wettkampfprognose: der Endpunkt ist in der Personal-API nicht dokumentiert, also mehrere Varianten probieren. */
async function racePredictions(token: string, from: string, to: string) {
  let name: string | null = null;
  try {
    const s = await garminApi('/userprofile-service/socialProfile', token);
    name = s?.displayName || s?.userName || null;
  } catch { /* nicht verfügbar */ }
  const q = `fromCalendarDate=${from}&toCalendarDate=${to}`;
  const paths = [
    ...(name ? [`/metrics-service/metrics/racepredictions/daily/${encodeURIComponent(name)}?${q}`, `/metrics-service/metrics/racepredictions/latest/${encodeURIComponent(name)}`] : []),
    `/metrics-service/metrics/racepredictions/daily?${q}`,
    '/metrics-service/metrics/racepredictions/latest'
  ];
  for (const p of paths) {
    try {
      const r = garminRacePredictions(await garminApi(p, token));
      if (Object.keys(r).length) return { rows: r, path: p.split('?')[0].replace(name ? encodeURIComponent(name) : '§', '{name}') };
    } catch { /* nächste Variante */ }
  }
  return { rows: {}, path: null };
}

/** Runden einer Aktivität live. Der Endpunkt ist für die Personal API nicht dokumentiert, deshalb darf er fehlen (null). */
export async function garminLapsOf(db: SupabaseClient, id: string, category: string) {
  const laps = garminLaps(await garminApi(`/activity-service/activity/${id}/splits`, await garminToken(db)), category);
  return laps.length ? laps : null;
}

/**
 * Läufe des letzten Jahres, die vor den schnellsten Teilstücken importiert wurden, nachladen:
 * pro Abgleich höchstens 60 Tage, neueste zuerst. Sessions ändern sich dadurch nicht.
 */
async function backfillSplits(db: SupabaseClient, userId: string, token: string) {
  const missing = () => db.from('activities').select('id, external_id, start_at, raw').eq('user_id', userId).eq('source', 'garmin').eq('category', 'laufen')
    .is('deleted_at', null).is('raw->bestzeiten', null);
  const { data: newest, error } = await missing().gte('start_at', new Date(Date.now() - 365 * 86400000).toISOString()).order('start_at', { ascending: false }).limit(1);
  if (error) throw error;
  if (!newest?.length) return 0;
  const to = localDay(new Date(newest[0].start_at as string)), from = addDays(to, -60);
  const byId = new Map((await activities(token, from, to)).map(garminToActivity).filter(Boolean).map(r => [r!.external_id, r!.raw]));
  const { data: rows, error: e2 } = await missing().gte('start_at', `${from}T00:00:00Z`).lte('start_at', newest[0].start_at);
  if (e2) throw e2;
  for (const r of rows || []) {
    // nicht mehr bei Garmin: leer markieren, damit es nicht endlos neu versucht wird
    const raw = byId.get(r.external_id as string) || { ...(r.raw as Record<string, unknown> || {}), bestzeiten: {} };
    const { error: e3 } = await db.from('activities').update({ raw }).eq('id', r.id);
    if (e3) throw e3;
  }
  return (rows || []).length;
}

export async function syncGarmin(db: SupabaseClient, userId: string, sinceMs: number, untilMs?: number) {
  await ensureGarminConnection(db, userId);
  const token = await garminToken(db);
  const from = localDay(new Date(sinceMs));
  const to = untilMs ? addDays(localDay(new Date(untilMs)), -1) : localDay(new Date());

  const rows = (await activities(token, from, to)).map(garminToActivity).filter(Boolean) as Record<string, unknown>[];
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from('activities').upsert(rows.slice(i, i + 200).map(r => ({ ...r, user_id: userId })), { onConflict: 'user_id,source,external_id' });
    if (error) throw error;
  }
  const sessions = await remerge(db, userId, rows.map(r => localDay(r.start_at as string)));

  const daily: Record<string, Record<string, unknown>> = {};
  const notes: string[] = [];
  try {
    for (const [d, v] of Object.entries(garminVo2(await garminApi(`/metrics-service/metrics/maxmet/daily/${from}/${to}`, token)))) daily[d] = { ...(daily[d] || {}), ...v };
  } catch (e) { notes.push(`VO2max: ${(e as Error).message.slice(0, 80)}`); }
  const race = await racePredictions(token, from, to);
  for (const [d, v] of Object.entries(race.rows)) daily[d] = { ...(daily[d] || {}), ...v };
  if (!race.path) notes.push('keine Wettkampfprognose');
  const dailyRows = Object.entries(daily).map(([day, v]) => ({ user_id: userId, day, ...v, updated_at: new Date().toISOString() }));
  if (dailyRows.length) {
    const { error } = await db.from('garmin_daily').upsert(dailyRows, { onConflict: 'user_id,day' });
    if (error) throw error;
  }
  if (!untilMs) {
    try { const n = await backfillSplits(db, userId, token); if (n) notes.push(`${n} ältere Läufe ergänzt`); }
    catch (e) { notes.push(`Teilstücke: ${(e as Error).message.slice(0, 80)}`); }
  }
  await db.from('connections').update({ last_sync_at: new Date().toISOString() }).eq('user_id', userId).eq('provider', 'garmin');
  await log(db, userId, 'garmin-sync', 'ok', { von: from, aktivitaeten: rows.length, sessions, tageswerte: dailyRows.length, ...(race.path ? { prognose: race.path } : {}), ...(notes.length ? { hinweis: notes.join('; ') } : {}) });
  return rows.length;
}
