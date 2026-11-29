import { getSetting, setSetting } from "./db";

/**
 * Private key for the iPhone "Add to CRMe" Shortcut (Contacts → Share Contact → Add to CRMe).
 * It only allows ADDING people — it can't read anything. The owner can make a new one in Settings,
 * which stops old Shortcuts from working.
 */
export async function getShareKey(rotate = false): Promise<string> {
  let key = rotate ? null : await getSetting("share_key");
  if (!key) {
    key = [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await setSetting("share_key", key);
  }
  return key;
}

export async function checkShareKey(key: string | null): Promise<boolean> {
  const real = await getSetting("share_key");
  if (!real || !key || key.length !== real.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ real.charCodeAt(i);
  return diff === 0;
}
