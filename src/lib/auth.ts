import { env } from "cloudflare:workers";

export const AUTH_COOKIE = "crme_auth";

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The cookie value that proves you typed the right password. */
export async function expectedToken(): Promise<string | null> {
  if (!env.APP_PASSWORD) return null; // no password set → app is open
  return sha256(`crme:${env.APP_PASSWORD}`);
}

export async function checkPassword(password: string): Promise<boolean> {
  return !!env.APP_PASSWORD && password === env.APP_PASSWORD;
}
