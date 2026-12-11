// Sessions für einen Zeitraum neu aufbauen: Rohaktivitäten laden, zusammenführen, speichern.
// Gesperrte Sessions (manuell getrennt/zusammengeführt) bleiben unangetastet.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { buildSessions } from './lib/merge.js';
import { addDays } from './lib/dates.js';

export async function remerge(db: SupabaseClient, userId: string, days: string[]) {
  if (!days.length) return 0;
  const sorted = [...new Set(days)].sort();
  const from = addDays(sorted[0], -1), to = addDays(sorted[sorted.length - 1], 1);
  // Zeitfenster großzügig (UTC), Tag-Zuordnung passiert in buildSessions
  const fromTs = `${from}T00:00:00+01:00`, toTs = `${addDays(to, 1)}T00:00:00+01:00`;

  const { data: locked } = await db.from('sessions').select('id').eq('user_id', userId).eq('merge_locked', true).gte('day', from).lte('day', to);
  const lockedIds = new Set((locked || []).map((s: { id: string }) => s.id));

  const { data: acts, error } = await db.from('activities')
    .select('id, source, category, subtype, name, start_at, end_at, duration_s, moving_s, distance_m, hr_avg, hr_max, strain, calories, session_id, deleted_at')
    .eq('user_id', userId).gte('start_at', fromTs).lt('start_at', toTs);
  if (error) throw error;
  const free = (acts || []).filter((a: { session_id: string | null }) => !a.session_id || !lockedIds.has(a.session_id));

  // alte, nicht gesperrte Sessions im Fenster entfernen (Aktivitäten verlieren dabei session_id per FK „set null")
  await db.from('sessions').delete().eq('user_id', userId).eq('merge_locked', false).gte('day', from).lte('day', to);
  const freeLive = free.filter((a: { deleted_at: string | null }) => !a.deleted_at);
  const sessions = buildSessions(freeLive);
  for (const s of sessions) {
    const { activities, sources: _src, ...row } = s as Record<string, unknown> & { activities: { id: string }[] };
    const { data: ins, error: e2 } = await db.from('sessions').insert({ ...row, user_id: userId }).select('id').single();
    if (e2) throw e2;
    await db.from('activities').update({ session_id: ins.id }).in('id', activities.map(a => a.id));
  }
  return sessions.length;
}
