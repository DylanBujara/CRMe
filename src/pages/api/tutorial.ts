import type { APIRoute } from "astro";
import { setSetting } from "../../lib/db";
import { json } from "../../lib/http";

/** The first-use tutorial was finished or skipped — never show it again for this account. */
export const POST: APIRoute = async () => {
  await setSetting("tutorial_done", new Date().toISOString());
  return json({ ok: true });
};
