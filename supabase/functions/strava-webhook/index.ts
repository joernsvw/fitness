// Strava-Webhook: GET = Abo-Bestätigung, POST = Ereignis (neue/geänderte/gelöschte Aktivität, Abmeldung).
import { admin, handle, json, log } from '../_shared/env.ts';
import { stravaActivityEvent, verifyToken } from '../_shared/strava.ts';

Deno.serve(handle(async req => {
  if (req.method === 'GET') {
    const u = new URL(req.url);
    if (u.searchParams.get('hub.verify_token') !== verifyToken()) return json({ error: 'verify_token' }, 403);
    return json({ 'hub.challenge': u.searchParams.get('hub.challenge') });
  }
  const ev = await req.json();
  const db = admin();
  const { data: c } = await db.from('connections').select('user_id').eq('provider', 'strava').eq('athlete_id', String(ev.owner_id)).maybeSingle();
  if (!c) return json({ ok: true, ignored: 'unbekannter Athlet' });
  const work = async () => {
    try {
      if (ev.object_type === 'athlete' && ev.updates?.authorized === 'false') {
        await db.from('connections').delete().eq('user_id', c.user_id).eq('provider', 'strava');
      } else if (ev.object_type === 'activity') {
        await stravaActivityEvent(db, c.user_id, String(ev.object_id), ev.aspect_type);
      }
      await log(db, c.user_id, 'strava-webhook', 'ok', { id: ev.object_id, aspect: ev.aspect_type });
    } catch (e) { await log(db, c.user_id, 'strava-webhook', 'error', { id: ev.object_id, message: String(e) }); }
  };
  // Strava will innerhalb von 2 s eine Antwort
  // @ts-ignore
  EdgeRuntime.waitUntil(work());
  return json({ ok: true });
}));
