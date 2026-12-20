import type { APIRoute } from "astro";
import { authUrl, gcalConfigured } from "../../../lib/gcal";
import { json } from "../../../lib/http";

/**
 * The Google sign-in page for this account. `?json=1` → { url } (the app fetches it first, then opens it in the SAME
 * tap — on iPhone the sign-in runs in a separate sheet without CRMe's login cookie, so it can't come here itself).
 */
export const GET: APIRoute = async ({ url, redirect }) => {
  const asJson = url.searchParams.has("json");
  if (!gcalConfigured()) return asJson ? json({ error: "not configured" }, 400) : redirect("/?gcal=notready", 302);
  const to = await authUrl(url.origin);
  return asJson ? json({ url: to }) : redirect(to, 302);
};
