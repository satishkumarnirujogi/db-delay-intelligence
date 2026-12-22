// Web Push without a library: message encryption (RFC 8291) and the sender's signature (VAPID, RFC 8292).
const text = new TextEncoder(), P256 = { name: "ECDH", namedCurve: "P-256" };
export const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
async function hkdf(secret, salt, info, length) {
  const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/** Only the phone's browser can read the result. The last two arguments are fixed in tests only. */
export async function encrypt(keys, message, salt = crypto.getRandomValues(new Uint8Array(16)), pair = null) {
  pair ??= await crypto.subtle.generateKey(P256, true, ["deriveBits"]);
  const theirs = unb64(keys.p256dh), mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, P256, false, []) }, pair.privateKey, 256);
  const secret = await hkdf(shared, unb64(keys.auth), join(text.encode("WebPush: info\0"), theirs, mine), 32);
  const key = await crypto.subtle.importKey("raw", await hkdf(secret, salt, text.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(secret, salt, text.encode("Content-Encoding: nonce\0"), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(text.encode(message), new Uint8Array([2]))));
  return join(salt, new Uint8Array([0, 0, 16, 0, mine.length]), mine, body);
}

export async function newKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { public: b64(await crypto.subtle.exportKey("raw", pair.publicKey)), private: await crypto.subtle.exportKey("jwk", pair.privateKey) };
}
async function signature(endpoint, keys, contact) {
  const part = (x) => b64(text.encode(JSON.stringify(x)));
  const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: contact })}`;
  const key = await crypto.subtle.importKey("jwk", keys.private, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return `vapid t=${head}.${b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text.encode(head)))}, k=${keys.public}`;
}

/** ok: accepted. gone: the push service says this address no longer exists. why: its answer, for the log. */
export async function push(sub, message, keys, contact, ttl = 1800) {
  let reply;
  try {
    reply = await fetch(sub.endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { Authorization: await signature(sub.endpoint, keys, contact), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: String(ttl), Urgency: "high" },
      body: await encrypt(sub, JSON.stringify(message)),
    });
  } catch (e) { return { ok: false, gone: false, why: String(e) }; }
  const why = `${reply.status} ${(await reply.text().catch(() => "")).slice(0, 200)}`;
  return { ok: reply.ok, gone: reply.status === 404 || reply.status === 410, why };
}
