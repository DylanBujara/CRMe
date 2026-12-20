import type { APIRoute } from "astro";
import { accountExists, AUTH_COOKIE, cookieOptions, createAccount } from "../../lib/auth";
import { savePrefs, validate } from "../../lib/prefs";

/** Create the owner account — only works once, while no account exists yet. */
export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  if (await accountExists()) return redirect("/login?error=exists");
  const form = await request.formData();
  const name = String(form.get("name") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  if (!name) return redirect("/login?error=name");
  if (password.length < 8) return redirect("/login?error=short");
  if (password !== confirm) return redirect("/login?error=match");
  cookies.set(AUTH_COOKIE, await createAccount(name, password), cookieOptions);
  const city = String(form.get("city") ?? "").trim();
  if (city) await savePrefs(validate({ home_city: city }));
  return redirect("/");
};
