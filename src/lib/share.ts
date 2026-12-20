import { db, getSetting, setSetting } from "./db";
import type { User } from "./user";

/**
 * Private key for the iPhone "Add to CRMe" Shortcut (Contacts → Share Contact → Add to CRMe).
 * Each account has its own; it only allows ADDING people to that account — it can't read anything. The owner can
 * make a new one in Settings, which stops old Shortcuts from working.
 */
export async function getShareKey(rotate = false): Promise<string> {
  let key = rotate ? null : await getSetting("share_key");
  if (!key) {
    key = [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await setSetting("share_key", key);
  }
  return key;
}

/** The account a private link key (Shortcut `share_key` or calendar `calendar_key`) belongs to, or null. */
export async function userForKey(name: "share_key" | "calendar_key", key: string | null): Promise<User | null> {
  if (!key || !/^[0-9a-f]{36}$/.test(key)) return null;
  return db()
    .prepare(
      `SELECT u.id, u.email, u.name, u.is_admin FROM user_settings s JOIN users u ON u.id = s.user_id
       WHERE s.key = ? AND s.value = ? AND u.disabled = 0`,
    )
    .bind(name, key)
    .first<User>();
}
