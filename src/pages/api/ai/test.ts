import type { APIRoute } from "astro";
import { type AiEngine, currentEngine, testEngine } from "../../../lib/ai";
import { json } from "../../../lib/http";

/** Settings → Advanced → "Test": body { engine?: "llama" | "gpt_oss" | "claude" | "openai" } (default: the one in use). */
export const POST: APIRoute = async ({ request }) => {
  const body = (await request.json().catch(() => ({}))) as { engine?: AiEngine };
  const engine = ["llama", "gpt_oss", "claude", "openai"].includes(body.engine as string) ? body.engine! : await currentEngine();
  if (!engine) return json({ ok: false, message: "No AI is connected." });
  return json(await testEngine(engine));
};
