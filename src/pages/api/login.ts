import type { APIRoute } from "astro";
import { AUTH_COOKIE, checkPassword, expectedToken } from "../../lib/auth";

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const form = await request.formData();
  if (!(await checkPassword(String(form.get("password") ?? "")))) return redirect("/login?error=1");
  cookies.set(AUTH_COOKIE, (await expectedToken())!, {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  return redirect("/");
};
