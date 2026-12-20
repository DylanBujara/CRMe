import { env } from "cloudflare:workers";

/** Catch-up goal (days) for someone who isn't in any group. */
export const DEFAULT_CADENCE_DAYS = 30;

/** A customizable group ("Family", "Soccer team", …). Contacts can be in several (table contact_groups). */
export interface Group {
  id: number;
  name: string;
  color: string;
  cadence_days: number; // "catch up every N days" goal
  sort_order: number;
  checkins_per_week: number; // how many check-ins a week for this group (Settings → Check-ins)
}

export interface Contact {
  id: number;
  name: string;
  ring: string; // legacy column from before groups existed — not used any more
  birthday: string | null;
  interests: string;
  relationship: string;
  phone: string;
  email: string;
  last_contacted_at: string | null;
  follow_up_days: number; // old column from migration 0006 (defaulted to 10) — NOT USED any more
  follow_up_goal: number | null; // "follow up every N days", picked by the owner in the chat's dial; null = not chosen yet
  emoji: string; // optional emoji shown instead of initials ('' = initials) — migration 0008
  city: string; // where they live ('' = unknown) — migration 0009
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

// ───────── Groups ─────────
export async function listGroups(): Promise<Group[]> {
  const { results } = await db()
    .prepare("SELECT id, name, color, cadence_days, sort_order, checkins_per_week FROM groups ORDER BY sort_order, id")
    .all<Group>();
  return results;
}

export async function createGroup(g: { name: string; color: string; cadence_days: number; checkins_per_week?: number }): Promise<Group> {
  return (await db()
    .prepare(
      `INSERT INTO groups (name, color, cadence_days, checkins_per_week, sort_order)
       VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM groups))
       RETURNING id, name, color, cadence_days, sort_order, checkins_per_week`,
    )
    .bind(g.name, g.color, g.cadence_days, g.checkins_per_week ?? 1)
    .first<Group>())!;
}

export async function updateGroup(id: number, g: Partial<Pick<Group, "name" | "color" | "cadence_days" | "sort_order" | "checkins_per_week">>) {
  const keys = (["name", "color", "cadence_days", "sort_order", "checkins_per_week"] as const).filter((k) => g[k] !== undefined);
  if (!keys.length) return;
  await db()
    .prepare(`UPDATE groups SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`)
    .bind(...keys.map((k) => g[k]), id)
    .run();
}

/** Deletes the group only — the people in it are kept. */
export async function deleteGroup(id: number) {
  await db().prepare("DELETE FROM groups WHERE id = ?").bind(id).run();
}

/** contact id → group ids (in group order). */
export async function contactGroupMap(): Promise<Map<number, number[]>> {
  const { results } = await db()
    .prepare("SELECT cg.contact_id, cg.group_id FROM contact_groups cg JOIN groups g ON g.id = cg.group_id ORDER BY g.sort_order, g.id")
    .all<{ contact_id: number; group_id: number }>();
  const map = new Map<number, number[]>();
  for (const r of results) map.set(r.contact_id, [...(map.get(r.contact_id) ?? []), r.group_id]);
  return map;
}

export async function getContactGroupIds(contactId: number): Promise<number[]> {
  return (await contactGroupMap()).get(contactId) ?? [];
}

export async function setContactGroups(contactId: number, groupIds: number[]) {
  const ids = [...new Set(groupIds.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  await db().batch([
    db().prepare("DELETE FROM contact_groups WHERE contact_id = ?").bind(contactId),
    ...ids.map((g) =>
      db().prepare("INSERT OR IGNORE INTO contact_groups (contact_id, group_id) SELECT ?, id FROM groups WHERE id = ?").bind(contactId, g),
    ),
  ]);
}

/** Finds a group by name (case-insensitive), e.g. when the AI says "add Sam to Soccer team". */
export async function findGroupByName(name: string): Promise<Group | null> {
  return db()
    .prepare("SELECT id, name, color, cadence_days, sort_order, checkins_per_week FROM groups WHERE name = ? COLLATE NOCASE")
    .bind(name.trim())
    .first<Group>();
}

/** A person's follow-up goal in days — the owner's pick, or (for check-ins/AI only) 30 days if not chosen yet. */
export function goalOf(c: Pick<Contact, "follow_up_goal">): number {
  return c.follow_up_goal && c.follow_up_goal > 0 ? c.follow_up_goal : DEFAULT_CADENCE_DAYS;
}

/** (Old) catch-up goal from groups — no longer used; each person now has their own follow_up_days. */
export function cadenceFor(groupIds: number[], groups: Group[]): number {
  const goals = groups.filter((g) => groupIds.includes(g.id)).map((g) => g.cadence_days);
  return goals.length ? Math.min(...goals) : DEFAULT_CADENCE_DAYS;
}

/** contact id → number of notes saved since `sinceIso` ("how much is going on in their life"). */
export async function activityCounts(sinceIso: string): Promise<Map<number, number>> {
  const { results } = await db()
    .prepare("SELECT contact_id, COUNT(*) AS n FROM notes WHERE created_at > ? GROUP BY contact_id")
    .bind(sinceIso)
    .all<{ contact_id: number; n: number }>();
  return new Map(results.map((r) => [r.contact_id, r.n]));
}

/** Keep phone numbers readable but drop junk characters (keeps digits, +, spaces, dashes, brackets, dots). */
export function cleanPhone(phone: unknown): string {
  return String(phone ?? "").replace(/[^\d+\-().\s]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
}

/** Keep just one emoji (a short string, no letters/digits) — anything else means "use initials". */
export function cleanEmoji(v: unknown): string {
  const t = String(v ?? "").trim();
  if (!t || t.length > 16 || /[\p{L}\p{N}]/u.test(t.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, ""))) return "";
  const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const first = [...seg.segment(t)][0]?.segment ?? "";
  return /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]/u.test(first) ? first : "";
}

export const cleanCity = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 60);

/** Splits an interests line ("golf, Bruins and craft beer") into separate hobbies. */
export function splitInterests(v: unknown): string[] {
  return String(v ?? "").split(/\s*(?:,|;|\/|&|\n|\band\b|\+)\s*/i).map((x) => x.trim()).filter((x) => x.length >= 2);
}

export async function createContact(input: {
  name: string;
  groupIds?: number[];
  birthday?: string | null;
  interests?: string;
  relationship?: string;
  phone?: string;
  email?: string;
  emoji?: string;
  city?: string;
}): Promise<Contact> {
  const row = await db()
    .prepare(
      "INSERT INTO contacts (name, birthday, interests, relationship, phone, email, emoji, city) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(
      input.name.trim(),
      input.birthday || null,
      input.interests ?? "",
      input.relationship ?? "",
      cleanPhone(input.phone),
      (input.email ?? "").trim(),
      cleanEmoji(input.emoji),
      cleanCity(input.city),
    )
    .first<Contact>();
  if (input.groupIds?.length) await setContactGroups(row!.id, input.groupIds);
  return row!;
}

export async function updateContact(id: number, fields: Partial<Omit<Contact, "id" | "created_at" | "ring">>) {
  const allowed = ["name", "birthday", "interests", "relationship", "phone", "email", "last_contacted_at", "follow_up_goal", "emoji", "city"] as const;
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const key of allowed) {
    if (key in fields) {
      sets.push(`${key} = ?`);
      values.push(
        key === "phone" ? cleanPhone(fields[key])
        : key === "email" ? String(fields[key] ?? "").trim()
        : key === "emoji" ? cleanEmoji(fields[key])
        : key === "city" ? cleanCity(fields[key])
        : key === "follow_up_goal" ? (Number(fields[key]) >= 1 ? Math.min(365, Math.round(Number(fields[key]))) : null)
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

/** A real calendar date "YYYY-MM-DD", or null (the AI sometimes sends "null", ":null", "" or other junk). */
export function isoDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  return Number.isNaN(Date.parse(`${v}T12:00:00Z`)) ? null : v;
}
/** SQL filter: only notes whose event_date is a real date (older rows may hold junk text like ":null"). */
const REAL_DATE = "n.event_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";

export async function addNote(contactId: number, kind: string, content: string, eventDate: string | null, inPerson: boolean | null = null) {
  const date = isoDate(eventDate);
  await db()
    .prepare("INSERT INTO notes (contact_id, kind, content, event_date, in_person) VALUES (?, ?, ?, ?, ?)")
    .bind(contactId, kind, content, date, date && inPerson !== null ? (inPerson ? 1 : 0) : null)
    .run();
}

/** Save whether dated notes are plans to physically see the person (month timeline). */
export async function setInPerson(yes: number[], no: number[]) {
  const stmts = [
    ...yes.map((id) => db().prepare("UPDATE notes SET in_person = 1 WHERE id = ?").bind(id)),
    ...no.map((id) => db().prepare("UPDATE notes SET in_person = 0 WHERE id = ?").bind(id)),
  ];
  if (stmts.length) await db().batch(stmts);
}

/** Notes dated between two days (inclusive), with the person's name — events to ask about and reminders. */
export async function datedNotes(fromIso: string, toIso: string) {
  const { results } = await db()
    .prepare(
      `SELECT n.id, n.contact_id, n.kind, n.content, n.event_date, c.name FROM notes n JOIN contacts c ON c.id = n.contact_id
       WHERE ${REAL_DATE} AND n.event_date BETWEEN ? AND ? ORDER BY n.event_date, n.id`,
    )
    .bind(fromIso, toIso)
    .all<{ id: number; contact_id: number; kind: string; content: string; event_date: string; name: string }>();
  return results;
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

export async function addMessage(contactId: number | null, role: "user" | "assistant", content: string, isRead = true, kind = "") {
  return db()
    .prepare("INSERT INTO messages (contact_id, role, content, is_read, kind) VALUES (?, ?, ?, ?, ?) RETURNING *")
    .bind(contactId, role, content, isRead ? 1 : 0, kind)
    .first<Message>();
}

export async function markThreadRead(contactId: number | null) {
  const stmt =
    contactId === null
      ? db().prepare("UPDATE messages SET is_read = 1 WHERE contact_id IS NULL AND is_read = 0")
      : db().prepare("UPDATE messages SET is_read = 1 WHERE contact_id = ? AND is_read = 0").bind(contactId);
  await stmt.run();
}

/** Swipe action: mark a conversation unread again by flagging its newest message. */
export async function markThreadUnread(contactId: number | null) {
  await db()
    .prepare("UPDATE messages SET is_read = 0 WHERE id = (SELECT id FROM messages WHERE contact_id IS ? ORDER BY id DESC LIMIT 1)")
    .bind(contactId)
    .run();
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

export async function deleteSetting(key: string) {
  await db().prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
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

/**
 * How late you are with someone, against the follow-up goal you picked for them:
 * 0 = green (on time), 1 = yellow (due), 2 = orange (1½× the goal), 3 = red (2× the goal or more).
 * null = no goal picked yet (they wait at the side of the circle). E.g. every 3 days, 5 days since → orange.
 */
export function staleness(c: Contact, goal: number | null, now = new Date()): number | null {
  if (!goal) return null;
  const since = daysSince(c.last_contacted_at ?? c.created_at, now) ?? 0;
  if (since >= goal * 2) return 3;
  if (since >= goal * 1.5) return 2;
  if (since >= goal) return 1;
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

/** All settings rows whose key starts with `prefix` (e.g. cached summaries "summary:<id>"). */
export async function getSettingsByPrefix(prefix: string): Promise<Map<string, string>> {
  const { results } = await db()
    .prepare("SELECT key, value FROM settings WHERE key LIKE ? ESCAPE '\\'")
    .bind(`${prefix.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
    .all<{ key: string; value: string }>();
  return new Map(results.map((r) => [r.key, r.value]));
}

/** contact id → id of their newest note (used to know when a summary is out of date). */
export async function latestNoteIds(): Promise<Map<number, number>> {
  const { results } = await db()
    .prepare("SELECT contact_id, MAX(id) AS id FROM notes GROUP BY contact_id")
    .all<{ contact_id: number; id: number }>();
  return new Map(results.map((r) => [r.contact_id, r.id]));
}

/** contact id → their soonest note with a date today or later (a plan, trip, event…). */
export async function upcomingEvents(todayIso: string): Promise<Map<number, { date: string; content: string }>> {
  const { results } = await db()
    .prepare(
      `SELECT n.contact_id, n.event_date AS date, n.content FROM notes n
       WHERE ${REAL_DATE} AND n.event_date >= ?1
         AND n.id = (SELECT m.id FROM notes m WHERE m.contact_id = n.contact_id AND m.event_date >= ?1
                     AND m.event_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                     ORDER BY m.event_date, m.id LIMIT 1)`,
    )
    .bind(todayIso)
    .all<{ contact_id: number; date: string; content: string }>();
  return new Map(results.map((r) => [r.contact_id, { date: r.date, content: r.content }]));
}

/** contact id → when CRMe last asked a check-in about them, for check-ins since `sinceIso`. */
export async function recentCheckins(sinceIso: string): Promise<{ contact_id: number; created_at: string }[]> {
  const { results } = await db()
    .prepare("SELECT contact_id, created_at FROM messages WHERE kind = 'checkin' AND contact_id IS NOT NULL AND created_at > ?")
    .bind(sinceIso)
    .all<{ contact_id: number; created_at: string }>();
  return results;
}
