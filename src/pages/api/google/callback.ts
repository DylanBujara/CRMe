import type { APIRoute } from "astro";
import { finishAuth, gcalConfigured, userForState } from "../../../lib/gcal";
import { asUser } from "../../../lib/user";

/**
 * Google sends the person back here after they allow (or refuse) access. PUBLIC route (see middleware): on iPhone the
 * home-screen app opens Google in a separate sheet without the login cookie, so the account comes from the one-time
 * `state`. Shows a tiny "All set" page that tells the app (if it opened this window) and closes itself.
 */
const page = (ok: boolean, msg: string) => new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>MeRM</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:17px -apple-system,system-ui,sans-serif;background:#f2f2f7;color:#111;text-align:center}
@media(prefers-color-scheme:dark){body{background:#000;color:#fff}}.b{padding:24px}.i{font-size:64px}h1{font-size:24px;margin:10px 0 6px}p{color:#8e8e93;margin:0 0 22px}
a{display:inline-block;background:#0a84ff;color:#fff;text-decoration:none;padding:13px 26px;border-radius:14px;font-weight:600}</style></head>
<body><div class="b"><div class="i">${ok ? "✅" : "⚠️"}</div><h1>${ok ? "Google Calendar linked!" : "That didn't work"}</h1>
<p>${msg}</p><a href="/?gcal=${ok ? "connected" : "error"}">Back to MeRM</a></div>
<script>try{if(window.opener){window.opener.postMessage({crmeGcal:${ok ? "true" : "false"}},location.origin);setTimeout(function(){window.close()},700)}}catch(e){}</script></body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8" } });

export const GET: APIRoute = async ({ url }) => {
  const code = url.searchParams.get("code");
  if (!gcalConfigured() || !code) return page(false, "Google sign-in was cancelled. Go back to MeRM and try again.");
  const user = await userForState(url.searchParams.get("state") ?? "");
  if (!user) return page(false, "That sign-in link expired. Go back to MeRM and tap Link again.");
  const err = await asUser(user, () => finishAuth(code, url.origin));
  return err ? page(false, err) : page(true, "You can close this and go back to MeRM — it will show you what to do next.");
};
