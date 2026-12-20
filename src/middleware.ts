import { defineMiddleware } from "astro:middleware";
import { AUTH_COOKIE, expectedToken } from "./lib/auth";

// Pages anyone can see without logging in.
const PUBLIC_PATHS = [
  "/welcome", "/login", "/api/login", "/api/signup",
  "/favicon.svg", "/sw.js", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png",
];

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  if (PUBLIC_PATHS.includes(pathname) || pathname.startsWith("/_astro/")) return next();
  // The iPhone "Add to CRMe" Shortcut can't log in; that route checks its own private share key instead.
  if (pathname === "/api/share/contact") return next();
  // Calendar apps subscribing to CRMe's dates can't log in either; that route checks the private calendar key.
  if (pathname === "/api/calendar/feed.ics") return next();

  // No account yet, or not logged in → /login (which sends first-time visitors to the /welcome tour).
  const token = await expectedToken();
  if (!token || context.cookies.get(AUTH_COOKIE)?.value !== token) {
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
