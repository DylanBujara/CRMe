/**
 * Month timeline + calendar feed.
 *   • monthItems(): what goes on the one-line month timeline at the top of the conversation list — dated notes and
 *     reminders (with the person's picture), birthdays, and when each person's follow-up goal comes due.
 *   • feedICS(): the same dates as an .ics calendar the owner subscribes to in Apple / Google / Outlook Calendar
 *     (public route /api/calendar/feed.ics, guarded by the private `calendar_key` setting).
 */
import { db, getSetting, setSetting, goalOf, listContacts, setInPerson, type Contact } from "./db";
import { classifyInPerson, hasAI } from "./ai";

export interface CalItem {
  date: string; // YYYY-MM-DD
  type: "event" | "reminder" | "birthday" | "due" | "overdue";
  contact_id: number;
  text: string;
}

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const lastDay = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();

async function datedNotes(from: string, to: string) {
  const { results } = await db()
    .prepare(
      `SELECT id, contact_id, kind, content, event_date, in_person FROM notes
       WHERE event_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND event_date BETWEEN ? AND ?
       ORDER BY event_date, id LIMIT 400`,
    )
    .bind(from, to)
    .all<{ id: number; contact_id: number; kind: string; content: string; event_date: string; in_person: number | null }>();
  return results;
}

/** "MM-DD" of a birthday stored as MM-DD or YYYY-MM-DD, or null. */
const bdayMD = (b: string | null) => {
  const m = b?.match(/(\d{2})-(\d{2})$/);
  return m ? `${m[1]}-${m[2]}` : null;
};
/** The date their follow-up goal comes due (last time in touch + goal), or null if they have no goal. */
function dueDate(c: Contact): string | null {
  if (!c.follow_up_goal) return null;
  const from = (c.last_contacted_at ?? c.created_at).slice(0, 10);
  return addDays(from, goalOf(c));
}

/** Without AI: only notes that clearly say you'll be together. */
const TOGETHER = /\b(meet(ing)?( up)?|meetup|hang(ing)? out|hangout|with (me|us)|together|the user|see (me|us)|join(ing)? (me|us)|come over|coming over|my (place|house))\b/i;
/** …and words that mean it's NOT in person. */
const REMOTE = /\b(call(ing)?|phone|facetime|zoom|teams|text(ing)?|e-?mail|message|dm|video ?chat|voice ?note|online)\b/i;
const clearlyTogether = (n: { kind: string; content: string }) => n.kind !== "reminder" && TOGETHER.test(n.content) && !REMOTE.test(n.content);

/**
 * One month ("YYYY-MM") of the home-screen timeline: ONLY plans to see people in person (owner's request, Dec 2026).
 * Birthdays, reminders, calls and follow-up goals stay out of it (they're still in the calendar feed).
 */
export async function monthItems(ym: string, _today: string): Promise<CalItem[]> {
  const from = `${ym}-01`, to = `${ym}-${String(lastDay(ym)).padStart(2, "0")}`;
  const notes = (await datedNotes(from, to)).filter((n) => n.kind !== "reminder");
  // Notes not checked yet: ask the AI once (saved in notes.in_person), a batch at a time
  const unknown = notes.filter((n) => n.in_person === null);
  if (unknown.length && hasAI()) {
    try {
      const names = new Map((await listContacts()).map((c) => [c.id, c.name]));
      const batch = unknown.slice(0, 40);
      const yes = await classifyInPerson(batch.map((n) => ({ id: n.id, name: names.get(n.contact_id) ?? "", content: n.content, date: n.event_date })));
      await setInPerson([...yes], batch.filter((n) => !yes.has(n.id)).map((n) => n.id));
      for (const n of batch) n.in_person = yes.has(n.id) ? 1 : 0;
    } catch (err) {
      console.error("classifyInPerson failed", err);
    }
  }
  return notes.filter((n) => (n.in_person === null ? clearlyTogether(n) : n.in_person === 1))
    .map((n): CalItem => ({ date: n.event_date, type: "event", contact_id: n.contact_id, text: n.content }));
}

/** (Old, all kinds) Everything for one month, incl. birthdays and follow-up goals. Not used by the timeline any more. */
export async function allMonthItems(ym: string, today: string): Promise<CalItem[]> {
  const from = `${ym}-01`, to = `${ym}-${String(lastDay(ym)).padStart(2, "0")}`;
  const [notes, contacts] = await Promise.all([datedNotes(from, to), listContacts()]);
  const items: CalItem[] = notes.map((n) => ({
    date: n.event_date, type: n.kind === "reminder" ? "reminder" : "event", contact_id: n.contact_id, text: n.content,
  }));
  for (const c of contacts) {
    const md = bdayMD(c.birthday);
    if (md && md.slice(0, 2) === ym.slice(5, 7) && Number(md.slice(3)) <= lastDay(ym)) {
      items.push({ date: `${ym}-${md.slice(3)}`, type: "birthday", contact_id: c.id, text: `${c.name.split(/\s+/)[0]}'s birthday` });
    }
    const due = dueDate(c);
    if (!due) continue;
    if (due < today) {
      if (today >= from && today <= to) items.push({ date: today, type: "overdue", contact_id: c.id, text: `Overdue to catch up (goal: every ${c.follow_up_goal} days)` });
    } else if (due >= from && due <= to) {
      items.push({ date: due, type: "due", contact_id: c.id, text: `Follow-up goal due (every ${c.follow_up_goal} days)` });
    }
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

/* ------------------------------------------------------------------ feed */

export async function getCalendarKey(rotate = false): Promise<string> {
  let key = rotate ? null : await getSetting("calendar_key");
  if (!key) {
    key = [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2, "0")).join("");
    await setSetting("calendar_key", key);
  }
  return key;
}
export async function checkCalendarKey(key: string | null): Promise<boolean> {
  const real = await getSetting("calendar_key");
  if (!real || !key || key.length !== real.length) return false;
  let diff = 0;
  for (let i = 0; i < key.length; i++) diff |= key.charCodeAt(i) ^ real.charCodeAt(i);
  return diff === 0;
}

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Fold lines longer than 75 bytes (iCalendar rule). */
function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  for (const ch of line) {
    if (new TextEncoder().encode(cur + ch).length > (out.length ? 74 : 75)) { out.push(cur); cur = ""; }
    cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}
const ymd = (iso: string) => iso.replace(/-/g, "");

/** An all-day calendar event. */
export function icsEvent(uid: string, date: string, summary: string, description = "", yearly = false): string[] {
  return [
    "BEGIN:VEVENT",
    `UID:${uid}@crme`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}Z`,
    `DTSTART;VALUE=DATE:${ymd(date)}`,
    `DTEND;VALUE=DATE:${ymd(addDays(date, 1))}`,
    ...(yearly ? ["RRULE:FREQ=YEARLY"] : []),
    `SUMMARY:${icsText(summary)}`,
    ...(description ? [`DESCRIPTION:${icsText(description)}`] : []),
    "TRANSP:TRANSPARENT",
    "END:VEVENT",
  ];
}
export const wrapICS = (events: string[][], name = "CRMe") =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//CRMe//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${name}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H", ...events.flat(), "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";

/** The whole subscribed calendar: dated notes/reminders (last month → next year), birthdays, follow-ups due soon. */
export async function feedICS(today: string): Promise<string> {
  const [notes, contacts] = await Promise.all([datedNotes(addDays(today, -31), addDays(today, 365)), listContacts()]);
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const events: string[][] = [];
  for (const n of notes) {
    const c = byId.get(n.contact_id);
    if (!c) continue;
    const first = c.name.split(/\s+/)[0];
    events.push(icsEvent(`note-${n.id}`, n.event_date, `${n.kind === "reminder" ? "⏰ " : ""}${first}: ${n.content}`.slice(0, 200), `From CRMe — ${c.name}`));
  }
  for (const c of contacts) {
    const md = bdayMD(c.birthday);
    if (md) {
      // Yearly from last year, so this year's shows even if it already passed (Feb 29 → Mar 1 in other years is the app's job)
      const start = `${Number(today.slice(0, 4)) - 1}-${md === "02-29" ? "02-28" : md}`;
      events.push(icsEvent(`bday-${c.id}`, start, `🎂 ${c.name}'s birthday`, "From CRMe", true));
    }
    const due = dueDate(c);
    if (due && due >= today && due <= addDays(today, 60)) {
      events.push(icsEvent(`due-${c.id}-${due}`, due, `Catch up with ${c.name}`, `Your CRMe follow-up goal: every ${c.follow_up_goal} days`));
    }
  }
  return wrapICS(events);
}
