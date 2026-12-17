// Google Sheets über einen Service Account. Der Account hat nur Zugriff auf das eine Sheet, das Jörn mit ihm teilt.
// Secret GOOGLE_SERVICE_ACCOUNT_B64 = Base64 der JSON-Schlüsseldatei (Base64, weil die Supabase-CLI Secrets wie
// .env-Zeilen auswertet und Anführungszeichen/Zeilenumbrüche im JSON sonst verändert ankommen).
import { env, HttpError } from './env.ts';

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const enc = new TextEncoder();
const b64url = (b: Uint8Array | string) =>
  btoa(typeof b === 'string' ? b : String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let cached: { token: string; exp: number } | null = null;

function serviceAccount(): { client_email: string; private_key: string } {
  const raw = Deno.env.get('GOOGLE_SERVICE_ACCOUNT_B64');
  if (!raw) throw new HttpError(409, 'Google-Backup ist noch nicht eingerichtet (GitHub-Secret GOOGLE_SERVICE_ACCOUNT fehlt).');
  const sa = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(raw.trim()), c => c.charCodeAt(0))));
  if (!sa.client_email || !sa.private_key) throw new Error('Service-Account-Datei unvollständig');
  return sa;
}

export function serviceEmail() { return serviceAccount().client_email; }

async function accessToken(): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token;
  const sa = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600
  }))}`;
  const pem = sa.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), c => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(unsigned)));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` })
  });
  const j = await res.json();
  if (!res.ok) throw new Error(`Google-Anmeldung fehlgeschlagen: ${j.error_description || j.error || res.status}`);
  cached = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cached.token;
}

/** Aufruf der Sheets API v4 für das konfigurierte Sheet. path beginnt mit '' (Metadaten), '/values…' oder ':batchUpdate'. */
export async function sheetsApi(path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}) {
  const id = env('GOOGLE_SHEET_ID');
  const q = init.query ? '?' + new URLSearchParams(init.query) : '';
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${id}${path}${q}`, {
    method: init.method || 'GET',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 403 || res.status === 404) {
    throw new HttpError(409, `Kein Zugriff aufs Sheet. Bitte das Sheet mit ${serviceEmail()} als Bearbeiter teilen.`);
  }
  if (!res.ok) throw new Error(`Google Sheets ${res.status}: ${j.error?.message || ''}`);
  return j;
}
