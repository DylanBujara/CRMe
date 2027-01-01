import type { APIRoute } from "astro";
import { AUTH_COOKIE, claimInvite, cleanEmail, cookieOptions, createUser, inviteValid, newSession, userCount, validEmail } from "../../lib/auth";
import { db, seedDefaultGroups } from "../../lib/db";
import { savePrefs, validate } from "../../lib/prefs";
import { asUser } from "../../lib/user";

/**
 * Create an account. The very first account becomes the admin (no invite needed); everyone after that needs an
 * unused invite code (Settings → Advanced). Each new account starts with the default groups and their own settings.
 */
export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const form = await request.formData();
  const invite = String(form.get("invite") ?? "").trim().toUpperCase();
  const back = (error: string) => redirect(`/login?join=1&from=welcome&error=${error}${invite ? `&invite=${encodeURIComponent(invite)}` : ""}`);
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  const email = cleanEmail(form.get("email"));
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  if (!name) return back("name");
  if (!validEmail(email)) return back("email");
  if (password.length < 8) return back("short");
  if (password !== confirm) return back("match");

  const first = (await userCount()) === 0;
  if (!first && !(await inviteValid(invite))) return back("invite");
  if (await db().prepare("SELECT 1 FROM users WHERE email = ?").bind(email).first()) return redirect("/login?from=welcome&error=exists");

  const user = await createUser(email, name, password, first);
  if (!first && !(await claimInvite(invite, user.id))) {
    // Someone used the same code a moment earlier
    await db().prepare("DELETE FROM users WHERE id = ?").bind(user.id).run();
    return back("invite");
  }
  await asUser(user, async () => {
    await seedDefaultGroups();
    const patch: Record<string, unknown> = {};
    const city = String(form.get("city") ?? "").trim();
    if (city) patch.home_city = city;
    const tz = String(form.get("tz") ?? "");
    if (tz) patch.timezone = tz;
    await savePrefs(validate(patch));
  });
  cookies.set(AUTH_COOKIE, await newSession(user.id, request.headers.get("user-agent") ?? ""), cookieOptions);
  // Brand-new account: the welcome tour first, then the app opens with the interactive tutorial
  return redirect("/welcome?tour=1&then=app");
};
