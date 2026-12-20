/// <reference types="astro/client" />

// Secrets set in the Cloudflare dashboard (not in wrangler.jsonc).
declare namespace Cloudflare {
  interface Env {
    ANTHROPIC_API_KEY?: string; // optional, paid: Claude (used by the admin account only)
    OPENAI_API_KEY?: string; // optional, paid: ChatGPT (used by the admin account only)
    APP_PASSWORD?: string; // no longer used (accounts replaced it)
    TICKETMASTER_API_KEY?: string; // optional, free: concerts/shows near the owner for plan ideas
    TAVILY_API_KEY?: string; // optional, free tier: web search for plan ideas (events, markets, shows…)
    TMDB_API_KEY?: string; // optional, free: movies in theatres for plan ideas
  }
}

declare namespace App {
  interface Locals {
    user?: import("./lib/user").User;
  }
}
