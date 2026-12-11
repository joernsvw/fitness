// Abgleich: aus der App („Jetzt synchronisieren", eingeloggt) oder nachts per GitHub Action (x-app-secret).
// Body: { days?: number (Standard 7), since?: 'YYYY-MM-DD', until?: 'YYYY-MM-DD' (exklusiv), provider?: 'strava' | 'whoop' }
// Der Historien-Import ruft das monatsweise auf, damit kein Aufruf zu lange läuft.
import { admin, env, handle, json, requireUser, log } from '../_shared/env.ts';
import { syncStrava } from '../_shared/strava.ts';
import { syncWhoop } from '../_shared/whoop.ts';

Deno.serve(handle(async req => {
  const db = admin();
  const body = await req.json().catch(() => ({}));
  const cron = req.headers.get('x-app-secret') === env('APP_SECRET');
  let users: string[];
  if (cron) {
    const { data } = await db.from('connections').select('user_id');
    users = [...new Set((data || []).map((c: { user_id: string }) => c.user_id))];
  } else users = [await requireUser(req)];

  const since = body.since ? Date.parse(body.since + 'T00:00:00Z') : Date.now() - (body.days || 7) * 86400000;
  const until = body.until ? Date.parse(body.until + 'T00:00:00Z') : undefined;
  const result: Record<string, unknown> = {};
  for (const u of users) {
    const { data: conns } = await db.from('connections').select('provider').eq('user_id', u);
    const have = new Set((conns || []).map((c: { provider: string }) => c.provider));
    for (const [p, fn] of [['strava', syncStrava], ['whoop', syncWhoop]] as const) {
      if (!have.has(p) || (body.provider && body.provider !== p)) continue;
      try { result[p] = await fn(db, u, since, until); }
      catch (e) { result[p] = `Fehler: ${(e as Error).message}`; await log(db, u, `${p}-sync`, 'error', { message: String(e) }); }
    }
  }
  return json({ ok: true, cron, result });
}));
