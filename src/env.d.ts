/// <reference types="astro/client" />

// Secrets set in the Cloudflare dashboard (not in wrangler.jsonc).
declare namespace Cloudflare {
  interface Env {
    ANTHROPIC_API_KEY?: string;
    APP_PASSWORD?: string;
  }
}
