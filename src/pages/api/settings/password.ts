import type { APIRoute } from "astro";
import { AUTH_COOKIE, changePassword, checkPassword, cookieOptions } from "../../../lib/auth";
import { json } from "../../../lib/http";

/** Body: { current, next } — checks the current password, sets the new one, signs out other devices. */
export const POST: APIRoute = async ({ request, cookies }) => {
  const { current, next } = (await request.json()) as { current?: string; next?: string };
  if (!(await checkPassword(String(current ?? "")))) return json({ error: "Your current password is wrong." }, 400);
  if (String(next ?? "").length < 8) return json({ error: "New password must be at least 8 characters." }, 400);
  cookies.set(AUTH_COOKIE, await changePassword(String(next)), cookieOptions);
  return json({ ok: true });
};
