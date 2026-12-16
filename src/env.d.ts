/// <reference types="astro/client" />

// Secrets set in the Cloudflare dashboard (not in wrangler.jsonc).
declare namespace Cloudflare {
  interface Env {
    ANTHROPIC_API_KEY?: string;
    OPENAI_API_KEY?: string; // optional: lets Settings → AI use ChatGPT (paid OpenAI API)
    APP_PASSWORD?: string;
  }
}
