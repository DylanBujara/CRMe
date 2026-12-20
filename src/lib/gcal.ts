/**
 * Google Calendar → CRMe (read-only), per account.
 *   • Each person signs in with Google once (OAuth, scope calendar.readonly). Their tokens live in THEIR
 *     user_settings ("gcal:*" keys — the ":" keeps them out of the data export).
 *   • They pick which COLOURS to pull in (e.g. only brown events). A colour is either an event colour Google lets you
 *     set on single events ("e:<colorId>") or a calendar's own colour, for events left on the default ("c:<calendarId>").
 *     Nothing picked = everything.
 *   • Matching events show on the home-screen month line; a person's name in the title (or as a guest) puts their
 *     picture on it.
 * Needs the app owner's GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET (Cloudflare secrets).
 */
import { env } from "cloudflare:workers";
import { uid, type User } from "./user";
import { db, deleteSetting, getGlobal, getSetting, listContacts, setGlobal, setSetting, type Contact } from "./db";

const API = "https://www.googleapis.com/calendar/v3";
const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";

/** Google's event colours as the Calendar app shows them today (the API's /colors still returns the old pastel set). */
export const EVENT_COLORS: Record<string, { name: string; hex: string }> = {
  "1": { name: "Lavender", hex: "#7986cb" },
  "2": { name: "Sage", hex: "#33b679" },
  "3": { name: "Grape", hex: "#8e24aa" },
  "4": { name: "Flamingo", hex: "#e67c73" },
  "5": { name: "Banana", hex: "#f6bf26" },
  "6": { name: "Tangerine", hex: "#f4511e" },
  "7": { name: "Peacock", hex: "#039be5" },
  "8": { name: "Graphite", hex: "#616161" },
  "9": { name: "Blueberry", hex: "#3f51b5" },
  "10": { name: "Basil", hex: "#0b8043" },
  "11": { name: "Tomato", hex: "#d50000" },
};

/** Names for calendar colours (old palette hex → what Google calls it), so "#ac725e" reads as "Cocoa" (brown). */
const CAL_COLOR_NAMES: Record<string, string> = {
  "#ac725e": "Cocoa", "#d06b64": "Flamingo", "#f83a22": "Tomato", "#fa573c": "Tangerine", "#ff7537": "Pumpkin",
  "#ffad46": "Mango", "#42d692": "Eucalyptus", "#16a765": "Basil", "#7bd148": "Pistachio", "#b3dc6c": "Avocado",
  "#fbe983": "Citron", "#fad165": "Banana", "#92e1c0": "Sage", "#9fe1e7": "Peacock", "#9fc6e7": "Cobalt",
  "#4986e7": "Blueberry", "#9a9cff": "Lavender", "#b99aff": "Wisteria", "#c2c2c2": "Graphite", "#cabdbf": "Birch",
  "#cca6ac": "Radicchio", "#f691b2": "Cherry blossom", "#cd74e6": "Grape", "#a47ae2": "Amethyst",
  "#795548": "Cocoa", "#e67c73": "Flamingo", "#d50000": "Tomato", "#f4511e": "Tangerine", "#ef6c00": "Pumpkin",
  "#f09300": "Mango", "#009688": "Eucalyptus", "#0b8043": "Basil", "#7cb342": "Pistachio", "#c0ca33": "Avocado",
  "#e4c441": "Citron", "#f6bf26": "Banana", "#33b679": "Sage", "#039be5": "Peacock", "#4285f4": "Cobalt",
  "#3f51b5": "Blueberry", "#7986cb": "Lavender", "#b39ddb": "Wisteria", "#616161": "Graphite", "#a79b8e": "Birch",
  "#ad1457": "Radicchio", "#d81b60": "Cherry blossom", "#8e24aa": "Grape", "#9e69af": "Amethyst",
};

export const gcalConfigured = () => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
export const redirectUri = (origin: string) => `${origin}/api/google/callback`;
export const isConnected = async () => !!(await getSetting("gcal:refresh"));

function randomState() {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/[+/=]/g, "");
}

/** The Google sign-in page for this account (remembers a one-time "state" to check on the way back). */
export async function authUrl(origin: string): Promise<string> {
  const state = randomState();
  // Kept in the shared table so Google's return trip works even without the login cookie (on iPhone it comes back in
  // a separate browser sheet that isn't signed in). The random state is the only key; it's used once.
  await setGlobal(`gcal_state:${state}`, `${uid()}|${Date.now()}`);
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(origin),
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, ...body }),
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  return { ok: res.ok, ...data };
}

async function saveAccess(token: string, expiresIn = 3600) {
  await setSetting("gcal:access", `${token}|${Date.now() + (expiresIn - 120) * 1000}`);
}

/** Which account started this sign-in (null if the link is unknown, used or older than 15 minutes). */
export async function userForState(state: string): Promise<User | null> {
  if (!/^[A-Za-z0-9]{10,40}$/.test(state)) return null;
  const key = `gcal_state:${state}`;
  const saved = await getGlobal(key);
  if (!saved) return null;
  await db().prepare("DELETE FROM settings WHERE key = ?").bind(key).run();
  const [id, at] = saved.split("|").map(Number);
  if (!id || Date.now() - at > 15 * 60_000) return null;
  return db().prepare("SELECT id, email, name, is_admin FROM users WHERE id = ? AND disabled = 0").bind(id).first<User>();
}

/** Back from Google (run as the account from userForState): swap the code for tokens. "" = linked, else a message. */
export async function finishAuth(code: string, origin: string): Promise<string> {
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri(origin) });
  if (!t.ok || !t.access_token) return "Google didn't accept the sign-in — please try again.";
  if (t.refresh_token) await setSetting("gcal:refresh", t.refresh_token);
  else if (!(await getSetting("gcal:refresh"))) return "Google didn't give CRMe lasting access — please try again.";
  await saveAccess(t.access_token, t.expires_in);
  await deleteSetting("gcal:cache");
  try {
    const cals = await calendarList();
    const primary = cals.find((c) => c.primary);
    if (primary) await setSetting("gcal:account", primary.id);
  } catch {}
  return "";
}

/** Forget this account's Google tokens (and tell Google to drop them too). */
export async function disconnect() {
  const refresh = await getSetting("gcal:refresh");
  if (refresh) {
    try { await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refresh)}`, { method: "POST" }); } catch {}
  }
  for (const k of ["gcal:refresh", "gcal:access", "gcal:account", "gcal:cache"]) await deleteSetting(k);
}

class GoogleGone extends Error {}

async function accessToken(): Promise<string> {
  const cur = (await getSetting("gcal:access")) ?? "";
  const [tok, exp] = cur.split("|");
  if (tok && Number(exp) > Date.now()) return tok;
  const refresh = await getSetting("gcal:refresh");
  if (!refresh) throw new GoogleGone("not connected");
  const t = await tokenRequest({ refresh_token: refresh, grant_type: "refresh_token" });
  if (!t.ok || !t.access_token) {
    if (t.error === "invalid_grant") { await disconnect(); throw new GoogleGone("access removed"); }
    throw new Error(`token refresh failed: ${t.error ?? "unknown"}`);
  }
  await saveAccess(t.access_token, t.expires_in);
  return t.access_token;
}

async function gget<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${await accessToken()}` } });
  if (res.status === 401) { await deleteSetting("gcal:access"); throw new Error("google 401"); }
  if (!res.ok) throw new Error(`google ${res.status}`);
  return res.json() as Promise<T>;
}

interface GCalendar { id: string; summary: string; backgroundColor: string; primary: boolean }
async function calendarList(): Promise<GCalendar[]> {
  const r = await gget<{ items?: { id: string; summary?: string; summaryOverride?: string; backgroundColor?: string; primary?: boolean; hidden?: boolean; deleted?: boolean }[] }>(
    "/users/me/calendarList?minAccessRole=reader&maxResults=50",
  );
  return (r.items ?? [])
    .filter((c) => !c.hidden && !c.deleted)
    .map((c) => ({ id: c.id, summary: c.summaryOverride || c.summary || "Calendar", backgroundColor: (c.backgroundColor ?? "#9e9e9e").toLowerCase(), primary: !!c.primary }));
}

export interface GEvent {
  id: string;
  date: string; // YYYY-MM-DD (local date of the start)
  time: string; // "7:00 pm" or "" for all-day
  title: string;
  color: string; // hex
  key: string; // colour key the person filters on
  contact_id: number; // 0 = nobody matched
}

interface RawEvent {
  id: string; status?: string; summary?: string; description?: string; colorId?: string;
  start?: { date?: string; dateTime?: string }; attendees?: { email?: string; displayName?: string; self?: boolean }[];
}

const fmtTime = (iso: string, tz: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).toLowerCase().replace(":00", "");
const localDate = (iso: string, tz: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });

/** Who an event is with: a full name, a guest's email/name, or a first name that only one person has. */
function matcher(contacts: Contact[]) {
  const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const firstCount = new Map<string, number>();
  for (const c of contacts) { const f = norm(c.name.split(/\s+/)[0] ?? ""); firstCount.set(f, (firstCount.get(f) ?? 0) + 1); }
  const word = (hay: string, needle: string) => needle.length > 1 && new RegExp(`(^|[^\\p{L}])${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}])`, "u").test(hay);
  return (e: RawEvent): number => {
    const title = norm(e.summary ?? "");
    const guests = (e.attendees ?? []).filter((a) => !a.self);
    for (const c of contacts) {
      if (c.email && guests.some((g) => g.email?.toLowerCase() === c.email!.toLowerCase())) return c.id;
      const full = norm(c.name.trim());
      if (full.includes(" ") && (word(title, full) || guests.some((g) => norm(g.displayName ?? "") === full))) return c.id;
    }
    for (const c of contacts) {
      const f = norm(c.name.split(/\s+/)[0] ?? "");
      if (f.length >= 3 && firstCount.get(f) === 1 && word(title, f)) return c.id;
    }
    return 0;
  };
}

/** All events between two dates (inclusive), from every visible calendar, with their colour key. Cached 10 min. */
async function rawEvents(from: string, to: string, tz: string): Promise<GEvent[]> {
  const cacheKey = `${from}|${to}`;
  try {
    const c = JSON.parse((await getSetting("gcal:cache")) ?? "null") as { k: string; at: number; ev: GEvent[] } | null;
    if (c && c.k === cacheKey && Date.now() - c.at < 10 * 60_000) return c.ev;
  } catch {}
  const [cals, contacts] = await Promise.all([calendarList(), listContacts()]);
  const who = matcher(contacts);
  const timeMin = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString();
  const timeMax = new Date(Date.parse(`${to}T23:59:59Z`) + 86_400_000).toISOString();
  const out: GEvent[] = [];
  await Promise.all(cals.slice(0, 12).map(async (cal) => {
    try {
      const q = new URLSearchParams({ timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "250" });
      const r = await gget<{ items?: RawEvent[] }>(`/calendars/${encodeURIComponent(cal.id)}/events?${q}`);
      for (const e of r.items ?? []) {
        if (e.status === "cancelled" || !e.start) continue;
        const allDay = !!e.start.date;
        const date = allDay ? e.start.date! : localDate(e.start.dateTime!, tz);
        if (date < from || date > to) continue;
        const ev = e.colorId && EVENT_COLORS[e.colorId];
        out.push({
          id: e.id, date, time: allDay ? "" : fmtTime(e.start.dateTime!, tz), title: (e.summary ?? "(No title)").slice(0, 140),
          color: ev ? ev.hex : cal.backgroundColor, key: ev ? `e:${e.colorId}` : `c:${cal.id}`, contact_id: who(e),
        });
      }
    } catch (err) {
      if (err instanceof GoogleGone) throw err;
      console.error("gcal events failed", cal.id, err);
    }
  }));
  out.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  await setSetting("gcal:cache", JSON.stringify({ k: cacheKey, at: Date.now(), ev: out }));
  return out;
}

/** The colours this person picked ([] = everything). */
export async function getFilter(): Promise<string[]> {
  try { return JSON.parse((await getSetting("gcal_filter")) ?? "[]"); } catch { return []; }
}
export async function setFilter(keys: string[]) {
  const clean = [...new Set(keys.filter((k) => typeof k === "string" && /^[ec]:.{1,200}$/.test(k)))].slice(0, 40);
  await setSetting("gcal_filter", JSON.stringify(clean));
}

/** Events for the month line, only in the picked colours. Never throws (an empty list if Google is unreachable). */
export async function monthEvents(from: string, to: string, tz: string): Promise<GEvent[]> {
  if (!gcalConfigured() || !(await isConnected())) return [];
  try {
    const [evs, filter] = await Promise.all([rawEvents(from, to, tz), getFilter()]);
    return filter.length ? evs.filter((e) => filter.includes(e.key)) : evs;
  } catch (err) {
    console.error("gcal month failed", err);
    return [];
  }
}

export interface ColorChoice { key: string; name: string; hex: string; count: number; samples: string[] }

/** Every colour used in the last month and next 3 months (plus all of Google's event colours), for Settings. */
export async function colourChoices(today: string, tz: string): Promise<{ choices: ColorChoice[]; account: string }> {
  const from = new Date(Date.parse(`${today}T12:00:00Z`) - 31 * 86_400_000).toISOString().slice(0, 10);
  const to = new Date(Date.parse(`${today}T12:00:00Z`) + 92 * 86_400_000).toISOString().slice(0, 10);
  const [evs, cals] = await Promise.all([rawEvents(from, to, tz), calendarList()]);
  const byKey = new Map<string, ColorChoice>();
  for (const cal of cals) {
    byKey.set(`c:${cal.id}`, { key: `c:${cal.id}`, name: `${CAL_COLOR_NAMES[cal.backgroundColor] ?? "Colour"} · “${cal.summary}” calendar`, hex: cal.backgroundColor, count: 0, samples: [] });
  }
  for (const [id, c] of Object.entries(EVENT_COLORS)) byKey.set(`e:${id}`, { key: `e:${id}`, name: c.name, hex: c.hex, count: 0, samples: [] });
  for (const e of evs) {
    const ch = byKey.get(e.key);
    if (!ch) continue;
    ch.count++;
    if (ch.samples.length < 3 && !ch.samples.includes(e.title)) ch.samples.push(e.title);
  }
  const choices = [...byKey.values()].sort((a, b) => b.count - a.count);
  return { choices, account: (await getSetting("gcal:account")) ?? "" };
}

export { GoogleGone };
