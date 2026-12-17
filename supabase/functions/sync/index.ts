// Abgleich: aus der App („Jetzt synchronisieren", eingeloggt) oder nachts per GitHub Action (x-app-secret-sha256).
// Body: { days?: number (Standard 7), since?: 'YYYY-MM-DD', until?: 'YYYY-MM-DD' (exklusiv), provider?: 'strava' | 'whoop' | 'garmin' }
// Garmin braucht keine Anmeldung in der App: ist das Secret GARMIN_API_KEY gesetzt, wird es mit abgeglichen.
// Der Historien-Import ruft das monatsweise auf, damit kein Aufruf zu lange läuft.
import { admin, handle, json, requireUser, log, isCron } from '../_shared/env.ts';
import { syncStrava, backfillBestEfforts } from '../_shared/strava.ts';
import { syncWhoop } from '../_shared/whoop.ts';
import { syncGarmin, garminKey } from '../_shared/garmin.ts';
import { remerge } from '../_shared/merge-db.ts';
import { addDays } from '../_shared/lib/dates.js';

Deno.serve(handle(async req => {
  const db = admin();
  const body = await req.json().catch(() => ({}));
  const cron = await isCron(req);
  let users: string[];
  if (cron) {
    const { data } = await db.from('connections').select('user_id');
    users = [...new Set((data || []).map((c: { user_id: string }) => c.user_id))];
    if (!users.length && garminKey()) {   // nur Garmin eingerichtet: den (einzigen) Nutzer nehmen
      const { data: list } = await db.auth.admin.listUsers({ perPage: 1 });
      users = (list?.users || []).map(x => x.id);
    }
  } else users = [await requireUser(req)];

  const since = body.since ? Date.parse(body.since + 'T00:00:00Z') : Date.now() - (body.days || 7) * 86400000;
  const until = body.until ? Date.parse(body.until + 'T00:00:00Z') : undefined;
  const result: Record<string, unknown> = {};
  // Nur neu zusammenführen (z. B. nach dem Sheet-Import), ohne Strava/WHOOP abzufragen
  if (body.remerge_only && body.since && body.until && !cron) {
    const days: string[] = [];
    for (let d = body.since; d < body.until; d = addDays(d, 1)) days.push(d);
    result.sessions = await remerge(db, users[0], days);
    return json({ ok: true, result });
  }
  for (const u of users) {
    const { data: conns } = await db.from('connections').select('provider').eq('user_id', u);
    const have = new Set((conns || []).map((c: { provider: string }) => c.provider));
    if (garminKey()) have.add('garmin');
    for (const [p, fn] of [['strava', syncStrava], ['whoop', syncWhoop], ['garmin', syncGarmin]] as const) {
      if (!have.has(p) || (body.provider && body.provider !== p)) continue;
      try { result[p] = await fn(db, u, since, until); }
      catch (e) { result[p] = `Fehler: ${(e as Error).message}`; await log(db, u, `${p}-sync`, 'error', { message: String(e) }); }
    }
    // Bestzeiten: fehlende Laufdetails schrittweise nachladen (nicht beim monatsweisen Historien-Import)
    if (have.has('strava') && !body.until && (!body.provider || body.provider === 'strava')) {
      try { result.bestzeiten = await backfillBestEfforts(db, u, cron ? 80 : 30); }
      catch (e) { await log(db, u, 'strava-bestzeiten', 'error', { message: String(e) }); }
    }
  }
  return json({ ok: true, cron, result });
}));
