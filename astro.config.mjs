import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";

export default defineConfig({
  output: "server",
  // We use our own simple password cookie, so Astro sessions (which need KV) are off.
  session: false,
  adapter: cloudflare({ imageService: "passthrough" }),
});
