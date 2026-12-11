// WHOOP verbinden (gleiches Muster wie strava-auth).
import { admin, env, handle, json, requireUser, makeState, readState, backToApp, FUNCTIONS_URL, log } from '../_shared/env.ts';
import { WHOOP_AUTH, WHOOP_SCOPES, whoopTokenRequest, whoopApi, syncWhoop, whoopToken } from '../_shared/whoop.ts';

Deno.serve(handle(async req => {
  const db = admin();
  const redirect = `${FUNCTIONS_URL()}/whoop-auth`;
  if (req.method === 'POST') {
    const userId = await requireUser(req);
    const body = await req.json().catch(() => ({}));
    if (body.action === 'disconnect') {
      try {
        const token = await whoopToken(db, userId);
        await fetch('https://api.prod.whoop.com/developer/v2/user/access', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      } catch (_) { /* trotzdem lokal trennen */ }
      await db.from('connections').delete().eq('user_id', userId).eq('provider', 'whoop');
      return json({ ok: true });
    }
    const state = await makeState({ u: userId, r: body.return_to || '' });
    const q = new URLSearchParams({ client_id: env('WHOOP_CLIENT_ID'), response_type: 'code', scope: WHOOP_SCOPES, redirect_uri: redirect, state });
    return json({ url: `${WHOOP_AUTH}?${q}` });
  }

  const url = new URL(req.url);
  const st = await readState(url.searchParams.get('state'));
  if (url.searchParams.get('error')) return backToApp(st.r, 'whoop=abgebrochen');
  const t = await whoopTokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code') || '', redirect_uri: redirect });
  const profile = await whoopApi('/v2/user/profile/basic', t.access_token).catch(() => null);
  await db.from('connections').upsert({
    user_id: st.u, provider: 'whoop', athlete_id: profile?.user_id != null ? String(profile.user_id) : null,
    access_token: t.access_token, refresh_token: t.refresh_token,
    expires_at: new Date(Date.now() + t.expires_in * 1000).toISOString(), scope: t.scope, connected_at: new Date().toISOString()
  }, { onConflict: 'user_id,provider' });
  await log(db, st.u, 'whoop-connect', 'ok', { athlete: profile?.user_id });
  // Beim Verbinden nur die letzten 30 Tage; den Rest holt „Verlauf importieren" monatsweise.
  const since = Date.now() - 30 * 86400000;
  // @ts-ignore
  EdgeRuntime.waitUntil(syncWhoop(db, st.u, since).catch(e => log(db, st.u, 'whoop-sync', 'error', { message: String(e) })));
  return backToApp(st.r, 'whoop=verbunden');
}));
