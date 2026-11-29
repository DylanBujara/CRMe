import type { APIRoute } from "astro";
import { setSetting } from "../../../lib/db";
import { deleteSubscription, saveSubscription, type PushSubscriptionJSON } from "../../../lib/webpush";
import { json } from "../../../lib/http";

/** Turn notifications on for this device. Body: the browser's PushSubscription (toJSON()). */
export const POST: APIRoute = async ({ request, url }) => {
  const sub = (await request.json()) as PushSubscriptionJSON;
  if (!sub?.endpoint?.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth) {
    return json({ error: "Invalid subscription" }, 400);
  }
  await saveSubscription(sub, request.headers.get("user-agent") ?? "");
  await setSetting("app_origin", url.origin); // used as the contact in notification requests
  return json({ ok: true });
};

/** Turn notifications off for this device. Body: { endpoint } */
export const DELETE: APIRoute = async ({ request }) => {
  const { endpoint } = (await request.json()) as { endpoint?: string };
  if (endpoint) await deleteSubscription(endpoint);
  return json({ ok: true });
};
