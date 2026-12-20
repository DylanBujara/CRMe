/**
 * Calendar link from ANY calendar app (Apple iCloud "Public Calendar" link, Outlook "Publish calendar" ICS link,
 * Google "secret address in iCal format", webcal://…). The owner makes ONE calendar called "CRMe" in their app — that
 * calendar is the "indicator" — and pastes its link once. CRMe reads it (read-only) and puts plans WITH PEOPLE on the
 * home-screen month line (same rule as Google: the event must name someone in CRMe).
 * The link is private: stored in this account's user_settings as "ics:url" (":" keeps it out of the data export).
 */
import { getSetting, setSetting, deleteSetting, listContacts } from "./db";
import { personMatcher } from "./calmatch";
import type { GEvent } from "./gcal";

const DAY = 86_400_000;

export const getLink = async () => (await getSetting("ics:url")) ?? "";

/** Accepts webcal://, http(s)://; returns the https:// address to fetch, or "" if it isn't a web link. */
export function cleanLink(raw: string): string {
  const s = String(raw ?? "").trim().replace(/^webcals?:\/\//i, "https://");
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname)) return "";
    return u.toString();
  } catch { return ""; }
}

export interface RawIcsEvent { uid: string; title: string; start: string; tzid: string; allDay: boolean; rrule: string; cancelled: boolean; recurrenceId: string; exdates: string[] }

/** The VEVENTs of an .ics file (unfolded lines, escaped text undone). */
export function parseICS(text: string): { name: string; color: string; events: RawIcsEvent[] } {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: RawIcsEvent[] = [];
  let cur: RawIcsEvent | null = null;
  let name = "", color = "";
  for (const line of lines) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const head = line.slice(0, i), value = line.slice(i + 1);
    const [prop, ...params] = head.split(";");
    const P = prop.toUpperCase();
    if (P === "BEGIN" && value.trim().toUpperCase() === "VEVENT") { cur = { uid: "", title: "", start: "", tzid: "", allDay: false, rrule: "", cancelled: false, recurrenceId: "", exdates: [] }; continue; }
    if (P === "END" && value.trim().toUpperCase() === "VEVENT") { if (cur?.start) events.push(cur); cur = null; continue; }
    if (!cur) {
      if (P === "X-WR-CALNAME") name = value.trim();
      if (P === "X-APPLE-CALENDAR-COLOR" && /^#[0-9a-f]{6}/i.test(value.trim())) color = value.trim().slice(0, 7).toLowerCase();
      continue;
    }
    const param = (k: string) => params.find((p) => p.toUpperCase().startsWith(`${k}=`))?.split("=")[1]?.replace(/"/g, "") ?? "";
    if (P === "SUMMARY") cur.title = value.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
    else if (P === "UID") cur.uid = value.trim();
    else if (P === "DTSTART") { cur.start = value.trim(); cur.tzid = param("TZID"); cur.allDay = param("VALUE").toUpperCase() === "DATE" || /^\d{8}$/.test(value.trim()); }
    else if (P === "RRULE") cur.rrule = value.trim();
    else if (P === "STATUS") cur.cancelled = value.trim().toUpperCase() === "CANCELLED";
    else if (P === "RECURRENCE-ID") cur.recurrenceId = value.trim().slice(0, 8);
    else if (P === "EXDATE") cur.exdates.push(...value.split(",").map((v) => v.trim().slice(0, 8)));
  }
  return { name, color, events };
}

/** Minutes a time zone is ahead of UTC at a moment. */
function tzOffset(ts: number, tz: string): number {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ts) / 60_000;
  } catch { return 0; }
}

/** Start of an event as { date, time } in the owner's time zone. */
function localStart(v: string, tzid: string, allDay: boolean, tz: string, dayShift = 0): { date: string; time: string; ts: number } | null {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?/);
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00", , z] = m;
  const base = Date.UTC(+y, +mo - 1, +d + dayShift, +h, +mi);
  if (allDay || !m[4]) {
    const date = new Date(base).toISOString().slice(0, 10);
    return { date, time: "", ts: base };
  }
  let ts: number;
  if (z) ts = base;
  else {
    const zone = tzid || tz; // no zone = "floating" time = the owner's own clock
    ts = base - tzOffset(base, zone) * 60_000;
    ts = base - tzOffset(ts, zone) * 60_000;
  }
  const date = new Date(ts).toLocaleDateString("en-CA", { timeZone: tz });
  const time = new Date(ts).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).toLowerCase().replace(":00", "");
  return { date, time, ts };
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Every start (as day offsets from DTSTART) of a repeating event that lands between from and to. Simple rules only. */
function repeats(ev: RawIcsEvent, from: string, to: string): number[] {
  const r = Object.fromEntries(ev.rrule.split(";").map((kv) => kv.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]));
  const freq = r.FREQ, interval = Math.max(1, Number(r.INTERVAL) || 1), count = Number(r.COUNT) || 0;
  const until = r.UNTIL ? `${r.UNTIL.slice(0, 4)}-${r.UNTIL.slice(4, 6)}-${r.UNTIL.slice(6, 8)}` : "";
  const s = ev.start;
  const startDay = Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
  const iso = (ts: number) => new Date(ts).toISOString().slice(0, 10);
  const fromTs = Date.parse(`${from}T00:00:00Z`) - DAY, toTs = Date.parse(`${to}T00:00:00Z`) + DAY;
  const out: number[] = [];
  let n = 0;
  const take = (ts: number) => {
    if (ts < startDay) return true;
    n++;
    if ((count && n > count) || (until && iso(ts) > until) || ts > toTs) return false;
    if (ts >= fromTs && !ev.exdates.includes(iso(ts).replace(/-/g, ""))) out.push(Math.round((ts - startDay) / DAY));
    return true;
  };
  if (freq === "DAILY") { for (let k = 0; k < 2000; k++) if (!take(startDay + k * interval * DAY)) break; }
  else if (freq === "WEEKLY") {
    const days = (r.BYDAY ? r.BYDAY.split(",").map((d: string) => WEEKDAYS.indexOf(d.slice(-2))) : [new Date(startDay).getUTCDay()]).filter((d: number) => d >= 0).sort();
    const weekStart = startDay - new Date(startDay).getUTCDay() * DAY;
    outer: for (let w = 0; w < 600; w++) for (const d of days) if (!take(weekStart + (w * interval * 7 + d) * DAY)) break outer;
  } else if (freq === "MONTHLY" || freq === "YEARLY") {
    const d0 = new Date(startDay);
    for (let k = 0; k < 400; k++) {
      const months = freq === "MONTHLY" ? k * interval : k * interval * 12;
      const ts = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + months, d0.getUTCDate());
      if (new Date(ts).getUTCDate() !== d0.getUTCDate()) continue; // e.g. the 31st in a short month
      if (!take(ts)) break;
    }
  } else return [0].filter(() => iso(startDay) >= from && iso(startDay) <= to);
  return out;
}

/** Turn a calendar file into month-line events between from and to (inclusive), matched to people. */
export function icsToEvents(text: string, from: string, to: string, tz: string, who: (title: string) => number): GEvent[] {
  const { color, events } = parseICS(text);
  const moved = new Set(events.filter((e) => e.recurrenceId).map((e) => `${e.uid}|${e.recurrenceId}`));
  const out: GEvent[] = [];
  for (const e of events) {
    if (e.cancelled) continue;
    const offsets = e.rrule && !e.recurrenceId ? repeats(e, from, to) : [0];
    for (const off of offsets) {
      const st = localStart(e.start, e.tzid, e.allDay, tz, off);
      if (!st || st.date < from || st.date > to) continue;
      if (off && moved.has(`${e.uid}|${new Date(Date.parse(`${e.start.slice(0, 4)}-${e.start.slice(4, 6)}-${e.start.slice(6, 8)}T00:00:00Z`) + off * DAY).toISOString().slice(0, 10).replace(/-/g, "")}`)) continue;
      out.push({ id: `${e.uid}|${st.date}`, date: st.date, time: st.time, title: (e.title || "(No title)").slice(0, 140), color: color || "#5ac8fa", key: "link", contact_id: who(e.title), source: "link" });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

async function download(url: string): Promise<string> {
  const res = await fetch(url, { headers: { accept: "text/calendar, */*" }, redirect: "follow" });
  if (!res.ok) throw new Error(`calendar link answered ${res.status}`);
  const text = await res.text();
  if (!/BEGIN:VCALENDAR/i.test(text.slice(0, 2000))) throw new Error("not a calendar");
  return text.slice(0, 3_000_000);
}

/** Save a link after checking it really is a calendar. Returns a friendly error, or what it found. */
export async function saveLink(raw: string, today: string, tz: string): Promise<{ error?: string; name?: string; total?: number; withPeople?: string[] }> {
  const url = cleanLink(raw);
  if (!url) return { error: "That doesn't look like a calendar link — it should start with webcal:// or https://" };
  let text: string;
  try { text = await download(url); } catch { return { error: "CRMe couldn't open that link. Check that the calendar is shared (Public Calendar / Published) and copy the link again." }; }
  await setSetting("ics:url", url);
  await deleteSetting("ics:cache");
  const to = new Date(Date.parse(`${today}T12:00:00Z`) + 60 * DAY).toISOString().slice(0, 10);
  const who = personMatcher(await listContacts());
  const evs = icsToEvents(text, today, to, tz, (t) => who(t));
  return { name: parseICS(text).name, total: evs.length, withPeople: evs.filter((e) => e.contact_id).slice(0, 5).map((e) => e.title) };
}

export async function removeLink() {
  await deleteSetting("ics:url");
  await deleteSetting("ics:cache");
}

/** Month-line events from the calendar link — only plans with someone in CRMe. Cached 15 min. Never throws. */
export async function monthLinkEvents(from: string, to: string, tz: string): Promise<GEvent[]> {
  const url = await getLink();
  if (!url) return [];
  const k = `${url}|${from}|${to}`;
  try {
    const c = JSON.parse((await getSetting("ics:cache")) ?? "null") as { k: string; at: number; ev: GEvent[] } | null;
    if (c && c.k === k && Date.now() - c.at < 15 * 60_000) return c.ev;
  } catch {}
  try {
    const who = personMatcher(await listContacts());
    const ev = icsToEvents(await download(url), from, to, tz, (t) => who(t)).filter((e) => e.contact_id);
    await setSetting("ics:cache", JSON.stringify({ k, at: Date.now(), ev }));
    return ev;
  } catch (err) {
    console.error("calendar link failed", err);
    return [];
  }
}
