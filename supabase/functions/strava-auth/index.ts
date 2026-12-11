// Strava verbinden.
// POST (App, eingeloggt): { return_to } → { url } zur Strava-Freigabe
// GET  (Strava-Redirect): ?code&state → Tokens speichern, Webhook-Abo sicherstellen, Jahr importieren, zurück zur App
// POST { action: 'disconnect' } → Token widerrufen, Verbindung löschen
import { admin, env, handle, json, requireUser, makeState, readState, backToApp, FUNCTIONS_URL, log } from '../_shared/env.ts';
import { exchangeCode, ensureStravaSubscription, syncStrava, stravaToken } from '../_shared/strava.ts';

Deno.serve(handle(async req => {
  const db = admin();
  if (req.method === 'POST') {
    const userId = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    if (body.action === 'disconnect') {
      try {
        const token = await stravaToken(db, userId);
        await fetch('https://www.strava.com/oauth/revoke', {
          method: 'POST',
          headers: { Authorization: 'Basic ' + btoa(`${env('STRAVA_CLIENT_ID')}:${env('STRAVA_CLIENT_SECRET')}`), 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token })
        });
      } catch (_) { /* trotzdem lokal trennen */ }
      await db.from('connections').delete().eq('user_id', userId).eq('provider', 'strava');
      return json({ ok: true });
    }
    const state = await makeState({ u: userId, r: body.return_to || '' });
    const q = new URLSearchParams({
      client_id: env('STRAVA_CLIENT_ID'), response_type: 'code', approval_prompt: 'auto',
      scope: 'read,activity:read_all,activity:write', redirect_uri: `${FUNCTIONS_URL()}/strava-auth`, state
    });
    return json({ url: `https://www.strava.com/oauth/authorize?${q}` });
  }

  const url = new URL(req.url);
  const st = await readState(url.searchParams.get('state'));
  if (url.searchParams.get('error')) return backToApp(st.r, 'strava=abgebrochen');
  const t = await exchangeCode(url.searchParams.get('code') || '');
  await db.from('connections').upsert({
    user_id: st.u, provider: 'strava', athlete_id: String(t.athlete?.id ?? ''),
    access_token: t.access_token, refresh_token: t.refresh_token,
    expires_at: new Date(t.expires_at * 1000).toISOString(), scope: url.searchParams.get('scope'), connected_at: new Date().toISOString()
  }, { onConflict: 'user_id,provider' });
  const sub = await ensureStravaSubscription(`${FUNCTIONS_URL()}/strava-webhook`);
  await log(db, st.u, 'strava-connect', 'ok', { subscription: sub });
  // Import ab 1.1. des Vorjahres im Hintergrund, damit Heatmap und Vergleich sofort Daten haben
  // Beim Verbinden nur die letzten 30 Tage; den Rest holt „Verlauf importieren" monatsweise.
  const since = Date.now() - 30 * 86400000;
  // @ts-ignore EdgeRuntime gibt es nur in Supabase
  EdgeRuntime.waitUntil(syncStrava(db, st.u, since).catch(e => log(db, st.u, 'strava-sync', 'error', { message: String(e) })));
  return backToApp(st.r, 'strava=verbunden');
}));
