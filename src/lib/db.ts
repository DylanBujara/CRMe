import { env } from "cloudflare:workers";
import { uid } from "./user";

/** Catch-up goal (days) for someone who isn't in any group. */
export const DEFAULT_CADENCE_DAYS = 30;

/** A customizable group ("Family", "Soccer team", …). Contacts can be in several (table contact_groups). */
export interface Group {
  id: number;
  name: string;
  color: string;
  cadence_days: number; // "catch up every N days" goal
  sort_order: number;
  checkins_per_week: number; // how many check-ins a week for this group (Settings → Check-ins and notifications)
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
  with_until?: string | null; // the user is physically with them right now, until this date (see `together`)
  no_checkins?: boolean; // in the "No Check-Ins" column: no tips, follow-ups or call/ring pushes about them
  about?: string; // what MeRM has learned about them, as text for the AI (withAbout in summaries.ts)
}

export interface Note {
  id: number;
  contact_id: number;
  kind: string;
  content: string;
  event_date: string | null;
  in_person?: number | null; // 1 = a plan to physically see them
  created_at: string;
}

export interface Message {
  id: number;
  contact_id: number | null;
  role: "user" | "assistant";
  content: string;
  is_read: number;
  created_at: string;
  kind?: string; // "checkin" | "reminder" | "draft:<contactId>" (a text MeRM wrote for you to send) | ""
}

export const db = () => env.DB;

// Every query below is limited to the signed-in account (uid()). Never query these tables without it.

// ───────── Time spent together ("I'm spending the week with Lenny") ─────────
// Kept per person as the setting `together:<contactId>` = [{start, end, what}] (dates, inclusive). While you're with
// someone they count as in touch every day, and MeRM never suggests texting them or asks how they're doing.
export interface Together { start: string; end: string; what: string; place?: string }
/** The user's own travels, with or without someone to see there yet (setting `trips`). */
export interface Trip { start: string; end: string; place: string }
export async function getTrips(): Promise<Trip[]> {
  try { const v = JSON.parse((await getSetting("trips")) ?? "[]"); return Array.isArray(v) ? v.filter((t) => isoDate(t?.start) && isoDate(t?.end) && t.place) : []; } catch { return []; }
}
/** Saves a trip; one that overlaps an earlier one replaces it. */
export async function addTrip(t: Trip) {
  const today = await localToday();
  const kept = (await getTrips()).filter((x) => x.end >= today && (x.end < t.start || x.start > t.end));
  await setSetting("trips", JSON.stringify([...kept, t].slice(-10)));
}
const parseTogether = (raw: string | null | undefined): Together[] => {
  try { const v = JSON.parse(raw ?? "[]"); return Array.isArray(v) ? v.filter((t) => isoDate(t?.start) && isoDate(t?.end)) : []; } catch { return []; }
};
export async function getTogether(contactId: number): Promise<Together[]> {
  return parseTogether(await getSetting(`together:${contactId}`));
}
/** Saves a stay/visit. One that overlaps an earlier entry replaces it (plans changed, came home early…). */
export async function addTogether(contactId: number, t: Together) {
  const cutoff = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
  const kept = (await getTogether(contactId)).filter((x) => x.end >= cutoff && (x.end < t.start || x.start > t.end));
  await setSetting(`together:${contactId}`, JSON.stringify([...kept, t].sort((a, b) => a.start.localeCompare(b.start)).slice(-10)));
}
/**
 * "No Check-Ins" column (setting `checkins:<contactId>`): "off" = you dropped them there; "on:<date>" = you dragged them back
 * out during a stay that ends on that date. Otherwise they're in it while you're together, or when they have no goal yet.
 */
export async function setNoCheckins(c: Contact, off: boolean) {
  if (off) return setSetting(`checkins:${c.id}`, "off");
  if (!c.follow_up_goal) await updateContact(c.id, { follow_up_goal: DEFAULT_CADENCE_DAYS }); // the circle needs a goal
  if (c.with_until) await setSetting(`checkins:${c.id}`, `on:${c.with_until}`);
  else await deleteSetting(`checkins:${c.id}`);
}

/** Adds `with_until` + `no_checkins`, and counts days spent together as being in touch. */
function applyTogether(c: Contact, periods: Together[], today: string, checkins: string | null | undefined): Contact {
  let last = c.last_contacted_at, until: string | null = null;
  for (const t of periods) {
    if (t.start > today) continue;
    if (t.end >= today) until = t.end;
    let day = `${t.end < today ? t.end : today}T00:00:00.000Z`;
    const now = new Date().toISOString();
    if (day > now) day = now; // ahead of UTC (e.g. Australia)
    if (!last || last < day) last = day;
  }
  return { ...c, last_contacted_at: last, with_until: until,
    no_checkins: checkins === "off" || !c.follow_up_goal || (!!until && checkins !== `on:${until}`) };
}
/** Today where the user is (their saved time zone). */
export async function localToday(now = new Date()): Promise<string> {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: (await getSetting("timezone")) || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch { return now.toISOString().slice(0, 10); }
}

export async function listContacts(): Promise<Contact[]> {
  const [{ results }, together, checkins, today] = await Promise.all([
    db().prepare("SELECT * FROM contacts WHERE user_id = ? ORDER BY name COLLATE NOCASE").bind(uid()).all<Contact>(),
    getSettingsByPrefix("together:"),
    getSettingsByPrefix("checkins:"),
    localToday(),
  ]);
  return results.map((c) => applyTogether(c, parseTogether(together.get(`together:${c.id}`)), today, checkins.get(`checkins:${c.id}`)));
}

export async function getContact(id: number): Promise<Contact | null> {
  const c = await db().prepare("SELECT * FROM contacts WHERE id = ? AND user_id = ?").bind(id, uid()).first<Contact>();
  return c && applyTogether(c, await getTogether(id), await localToday(), await getSetting(`checkins:${id}`));
}

export async function findContactByName(name: string): Promise<Contact | null> {
  const clean = name.trim();
  return (
    (await db().prepare("SELECT * FROM contacts WHERE user_id = ? AND name = ? COLLATE NOCASE").bind(uid(), clean).first<Contact>()) ??
    // fall back to first-name match ("Marsha" → "Marsha White")
    (await db()
      .prepare("SELECT * FROM contacts WHERE user_id = ? AND name LIKE ? COLLATE NOCASE ORDER BY length(name) LIMIT 1")
      .bind(uid(), `${clean}%`)
      .first<Contact>())
  );
}

// ───────── Groups ─────────
export async function listGroups(): Promise<Group[]> {
  const { results } = await db()
    .prepare("SELECT id, name, color, cadence_days, sort_order, checkins_per_week FROM groups WHERE user_id = ? ORDER BY sort_order, id")
    .bind(uid())
    .all<Group>();
  return results;
}

export async function createGroup(g: { name: string; color: string; cadence_days: number; checkins_per_week?: number }): Promise<Group> {
  return (await db()
    .prepare(
      `INSERT INTO groups (user_id, name, color, cadence_days, checkins_per_week, sort_order)
       VALUES (?1, ?2, ?3, ?4, ?5, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM groups WHERE user_id = ?1))
       RETURNING id, name, color, cadence_days, sort_order, checkins_per_week`,
    )
    .bind(uid(), g.name, g.color, g.cadence_days, g.checkins_per_week ?? 1)
    .first<Group>())!;
}

export async function updateGroup(id: number, g: Partial<Pick<Group, "name" | "color" | "cadence_days" | "sort_order" | "checkins_per_week">>) {
  const keys = (["name", "color", "cadence_days", "sort_order", "checkins_per_week"] as const).filter((k) => g[k] !== undefined);
  if (!keys.length) return;
  await db()
    .prepare(`UPDATE groups SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ? AND user_id = ?`)
    .bind(...keys.map((k) => g[k]), id, uid())
    .run();
}

/** Deletes the group only — the people in it are kept. */
export async function deleteGroup(id: number) {
  await db().prepare("DELETE FROM groups WHERE id = ? AND user_id = ?").bind(id, uid()).run();
}

/** contact id → group ids (in group order). */
export async function contactGroupMap(): Promise<Map<number, number[]>> {
  const { results } = await db()
    .prepare("SELECT cg.contact_id, cg.group_id FROM contact_groups cg JOIN groups g ON g.id = cg.group_id WHERE g.user_id = ? ORDER BY g.sort_order, g.id")
    .bind(uid())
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
  const me = uid();
  await db().batch([
    db().prepare("DELETE FROM contact_groups WHERE contact_id = (SELECT id FROM contacts WHERE id = ? AND user_id = ?)").bind(contactId, me),
    ...ids.map((g) =>
      db()
        .prepare(
          `INSERT OR IGNORE INTO contact_groups (contact_id, group_id)
           SELECT c.id, g.id FROM contacts c, groups g WHERE c.id = ? AND c.user_id = ?2 AND g.id = ? AND g.user_id = ?2`,
        )
        .bind(contactId, me, g),
    ),
  ]);
}

/** Finds a group by name (case-insensitive), e.g. when the AI says "add Sam to Soccer team". */
export async function findGroupByName(name: string): Promise<Group | null> {
  return db()
    .prepare("SELECT id, name, color, cadence_days, sort_order, checkins_per_week FROM groups WHERE user_id = ? AND name = ? COLLATE NOCASE")
    .bind(uid(), name.trim())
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
    .prepare("SELECT contact_id, COUNT(*) AS n FROM notes WHERE user_id = ? AND created_at > ? GROUP BY contact_id")
    .bind(uid(), sinceIso)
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
      "INSERT INTO contacts (user_id, name, birthday, interests, relationship, phone, email, emoji, city) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
    )
    .bind(
      uid(),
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
    .prepare(`UPDATE contacts SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`)
    .bind(...values, id, uid())
    .run();
}

export async function deleteContact(id: number) {
  // D1 foreign keys are enforced, so notes/messages cascade.
  await db().prepare("DELETE FROM contacts WHERE id = ? AND user_id = ?").bind(id, uid()).run();
  await deleteSetting(`together:${id}`);
  await deleteSetting(`plan_said:${id}`);
  await deleteSetting(`checkins:${id}`);
  await deleteSetting(`summary:${id}`);
}

export async function listNotes(contactId: number, limit = 50): Promise<Note[]> {
  const { results } = await db()
    .prepare("SELECT * FROM notes WHERE contact_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT ?")
    .bind(contactId, uid(), limit)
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
    // Only saves when the person belongs to this account (the note takes the person's owner).
    .prepare(
      `INSERT INTO notes (user_id, contact_id, kind, content, event_date, in_person)
       SELECT user_id, id, ?, ?, ?, ? FROM contacts WHERE id = ? AND user_id = ?`,
    )
    .bind(kind, content, date, date && inPerson !== null ? (inPerson ? 1 : 0) : null, contactId, uid())
    .run();
}

/** Save whether dated notes are plans to physically see the person (month timeline). */
export async function setInPerson(yes: number[], no: number[]) {
  const stmts = [
    ...yes.map((id) => db().prepare("UPDATE notes SET in_person = 1 WHERE id = ? AND user_id = ?").bind(id, uid())),
    ...no.map((id) => db().prepare("UPDATE notes SET in_person = 0 WHERE id = ? AND user_id = ?").bind(id, uid())),
  ];
  if (stmts.length) await db().batch(stmts);
}

/** Notes dated between two days (inclusive), with the person's name — events to ask about and reminders. */
export async function datedNotes(fromIso: string, toIso: string) {
  const { results } = await db()
    .prepare(
      `SELECT n.id, n.contact_id, n.kind, n.content, n.event_date, n.in_person, c.name FROM notes n JOIN contacts c ON c.id = n.contact_id
       WHERE n.user_id = ? AND ${REAL_DATE} AND n.event_date BETWEEN ? AND ? ORDER BY n.event_date, n.id`,
    )
    .bind(uid(), fromIso, toIso)
    .all<{ id: number; contact_id: number; kind: string; content: string; event_date: string; in_person: number | null; name: string }>();
  return results;
}

export async function deleteNote(id: number) {
  // What MeRM "knows" about them is built from the notes, so have it rewritten without this one
  const n = await db().prepare("SELECT contact_id FROM notes WHERE id = ? AND user_id = ?").bind(id, uid()).first<{ contact_id: number }>();
  if (n) await deleteSetting(`summary:${n.contact_id}`);
  await db().prepare("DELETE FROM notes WHERE id = ? AND user_id = ?").bind(id, uid()).run();
}

export async function listMessages(contactId: number | null, limit = 100): Promise<Message[]> {
  const stmt =
    contactId === null
      ? db().prepare("SELECT * FROM messages WHERE user_id = ? AND contact_id IS NULL ORDER BY id DESC LIMIT ?").bind(uid(), limit)
      : db().prepare("SELECT * FROM messages WHERE user_id = ? AND contact_id = ? ORDER BY id DESC LIMIT ?").bind(uid(), contactId, limit);
  const { results } = await stmt.all<Message>();
  return results.reverse();
}

export async function addMessage(contactId: number | null, role: "user" | "assistant", content: string, isRead = true, kind = "") {
  return db()
    // A person's thread only accepts messages when that person belongs to this account.
    .prepare(
      `INSERT INTO messages (user_id, contact_id, role, content, is_read, kind)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE ?2 IS NULL OR EXISTS (SELECT 1 FROM contacts WHERE id = ?2 AND user_id = ?1)
       RETURNING *`,
    )
    .bind(uid(), contactId, role, content, isRead ? 1 : 0, kind)
    .first<Message>();
}

export async function markThreadRead(contactId: number | null) {
  const stmt =
    contactId === null
      ? db().prepare("UPDATE messages SET is_read = 1 WHERE user_id = ? AND contact_id IS NULL AND is_read = 0").bind(uid())
      : db().prepare("UPDATE messages SET is_read = 1 WHERE user_id = ? AND contact_id = ? AND is_read = 0").bind(uid(), contactId);
  await stmt.run();
}

/** Swipe action: mark a conversation unread again by flagging its newest message. */
export async function markThreadUnread(contactId: number | null) {
  await db()
    .prepare("UPDATE messages SET is_read = 0 WHERE id = (SELECT id FROM messages WHERE user_id = ?1 AND contact_id IS ?2 ORDER BY id DESC LIMIT 1) AND user_id = ?1")
    .bind(uid(), contactId)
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
              (SELECT COUNT(*) FROM messages u WHERE u.user_id = ?1 AND u.is_read = 0 AND u.contact_id IS m.contact_id) AS unread
       FROM messages m
       WHERE m.id IN (SELECT MAX(id) FROM messages WHERE user_id = ?1 GROUP BY contact_id)
       ORDER BY m.id DESC`,
    )
    .bind(uid())
    .all<ThreadSummary>();
  return results;
}

/** This account's own settings (preferences, caches about their people, private links…). */
export async function getSetting(key: string): Promise<string | null> {
  const row = await db().prepare("SELECT value FROM user_settings WHERE user_id = ? AND key = ?").bind(uid(), key).first<{ value: string }>();
  return row?.value ?? null;
}

export async function deleteSetting(key: string) {
  await db().prepare("DELETE FROM user_settings WHERE user_id = ? AND key = ?").bind(uid(), key).run();
}

export async function setSetting(key: string, value: string) {
  await db()
    .prepare("INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value")
    .bind(uid(), key, value)
    .run();
}

/** App-wide values shared by every account — ONLY for things with no personal data (sports schedules, web-search
 *  results, push keys). Personal things always go through getSetting/setSetting. */
export async function getGlobal(key: string): Promise<string | null> {
  const row = await db().prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
}
export async function setGlobal(key: string, value: string) {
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
/** In touch today or yesterday → never nudge about them (owner: "at 0 days, why did it push a follow up?"). */
export const justInTouch = (c: Contact, now = new Date()) => !!c.last_contacted_at && (daysSince(c.last_contacted_at, now) ?? 0) < 2;

export function staleness(c: Contact, goal: number | null, now = new Date()): number | null {
  if (!goal || c.no_checkins) return null;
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
      `SELECT m.id, m.contact_id, m.content, m.kind, m.created_at, c.name
       FROM messages m LEFT JOIN contacts c ON c.id = m.contact_id
       WHERE m.user_id = ? AND m.role = 'assistant' AND m.is_read = 0 AND m.created_at > ?
       ORDER BY m.id DESC`,
    )
    .bind(uid(), sinceIso)
    .all<{ id: number; contact_id: number | null; content: string; kind: string | null; created_at: string; name: string | null }>();
  return results;
}

/** All settings rows whose key starts with `prefix` (e.g. cached summaries "summary:<id>"). */
export async function getSettingsByPrefix(prefix: string): Promise<Map<string, string>> {
  const { results } = await db()
    .prepare("SELECT key, value FROM user_settings WHERE user_id = ? AND key LIKE ? ESCAPE '\\'")
    .bind(uid(), `${prefix.replace(/[\\%_]/g, (m) => `\\${m}`)}%`)
    .all<{ key: string; value: string }>();
  return new Map(results.map((r) => [r.key, r.value]));
}

/** contact id → id of their newest note (used to know when a summary is out of date). */
export async function latestNoteIds(): Promise<Map<number, number>> {
  const { results } = await db()
    .prepare("SELECT contact_id, MAX(id) AS id FROM notes WHERE user_id = ? GROUP BY contact_id")
    .bind(uid())
    .all<{ contact_id: number; id: number }>();
  return new Map(results.map((r) => [r.contact_id, r.id]));
}

/** contact id → their soonest note with a date today or later (a plan, trip, event…). */
export async function upcomingEvents(todayIso: string): Promise<Map<number, { date: string; content: string }>> {
  const { results } = await db()
    .prepare(
      `SELECT n.contact_id, n.event_date AS date, n.content FROM notes n
       WHERE n.user_id = ?2 AND ${REAL_DATE} AND n.event_date >= ?1
         AND n.id = (SELECT m.id FROM notes m WHERE m.contact_id = n.contact_id AND m.event_date >= ?1
                     AND m.event_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                     ORDER BY m.event_date, m.id LIMIT 1)`,
    )
    .bind(todayIso, uid())
    .all<{ contact_id: number; date: string; content: string }>();
  return new Map(results.map((r) => [r.contact_id, { date: r.date, content: r.content }]));
}

/** contact id → when MeRM last asked a check-in about them, for check-ins since `sinceIso`. */
export async function recentCheckins(sinceIso: string): Promise<{ contact_id: number; created_at: string }[]> {
  const { results } = await db()
    .prepare("SELECT contact_id, created_at FROM messages WHERE user_id = ? AND kind = 'checkin' AND contact_id IS NOT NULL AND created_at > ?")
    .bind(uid(), sinceIso)
    .all<{ contact_id: number; created_at: string }>();
  return results;
}

/** A brand-new account starts with the three original groups (they can rename or delete them in Settings → Goals and groups). */
export async function seedDefaultGroups() {
  const me = uid();
  if ((await db().prepare("SELECT COUNT(*) AS n FROM groups WHERE user_id = ?").bind(me).first<{ n: number }>())?.n) return;
  await db().batch(
    [
      ["Family", "#ff9f0a", 3, 1],
      ["Inner circle", "#bf5af2", 2, 2],
      ["Friends", "#30b0c7", 1, 3],
    ].map(([name, color, perWeek, order]) =>
      db()
        .prepare("INSERT INTO groups (user_id, name, color, cadence_days, checkins_per_week, sort_order) VALUES (?, ?, ?, 30, ?, ?)")
        .bind(me, name, color, perWeek, order),
    ),
  );
}
