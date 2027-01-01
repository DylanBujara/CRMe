import { db } from "./db";
import { maybeUser, uid } from "./user";

/**
 * User-editable app settings, stored per account as key/value rows in the `user_settings` table.
 * Add a new setting here (with its default) and in `validate` below — the Settings screen
 * (src/pages/index.astro) reads/writes them through /api/settings.
 */
export const DEFAULT_PREFS = {
  // Appearance
  theme: "system" as "system" | "light" | "dark",
  accent: "#0a84ff",
  // Check-ins (the bot's daily nudges)
  nudges_enabled: true,
  nudge_interval_days: 1, // 1 = every day, 7 = weekly
  nudges_per_day: 3,
  birthday_lead_days: 7,
  // (Group colours and catch-up goals live on each group — see the `groups` table.)
  // About you (Settings → Your schedule): helps MeRM suggest good times and stay quiet on busy days.
  // Times are minutes after midnight (e.g. 1080 = 6:00 PM).
  chat_start: 1080,
  chat_end: 1260,
  drive_am_on: false,
  drive_am_start: 450,
  drive_am_end: 510,
  drive_pm_on: false,
  drive_pm_start: 1020,
  drive_pm_end: 1080,
  /** One digit per day Mon→Sun: 0 = busy, 1 = some time, 2 = free. */
  week_availability: "1111122",
  /**
   * Free-time windows per day, Mon→Sun separated by "|", each day "start-end" in minutes after midnight, comma
   * separated (e.g. "1080-1260|…|600-840,1080-1380"). "" = not set yet → worked out from week_availability.
   * Saving it also rewrites week_availability (no windows = Busy, under 4 h = Some time, 4 h+ = Free).
   */
  week_free: "",
  // AI (Settings → Advanced): auto | llama | gpt_oss | claude | openai — see AI_CHOICES in ai.ts
  ai_provider: "auto",
  // Notifications
  notify_hour: 9, // local hour (0-23) for the daily push notification
  timezone: "UTC", // IANA name, sent by the browser
  /** The city the owner lives in (asked at sign-up / Settings → Your schedule). New people default to it. */
  home_city: "",
  /** Calendar app the timeline links to: apple | google | outlook. */
  calendar_app: "apple",
  /** Set once the owner has gone through the "which calendar?" setup (first tap on "Calendar ›"). */
  calendar_setup_done: false,
  /**
   * Rings around the home circle (like activity rings): JSON list of up to 3 goals
   * {period: day|week|month|year, target, kind: any|call|text|meet} — "connect with 5 people a week". See rings.ts.
   */
  rings: '[{"period":"week","target":5,"kind":"any"}]',
  /** Push when a ring is almost closed ("One more person closes your weekly ring"). */
  ring_nudges: true,
};

export type Prefs = typeof DEFAULT_PREFS;
export const PREF_KEYS = Object.keys(DEFAULT_PREFS) as (keyof Prefs)[];

export const HEX = /^#[0-9a-f]{6}$/i;
const int = (v: unknown, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
};

/** Returns only valid values from an untrusted patch. */
export function validate(patch: Record<string, unknown>): Partial<Prefs> {
  const out: Record<string, unknown> = {};
  const p = patch;
  if (["system", "light", "dark"].includes(p.theme as string)) out.theme = p.theme;
  if (typeof p.accent === "string" && HEX.test(p.accent)) out.accent = p.accent.toLowerCase();
  if (typeof p.nudges_enabled === "boolean") out.nudges_enabled = p.nudges_enabled;
  if (["auto", "llama", "gpt_oss", "claude", "openai"].includes(p.ai_provider as string)) out.ai_provider = p.ai_provider;
  for (const k of ["drive_am_on", "drive_pm_on", "calendar_setup_done", "ring_nudges"] as const) if (typeof p[k] === "boolean") out[k] = p[k];
  if (typeof p.week_availability === "string" && /^[012]{7}$/.test(p.week_availability)) out.week_availability = p.week_availability;
  if (typeof p.week_free === "string") {
    const days = parseWeekFree(p.week_free);
    if (days) {
      out.week_free = formatWeekFree(days);
      out.week_availability = days.map((w) => { const m = w.reduce((t, [a, b]) => t + b - a, 0); return m === 0 ? 0 : m < 240 ? 1 : 2; }).join("");
    }
  }
  const ranges: [keyof Prefs, number, number][] = [
    ["nudge_interval_days", 1, 30],
    ["nudges_per_day", 1, 15],
    ["birthday_lead_days", 0, 30],
    ["notify_hour", 0, 23],
    ["chat_start", 0, 1440],
    ["chat_end", 0, 1440],
    ["drive_am_start", 0, 1440],
    ["drive_am_end", 0, 1440],
    ["drive_pm_start", 0, 1440],
    ["drive_pm_end", 0, 1440],
  ];
  for (const [k, min, max] of ranges) {
    if (k in p) {
      const n = int(p[k], min, max);
      if (n !== undefined) out[k] = n;
    }
  }
  if (typeof p.rings === "string" || Array.isArray(p.rings)) {
    const r = cleanRings(p.rings);
    if (r) out.rings = JSON.stringify(r);
  }
  if (["apple", "google", "outlook"].includes(p.calendar_app as string)) out.calendar_app = p.calendar_app;
  if (typeof p.home_city === "string") out.home_city = p.home_city.replace(/\s+/g, " ").trim().slice(0, 60);
  if (typeof p.timezone === "string") {
    try {
      new Intl.DateTimeFormat("en", { timeZone: p.timezone });
      out.timezone = p.timezone;
    } catch {}
  }
  return out as Partial<Prefs>;
}

export type RingPeriod = "day" | "week" | "month" | "year";
export type RingKind = "any" | "call" | "text" | "meet";
export interface Ring { period: RingPeriod; target: number; kind: RingKind; color?: string }
const RING_MAX: Record<RingPeriod, number> = { day: 20, week: 50, month: 150, year: 1000 };

/** Valid ring goals from untrusted input (JSON text or a list), max 3; null if it isn't a list. [] = rings off. */
export function cleanRings(v: unknown): Ring[] | null {
  let list: unknown = v;
  if (typeof v === "string") { try { list = JSON.parse(v); } catch { return null; } }
  if (!Array.isArray(list)) return null;
  const out: Ring[] = [];
  for (const r of list as any[]) {
    if (!r || !["day", "week", "month", "year"].includes(r.period)) continue;
    const kind = ["any", "call", "text", "meet"].includes(r.kind) ? r.kind : "any";
    const target = int(r.target, 1, RING_MAX[r.period as RingPeriod]);
    const color = typeof r.color === "string" && /^#[0-9a-f]{6}$/i.test(r.color) ? r.color.toLowerCase() : undefined;
    if (target) out.push({ period: r.period, target, kind, ...(color && { color }) });
  }
  return out.slice(0, 3);
}

export type Window = [number, number];

/** "a-b,c-d|…" → 7 sorted, merged lists of [start, end] (null if it isn't 7 days). */
export function parseWeekFree(v: string): Window[][] | null {
  const parts = v.split("|");
  if (parts.length !== 7) return null;
  return parts.map((d) => {
    const ws = d.split(",").map((x) => x.split("-").map(Number)).filter((x): x is Window => x.length === 2 && x.every(Number.isFinite))
      .map(([a, b]): Window => [Math.max(0, Math.min(1440, Math.round(a / 15) * 15)), Math.max(0, Math.min(1440, Math.round(b / 15) * 15))])
      .filter(([a, b]) => b - a >= 15).sort((x, y) => x[0] - y[0]);
    const merged: Window[] = [];
    for (const w of ws) { const last = merged[merged.length - 1]; if (last && w[0] <= last[1]) last[1] = Math.max(last[1], w[1]); else merged.push([...w]); }
    return merged.slice(0, 8);
  });
}
export const formatWeekFree = (days: Window[][]) => days.map((w) => w.map(([a, b]) => `${a}-${b}`).join(",")).join("|");

/** The owner's free windows for each weekday (Mon→Sun); before they've drawn any, a guess from Busy/Some/Free. */
export function weekWindows(p: Prefs): Window[][] {
  const set = p.week_free ? parseWeekFree(p.week_free) : null;
  if (set) return set;
  return [...p.week_availability.padEnd(7, "1")].slice(0, 7).map((d): Window[] => (d === "0" ? [] : d === "1" ? [[1080, 1260]] : [[600, 1260]]));
}
/** Free windows on a YYYY-MM-DD date. */
export function freeWindowsOn(p: Prefs, isoDate: string): Window[] {
  return weekWindows(p)[(new Date(`${isoDate}T12:00:00Z`).getUTCDay() + 6) % 7] ?? [];
}
export const windowsText = (ws: Window[]) => ws.map(([a, b]) => `${clock(a)}–${b >= 1440 ? "midnight" : clock(b)}`).join(", ");

export async function getPrefs(): Promise<Prefs> {
  const { results } = await db()
    .prepare(`SELECT key, value FROM user_settings WHERE user_id = ? AND key IN (${PREF_KEYS.map(() => "?").join(",")})`)
    .bind(uid(), ...PREF_KEYS)
    .all<{ key: keyof Prefs; value: string }>();
  const prefs: Record<string, unknown> = { ...DEFAULT_PREFS };
  for (const { key, value } of results) {
    const def = DEFAULT_PREFS[key];
    prefs[key] = typeof def === "number" ? Number(value) : typeof def === "boolean" ? value === "1" : value;
  }
  return prefs as Prefs;
}

export async function savePrefs(patch: Partial<Prefs>) {
  const entries = Object.entries(patch);
  if (!entries.length) return;
  await db().batch(
    entries.map(([k, v]) =>
      db()
        .prepare("INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value")
        .bind(uid(), k, typeof v === "boolean" ? (v ? "1" : "0") : String(v)),
    ),
  );
}

/** Local date (YYYY-MM-DD) and hour (0-23) in the user's timezone. */
export function localNow(timezone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = Number(get("hour"));
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour, minute: hour * 60 + Number(get("minute")) };
}

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** 0 = busy, 1 = some time, 2 = free — for a YYYY-MM-DD date (in the owner's time zone). */
export function availabilityOn(p: Prefs, isoDate: string): number {
  const monFirst = (new Date(`${isoDate}T12:00:00Z`).getUTCDay() + 6) % 7;
  return Number(p.week_availability[monFirst] ?? "1");
}

export function clock(min: number) {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}

/** Plain-English summary of when the owner is free, for the AI (e.g. suggesting a time to call). */
export function describeAvailability(p: Prefs, todayIso: string): string {
  const week = weekWindows(p);
  const today = DAYS[(new Date(`${todayIso}T12:00:00Z`).getUTCDay() + 6) % 7];
  const busy = DAYS.filter((_, i) => !week[i]?.length);
  const lines = [
    `Today is ${today}.`,
    `Best time for the user to chat: ${clock(p.chat_start)}–${clock(p.chat_end)}.`,
    `When the user is free to hang out: ${DAYS.map((d, i) => (week[i]?.length ? `${d} ${windowsText(week[i])}` : "")).filter(Boolean).join("; ") || "not set"}.`,
    busy.length ? `Busy all day: ${busy.join(", ")}.` : "",
  ];
  const drives = [
    p.drive_am_on ? `${clock(p.drive_am_start)}–${clock(p.drive_am_end)}` : "",
    p.drive_pm_on ? `${clock(p.drive_pm_start)}–${clock(p.drive_pm_end)}` : "",
  ].filter(Boolean);
  if (drives.length) lines.push(`Drives (good for a hands-free phone call, never for texting): ${drives.join(" and ")}.`);
  return lines.filter(Boolean).join(" ");
}

/** A repeatable "random" number in [0, 1) for a text (same day → same pick, different days → different picks). */
function seeded(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 100000) / 100000;
}

/**
 * When today's check-in push goes out (minutes after midnight), so it feels natural instead of the same time every
 * day: a different moment each day, picked inside the owner's free windows for today and their best time to chat
 * (never during a drive, never before 8am or after 9:30pm). null = no good moment today.
 */
export function checkinMinute(p: Prefs, isoDate: string): number | null {
  const drive = (m: number) => (p.drive_am_on && m >= p.drive_am_start && m < p.drive_am_end) || (p.drive_pm_on && m >= p.drive_pm_start && m < p.drive_pm_end);
  const windows: Window[] = [...freeWindowsOn(p, isoDate), [p.chat_start, p.chat_end]];
  const ok: number[] = [];
  for (let m = 480; m <= 1290; m += 15) if (!drive(m) && windows.some(([a, b]) => m >= a && m < b)) ok.push(m);
  if (!ok.length) return null;
  return ok[Math.floor(seeded(`checkin:${isoDate}:${maybeUser()?.id ?? ""}`) * ok.length)];
}

/**
 * Drive-time nudges: a moment inside each drive window (morning / evening) when a hands-free call is a good idea.
 * Varies by day, lands in the first two-thirds of the drive.
 */
export function driveMinutes(p: Prefs, isoDate: string): { slot: "am" | "pm"; minute: number }[] {
  const out: { slot: "am" | "pm"; minute: number }[] = [];
  for (const slot of ["am", "pm"] as const) {
    if (!p[`drive_${slot}_on`]) continue;
    const a = p[`drive_${slot}_start`], b = p[`drive_${slot}_end`];
    const span = Math.max(0, Math.floor(((b - a) * 2) / 3 / 15));
    out.push({ slot, minute: a + Math.floor(seeded(`drive:${slot}:${isoDate}:${maybeUser()?.id ?? ""}`) * (span + 1)) * 15 });
  }
  return out;
}

/**
 * (Old) The hour (0-23) to send the daily check-ins notification: the first full hour inside the owner's
 * best time to chat that isn't during one of their drives. Falls back to notify_hour if the window is odd.
 */
export function checkinHour(p: Prefs): number {
  const first = Math.ceil(p.chat_start / 60), last = Math.floor((p.chat_end - 1) / 60);
  const driving = (h: number) =>
    (p.drive_am_on && h * 60 < p.drive_am_end && h * 60 + 60 > p.drive_am_start) ||
    (p.drive_pm_on && h * 60 < p.drive_pm_end && h * 60 + 60 > p.drive_pm_start);
  for (let h = first; h <= last && h < 24; h++) if (!driving(h)) return h;
  return first <= 23 && first <= last ? first : p.notify_hour;
}
