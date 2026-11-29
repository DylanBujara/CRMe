import type { APIRoute } from "astro";
import { AUTH_COOKIE, checkPassword, cookieOptions, expectedToken } from "../../lib/auth";

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const form = await request.formData();
  if (!(await checkPassword(String(form.get("password") ?? "")))) return redirect("/login?error=wrong");
  cookies.set(AUTH_COOKIE, (await expectedToken())!, cookieOptions);
  return redirect("/");
};
