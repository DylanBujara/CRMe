/**
 * Real sports schedules for "plan ideas": finds the pro teams a person follows (from their interests and notes) and
 * their upcoming games, using ESPN's free public data (no key needed). Cached in the settings table.
 */
import { getGlobal, setGlobal } from "./db";
import { teamsNear } from "./places";

const LEAGUES = [
  { key: "nhl", path: "hockey/nhl", sport: "hockey" },
  { key: "nba", path: "basketball/nba", sport: "basketball" },
  { key: "nfl", path: "football/nfl", sport: "football" },
  { key: "mlb", path: "baseball/mlb", sport: "baseball" },
  { key: "mls", path: "soccer/usa.1", sport: "soccer" },
  // European soccer (watched on TV / at a pub)
  { key: "epl", path: "soccer/eng.1", sport: "soccer" },
  { key: "efl", path: "soccer/eng.2", sport: "soccer" },
  { key: "spfl", path: "soccer/sco.1", sport: "soccer" },
  { key: "laliga", path: "soccer/esp.1", sport: "soccer" },
  { key: "bund", path: "soccer/ger.1", sport: "soccer" },
  { key: "seriea", path: "soccer/ita.1", sport: "soccer" },
  { key: "ligue1", path: "soccer/fra.1", sport: "soccer" },
] as const;
type LeagueKey = (typeof LEAGUES)[number]["key"];
export type Sport = (typeof LEAGUES)[number]["sport"];

/** Words that say someone follows a sport (used to accept short team names and to pick a local team). */
export const SPORT_WORDS: Record<Sport, RegExp> = {
  hockey: /\b(hockey|nhl|puck)\b/i,
  basketball: /\b(basketball|nba|hoops)\b/i,
  football: /\b(football|nfl)\b/i,
  baseball: /\b(baseball|mlb)\b/i,
  soccer: /\b(soccer|mls|football club|fc|footy|premier league|epl|la liga|serie a|bundesliga|championship)\b/i,
};
const sportOf = (k: LeagueKey): Sport => LEAGUES.find((l) => l.key === k)!.sport;
/** Popular short names people actually use. */
const ALIASES: Record<string, string[]> = {
  "Toronto Maple Leafs": ["leafs"], "Montreal Canadiens": ["habs"], "Ottawa Senators": ["sens"],
  "Boston Bruins": ["bs"], "Toronto Blue Jays": ["jays"], "Toronto Raptors": ["raps"], "San Francisco 49ers": ["niners"],
  "New England Patriots": ["pats"], "Tampa Bay Buccaneers": ["bucs"], "New York Yankees": ["yanks"],
  "Philadelphia 76ers": ["sixers"], "Columbus Blue Jackets": ["jackets"], "Vegas Golden Knights": ["knights"],
  "Manchester United": ["man utd", "man united"], "Manchester City": ["man city"], "Tottenham Hotspur": ["spurs", "tottenham"],
  "Barcelona": ["barca"], "Paris Saint-Germain": ["psg"], "Bayern Munich": ["bayern"], "Juventus": ["juve"],
  "Newcastle United": ["newcastle"], "Wolverhampton Wanderers": ["wolves"], "Internazionale": ["inter milan"],
};
/** Team names that are also everyday words or shared by several leagues — only matched with the city or a sport word. */
const COMMON = new Set([
  // shared by several leagues
  "kings", "jets", "giants", "rangers", "panthers", "cardinals",
  // everyday words / animals / colours
  "heat", "magic", "thunder", "wild", "stars", "lightning", "sun", "fire", "union", "galaxy", "united", "city", "storm",
  "sky", "dream", "sparks", "jazz", "nets", "suns", "blues", "bears", "lions", "eagles", "chiefs", "saints", "twins",
  "reds", "royals", "angels", "tigers", "rams", "bills", "bucks", "hawks", "rockets", "spurs", "devils", "ducks",
  "sharks", "flames", "rays", "pirates", "nationals", "athletics", "guardians", "colts", "titans", "raiders", "chargers",
  "dolphins", "vikings", "falcons", "cowboys", "ravens", "warriors", "bulls", "pacers", "pistons", "hornets", "wizards",
  "cavaliers", "knights", "jackets", "pats", "bucs", "bs", "avalanche", "predators", "islanders", "capitals",
  "penguins", "senators", "rockies", "mariners", "brewers", "browns", "jaguars", "commanders", "kraken", "rapids",
  "crew", "fire", "orlando city", "sounders", "whitecaps", "timbers", "dynamo", "revolution", "red bulls", "earthquakes",
]);

export interface Team { league: LeagueKey; id: string; name: string; full: string; city: string }
export interface Game {
  team: Team; date: string; localDate: string; localTime: string; opponent: string; home: boolean; venueCity: string; name: string;
  /** Set for events without a home team (UFC cards): the full event name. */
  title?: string;
}

const DAY = 86_400_000;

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
    console.error("ESPN fetch failed", key, err);
    return null;
  }
}

async function espn(path: string): Promise<any> {
  const res = await fetch(`https://site.api.espn.com/apis/site/v2/sports/${path}`, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error(`ESPN ${res.status} for ${path}`);
  return res.json();
}

async function leagueTeams(l: (typeof LEAGUES)[number]): Promise<Team[]> {
  return (await cached(`espn_teams:${l.key}`, 14 * DAY, async () => {
    const d = await espn(`${l.path}/teams`);
    const list = d?.sports?.[0]?.leagues?.[0]?.teams ?? [];
    return list.map((x: any) => ({
      league: l.key, id: String(x.team.id), name: String(x.team.name ?? x.team.shortDisplayName ?? ""),
      full: String(x.team.displayName ?? ""), city: String(x.team.location ?? ""),
    })) as Team[];
  })) ?? [];
}

const norm = (t: string) => ` ${t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ")} `;

/** The teams mentioned in someone's interests / notes, e.g. "huge Bruins fan" → Boston Bruins. */
export async function teamsIn(text: string): Promise<Team[]> {
  const t = norm(text);
  if (t.trim().length < 3) return [];
  const found: Team[] = [];
  for (const l of LEAGUES) {
    const sportHint = SPORT_WORDS[l.sport].test(text);
    // Soccer club names are often just a town ("Lens", "Como", "Leeds"), so only trust them when soccer is mentioned
    if (l.sport === "soccer" && !sportHint && l.key !== "mls") continue;
    for (const team of await leagueTeams(l)) {
      const nick = team.name.toLowerCase();
      const names = [nick, ...(ALIASES[team.full] ?? [])];
      const full = t.includes(norm(team.full)) || (team.city && team.city !== team.full && t.includes(norm(`${team.city} ${nick}`)));
      const short = names.some((n) => n && n.length > 2 && t.includes(norm(n)) && (!COMMON.has(n) || sportHint));
      if (full || short) found.push(team);
    }
  }
  // "Kings" with "hockey" nearby shouldn't also match the NBA Kings: keep a league only if the sport fits, when it's ambiguous
  const byName = new Map<string, Team[]>();
  for (const f of found) byName.set(f.name.toLowerCase(), [...(byName.get(f.name.toLowerCase()) ?? []), f]);
  return found.filter((f) => {
    const same = byName.get(f.name.toLowerCase())!;
    return same.length === 1 || SPORT_WORDS[sportOf(f.league)].test(text) || t.includes(norm(f.full));
  }).slice(0, 4);
}

/** The sports someone follows in general ("loves hockey") — used when they don't name a team. */
export function sportsIn(text: string): Sport[] {
  return (Object.keys(SPORT_WORDS) as Sport[]).filter((s) => SPORT_WORDS[s].test(text));
}

/** The pro team(s) of a sport that play around a place, e.g. ("hockey", "Fort Lauderdale") → Florida Panthers. */
export async function localTeams(sport: Sport, city: string): Promise<Team[]> {
  const c = norm(city).trim();
  if (!c) return [];
  const out: Team[] = [];
  const nearby = new Set(teamsNear(city).map(norm));
  for (const l of LEAGUES.filter((x) => x.sport === sport && ["nhl", "nba", "nfl", "mlb", "mls"].includes(x.key))) {
    for (const team of await leagueTeams(l)) if (` ${norm(team.city)} ${norm(team.full)} `.includes(` ${c} `) || nearby.has(norm(team.full))) out.push(team);
  }
  return out;
}

/** Upcoming UFC cards (no teams — one event per card), times in the owner's time zone. */
export async function upcomingFights(timezone: string, days = 10): Promise<Game[]> {
  const cards = (await cached("espn_ufc", 12 * 3_600_000, async () => {
    const d = await espn("mma/ufc/scoreboard");
    const cal = (d?.leagues?.[0]?.calendar ?? []) as any[];
    const venue = new Map<string, string>();
    for (const e of d?.events ?? []) venue.set(String(e.name), e.competitions?.[0]?.venue?.address?.city ?? "");
    return cal.map((c) => ({ name: String(c.label ?? ""), date: String(c.startDate ?? ""), city: venue.get(String(c.label)) ?? "" }))
      .filter((c) => c.name && c.date && Date.parse(c.date) > Date.now() - 6 * 3_600_000 && Date.parse(c.date) < Date.now() + 60 * DAY);
  })) ?? [];
  const ufc: Team = { league: "nhl" as LeagueKey, id: "ufc", name: "UFC", full: "UFC", city: "" };
  const until = Date.now() + days * DAY;
  return cards.filter((c) => Date.parse(c.date) > Date.now() - 6 * 3_600_000 && Date.parse(c.date) < until).map((c) => {
    const { localDate, localTime } = localParts(new Date(c.date), timezone);
    return { team: ufc, date: c.date, localDate, localTime, opponent: "", home: false, venueCity: c.city, name: c.name, title: c.name };
  });
}

function localParts(d: Date, timezone: string) {
  const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const localTime = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "").replace(" ", "").toLowerCase();
  return { localDate, localTime };
}

/** A team's games in the next `days` days, with the date/time in the owner's time zone. */
export async function upcomingGames(team: Team, timezone: string, days = 10): Promise<Game[]> {
  const l = LEAGUES.find((x) => x.key === team.league)!;
  const events = (await cached(`espn_sched:${team.league}:${team.id}`, 12 * 3_600_000, async () => {
    // Soccer schedules only list upcoming matches with ?fixture=true
    const d = await espn(`${l.path}/teams/${team.id}/schedule${l.sport === "soccer" ? "?fixture=true" : ""}`);
    const now = Date.now();
    return (d?.events ?? [])
      .filter((e: any) => Date.parse(e.date) > now - 3 * 3_600_000 && Date.parse(e.date) < now + 21 * DAY)
      .map((e: any) => {
        const comp = e.competitions?.[0] ?? {};
        const us = (comp.competitors ?? []).find((c: any) => String(c.team?.id) === team.id);
        const them = (comp.competitors ?? []).find((c: any) => String(c.team?.id) !== team.id);
        return { date: e.date, name: e.name, home: us?.homeAway === "home", opponent: them?.team?.shortDisplayName ?? them?.team?.displayName ?? "", venueCity: comp.venue?.address?.city ?? "" };
      });
  })) ?? [];
  const until = Date.now() + days * DAY;
  return events
    .filter((e: any) => Date.parse(e.date) > Date.now() - 3 * 3_600_000 && Date.parse(e.date) < until)
    .map((e: any) => {
      const { localDate, localTime } = localParts(new Date(e.date), timezone);
      return { team, date: e.date, localDate, localTime, opponent: e.opponent, home: e.home, venueCity: e.venueCity, name: e.name };
    });
}
