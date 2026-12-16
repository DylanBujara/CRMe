import type { APIRoute } from "astro";
import { getSetting, setSetting } from "../../../lib/db";
import { AI_NAMES, currentEngine, engineReady } from "../../../lib/ai";
import { getPrefs, savePrefs, validate } from "../../../lib/prefs";
import { countSubscriptions, vapidPublicKey } from "../../../lib/webpush";
import { json } from "../../../lib/http";

/** Everything the Settings screen shows. */
export const GET: APIRoute = async () => {
  const [prefs, name, devices, publicKey, engine] = await Promise.all([
    getPrefs(),
    getSetting("owner_name"),
    countSubscriptions(),
    vapidPublicKey(),
    currentEngine(),
  ]);
  const ai = {
    active: engine, // what's really running now (after any fallback)
    activeName: engine ? AI_NAMES[engine] : "Not connected",
    ready: { llama: engineReady("llama"), gpt_oss: engineReady("gpt_oss"), claude: engineReady("claude"), openai: engineReady("openai") },
  };
  return json({ prefs, name: name ?? "", push: { publicKey, devices }, ai });
};

/** Save a change. Body: any subset of prefs, plus optional `name`. */
export const PUT: APIRoute = async ({ request }) => {
  const body = (await request.json()) as Record<string, unknown>;
  const patch = validate(body);
  await savePrefs(patch);
  if (typeof body.name === "string" && body.name.trim()) await setSetting("owner_name", body.name.trim().slice(0, 60));
  return json({ prefs: await getPrefs(), saved: Object.keys(patch) });
};
