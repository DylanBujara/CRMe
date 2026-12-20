import type { APIRoute } from "astro";
import { authUrl, gcalConfigured } from "../../../lib/gcal";

/** Settings → "Connect Google Calendar": sends this person to Google's sign-in page. */
export const GET: APIRoute = async ({ url, redirect }) => {
  if (!gcalConfigured()) return redirect("/?gcal=notready#gcal", 302);
  return redirect(await authUrl(url.origin), 302);
};
