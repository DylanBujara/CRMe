import type { APIRoute } from "astro";
import { runDailyNudges } from "../../lib/nudges";
import { json } from "../../lib/http";

/** Called when the app opens. Creates the bot's check-in messages at most once per day. */
export const POST: APIRoute = async ({ url }) => {
  const created = await runDailyNudges(url.searchParams.get("force") === "1");
  return json({ created });
};
