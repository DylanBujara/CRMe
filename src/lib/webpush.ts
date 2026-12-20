/**
 * Web Push (RFC 8291 message encryption + RFC 8292 VAPID), using only WebCrypto — no packages.
 * VAPID keys are generated on first use and stored in the `settings` table, so the owner never
 * has to create or paste any keys. Subscriptions live in the `push_subscriptions` table.
 */
import { db, getGlobal, setGlobal } from "./db";
import { uid } from "./user";
import { b64u, encryptPayload, utf8, type PushSubscriptionJSON } from "./push-crypto";

export type { PushSubscriptionJSON };

export interface PushMessage {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

// ── VAPID keys ──
async function vapidKeys(): Promise<{ publicKey: string; privateKey: CryptoKey }> {
  let jwk = await getGlobal("vapid_private_jwk");
  let pub = await getGlobal("vapid_public");
  if (!jwk || !pub) {
    const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    jwk = JSON.stringify(await crypto.subtle.exportKey("jwk", pair.privateKey));
    pub = b64u((await crypto.subtle.exportKey("raw", pair.publicKey)) as ArrayBuffer);
    await setGlobal("vapid_private_jwk", jwk);
    await setGlobal("vapid_public", pub);
  }
  const privateKey = await crypto.subtle.importKey("jwk", JSON.parse(jwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return { publicKey: pub, privateKey };
}

export async function vapidPublicKey() {
  return (await vapidKeys()).publicKey;
}

async function vapidHeader(endpoint: string): Promise<string> {
  const { publicKey, privateKey } = await vapidKeys();
  const subject = (await getGlobal("app_origin")) ?? "https://crme.workers.dev";
  const header = b64u(utf8(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(
    utf8(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })),
  );
  // WebCrypto ECDSA signatures are already in the raw r||s form JWTs need.
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privateKey, utf8(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

// ── Subscriptions ──
export async function saveSubscription(sub: PushSubscriptionJSON, userAgent: string) {
  await db()
    .prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_id = excluded.user_id`,
    )
    .bind(uid(), sub.endpoint, sub.keys.p256dh, sub.keys.auth, userAgent.slice(0, 200))
    .run();
}

export async function deleteSubscription(endpoint: string) {
  await db().prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(endpoint, uid()).run();
}

export async function countSubscriptions() {
  const row = await db().prepare("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?").bind(uid()).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Sends a notification to every device of the signed-in account. Removes subscriptions the browser has revoked. */
export async function sendToAll(msg: PushMessage): Promise<{ sent: number; failed: number }> {
  const { results } = await db()
    .prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?")
    .bind(uid())
    .all<{ endpoint: string; p256dh: string; auth: string }>();
  let sent = 0;
  let failed = 0;
  const body = utf8(JSON.stringify(msg));
  for (const r of results) {
    const sub = { endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } };
    try {
      const res = await fetch(sub.endpoint, {
        method: "POST",
        headers: {
          Authorization: await vapidHeader(sub.endpoint),
          "Content-Encoding": "aes128gcm",
          "Content-Type": "application/octet-stream",
          TTL: "86400",
          Urgency: "normal",
        },
        body: await encryptPayload(sub, body),
      });
      if (res.ok) sent++;
      else {
        failed++;
        console.warn("Push failed", res.status, await res.text());
        if (res.status === 404 || res.status === 410) await deleteSubscription(sub.endpoint);
      }
    } catch (err) {
      failed++;
      console.error("Push error", err);
    }
  }
  return { sent, failed };
}
