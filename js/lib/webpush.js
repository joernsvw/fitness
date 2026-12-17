// Web Push ohne Bibliothek, nur WebCrypto (läuft im Browser-Test, in Node und in den Edge Functions).
// VAPID (RFC 8292): ES256-JWT im Authorization-Header. Verschlüsselung (RFC 8291): aes128gcm, ein Datensatz.

const enc = new TextEncoder();
const subtle = () => globalThis.crypto.subtle;

export function b64u(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = atob(String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

/** Neues VAPID-Schlüsselpaar: öffentlicher Schlüssel (Base64url, 65 Byte roh) + privater als JWK */
export async function generateVapid() {
  const kp = await subtle().generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKey: b64u(await subtle().exportKey('raw', kp.publicKey)),
    privateJwk: await subtle().exportKey('jwk', kp.privateKey)
  };
}

/** Authorization-Header für einen Push-Endpunkt (gültig 12 h). `subject` muss mailto: oder https: sein. */
export async function vapidAuth(endpoint, vapid, subject, now = Date.now()) {
  const header = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = await subtle().importKey('jwk', vapid.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${vapid.publicKey}`;
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/**
 * Nachricht für ein Abo verschlüsseln (Content-Encoding: aes128gcm).
 * @param data Text oder Bytes
 * @param sub { p256dh, auth } aus PushSubscription.toJSON().keys (Base64url)
 * @param fixed nur für Tests: { salt, keyPair }
 */
export async function encryptPayload(data, sub, fixed = {}) {
  const uaPublic = unb64u(sub.p256dh);
  const authSecret = unb64u(sub.auth);
  const salt = fixed.salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  const as = fixed.keyPair || await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await subtle().exportKey('raw', as.publicKey));
  const uaKey = await subtle().importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const plain = concat(typeof data === 'string' ? enc.encode(data) : new Uint8Array(data), new Uint8Array([2]));
  const aes = await subtle().importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, aes, plain));
  const rs = new Uint8Array(4); new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/**
 * Eine Nachricht senden. Ergebnis: { ok, status, gone } – gone = Abo existiert nicht mehr (404/410), löschen.
 */
export async function sendPush(sub, message, vapid, subject, { ttl = 6 * 3600, urgency = 'normal', fetchFn = fetch } = {}) {
  const body = await encryptPayload(JSON.stringify(message), sub.keys);
  const res = await fetchFn(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidAuth(sub.endpoint, vapid, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: urgency
    },
    body
  });
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 };
}
