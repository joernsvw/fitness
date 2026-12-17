// Garmin & Uhr-Workouts für die App (eingeloggt).
// { action: 'status' } → { garmin: { eingerichtet, gueltig_bis }, intervals: { eingerichtet } }
// { action: 'expiry', date: 'YYYY-MM-DD' } → Ablaufdatum des Garmin-Schlüssels setzen
// { action: 'workouts', from?, to? } → geplante Workouts bei Intervals.icu (Standard: heute bis +14 Tage)
// { action: 'create', datum, name, sport, beschreibung, uhrzeit? } / { action: 'delete', id }
import { admin, handle, json, requireUser, HttpError } from '../_shared/env.ts';
import { garminKey, ensureGarminConnection } from '../_shared/garmin.ts';
import { intervalsConfigured, listWorkouts, createWorkout, deleteWorkout } from '../_shared/intervals.ts';
import { localDay, addDays } from '../_shared/lib/dates.js';

const isDay = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

Deno.serve(handle(async req => {
  const db = admin();
  const user = await requireUser(req);
  const body = await req.json().catch(() => ({}));
  switch (body.action) {
    case 'status': {
      const gueltig_bis = garminKey() ? await ensureGarminConnection(db, user) : null;
      return json({ garmin: { eingerichtet: !!garminKey(), gueltig_bis }, intervals: { eingerichtet: intervalsConfigured() } });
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
    case 'create': return json({ workout: await createWorkout(body) });
    case 'delete': return json(await deleteWorkout(body.id));
    default: throw new HttpError(400, 'Unbekannte Aktion');
  }
}));
