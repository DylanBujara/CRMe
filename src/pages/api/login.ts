import type { APIRoute } from "astro";
import { AUTH_COOKIE, checkLogin, cleanEmail, cookieOptions, isLocked, newSession } from "../../lib/auth";

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const form = await request.formData();
  const email = cleanEmail(form.get("email"));
  if (await isLocked(email)) return redirect("/login?from=welcome&error=locked");
  const user = await checkLogin(email, String(form.get("password") ?? ""));
  if (!user) return redirect("/login?from=welcome&error=wrong");
  cookies.set(AUTH_COOKIE, await newSession(user.id, request.headers.get("user-agent") ?? ""), cookieOptions);
  return redirect("/");
};
