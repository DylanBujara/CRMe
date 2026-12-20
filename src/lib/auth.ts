import { db, getGlobal, setGlobal } from "./db";
import type { User } from "./user";

/**
 * Accounts (pilot): each person signs in with email + password. Passwords are stored only as PBKDF2 hashes;
 * each logged-in device gets a random cookie, and only its SHA-256 hash is kept in the `sessions` table.
 * Sign-up needs an invite code (table `invites`), except for the very first account, which becomes the admin.
 */
export const AUTH_COOKIE = "crme_auth";

const toHex = (buf: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string): Uint8Array<ArrayBuffer> => new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));

export async function sha256(text: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
export const randomToken = (bytes = 32) => toHex(crypto.getRandomValues(new Uint8Array(bytes)));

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

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return ["pbkdf2", ITERATIONS, toHex(salt), await pbkdf2(password, salt, ITERATIONS)].join("$");
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, iter, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  return same(await pbkdf2(password, fromHex(salt), Number(iter)), hash);
}

export const cleanEmail = (v: unknown) => String(v ?? "").trim().toLowerCase().slice(0, 120);
export const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

const USER_COLS = "id, email, name, is_admin";

export async function userCount(): Promise<number> {
  return (await db().prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())?.n ?? 0;
}

export async function createUser(email: string, name: string, password: string, isAdmin: boolean): Promise<User> {
  return (await db()
    .prepare(`INSERT INTO users (email, name, password_hash, is_admin) VALUES (?, ?, ?, ?) RETURNING ${USER_COLS}`)
    .bind(email, name, await hashPassword(password), isAdmin ? 1 : 0)
    .first<User>())!;
}

// ── Login attempts: 6 wrong passwords for an email → locked for 10 minutes ──
const LOCK_AFTER = 6;
const LOCK_MS = 10 * 60_000;
const failKey = async (email: string) => `login_fail:${(await sha256(email)).slice(0, 24)}`;

export async function isLocked(email: string): Promise<boolean> {
  const f = JSON.parse((await getGlobal(await failKey(email))) ?? "null") as { n: number; at: number } | null;
  return !!f && f.n >= LOCK_AFTER && Date.now() - f.at < LOCK_MS;
}

/** Email + password → the account, or null. Counts wrong attempts. */
export async function checkLogin(email: string, password: string): Promise<User | null> {
  const row = await db()
    .prepare(`SELECT ${USER_COLS}, password_hash FROM users WHERE email = ? AND disabled = 0`)
    .bind(email)
    .first<User & { password_hash: string }>();
  const ok = row ? await verifyPassword(password, row.password_hash) : await pbkdf2(password, fromHex("00".repeat(16)), ITERATIONS).then(() => false);
  const key = await failKey(email);
  if (!ok) {
    const f = JSON.parse((await getGlobal(key)) ?? "null") as { n: number; at: number } | null;
    const fresh = !f || Date.now() - f.at > LOCK_MS;
    await setGlobal(key, JSON.stringify({ n: fresh ? 1 : f!.n + 1, at: Date.now() }));
    return null;
  }
  await db().prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
  const { password_hash: _, ...user } = row!;
  return user;
}

/** Checks the signed-in person's current password (changing password, deleting the account). */
export async function checkPasswordFor(userId: number, password: string): Promise<boolean> {
  const row = await db().prepare("SELECT password_hash FROM users WHERE id = ?").bind(userId).first<{ password_hash: string }>();
  return !!row && verifyPassword(password, row.password_hash);
}

// ── Sessions (one per logged-in device) ──
export async function newSession(userId: number, userAgent = ""): Promise<string> {
  const token = randomToken();
  await db()
    .prepare("INSERT INTO sessions (token_hash, user_id, user_agent) VALUES (?, ?, ?)")
    .bind(await sha256(token), userId, userAgent.slice(0, 200))
    .run();
  return token;
}

/** The account a login cookie belongs to (null if logged out, unknown or switched off). */
export async function userForToken(token: string | undefined): Promise<User | null> {
  if (!token || token.length < 32 || token.length > 128) return null;
  const hash = await sha256(token);
  const user = await db()
    .prepare(`SELECT u.id, u.email, u.name, u.is_admin FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND u.disabled = 0`)
    .bind(hash)
    .first<User>();
  if (user) return user;
  // Devices logged in before accounts existed keep working: their old cookie becomes a session of the admin account.
  const legacy = await getGlobal("session_token");
  if (legacy && same(legacy, token)) {
    const admin = await db().prepare(`SELECT ${USER_COLS} FROM users WHERE is_admin = 1 AND disabled = 0 ORDER BY id LIMIT 1`).first<User>();
    if (admin) {
      await db().prepare("INSERT OR IGNORE INTO sessions (token_hash, user_id, user_agent) VALUES (?, ?, 'carried over')").bind(hash, admin.id).run();
      return admin;
    }
  }
  return null;
}

export async function endSession(token: string | undefined) {
  if (token) await db().prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
}

/** Sets a new password and signs out every device; returns a fresh cookie for this one. */
export async function changePassword(userId: number, newPassword: string, userAgent = ""): Promise<string> {
  await db().batch([
    db().prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(await hashPassword(newPassword), userId),
    db().prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
  ]);
  return newSession(userId, userAgent);
}

// ── Invite codes ──
/** Uses up an invite code; true if it was valid and unused. */
export async function claimInvite(code: string, userId: number): Promise<boolean> {
  const r = await db()
    .prepare("UPDATE invites SET used_by = ?, used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE code = ? AND used_at IS NULL")
    .bind(userId, code.trim().toUpperCase())
    .run();
  return (r.meta.changes ?? 0) > 0;
}

export async function inviteValid(code: string): Promise<boolean> {
  return !!(await db().prepare("SELECT 1 FROM invites WHERE code = ? AND used_at IS NULL").bind(code.trim().toUpperCase()).first());
}

export const cookieOptions = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  maxAge: 60 * 60 * 24 * 365,
};
