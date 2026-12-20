import type { APIRoute } from "astro";
import { finishAuth, gcalConfigured } from "../../../lib/gcal";

/** Google sends the person back here after they allow (or refuse) access. Then back to Settings. */
export const GET: APIRoute = async ({ url, redirect }) => {
  const code = url.searchParams.get("code");
  if (!gcalConfigured() || !code) return redirect("/?gcal=cancelled#gcal", 302);
  const err = await finishAuth(code, url.searchParams.get("state") ?? "", url.origin);
  return redirect(err ? `/?gcal=error&msg=${encodeURIComponent(err)}#gcal` : "/?gcal=connected#gcal", 302);
};
