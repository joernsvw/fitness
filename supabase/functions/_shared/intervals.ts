// Intervals.icu: geplante Workouts anlegen/auflisten/löschen. Intervals schickt sie an Garmin Connect und die Uhr.
// Secrets: INTERVALS_API_KEY, INTERVALS_ATHLETE_ID (z. B. i123456). Basic-Auth mit Benutzer „API_KEY".
import { intervalsEvent, intervalsSummary } from './lib/garmin.js';

const BASE = 'https://intervals.icu/api/v1';
export const intervalsConfigured = () => !!(Deno.env.get('INTERVALS_API_KEY') && Deno.env.get('INTERVALS_ATHLETE_ID'));

async function call(method: string, path: string, body?: unknown) {
  if (!intervalsConfigured()) throw new Error('Intervals.icu ist noch nicht eingerichtet (GitHub-Secrets INTERVALS_API_KEY und INTERVALS_ATHLETE_ID).');
  const athlete = Deno.env.get('INTERVALS_ATHLETE_ID')!.trim();
  const auth = 'Basic ' + btoa(`API_KEY:${Deno.env.get('INTERVALS_API_KEY')!.trim()}`);
  const res = await fetch(`${BASE}/athlete/${encodeURIComponent(athlete)}${path}`, {
    method, headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error(`Intervals.icu lehnt den Schlüssel ab (${res.status}).`);
  if (!res.ok) throw new Error(`Intervals.icu ${res.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

/** Workout anlegen. input: { datum, name, sport, beschreibung, uhrzeit? } */
export async function createWorkout(input: Record<string, unknown>) {
  const ev = intervalsEvent(input as Parameters<typeof intervalsEvent>[0]);
  return intervalsSummary(await call('POST', '/events', ev));
}

/** Geplante Workouts im Zeitraum (YYYY-MM-DD, inklusiv) */
export async function listWorkouts(from: string, to: string) {
  const list = await call('GET', `/events?oldest=${from}&newest=${to}&category=WORKOUT`);
  return ((list || []) as Record<string, unknown>[]).map(intervalsSummary);
}

export async function deleteWorkout(id: string | number) {
  if (!/^\d+$/.test(String(id))) throw new Error('Ungültige Workout-ID');
  await call('DELETE', `/events/${id}`);
  return { geloescht: String(id) };
}
