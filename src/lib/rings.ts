/**
 * Rings: the home-screen goals drawn around the circle, like activity rings — "connect with 10 people a week",
 * "call 1 person a day", "see 3 people in person a month". Each ring counts the DIFFERENT people reached in the
 * current day / week (Mon–Sun) / month / year, in the owner's time zone, from the `connections` table.
 */
import { db } from "./db";
import { uid } from "./user";
import { cleanRings, getPrefs, localNow, type Ring, type RingKind, type RingPeriod } from "./prefs";

export type ConnectionKind = "call" | "text" | "catchup" | "meet";

/** Records that the owner reached someone. The same person + kind within 10 minutes counts once. */
export async function logConnection(contactId: number, kind: ConnectionKind) {
  const recent = new Date(Date.now() - 10 * 60_000).toISOString();
  await db()
    .prepare(
      `INSERT INTO connections (user_id, contact_id, kind)
       SELECT ?1, c.id, ?2 FROM contacts c WHERE c.id = ?3 AND c.user_id = ?1
         AND NOT EXISTS (SELECT 1 FROM connections x WHERE x.user_id = ?1 AND x.contact_id = ?3 AND x.kind = ?2 AND x.created_at > ?4)`,
    )
    .bind(uid(), kind, contactId, recent)
    .run();
}

const KIND_MATCH: Record<RingKind, ConnectionKind[]> = {
  any: ["call", "text", "catchup", "meet"],
  call: ["call"],
  text: ["text"],
  meet: ["meet"],
};

/** Shifts a YYYY-MM-DD date by n days. */
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The period a local date belongs to, as a sortable key + its first day. */
function periodStart(date: string, period: RingPeriod): string {
  if (period === "day") return date;
  if (period === "month") return `${date.slice(0, 7)}-01`;
  if (period === "year") return `${date.slice(0, 4)}-01-01`;
  const dow = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(date, -dow);
}
function previousStart(start: string, period: RingPeriod): string {
  if (period === "day") return addDays(start, -1);
  if (period === "week") return addDays(start, -7);
  const [y, m] = start.split("-").map(Number);
  if (period === "year") return `${y - 1}-01-01`;
  return m === 1 ? `${y - 1}-12-01` : `${y}-${String(m - 1).padStart(2, "0")}-01`;
}
function nextStart(start: string, period: RingPeriod): string {
  if (period === "day") return addDays(start, 1);
  if (period === "week") return addDays(start, 7);
  const [y, m] = start.split("-").map(Number);
  if (period === "year") return `${y + 1}-01-01`;
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
}

export interface RingStatus extends Ring {
  start: string; // first day of this period (YYYY-MM-DD) — the app celebrates each closed ring once per period
  count: number; // different people reached this period
  people: number[]; // their contact ids, most recent first
  daysLeft: number; // including today
  streak: number; // periods in a row the goal was met (this one counts once it's met)
  best: number; // most people in any one past period
}

/** Live status of every ring, for the home screen. */
export async function ringStatus(now = new Date()): Promise<RingStatus[]> {
  const prefs = await getPrefs();
  const rings = cleanRings(prefs.rings) ?? [];
  if (!rings.length) return [];
  const tz = prefs.timezone || "UTC";
  const today = localNow(tz, now).date;
  const years = rings.some((r) => r.period === "year") ? 5 : rings.some((r) => r.period === "month") ? 2 : 1;
  const since = new Date(now.getTime() - (years * 366 + 2) * 86_400_000).toISOString();
  const { results } = await db()
    .prepare("SELECT contact_id, kind, created_at FROM connections WHERE user_id = ? AND created_at >= ? ORDER BY created_at DESC")
    .bind(uid(), since)
    .all<{ contact_id: number; kind: ConnectionKind; created_at: string }>();
  // Local date of each connection, in the owner's time zone
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  const rows = results.map((r) => ({ ...r, date: fmt.format(new Date(r.created_at)) }));

  return rings.map((ring) => {
    const kinds = KIND_MATCH[ring.kind];
    // period start → the different people reached in it
    const byPeriod = new Map<string, number[]>();
    for (const r of rows) {
      if (!kinds.includes(r.kind)) continue;
      const k = periodStart(r.date, ring.period);
      const list = byPeriod.get(k) ?? [];
      if (!list.includes(r.contact_id)) list.push(r.contact_id);
      byPeriod.set(k, list);
    }
    const start = periodStart(today, ring.period);
    const people = byPeriod.get(start) ?? [];
    const end = nextStart(start, ring.period);
    const daysLeft = Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
    let streak = people.length >= ring.target ? 1 : 0;
    for (let p = previousStart(start, ring.period), i = 0; i < 400; p = previousStart(p, ring.period), i++) {
      if ((byPeriod.get(p)?.length ?? 0) >= ring.target) streak++;
      else break;
    }
    let best = 0;
    for (const [k, list] of byPeriod) if (k !== start) best = Math.max(best, list.length);
    return { ...ring, start, count: people.length, people, daysLeft, streak, best };
  });
}
