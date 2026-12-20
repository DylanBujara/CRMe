import type { APIRoute } from "astro";
import { AUTH_COOKIE, endSession } from "../../lib/auth";

/** Log out this device only (other devices stay logged in). */
export const POST: APIRoute = async ({ cookies, redirect }) => {
  await endSession(cookies.get(AUTH_COOKIE)?.value);
  cookies.delete(AUTH_COOKIE, { path: "/" });
  return redirect("/login");
};
