import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { json } from "../../lib/http";
import { LimitReached, useQuota } from "../../lib/limits";

/**
 * 🎤 Voice to text: the chat's mic button records your voice (any browser, including the iPhone home-screen app,
 * where Apple turns off the built-in speech recognition) and posts the audio here. Cloudflare's free Whisper model
 * (made by OpenAI) turns it into text. Body: the raw audio (audio/mp4 on iPhone, audio/webm on Android/desktop).
 */
const MAX_BYTES = 8 * 1024 * 1024; // about 5+ minutes of speech

export const POST: APIRoute = async ({ request }) => {
  if (!env.AI) return json({ error: "Voice to text needs Cloudflare AI, which isn't connected." }, 503);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length < 500) return json({ text: "" }); // nothing recorded
  if (bytes.length > MAX_BYTES) return json({ error: "That recording is too long — try a shorter one." }, 413);

  try {
    await useQuota("voice");
  } catch (err) {
    if (err instanceof LimitReached) return json({ error: `You've used today's ${err.limit} voice recordings — typing still works, and it resets tomorrow.` }, 429);
    throw err;
  }

  let text = "";
  try {
    // Base64 in chunks (a single String.fromCharCode(...bytes) overflows the stack on long recordings)
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const r: any = await (env.AI as any).run("@cf/openai/whisper-large-v3-turbo", { audio: btoa(bin), task: "transcribe" });
    text = String(r?.text ?? "");
  } catch (err) {
    console.warn("whisper-large-v3-turbo failed, trying whisper", err);
    try {
      const r: any = await (env.AI as any).run("@cf/openai/whisper", { audio: [...bytes] });
      text = String(r?.text ?? "");
    } catch (err2) {
      console.error("Transcription failed", err2);
      return json({ error: "Couldn't turn that into text — try again." }, 502);
    }
  }
  return json({ text: text.replace(/\s+/g, " ").trim() });
};
