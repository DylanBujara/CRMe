import { db } from "./db";

/**
 * User-editable app settings, stored as key/value rows in the `settings` table.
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
  // Notifications
  notify_hour: 9, // local hour (0-23) for the daily push notification
  timezone: "UTC", // IANA name, sent by the browser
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
  const ranges: [keyof Prefs, number, number][] = [
    ["nudge_interval_days", 1, 30],
    ["nudges_per_day", 1, 10],
    ["birthday_lead_days", 0, 30],
    ["notify_hour", 0, 23],
  ];
  for (const [k, min, max] of ranges) {
    if (k in p) {
      const n = int(p[k], min, max);
      if (n !== undefined) out[k] = n;
    }
  }
  if (typeof p.timezone === "string") {
    try {
      new Intl.DateTimeFormat("en", { timeZone: p.timezone });
      out.timezone = p.timezone;
    } catch {}
  }
  return out as Partial<Prefs>;
}

export async function getPrefs(): Promise<Prefs> {
  const { results } = await db()
    .prepare(`SELECT key, value FROM settings WHERE key IN (${PREF_KEYS.map(() => "?").join(",")})`)
    .bind(...PREF_KEYS)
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
        .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .bind(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v)),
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
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}
