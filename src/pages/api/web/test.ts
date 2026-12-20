import type { APIRoute } from "astro";
import { hasWebSearch, webSearch } from "../../../lib/happenings";
import { getPrefs, localNow } from "../../../lib/prefs";
import { setSetting } from "../../../lib/db";
import { json } from "../../../lib/http";

/** Settings → AI → "Test web search": one real Tavily search for the owner's city (result saved as `last_web_test`). */
export const POST: APIRoute = async () => {
  if (!hasWebSearch()) return json({ ok: false, message: "Not connected — add TAVILY_API_KEY in Cloudflare (see below)." });
  const prefs = await getPrefs();
  const city = prefs.home_city || "Toronto";
  const month = new Date(`${localNow(prefs.timezone).date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const started = Date.now();
  try {
    // A fresh search (not from the cache) so the key itself is tested
    const q = `things to do in ${city} this weekend ${month} ${Math.random().toString(36).slice(2, 5)}`;
    const results = await webSearch(q, "general", false, true);
    const out = { ok: results.length > 0, ms: Date.now() - started, count: results.length, titles: results.slice(0, 3).map((r) => r.title),
      message: results.length ? `Found ${results.length} results for ${city}, e.g. “${results[0].title}”` : "The search worked but found nothing — try again later." };
    await setSetting("last_web_test", JSON.stringify({ at: new Date().toISOString(), ...out }));
    return json(out);
  } catch (err) {
    const message = String((err as Error).message ?? err).slice(0, 200);
    await setSetting("last_web_test", JSON.stringify({ at: new Date().toISOString(), ok: false, message }));
    return json({ ok: false, message });
  }
};
