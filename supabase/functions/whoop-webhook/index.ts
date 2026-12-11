// WHOOP-Webhook (v2). Signatur: base64(HMAC-SHA256(timestamp + body, client_secret)).
import { admin, env, handle, json, hmacBase64, log } from '../_shared/env.ts';
import { whoopWorkoutEvent, syncWhoop } from '../_shared/whoop.ts';

Deno.serve(handle(async req => {
  const raw = await req.text();
  const ts = req.headers.get('X-WHOOP-Signature-Timestamp') || '';
  const sig = req.headers.get('X-WHOOP-Signature') || '';
  if (!ts || sig !== await hmacBase64(env('WHOOP_CLIENT_SECRET'), ts + raw)) return json({ error: 'Signatur' }, 401);
  const ev = JSON.parse(raw);
  const db = admin();
  const { data: c } = await db.from('connections').select('user_id').eq('provider', 'whoop').eq('athlete_id', String(ev.user_id)).maybeSingle();
  if (!c) return json({ ok: true, ignored: 'unbekannter Nutzer' });
  const work = async () => {
    try {
      if (ev.type?.startsWith('workout.')) await whoopWorkoutEvent(db, c.user_id, String(ev.id), ev.type);
      else await syncWhoop(db, c.user_id, Date.now() - 3 * 86400000);   // Recovery/Schlaf: die letzten Tage neu holen
      await log(db, c.user_id, 'whoop-webhook', 'ok', { type: ev.type, id: ev.id });
    } catch (e) { await log(db, c.user_id, 'whoop-webhook', 'error', { type: ev.type, message: String(e) }); }
  };
  // @ts-ignore
  EdgeRuntime.waitUntil(work());
  return json({ ok: true });
}));
