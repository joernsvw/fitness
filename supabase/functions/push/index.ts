// Push-Benachrichtigungen (Web Push, VAPID, ohne Fremdbibliothek).
// App (eingeloggt): { action: 'key' | 'subscribe' | 'unsubscribe' | 'test', subscription?, endpoint?, device? }
// GitHub Action (x-app-secret-sha256): { job: 'abend', force? } – um 21 Uhr Berliner Zeit „Noch kein Training heute",
// dazu 14/7/3/1/0 Tage vor Ablauf des Garmin-Schlüssels eine Erinnerung.
import { admin, handle, json, requireUser, isCron, log, HttpError } from '../_shared/env.ts';
import { generateVapid, sendPush } from '../_shared/lib/webpush.js';
import { eveningMessage, berlinHour, REMINDER_HOUR } from '../_shared/lib/reminders.js';
import { keyExpiryMessage } from '../_shared/lib/garmin.js';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

const SUBJECT = 'https://joernsvw.github.io/fitness/';
const berlinDay = (d = new Date()) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
type Vapid = { publicKey: string; privateJwk: JsonWebKey };
type Sub = { endpoint: string; p256dh: string; auth: string };

/** VAPID-Schlüssel laden, beim ersten Mal erzeugen (kein Secret nötig) */
async function vapid(db: SupabaseClient): Promise<Vapid> {
  const { data } = await db.from('app_keys').select('value').eq('name', 'vapid').maybeSingle();
  if (data) return data.value as Vapid;
  const fresh = await generateVapid();
  const { error } = await db.from('app_keys').insert({ name: 'vapid', value: fresh });
  if (error) {   // gleichzeitig erzeugt → den gespeicherten nehmen
    const again = await db.from('app_keys').select('value').eq('name', 'vapid').single();
    if (again.error) throw new Error(again.error.message);
    return again.data.value as Vapid;
  }
  return fresh;
}

/** An alle Geräte eines Nutzers senden; abgelaufene Abos werden gelöscht */
async function sendToUser(db: SupabaseClient, user: string, message: unknown) {
  const { data: subs, error } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', user);
  if (error) throw new Error(error.message);
  const keys = await vapid(db);
  let sent = 0, removed = 0;
  const failed: number[] = [];
  for (const s of (subs || []) as Sub[]) {
    const r = await sendPush({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, message, keys, SUBJECT);
    if (r.ok) { sent++; await db.from('push_subscriptions').update({ last_sent_at: new Date().toISOString() }).eq('endpoint', s.endpoint); }
    else if (r.gone) { removed++; await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint); }
    else failed.push(r.status);
  }
  return { geraete: (subs || []).length, gesendet: sent, entfernt: removed, ...(failed.length ? { fehler: failed.join(',') } : {}) };
}

async function evening(db: SupabaseClient, force: boolean) {
  if (!force && berlinHour() !== REMINDER_HOUR) return { uebersprungen: `${berlinHour()} Uhr` };
  const day = berlinDay();
  const { data: rows, error } = await db.from('push_subscriptions').select('user_id');
  if (error) throw new Error(error.message);
  const out: Record<string, unknown> = {};
  for (const user of new Set((rows || []).map(r => r.user_id as string))) {
    const [s, st, pl] = await Promise.all([
      db.from('sessions').select('id', { count: 'exact', head: true }).eq('user_id', user).eq('day', day),
      db.from('day_status').select('status').eq('user_id', user).eq('day', day).maybeSingle(),
      db.from('planned_sessions').select('title, status').eq('user_id', user).eq('day', day)
    ]);
    const msg = eveningMessage({ sessions: s.count || 0, status: st.data?.status || null, planned: pl.data || [] });
    const r = msg ? await sendToUser(db, user, msg) : { erledigt: true };
    await log(db, user, 'push', 'ok', { job: 'abend', ...r });
    out[user.slice(0, 8)] = r;
    const { data: g } = await db.from('connections').select('expires_at').eq('user_id', user).eq('provider', 'garmin').maybeSingle();
    const keyMsg = keyExpiryMessage(g?.expires_at);
    if (keyMsg) {
      const k = await sendToUser(db, user, keyMsg);
      await log(db, user, 'push', 'ok', { job: 'garmin-schluessel', ...k });
      out[user.slice(0, 8) + '-garmin'] = k;
    }
  }
  return out;
}

Deno.serve(handle(async req => {
  const db = admin();
  const body = req.method === 'POST' ? await req.json().catch(() => ({})) : {};
  if (await isCron(req)) return json({ result: body.job === 'abend' ? await evening(db, !!body.force) : 'unbekannter Job' });
  const user = await requireUser(req);
  switch (body.action) {
    case 'key': return json({ publicKey: (await vapid(db)).publicKey });
    case 'subscribe': {
      const s = body.subscription;
      if (!s?.endpoint || !s.keys?.p256dh || !s.keys?.auth) throw new HttpError(400, 'Abo unvollständig');
      if (!/^https:\/\//.test(s.endpoint)) throw new HttpError(400, 'Ungültiger Endpunkt');
      const { error } = await db.from('push_subscriptions').upsert({ user_id: user, endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth, device: String(body.device || '').slice(0, 80) });
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    case 'unsubscribe': {
      await db.from('push_subscriptions').delete().eq('user_id', user).eq('endpoint', body.endpoint || '');
      return json({ ok: true });
    }
    case 'test': {
      const r = await sendToUser(db, user, { title: 'Test', body: 'Benachrichtigungen funktionieren 💪', url: './#/heute', tag: 'test' });
      await log(db, user, 'push', 'ok', { job: 'test', ...r });
      return json({ result: r });
    }
    default: throw new HttpError(400, 'Unbekannte Aktion');
  }
}));
