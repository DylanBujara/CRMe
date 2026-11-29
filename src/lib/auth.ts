import { env } from "cloudflare:workers";
import { getSetting, setSetting } from "./db";

export const AUTH_COOKIE = "crme_auth";

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Uint8Array<ArrayBuffer> => new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));

async function sha256(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

const ITERATIONS = 100_000; // max allowed by Cloudflare Workers

async function pbkdf2(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return toHex(bits);
}

/** Constant-time string comparison. */
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * The app has a single owner account. It exists if either:
 *  - the owner created one in the app (password stored hashed in the `settings` table), or
 *  - the APP_PASSWORD secret is set in Cloudflare (older setup; still supported).
 */
export async function accountExists(): Promise<boolean> {
  return !!env.APP_PASSWORD || !!(await getSetting("password_hash"));
}

/** The cookie value that proves you're logged in, or null if no account exists yet. */
export async function expectedToken(): Promise<string | null> {
  const token = await getSetting("session_token");
  if (token) return token;
  if (env.APP_PASSWORD) return sha256(`crme:${env.APP_PASSWORD}`);
  return null;
}

export async function checkPassword(password: string): Promise<boolean> {
  const stored = await getSetting("password_hash");
  if (stored) {
    const [, iter, salt, hash] = stored.split("$");
    return same(await pbkdf2(password, fromHex(salt), Number(iter)), hash);
  }
  return !!env.APP_PASSWORD && same(password, env.APP_PASSWORD);
}

/** Creates the owner account (only call when none exists). Returns the login cookie value. */
export async function createAccount(name: string, password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, ITERATIONS);
  await setSetting("password_hash", ["pbkdf2", ITERATIONS, toHex(salt), hash].join("$"));
  await setSetting("owner_name", name);
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  await setSetting("session_token", token);
  return token;
}

/** Sets a new password and signs out every other device (new login cookie). Returns the new cookie value. */
export async function changePassword(newPassword: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(newPassword, salt, ITERATIONS);
  await setSetting("password_hash", ["pbkdf2", ITERATIONS, toHex(salt), hash].join("$"));
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  await setSetting("session_token", token);
  return token;
}

export const cookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  maxAge: 60 * 60 * 24 * 365,
};
