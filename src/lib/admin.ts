import { currentUser } from "./user";
import { json } from "./http";

/** Returns a 403 response unless the signed-in account is the admin (the owner running the pilot). */
export function adminOnly(): Response | null {
  return currentUser().is_admin ? null : json({ error: "Only the admin can do that." }, 403);
}

/** Easy-to-read invite code like "CRME-7KQ4-M2XP" (no 0/O/1/I). */
export function makeInviteCode(): string {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => abc[b % abc.length]).join("");
  return `CRME-${pick()}-${pick()}`;
}
