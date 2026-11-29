// Cloudflare Worker entry point.
// `fetch` serves the Astro app; `scheduled` runs the hourly job (cron in wrangler.jsonc)
// that creates check-ins and sends push notifications.
import { handle } from "@astrojs/cloudflare/handler";
import { runScheduled } from "./lib/scheduled";

export default {
  fetch: handle,
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(runScheduled());
  },
} satisfies ExportedHandler<Env>;
