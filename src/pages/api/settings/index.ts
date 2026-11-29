import type { APIRoute } from "astro";
import { getSetting, setSetting } from "../../../lib/db";
import { aiProvider } from "../../../lib/ai";
import { getPrefs, savePrefs, validate } from "../../../lib/prefs";
import { countSubscriptions, vapidPublicKey } from "../../../lib/webpush";
import { json } from "../../../lib/http";

/** Everything the Settings screen shows. */
export const GET: APIRoute = async () => {
  const [prefs, name, devices, publicKey] = await Promise.all([
    getPrefs(),
    getSetting("owner_name"),
    countSubscriptions(),
    vapidPublicKey(),
  ]);
  return json({ prefs, name: name ?? "", push: { publicKey, devices }, aiProvider: aiProvider() });
};

/** Save a change. Body: any subset of prefs, plus optional `name`. */
export const PUT: APIRoute = async ({ request }) => {
  const body = (await request.json()) as Record<string, unknown>;
  const patch = validate(body);
  await savePrefs(patch);
  if (typeof body.name === "string" && body.name.trim()) await setSetting("owner_name", body.name.trim().slice(0, 60));
  return json({ prefs: await getPrefs(), saved: Object.keys(patch) });
};
