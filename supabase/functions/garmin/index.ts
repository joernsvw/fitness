// Garmin & Uhr-Workouts für die App (eingeloggt).
// { action: 'status' } → { garmin: { eingerichtet, gueltig_bis }, intervals: { eingerichtet } }
// { action: 'expiry', date: 'YYYY-MM-DD' } → Ablaufdatum des Garmin-Schlüssels setzen
// { action: 'workouts', from?, to? } → geplante Workouts bei Intervals.icu (Standard: heute bis +14 Tage)
// { action: 'create', datum, name, sport, beschreibung, uhrzeit? } / { action: 'delete', id }
// { action: 'relay_key' } → neuen Schlüssel fürs Apps Script erzeugen (nur einmal angezeigt, gespeichert wird der Hash)
// Apps Script (Header x-relay-key): { action: 'token', token } → Garmin-Token speichern und die letzten 3 Tage abgleichen
import { admin, handle, json, requireUser, HttpError } from '../_shared/env.ts';
import { garminKey, ensureGarminConnection, saveRelayToken, syncGarmin } from '../_shared/garmin.ts';
import { log } from '../_shared/env.ts';
import { intervalsConfigured, listWorkouts, createWorkout, deleteWorkout } from '../_shared/intervals.ts';
import { localDay, addDays } from '../_shared/lib/dates.js';

const isDay = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

Deno.serve(handle(async req => {
  const db = admin();
  const body = await req.json().catch(() => ({}));
  const relay = req.headers.get('x-relay-key');
  if (relay) {
    const { data } = await db.from('app_keys').select('value').eq('name', 'garmin_relay').maybeSingle();
    const v = data?.value as { hash: string; user: string } | undefined;
    if (!v || v.hash !== await sha256(relay.trim())) throw new HttpError(403, 'Relay-Schlüssel passt nicht. In der App unter Mehr → Garmin neu erzeugen.');
    if (body.action !== 'token' || typeof body.token !== 'string') throw new HttpError(400, 'Erwartet { action: "token", token }');
    const gueltig_bis = await saveRelayToken(db, body.token.trim());
    let abgleich: unknown;
    try { abgleich = await syncGarmin(db, v.user, Date.now() - 3 * 86400000); }
    catch (e) { abgleich = `Fehler: ${(e as Error).message}`; await log(db, v.user, 'garmin-sync', 'error', { message: String(e) }); }
    return json({ ok: true, gueltig_bis, abgleich });
  }
  const user = await requireUser(req);
  switch (body.action) {
    case 'status': {
      const gueltig_bis = garminKey() ? await ensureGarminConnection(db, user) : null;
      const [{ data: t }, { data: r }] = await Promise.all([
        db.from('app_keys').select('value, created_at').eq('name', 'garmin_token').maybeSingle(),
        db.from('app_keys').select('name').eq('name', 'garmin_relay').maybeSingle()
      ]);
      const exp = (t?.value as { exp?: number } | undefined)?.exp;
      return json({
        garmin: { eingerichtet: !!garminKey(), gueltig_bis, relay: !!r, token_bis: exp ? new Date(exp).toISOString() : null },
        intervals: { eingerichtet: intervalsConfigured() }
      });
    }
    case 'expiry': {
      if (!isDay(body.date)) throw new HttpError(400, 'Datum als YYYY-MM-DD');
      const { error } = await db.from('connections').update({ expires_at: `${body.date}T00:00:00+01:00` }).eq('user_id', user).eq('provider', 'garmin');
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    case 'workouts': {
      const from = isDay(body.from) ? body.from : localDay(new Date());
      const to = isDay(body.to) ? body.to : addDays(from, 14);
      return json({ workouts: await listWorkouts(from, to) });
    }
    case 'relay_key': {
      const key = [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('');
      const { error } = await db.from('app_keys').upsert({ name: 'garmin_relay', value: { hash: await sha256(key), user } });
      if (error) throw new Error(error.message);
      return json({ key });
    }
    case 'create': return json({ workout: await createWorkout(body) });
    case 'delete': return json(await deleteWorkout(body.id));
    default: throw new HttpError(400, 'Unbekannte Aktion');
  }
}));
