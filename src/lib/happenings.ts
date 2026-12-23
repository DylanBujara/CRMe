/**
 * Real things happening soon, for plan ideas (see plans.ts):
 *   • holidays (built in — Canada or US, picked from the owner's time zone)
 *   • concerts, comedy, theatre, festivals in the owner's city — Ticketmaster's free Discovery API, ONLY if the
 *     owner adds a free key as the TICKETMASTER_API_KEY secret (developer.ticketmaster.com)
 *   • movies in theatres / opening soon — TMDB's free API, ONLY if the owner adds TMDB_API_KEY (themoviedb.org)
 *   • anything else on the web — Tavily search (TAVILY_API_KEY, free tier ~1,000 searches/month): "<city> events this
 *     week <interest>" etc. Searches are cached 3 days per city + topic, so they're shared by everyone with that
 *     interest and stay well inside the free limit; the AI then picks one real thing per person (pickWebIdea in ai.ts).
 * Everything is cached in the settings table and never throws (no key / no network = nothing found).
 */
import { env } from "cloudflare:workers";
import { getGlobal, setGlobal, setSetting, splitInterests } from "./db";
import { getPrefs, localNow } from "./prefs";
import { useQuota } from "./limits";

const DAY = 86_400_000;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);

async function cached<T>(key: string, maxAgeMs: number, load: () => Promise<T>): Promise<T | null> {
  try {
    const hit = JSON.parse((await getGlobal(key)) ?? "null") as { at: number; data: T } | null;
    if (hit && Date.now() - hit.at < maxAgeMs) return hit.data;
  } catch {}
  try {
    const data = await load();
    await setGlobal(key, JSON.stringify({ at: Date.now(), data }));
    return data;
  } catch (err) {
    console.error("happenings fetch failed", key, err);
    return null;
  }
}

/* ---------------------------------------------------------------- holidays */

export interface Holiday {
  date: string;
  name: string;
  /** "hangout" = a good excuse to get together; "greet" = send a warm text (family days, Christmas Day). */
  type: "hangout" | "greet";
  /** What people tend to do, for the AI / templates. */
  idea: string;
  /** Only for these relationships (e.g. Mother's Day → mom). */
  only?: RegExp;
}

const CANADA = /^America\/(Toronto|Vancouver|Edmonton|Winnipeg|Halifax|Regina|St_Johns|Montreal|Moncton|Glace_Bay|Goose_Bay|Whitehorse|Yellowknife|Iqaluit|Dawson_Creek|Swift_Current|Atikokan|Thunder_Bay|Nipigon|Rainy_River|Rankin_Inlet|Resolute|Cambridge_Bay|Inuvik|Creston|Fort_Nelson)$/;
export const countryFor = (timezone: string): "CA" | "US" | "" =>
  CANADA.test(timezone) ? "CA" : /^(America\/|US\/|Pacific\/Honolulu)/.test(timezone) ? "US" : "";

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** nth weekday (0=Sun) of a month; n = -1 → last. */
function nthWeekday(y: number, m: number, wd: number, n: number) {
  if (n > 0) {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    return ymd(y, m, 1 + ((wd - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = new Date(Date.UTC(y, m - 1, lastDay)).getUTCDay();
  return ymd(y, m, lastDay - ((last - wd + 7) % 7));
}
function easter(y: number) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(y, month, day);
}
const PARENT_MOM = /\b(mom|mum|mother|ma)\b/i, PARENT_DAD = /\b(dad|father|pa)\b/i;

function holidaysIn(y: number, country: "CA" | "US" | ""): Holiday[] {
  const ca = country === "CA", us = country === "US";
  const victoria = (() => { const d = nthWeekday(y, 5, 1, -1); return d.slice(8) > "24" ? addDays(d, -7) : d; })(); // Mon before May 25
  const list: (Holiday | false)[] = [
    { date: ymd(y, 1, 1), name: "New Year's Day", type: "greet", idea: "a happy new year text" },
    ca && { date: nthWeekday(y, 2, 1, 3), name: "Family Day", type: "hangout", idea: "a skate or a long-weekend hangout" },
    us && { date: nthWeekday(y, 2, 1, 3), name: "Presidents' Day", type: "hangout", idea: "a long-weekend hangout" },
    { date: ymd(y, 3, 17), name: "St. Patrick's Day", type: "hangout", idea: "a pint" },
    { date: addDays(easter(y), -2), name: "Good Friday", type: "hangout", idea: "a long-weekend brunch or a beer" },
    { date: easter(y), name: "Easter", type: "greet", idea: "a happy Easter text, or Easter brunch for family" },
    ca && { date: victoria, name: "Victoria Day", type: "hangout", idea: "a patio or a BBQ" },
    us && { date: nthWeekday(y, 5, 1, -1), name: "Memorial Day", type: "hangout", idea: "a BBQ" },
    { date: nthWeekday(y, 5, 0, 2), name: "Mother's Day", type: "greet", idea: "brunch or a call for Mother's Day", only: PARENT_MOM },
    { date: nthWeekday(y, 6, 0, 3), name: "Father's Day", type: "greet", idea: "a round of golf, a beer or a call for Father's Day", only: PARENT_DAD },
    ca && { date: ymd(y, 7, 1), name: "Canada Day", type: "hangout", idea: "a BBQ or fireworks" },
    us && { date: ymd(y, 7, 4), name: "the 4th of July", type: "hangout", idea: "a BBQ or fireworks" },
    ca && { date: nthWeekday(y, 8, 1, 1), name: "the August long weekend", type: "hangout", idea: "a patio or a BBQ" },
    { date: nthWeekday(y, 9, 1, 1), name: "Labour Day", type: "hangout", idea: "an end-of-summer patio" },
    ca && { date: nthWeekday(y, 10, 1, 2), name: "Thanksgiving", type: "greet", idea: "a happy Thanksgiving text, or a Friendsgiving dinner" },
    { date: ymd(y, 10, 31), name: "Halloween", type: "hangout", idea: "a party or a scary movie night" },
    us && { date: nthWeekday(y, 11, 4, 4), name: "Thanksgiving", type: "greet", idea: "a happy Thanksgiving text, or a Friendsgiving dinner" },
    { date: ymd(y, 12, 24), name: "Christmas Eve", type: "hangout", idea: "a drink while everyone's home" },
    { date: ymd(y, 12, 25), name: "Christmas", type: "greet", idea: "a merry Christmas text" },
    ca && { date: ymd(y, 12, 26), name: "Boxing Day", type: "hangout", idea: "a beer, a walk or a game on TV" },
    { date: ymd(y, 12, 31), name: "New Year's Eve", type: "hangout", idea: "ringing in the new year together" },
  ];
  return list.filter((h): h is Holiday => !!h);
}

/** Holidays from today through `days` days ahead (nearest first) that fit this person. */
export function upcomingHolidays(today: string, timezone: string, days = 10, relationship = ""): Holiday[] {
  const country = countryFor(timezone);
  const y = Number(today.slice(0, 4)), until = addDays(today, days);
  return [...holidaysIn(y, country), ...holidaysIn(y + 1, country)]
    .filter((h) => h.date >= today && h.date <= until && (!h.only || h.only.test(relationship)))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/* ------------------------------------------------- local events (Ticketmaster) */

export interface LocalEvent { name: string; date: string; time: string; venue: string; kind: string; url: string }

const GENERIC = new Set(["music", "live music", "concerts", "concert", "shows", "show", "live", "events", "sports", "fan", "the", "going out", "friends", "family", "travel", "food", "drinks", "beer", "coffee", "wine", "movies", "film", "tv", "reading", "books"]);

/** Concerts/shows/festivals in a city over the next ~2 weeks. Empty without a TICKETMASTER_API_KEY. */
export async function cityEvents(city: string, today: string): Promise<LocalEvent[]> {
  const key = (env as any).TICKETMASTER_API_KEY as string | undefined;
  if (!key || !city.trim()) return [];
  return (await cached(`tm_events:${city.toLowerCase().trim()}`, 12 * 3_600_000, async () => {
    const qs = new URLSearchParams({
      apikey: key, city: city.trim(), size: "150", sort: "date,asc", locale: "*",
      startDateTime: `${today}T00:00:00Z`, endDateTime: `${addDays(today, 16)}T23:59:59Z`,
    });
    const res = await fetch(`https://app.ticketmaster.com/discovery/v2/events.json?${qs}`);
    if (!res.ok) throw new Error(`Ticketmaster ${res.status}`);
    const d: any = await res.json();
    const seen = new Set<string>();
    const out: LocalEvent[] = [];
    for (const e of d?._embedded?.events ?? []) {
      const date = e?.dates?.start?.localDate;
      if (!date || seen.has(`${e.name}|${date}`)) continue;
      seen.add(`${e.name}|${date}`);
      const cl = e.classifications?.[0] ?? {};
      const kind = [cl.segment?.name, cl.genre?.name, cl.subGenre?.name].filter((x: string) => x && x !== "Undefined" && x !== "Other").join(" / ");
      const t = String(e?.dates?.start?.localTime ?? "").slice(0, 5);
      const time = t ? new Date(`2000-01-01T${t}:00Z`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).replace(":00", "").replace(" ", "").toLowerCase() : "";
      out.push({ name: String(e.name), date, time, venue: String(e._embedded?.venues?.[0]?.name ?? ""), kind, url: String(e.url ?? "") });
    }
    return out;
  })) ?? [];
}

const norm = (t: string) => ` ${t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ")} `;

/** The event that best matches someone's interests (an artist they like, a genre, comedy…), or null. */
export function matchEvent(events: LocalEvent[], interests: string, notesText: string, from: string, until: string): LocalEvent | null {
  const words = splitInterests(interests)
    .map((w) => w.toLowerCase().replace(/\b(music|fan|concerts?|shows?|live|loves?|likes?|big|huge)\b/g, "").trim())
    .filter((w) => w.length >= 4 && !GENERIC.has(w));
  const notes = norm(notesText);
  let best: { e: LocalEvent; score: number } | null = null;
  for (const e of events) {
    if (e.date < from || e.date > until) continue;
    const name = norm(e.name), kind = norm(e.kind);
    let score = 0;
    for (const w of words) {
      const nw = norm(w);
      if (name.includes(nw)) score = Math.max(score, 3); // an artist / team / show they named
      else if (kind.includes(nw) || e.kind.toLowerCase().split(" / ").some((k) => k.length >= 4 && ` ${w} `.includes(` ${k.toLowerCase()} `))) score = Math.max(score, 2); // genre ("country", "comedy", "jazz")
    }
    // An act named in their notes ("saw Arkells last summer") — only multi-word or long names, to avoid noise
    const act = norm(e.name.split(/[:\-–(]| with | w\/ /i)[0]);
    if (score < 3 && act.trim().length >= 6 && notes.includes(act)) score = 3;
    if (score && (!best || score > best.score)) best = { e, score };
  }
  return best?.e ?? null;
}

/* ------------------------------------------------------------- movies (TMDB) */

export interface Movie { title: string; date: string; genres: string[]; popularity: number }

const GENRES: Record<number, string> = {
  28: "action", 12: "adventure", 16: "animation", 35: "comedy", 80: "crime", 99: "documentary", 18: "drama", 10751: "family",
  14: "fantasy", 36: "history", 27: "horror", 10402: "music", 9648: "mystery", 10749: "romance", 878: "sci-fi", 53: "thriller",
  10752: "war", 37: "western",
};
const MOVIE_FAN = /\b(movies?|films?|cinema|theatres?|marvel|star wars|horror|sci[- ]?fi|disney|pixar)\b/i;

/** Movies in theatres now or opening in the next 10 days. Empty without a TMDB_API_KEY. */
export async function currentMovies(timezone: string, today: string): Promise<Movie[]> {
  const key = (env as any).TMDB_API_KEY as string | undefined;
  if (!key) return [];
  const region = countryFor(timezone) || "US";
  return (await cached(`tmdb_movies:${region}`, 24 * 3_600_000, async () => {
    const bearer = key.length > 40; // v4 "read access token" vs v3 api key
    const get = async (list: string) => {
      const qs = new URLSearchParams({ region, language: "en-US", page: "1", ...(bearer ? {} : { api_key: key }) });
      const res = await fetch(`https://api.themoviedb.org/3/movie/${list}?${qs}`, { headers: bearer ? { authorization: `Bearer ${key}` } : {} });
      if (!res.ok) throw new Error(`TMDB ${res.status}`);
      return ((await res.json()) as any).results ?? [];
    };
    const all = [...(await get("now_playing")), ...(await get("upcoming"))];
    const seen = new Set<string>();
    return all.filter((m: any) => m.title && !seen.has(m.title) && seen.add(m.title) && m.release_date && m.release_date <= addDays(today, 10) && m.release_date >= addDays(today, -35))
      .map((m: any) => ({ title: String(m.title), date: String(m.release_date), genres: (m.genre_ids ?? []).map((g: number) => GENRES[g]).filter(Boolean), popularity: Number(m.popularity ?? 0) }));
  })) ?? [];
}

/** A movie for someone who likes movies — matching a genre they mention if possible, else the biggest one out. */
export function matchMovie(movies: Movie[], interests: string, notesText: string): Movie | null {
  const t = `${interests} ${notesText}`.toLowerCase();
  if (!MOVIE_FAN.test(t) || !movies.length) return null;
  const sorted = [...movies].sort((a, b) => b.popularity - a.popularity);
  const named = sorted.find((m) => norm(t).includes(norm(m.title)) && m.title.length >= 5);
  if (named) return named;
  const genre = sorted.find((m) => m.genres.some((g) => t.includes(g.replace("sci-fi", "sci")) || (g === "sci-fi" && /sci[- ]?fi/.test(t))));
  return genre ?? sorted[0];
}

/* -------------------------------------------------------- web search (Tavily) */

export interface WebResult { title: string; url: string; content: string }
export const hasWebSearch = () => !!(env as any).TAVILY_API_KEY;

/** One web search, cached 3 days by its text (shared across people with the same interest + city). */
export async function webSearch(query: string, topic: "general" | "news" = "general", onlyCached = false, strict = false): Promise<WebResult[]> {
  const key = (env as any).TAVILY_API_KEY as string | undefined;
  if (!key) return [];
  const ck = `tavily:${topic}:${query.toLowerCase().replace(/\s+/g, " ").trim()}`.slice(0, 200);
  if (onlyCached) {
    try {
      const hit = JSON.parse((await getGlobal(ck)) ?? "null") as { at: number; data: WebResult[] } | null;
      return hit && Date.now() - hit.at < 3 * DAY ? hit.data : [];
    } catch { return []; }
  }
  const load = async () => {
    await useQuota("web"); // daily web-search limit per account (cached results don't count)
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ query, topic, search_depth: "basic", max_results: 6, time_range: "week", include_answer: false }),
    });
    if (!res.ok) throw new Error(`Tavily ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const d: any = await res.json();
    return ((d?.results ?? []) as any[]).map((r) => ({ title: String(r.title ?? ""), url: String(r.url ?? ""), content: String(r.content ?? "").slice(0, 800) }));
  };
  if (strict) { const data = await load(); await setGlobal(ck, JSON.stringify({ at: Date.now(), data })); return data; }
  return (await cached(ck, 3 * DAY, load)) ?? [];
}

/** The searches worth running for someone: events in the user's city around their top interests (nothing generic). */
export function webQueries(interests: string, city: string, monthName: string): string[] {
  const topics = splitInterests(interests).map((w) => w.trim()).filter((w) => w.length >= 3 && !/^(family|friends|travel|reading|tv)$/i.test(w)).slice(0, 2);
  const where = city.trim();
  if (!where) return [];
  // Only their own interests — never a generic "things to do in <city>" (owner: no random local events)
  return topics.map((t) => `${t} events in ${where} this week ${monthName}`);
}

/**
 * One real, uncached Tavily search for the owner's city; result saved as `last_web_test` (also run by the 15-minute job
 * when the `run_web_test` setting exists).
 */
export async function testWebSearch(): Promise<{ ok: boolean; message: string; ms?: number }> {
  if (!hasWebSearch()) return { ok: false, message: "Not connected — add TAVILY_API_KEY in Cloudflare (see below)." };
  const prefs = await getPrefs();
  const city = prefs.home_city || "Toronto";
  const month = new Date(`${localNow(prefs.timezone).date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const started = Date.now();
  try {
    const q = `things to do in ${city} this weekend ${month} ${Math.random().toString(36).slice(2, 5)}`;
    const results = await webSearch(q, "general", false, true);
    const out = { ok: results.length > 0, ms: Date.now() - started, count: results.length, titles: results.slice(0, 3).map((r) => r.title),
      message: results.length ? `Found ${results.length} results for ${city}, e.g. “${results[0].title}”` : "The search worked but found nothing — try again later." };
    await setSetting("last_web_test", JSON.stringify({ at: new Date().toISOString(), ...out }));
    return out;
  } catch (err) {
    const message = String((err as Error).message ?? err).slice(0, 200);
    await setSetting("last_web_test", JSON.stringify({ at: new Date().toISOString(), ok: false, message }));
    return { ok: false, message };
  }
}
