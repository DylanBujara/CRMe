import { defineMiddleware } from "astro:middleware";
import { AUTH_COOKIE, userForToken } from "./lib/auth";
import { asUser } from "./lib/user";

// Pages anyone can see without logging in.
const PUBLIC_PATHS = [
  "/welcome", "/login", "/api/login", "/api/signup",
  "/favicon.svg", "/sw.js", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png",
];

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  if (PUBLIC_PATHS.includes(pathname) || pathname.startsWith("/_astro/")) return next();
  // The iPhone "Add to CRMe" Shortcut and calendar apps can't log in; those routes find the account from their own
  // private key (each account has its own) and set it themselves.
  if (pathname === "/api/share/contact" || pathname === "/api/calendar/feed.ics") return next();
  // Google's return trip after linking a calendar: finds the account from its one-time sign-in code.
  if (pathname === "/api/google/callback") return next();

  // Not logged in → /login (which sends first-time visitors to the /welcome tour).
  const user = await userForToken(context.cookies.get(AUTH_COOKIE)?.value);
  if (!user) {
    if (pathname.startsWith("/api/")) {
      return new Response(JSON.stringify({ error: "Not logged in" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    return context.redirect("/login");
  }
  context.locals.user = user;
  // Everything this request does (and any background work it starts) runs as this account only.
  return asUser(user, () => next());
});
