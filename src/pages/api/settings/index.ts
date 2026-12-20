import type { APIRoute } from "astro";
import { db } from "../../../lib/db";
import { currentUser } from "../../../lib/user";
import { usageToday } from "../../../lib/limits";
import { AI_NAMES, currentEngine, engineReady } from "../../../lib/ai";
import { getPrefs, savePrefs, validate } from "../../../lib/prefs";
import { countSubscriptions, vapidPublicKey } from "../../../lib/webpush";
import { json } from "../../../lib/http";

/** Everything the Settings screen shows. */
export const GET: APIRoute = async () => {
  const me = currentUser();
  const [prefs, devices, publicKey, engine, usage] = await Promise.all([
    getPrefs(),
    countSubscriptions(),
    vapidPublicKey(),
    currentEngine(),
    usageToday(),
  ]);
  const ai = {
    active: engine, // what's really running now (after any fallback)
    activeName: engine ? AI_NAMES[engine] : "Not connected",
    ready: { llama: engineReady("llama"), gpt_oss: engineReady("gpt_oss"), claude: engineReady("claude"), openai: engineReady("openai") },
  };
  return json({ prefs, name: me.name, email: me.email, isAdmin: !!me.is_admin, usage, push: { publicKey, devices }, ai });
};

/** Save a change. Body: any subset of prefs, plus optional `name`. */
export const PUT: APIRoute = async ({ request }) => {
  const body = (await request.json()) as Record<string, unknown>;
  const patch = validate(body);
  await savePrefs(patch);
  if (typeof body.name === "string" && body.name.trim()) {
    await db().prepare("UPDATE users SET name = ? WHERE id = ?").bind(body.name.trim().slice(0, 60), currentUser().id).run();
  }
  return json({ prefs: await getPrefs(), saved: Object.keys(patch) });
};
