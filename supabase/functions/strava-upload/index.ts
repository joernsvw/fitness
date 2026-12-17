// Rolle-Training als TCX zu Strava hochladen. Body: { id: rolle_workouts.id } → { status, activity_id? }
// Der Strava-Rücklauf (Webhook/Sync) wird über die Startzeit mit der Rolle-Einheit zusammengeführt.
import { admin, handle, json, requireUser, HttpError, log } from '../_shared/env.ts';
import { stravaApi, stravaToken } from '../_shared/strava.ts';
import { buildTCX, fromRow, tcxName } from '../_shared/lib/rolle.js';

Deno.serve(handle(async req => {
  const u = await requireUser(req);
  const db = admin();
  const body = await req.json().catch(() => ({}));
  const { data: row } = await db.from('rolle_workouts').select('*').eq('user_id', u).eq('id', String(body.id || '')).maybeSingle();
  if (!row) throw new HttpError(404, 'Training nicht gefunden');
  if (row.strava_activity_id) return json({ status: 'schon hochgeladen', activity_id: row.strava_activity_id });
  const { data: conn } = await db.from('connections').select('scope').eq('user_id', u).eq('provider', 'strava').maybeSingle();
  if (!conn) throw new HttpError(409, 'Strava ist noch nicht verbunden (Mehr → Strava). Bis dahin als TCX speichern.');
  if (conn.scope && !String(conn.scope).includes('activity:write')) throw new HttpError(409, 'Strava ohne Schreibrecht verbunden. Strava trennen und neu verbinden.');

  const token = await stravaToken(db, u);
  const w = fromRow(row);
  let up = row.strava_upload_id ? await stravaApi(`/uploads/${row.strava_upload_id}`, token) : null;
  if (!up) {
    const form = new FormData();
    form.append('file', new Blob([buildTCX(w)], { type: 'application/xml' }), tcxName(w));
    form.append('data_type', 'tcx');
    form.append('name', 'Indoor Fahrrad');
    form.append('trainer', '1');
    form.append('external_id', `rolle-${w.start}`);
    up = await stravaApi('/uploads', token, { method: 'POST', body: form });
    await db.from('rolle_workouts').update({ strava_upload_id: String(up.id_str || up.id) }).eq('id', row.id);
  }
  // Strava verarbeitet asynchron: ein paar Sekunden nachfragen
  for (let i = 0; i < 6 && !up.activity_id && !up.error; i++) {
    await new Promise(r => setTimeout(r, 2000));
    up = await stravaApi(`/uploads/${up.id_str || up.id}`, token);
  }
  if (up.error) {
    const dup = String(up.error).match(/duplicate of .*?(\d{6,})/i);
    if (dup) {
      await db.from('rolle_workouts').update({ strava_activity_id: dup[1] }).eq('id', row.id);
      return json({ status: 'war schon auf Strava', activity_id: dup[1] });
    }
    await log(db, u, 'strava-upload', 'error', { message: up.error });
    throw new HttpError(422, `Strava: ${up.error}`);
  }
  if (up.activity_id) {
    await db.from('rolle_workouts').update({ strava_activity_id: String(up.activity_id) }).eq('id', row.id);
    await log(db, u, 'strava-upload', 'ok', { activity_id: up.activity_id });
    return json({ status: 'hochgeladen', activity_id: String(up.activity_id) });
  }
  return json({ status: 'wird verarbeitet' });
}));
