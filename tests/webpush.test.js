import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptPayload, generateVapid, vapidAuth, sendPush, b64u, unb64u } from '../js/lib/webpush.js';
import { eveningMessage, berlinHour } from '../js/lib/reminders.js';

/** Gegenrichtung von RFC 8291 (wie der Browser entschlüsselt), um encryptPayload zu prüfen */
function decrypt(body, ua, auth) {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), cipher = body.subarray(21 + idlen);
  const ecdh = ua.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdh, auth, info, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2);   // Trenner des letzten Datensatzes
  return plain.subarray(0, -1).toString();
}

test('Verschlüsselung aes128gcm lässt sich wie im Browser entschlüsseln', async () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const body = Buffer.from(await encryptPayload('{"title":"Grüße"}', { p256dh: b64u(ua.getPublicKey()), auth: b64u(auth) }));
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(decrypt(body, ua, auth), '{"title":"Grüße"}');
});

test('VAPID-JWT ist gültig signiert und richtet sich an den Push-Dienst', async () => {
  const v = await generateVapid();
  assert.equal(unb64u(v.publicKey).length, 65);
  const h = await vapidAuth('https://web.push.apple.com/abc', v, 'https://joernsvw.github.io/fitness/', Date.UTC(2027, 0, 1));
  const [, t, k] = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, v.publicKey);
  const [hd, cl, sig] = t.split('.');
  const claims = JSON.parse(Buffer.from(unb64u(cl)).toString());
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.exp, Date.UTC(2027, 0, 1) / 1000 + 12 * 3600);
  const raw = unb64u(v.publicKey);
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${cl}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(unb64u(sig))));
});

test('sendPush: Header und abgelaufene Abos', async () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } };
  let seen;
  const r = await sendPush(sub, { title: 'x' }, await generateVapid(), 'https://joernsvw.github.io/fitness/', { fetchFn: async (url, init) => { seen = init; return { ok: false, status: 410 }; } });
  assert.deepEqual(r, { ok: false, status: 410, gone: true });
  assert.equal(seen.headers['Content-Encoding'], 'aes128gcm');
  assert.match(seen.headers.Authorization, /^vapid t=/);
});

test('Abend-Erinnerung nur, wenn heute nichts eingetragen ist', () => {
  assert.equal(eveningMessage({ sessions: 1 }), null);
  assert.equal(eveningMessage({ status: 'krank' }), null);
  assert.equal(eveningMessage({}).title, 'Noch kein Training heute');
  assert.match(eveningMessage({ planned: [{ title: 'Lauf locker 8 km', status: 'geplant' }, { title: 'Kraft', status: 'abgesagt' }] }).body, /Geplant war: Lauf locker 8 km\./);
});

test('Berliner Stunde für Winter- und Sommerzeit', () => {
  assert.equal(berlinHour(new Date('2027-01-15T20:00:00Z')), 21);
  assert.equal(berlinHour(new Date('2027-07-15T19:00:00Z')), 21);
});
