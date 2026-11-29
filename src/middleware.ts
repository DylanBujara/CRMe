import { defineMiddleware } from "astro:middleware";
import { AUTH_COOKIE, expectedToken } from "./lib/auth";

const PUBLIC_PATHS = ["/login", "/api/login"];

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  if (PUBLIC_PATHS.includes(pathname) || pathname.startsWith("/_astro/")) return next();

  const token = await expectedToken();
  if (token && context.cookies.get(AUTH_COOKIE)?.value !== token) {
    if (pathname.startsWith("/api/")) {
      return new Response(JSON.stringify({ error: "Not logged in" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    return context.redirect("/login");
  }
  return next();
});
