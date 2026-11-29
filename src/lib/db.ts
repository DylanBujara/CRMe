import { env } from "cloudflare:workers";

export type Ring = "family" | "inner" | "friends";
export const RINGS: Ring[] = ["family", "inner", "friends"];

/** Default "catch up every N days" goals per ring (the owner can change them in Settings → prefs.ts). */
export const RING_CADENCE_DAYS: Record<Ring, number> = { family: 7, inner: 14, friends: 30 };

export interface Contact {
  id: number;
  name: string;
  ring: Ring;
  birthday: string | null;
  interests: string;
  relationship: string;
  phone: string;
  email: string;
  last_contacted_at: string | null;
  created_at: string;
}

export interface Note {
  id: number;
  contact_id: number;
  kind: string;
  content: string;
  event_date: string | null;
  created_at: string;
}

export interface Message {
  id: number;
  contact_id: number | null;
  role: "user" | "assistant";
  content: string;
  is_read: number;
  created_at: string;
}

export const db = () => env.DB;

export async function listContacts(): Promise<Contact[]> {
  const { results } = await db().prepare("SELECT * FROM contacts ORDER BY name COLLATE NOCASE").all<Contact>();
  return results;
}

export async function getContact(id: number): Promise<Contact | null> {
  return db().prepare("SELECT * FROM contacts WHERE id = ?").bind(id).first<Contact>();
}

export async function findContactByName(name: string): Promise<Contact | null> {
  const clean = name.trim();
  return (
    (await db().prepare("SELECT * FROM contacts WHERE name = ? COLLATE NOCASE").bind(clean).first<Contact>()) ??
    // fall back to first-name match ("Marsha" → "Marsha White")
    (await db()
      .prepare("SELECT * FROM contacts WHERE name LIKE ? COLLATE NOCASE ORDER BY length(name) LIMIT 1")
      .bind(`${clean}%`)
      .first<Contact>())
  );
}

/** Keep phone numbers readable but drop junk characters (keeps digits, +, spaces, dashes, brackets, dots). */
export function cleanPhone(phone: unknown): string {
  return String(phone ?? "").replace(/[^\d+\-().\s]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
}

export function normalizeRing(r: unknown): Ring {
  return RINGS.includes(r as Ring) ? (r as Ring) : "friends";
}

export async function createContact(input: {
  name: string;
  ring?: string;
  birthday?: string | null;
  interests?: string;
  relationship?: string;
  phone?: string;
  email?: string;
}): Promise<Contact> {
  const row = await db()
    .prepare(
      "INSERT INTO contacts (name, ring, birthday, interests, relationship, phone, email) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(
      input.name.trim(),
      normalizeRing(input.ring),
      input.birthday || null,
      input.interests ?? "",
      input.relationship ?? "",
      cleanPhone(input.phone),
      (input.email ?? "").trim(),
    )
    .first<Contact>();
  return row!;
}

export async function updateContact(id: number, fields: Partial<Omit<Contact, "id" | "created_at">>) {
  const allowed = ["name", "ring", "birthday", "interests", "relationship", "phone", "email", "last_contacted_at"] as const;
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const key of allowed) {
    if (key in fields) {
      sets.push(`${key} = ?`);
      values.push(
        key === "ring" ? normalizeRing(fields[key])
        : key === "phone" ? cleanPhone(fields[key])
        : key === "email" ? String(fields[key] ?? "").trim()
        : (fields[key] ?? null),
      );
    }
  }
  if (!sets.length) return;
  await db()
    .prepare(`UPDATE contacts SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...values, id)
    .run();
}

export async function deleteContact(id: number) {
  // D1 foreign keys are enforced, so notes/messages cascade.
  await db().prepare("DELETE FROM contacts WHERE id = ?").bind(id).run();
}

export async function listNotes(contactId: number, limit = 50): Promise<Note[]> {
  const { results } = await db()
    .prepare("SELECT * FROM notes WHERE contact_id = ? ORDER BY created_at DESC LIMIT ?")
    .bind(contactId, limit)
    .all<Note>();
  return results;
}

export async function addNote(contactId: number, kind: string, content: string, eventDate: string | null) {
  await db()
    .prepare("INSERT INTO notes (contact_id, kind, content, event_date) VALUES (?, ?, ?, ?)")
    .bind(contactId, kind, content, eventDate)
    .run();
}

export async function deleteNote(id: number) {
  await db().prepare("DELETE FROM notes WHERE id = ?").bind(id).run();
}

export async function listMessages(contactId: number | null, limit = 100): Promise<Message[]> {
  const stmt =
    contactId === null
      ? db().prepare("SELECT * FROM messages WHERE contact_id IS NULL ORDER BY id DESC LIMIT ?").bind(limit)
      : db().prepare("SELECT * FROM messages WHERE contact_id = ? ORDER BY id DESC LIMIT ?").bind(contactId, limit);
  const { results } = await stmt.all<Message>();
  return results.reverse();
}

export async function addMessage(contactId: number | null, role: "user" | "assistant", content: string, isRead = true) {
  return db()
    .prepare("INSERT INTO messages (contact_id, role, content, is_read) VALUES (?, ?, ?, ?) RETURNING *")
    .bind(contactId, role, content, isRead ? 1 : 0)
    .first<Message>();
}

export async function markThreadRead(contactId: number | null) {
  const stmt =
    contactId === null
      ? db().prepare("UPDATE messages SET is_read = 1 WHERE contact_id IS NULL AND is_read = 0")
      : db().prepare("UPDATE messages SET is_read = 1 WHERE contact_id = ? AND is_read = 0").bind(contactId);
  await stmt.run();
}

export interface ThreadSummary {
  contact_id: number | null;
  last_message: string;
  last_role: string;
  last_at: string;
  unread: number;
}

/** One row per conversation, newest first (like the iPhone Messages list). */
export async function listThreads(): Promise<ThreadSummary[]> {
  const { results } = await db()
    .prepare(
      `SELECT m.contact_id, m.content AS last_message, m.role AS last_role, m.created_at AS last_at,
              (SELECT COUNT(*) FROM messages u WHERE u.is_read = 0 AND u.contact_id IS m.contact_id) AS unread
       FROM messages m
       WHERE m.id IN (SELECT MAX(id) FROM messages GROUP BY contact_id)
       ORDER BY m.id DESC`,
    )
    .all<ThreadSummary>();
  return results;
}

export async function getSetting(key: string): Promise<string | null> {
  const row = await db().prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string) {
  await db()
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
    .bind(key, value)
    .run();
}

/** Days until the next occurrence of a 'MM-DD' or 'YYYY-MM-DD' birthday (0 = today). */
export function daysUntilBirthday(birthday: string | null, now = new Date()): number | null {
  if (!birthday) return null;
  const m = birthday.match(/(\d{2})-(\d{2})$/);
  if (!m) return null;
  const month = Number(m[1]) - 1;
  const day = Number(m[2]);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let next = Date.UTC(now.getUTCFullYear(), month, day);
  if (next < today) next = Date.UTC(now.getUTCFullYear() + 1, month, day);
  return Math.round((next - today) / 86_400_000);
}

export function daysSince(iso: string | null, now = new Date()): number | null {
  if (!iso) return null;
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
}

/** 0 = fresh, 1 = due, 2 = overdue — used to color people on the circle. */
export function staleness(c: Contact, cadenceByRing: Record<Ring, number> = RING_CADENCE_DAYS, now = new Date()): number {
  const since = daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0;
  const cadence = cadenceByRing[c.ring];
  if (since >= cadence * 2) return 2;
  if (since >= cadence) return 1;
  return 0;
}

/** Unread bot messages created after `sinceIso`, newest first, with the person's name. */
export async function unreadBotMessagesSince(sinceIso: string) {
  const { results } = await db()
    .prepare(
      `SELECT m.id, m.contact_id, m.content, m.created_at, c.name
       FROM messages m LEFT JOIN contacts c ON c.id = m.contact_id
       WHERE m.role = 'assistant' AND m.is_read = 0 AND m.created_at > ?
       ORDER BY m.id DESC`,
    )
    .bind(sinceIso)
    .all<{ id: number; contact_id: number | null; content: string; created_at: string; name: string | null }>();
  return results;
}
