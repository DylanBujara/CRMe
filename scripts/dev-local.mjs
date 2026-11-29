// Run the built app locally for testing (http://localhost:8787).
// Cloudflare's free AI only works on Cloudflare's servers, so locally we remove it and the
// app falls back to "AI not connected" mode. Everything else (database, UI) works normally.
import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";

const src = "dist/server/wrangler.json";
const out = "dist/server/wrangler.local.json";
const config = JSON.parse(readFileSync(src, "utf8"));
delete config.ai;
writeFileSync(out, JSON.stringify(config));
spawn("npx", ["wrangler", "dev", "-c", out, "--port", "8787", ...process.argv.slice(2)], { stdio: "inherit" });
