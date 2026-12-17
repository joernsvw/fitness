// Gemeinsame Hilfen für alle Edge Functions.
import { createClient, SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

export const env = (k: string, fallback?: string): string => {
  const v = Deno.env.get(k) ?? fallback;
  if (v == null) throw new Error(`Secret ${k} fehlt`);
  return v;
};

function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS');   // neues Schlüsselformat
  if (keys) { const parsed = JSON.parse(keys); return parsed.default ?? Object.values(parsed)[0] as string; }
  throw new Error('Kein Service-Key verfügbar');
}

export const admin = (): SupabaseClient => createClient(env('SUPABASE_URL'), serviceKey(), { auth: { persistSession: false } });

export const FUNCTIONS_URL = () => `${env('SUPABASE_URL')}/functions/v1`;

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** Eingeloggten Nutzer aus dem Authorization-Header bestimmen. */
export async function requireUser(req: Request): Promise<string> {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new HttpError(401, 'Nicht angemeldet');
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Nicht angemeldet');
  return data.user.id;
}

/**
 * Nächtlicher Abgleich aus GitHub Actions. Verglichen wird der SHA-256 des GitHub-Secrets APP_SECRET:
 * die Supabase-CLI liest `KEY=wert` wie eine .env-Zeile (Anführungszeichen, #, Leerzeichen), dadurch kann der
 * Klartext in Supabase anders ankommen als in GitHub. Der Hex-Hash übersteht das unverändert.
 * true = gültiger Cron-Aufruf, false = kein Cron-Header; falscher Header → 403.
 */
export async function isCron(req: Request): Promise<boolean> {
  const sent = (req.headers.get('x-app-secret-sha256') || '').trim().toLowerCase();
  const plain = req.headers.get('x-app-secret');
  if (!sent && !plain) return false;
  const expected = (Deno.env.get('APP_SECRET_SHA256') || '').trim().toLowerCase();
  const ownHash = await sha256Hex(env('APP_SECRET'));
  const ok = sent ? sent === expected || sent === ownHash : plain === env('APP_SECRET');
  if (!ok) throw new HttpError(403, 'Cron-Schlüssel passt nicht. Edge Functions neu deployen, damit APP_SECRET_SHA256 gesetzt wird.');
  return true;
}
async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
    try { return await fn(req); }
    catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      console.error(e);
      return json({ error: (e as Error).message }, status);
    }
  };
}

// ---------- HMAC (OAuth-State, Webhook-Signaturen) ----------
const enc = new TextEncoder();
async function hmac(keyStr: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(keyStr), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const b64url = (s: string) => btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64url = (s: string) => atob(s.replace(/-/g, '+').replace(/_/g, '/'));

export async function hmacBase64(key: string, data: string) { return b64(await hmac(key, data)); }

/** Signierter OAuth-State: wer verbindet, wohin danach zurück. 15 min gültig. */
export async function makeState(payload: { u: string; r: string }) {
  const body = b64url(JSON.stringify({ ...payload, t: Date.now() }));
  const sig = (await hmacBase64(env('APP_SECRET'), body)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);
  return `${body}.${sig}`;
}
export async function readState(state: string | null): Promise<{ u: string; r: string }> {
  if (!state || !state.includes('.')) throw new HttpError(400, 'Ungültiger State');
  const [body, sig] = state.split('.');
  const expect = (await hmacBase64(env('APP_SECRET'), body)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);
  if (sig !== expect) throw new HttpError(400, 'State-Signatur falsch');
  const p = JSON.parse(unb64url(body));
  if (Date.now() - p.t > 15 * 60 * 1000) throw new HttpError(400, 'Login abgelaufen, bitte nochmal verbinden');
  return p;
}

/** Zurück zur App, mit Ergebnis im Hash. Nur auf die eigene GitHub-Pages-Seite. */
export function backToApp(returnTo: string, result: string) {
  const allowed = (Deno.env.get('APP_URL') || 'https://joernsvw.github.io/fitness/');
  const base = returnTo && (returnTo.startsWith(allowed) || returnTo.startsWith('http://localhost')) ? returnTo.split('#')[0] : allowed;
  return Response.redirect(`${base}#/mehr?${result}`, 302);
}

export async function log(db: SupabaseClient, user_id: string | null, kind: string, status: 'ok' | 'error', detail: unknown) {
  await db.from('sync_log').insert({ user_id, kind, status, detail });
}
