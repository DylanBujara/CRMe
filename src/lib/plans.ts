/**
 * Plan ideas: turn what MeRM knows about a person into a concrete reason to get together soon.
 *   • a visit — "Blair's in town Thursday" (a dated note in the next 10 days that sounds like a visit)
 *   • a game — their team plays soon (real schedules from ESPN: NHL/NBA/NFL/MLB/MLS, European soccer, UFC cards;
 *     "loves hockey" with no team named → your city's team), see sports.ts
 *   • something of theirs coming up (a dated note), a concert/show in your city that fits their interests, a movie
 *     they'd like, a holiday (Boxing Day, New Year's Eve…) — see happenings.ts
 *   • otherwise a low-key hangout on a day you're free, picked from their interests (beer, coffee, golf…)
 * Every idea names a real thing (never a vague "the game").
 * Used by suggested texts (the green "To <name>" box), check-ins and push notifications.
 */
import { type Contact, type Note, isoDate } from "./db";
import { availabilityOn, freeWindowsOn, windowsText, type Prefs } from "./prefs";
import { teamsIn, upcomingGames, sportsIn, localTeams, upcomingFights, type Game, type Team } from "./sports";
import { upcomingHolidays, cityEvents, matchEvent, currentMovies, matchMovie, hasWebSearch, webSearch, webQueries } from "./happenings";
import { getSetting, setSetting } from "./db";
import { hasAI, pickWebIdea, type WebPick } from "./ai";

export interface PlanIdea {
  /** Short line shown above the green box / in a check-in, e.g. "Blair's in town Thu · Bruins play 7pm". */
  headline: string;
  /** Plain-English facts for the AI to write the invite from. */
  context: string;
  kind: "visit+game" | "visit" | "game" | "event" | "web" | "show" | "movie" | "holiday" | "casual";
  /** A ready-to-send casual invite (used when the AI isn't available). */
  invite: string;
  /** Stable id of the hook, so check-ins don't repeat the same idea. */
  key: string;
  date: string | null;
}

const VISIT = /\b(in town|coming (to|back|home|up|down|over|in)|visit(ing|s)?|fly(ing)? in|back home|home for|staying (with|over)|comes? (to|home|back)|stopping by|road ?trip to)\b/i;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const diff = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** "tonight", "tomorrow", "Thu", "next Tue" relative to today. */
export function dayLabel(date: string, today: string) {
  const d = diff(today, date);
  if (d <= 0) return "today";
  if (d === 1) return "tomorrow";
  const wd = new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return d < 7 ? wd : `next ${wd}`;
}

/** A low-key way to hang out that fits their interests. */
export function activityFor(c: Contact, notes: Note[]): string {
  // What they can't do right now: recent notes about an injury / pregnancy / not drinking rule those ideas out
  const recent = notes.filter((n) => Date.now() - Date.parse(n.created_at) < 180 * 86_400_000).map((n) => n.content).join("\n");
  const all = notes.map((n) => n.content).join("\n");
  const hurt = /\b(injur\w*|surgery|operation|torn|tore|acl|broke(n)? (his|her|their|a|an)\b|sprain\w*|fractur\w*|concussion|crutches|(bad|sore|wrecked|busted) (knee|back|hip|shoulder|ankle)|pregnant|in hospital|chemo\w*)/i.test(recent);
  const dry = /\b(sober|(doesn'?t|does not|not|quit|stopped|no longer|gave up) drink(ing|s)?|quit alcohol|non-?drinker|pregnant|dry january|in recovery)\b/i.test(all);
  const t = `${c.interests} ${notes.slice(0, 10).map((n) => n.content).join(" ")}`.toLowerCase();
  const pick: [RegExp, string][] = [
    [/\bgolf/, "a round of golf"], [/\b(hik(e|ing)|trail)/, "a hike"], [/\b(run(ning)?|marathon|5k|10k)\b/, "a run"],
    [/\b(gym|lift(ing)?|workout|crossfit)/, "a workout"], [/\b(climb(ing)?|boulder)/, "a climbing session"],
    [/\b(craft beer|brewer(y|ies)|ipa|beer)/, "a beer"], [/\b(wine)/, "a glass of wine"], [/\b(coffee|espresso|latte)/, "a coffee"],
    [/\b(cook(ing)?|foodie|restaurant|sushi|tacos|bbq|pizza)/, "dinner"], [/\b(video ?games?|gaming|xbox|playstation|ps5|nintendo)/, "a game night"],
    [/\b(board games?)/, "a board game night"], [/\b(movie|film|cinema)/, "a movie"], [/\b(concert|music|band|gig)/, "a show"],
    [/\b(fish(ing)?)/, "some fishing"], [/\b(ski(ing)?|snowboard)/, "a ski day"], [/\b(tennis|pickleball|padel)/, "a game of pickleball"],
    [/\b(hockey|nhl|basketball|nba|football|nfl|baseball|mlb|soccer|ufc|mma|sports)/, "a beer at a sports bar"],
  ];
  const active = /golf|hike|run$|workout|climbing|fishing|ski|pickleball/, booze = /beer|wine/;
  for (const [re, what] of pick) if (re.test(t) && !(hurt && active.test(what)) && !(dry && booze.test(what))) return what;
  return dry || /\b(mom|dad|mother|father|grand(ma|pa|mother|father)|aunt|uncle|parent)/i.test(c.relationship) ? "a coffee" : "a beer or a coffee";
}

/**
 * The best reason to get together with this person in the next week or so (or a casual idea on a free day).
 * Never throws: if the sports lookup fails it just skips games.
 */
const sameCity = (a: string, b: string) => a.toLowerCase().replace(/[^a-z]/g, "") === b.toLowerCase().replace(/[^a-z]/g, "");

/**
 * A real thing from the web (Tavily search + AI pick) for this person, cached 2 days per person.
 * mode "cached" never searches or calls the AI (used by check-ins, which look at everyone at once).
 */
async function webIdea(c: Contact, prefs: Prefs, today: string, mode: "full" | "cached"): Promise<WebPick | null> {
  if (!hasWebSearch() || !hasAI()) return null;
  const ck = `webidea:${c.id}`;
  const sig = `${c.interests}|${c.city}|${prefs.home_city}`;
  try {
    const hit = JSON.parse((await getSetting(ck)) ?? "null") as { at: number; sig: string; pick: WebPick | null } | null;
    if (hit && hit.sig === sig && Date.now() - hit.at < 2 * 86_400_000) return hit.pick && (!hit.pick.date || hit.pick.date >= today) ? hit.pick : null;
  } catch {}
  if (mode === "cached") return null;
  const month = new Date(`${today}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const results = (await Promise.all(webQueries(c.interests, prefs.home_city, month).map((q) => webSearch(q).catch(() => [])))).flat();
  const seen = new Set<string>();
  const unique = results.filter((r) => r.url && !seen.has(r.url) && seen.add(r.url));
  let failed = false;
  const pick = await pickWebIdea(c, prefs.home_city, today, unique).catch((err) => { console.error("pickWebIdea failed", err); failed = true; return null; });
  if (!failed) await setSetting(ck, JSON.stringify({ at: Date.now(), sig, pick })); // don't remember "nothing" after an error / daily limit
  return pick;
}

/**
 * Outside events (web finds, shows, movies) are an occasional treat, not daily (owner's rule): the same idea may show
 * for up to 2 days, then no new outside event for this person for 14 days. Interest-matched only (see callers).
 */
const EVENT_SHOW_MS = 2 * 86_400_000, EVENT_GAP_MS = 14 * 86_400_000;
async function outsideEventOk(contactId: number, key: string): Promise<boolean> {
  const ck = `event_idea:${contactId}`;
  let rec: { key: string; at: number } | null = null;
  try { rec = JSON.parse((await getSetting(ck)) ?? "null"); } catch {}
  const now = Date.now();
  if (rec && rec.key === key && now - rec.at < EVENT_SHOW_MS) return true;
  if (rec && now - rec.at < EVENT_GAP_MS) return false;
  await setSetting(ck, JSON.stringify({ key, at: now }));
  return true;
}

export async function planIdea(c: Contact, notes: Note[], prefs: Prefs, today: string, opts: { web?: "full" | "cached" } = {}): Promise<PlanIdea> {
  const first = c.name.split(/\s+/)[0];
  const home = prefs.home_city ?? "";
  const tz = prefs.timezone || "UTC";
  // Lives somewhere else → plans are a call, or something for when they visit
  const far = !!(c.city && home && !sameCity(c.city, home));
  const where = far ? `${first} lives in ${c.city} (the user lives in ${home}), so meeting in person needs a visit — otherwise suggest a call/FaceTime.` : "";
  const horizon = addDays(today, 10);
  const upcoming = notes.filter((n) => n.kind !== "reminder" && isoDate(n.event_date) && n.event_date! >= today && n.event_date! <= horizon)
    .sort((a, b) => a.event_date!.localeCompare(b.event_date!));
  const visit = upcoming.find((n) => VISIT.test(n.content));
  const notesText = notes.slice(0, 25).map((n) => n.content).join("\n");
  const about = `${c.interests}\n${notesText}`;
  const ok = (date: string) => availabilityOn(prefs, date) !== 0;

  // Real games: teams they name; else their sport's team in the user's city; plus UFC cards
  let games: Game[] = [];
  try {
    let teams: Team[] = await teamsIn(about);
    const sports = sportsIn(c.interests);
    for (const sp of sports) {
      if (!teams.some((t) => ({ nhl: "hockey", nba: "basketball", nfl: "football", mlb: "baseball" } as Record<string, string>)[t.league] === sp || (sp === "soccer" && !["nhl", "nba", "nfl", "mlb"].includes(t.league)))) {
        teams = [...teams, ...(await localTeams(sp, far ? c.city : home)).slice(0, 1)];
      }
    }
    for (const t of teams.slice(0, 4)) games.push(...(await upcomingGames(t, tz, 10)));
    if (/\b(ufc|mma)\b/i.test(about)) games.push(...(await upcomingFights(tz, 10)));
    games = games.filter((g) => g.localDate >= today && ok(g.localDate)).sort((a, b) => a.date.localeCompare(b.date));
  } catch (err) {
    console.error("planIdea: sports lookup failed", err);
  }
  const gameName = (g: Game) => g.title ?? `${g.team.name} ${g.home ? "vs" : "at"} ${g.opponent}`;
  const gameLine = (g: Game) => `${gameName(g)} ${dayLabel(g.localDate, today)} ${g.localTime}`;
  const local = (g: Game) => !!(home && g.venueCity && sameCity(g.venueCity, home));
  const gameFact = (g: Game) => {
    const who = g.title ? `${first} is into UFC. ${g.title} is on ${g.localDate}` : `${first} follows ${g.team.full}. They play ${g.home ? "at home vs" : "away at"} ${g.opponent} on ${g.localDate}`;
    const morning = /am$/.test(g.localTime) && !/^(11|12)/.test(g.localTime);
    return `${who} (${dayLabel(g.localDate, today)}) at ${g.localTime} (user's time)${g.venueCity ? `, in ${g.venueCity}` : ""}. ` +
      (local(g) ? `It's in the user's city — suggest going to it together, or watching at a bar.`
        : far ? `Suggest texting during it, or watching it together if they're visiting.`
        : morning ? `It's on in the morning here — suggest watching it at a pub over breakfast.`
        : g.title ? `Suggest watching the fights together at a bar or someone's place.` : `Suggest watching it together at a bar or someone's place.`) +
      (where ? ` ${where}` : "");
  };
  const gameInvite = (g: Game) => local(g)
    ? `${gameName(g)} ${dayLabel(g.localDate, today)} at ${g.localTime}, wanna go?`
    : `${gameName(g)} ${dayLabel(g.localDate, today)} at ${g.localTime}, wanna watch it together${/am$/.test(g.localTime) ? " over breakfast" : " over a beer"}?`;

  if (visit) {
    const vDay = visit.event_date!;
    // A game while they're around: on the visit day or the next few days, else the day before
    const g = games.find((x) => diff(vDay, x.localDate) >= 0 && diff(vDay, x.localDate) <= 3) ?? games.find((x) => diff(vDay, x.localDate) === -1);
    const visitFact = `Visit: "${visit.content}" on ${vDay} (${dayLabel(vDay, today)}). Suggest locking in a plan to see ${first} while they're around.`;
    if (g) {
      return { kind: "visit+game", key: `visit:${visit.id}`, date: vDay,
        headline: `${first}'s in town ${dayLabel(vDay, today)} · ${gameLine(g)}`,
        context: `${visitFact}\n${gameFact(g)}`,
        invite: `you're in town ${dayLabel(vDay, today)} right? ${gameInvite(g)}` };
    }
    const what = activityFor(c, notes);
    return { kind: "visit", key: `visit:${visit.id}`, date: vDay,
      headline: `${first}'s in town ${dayLabel(vDay, today)} — make a plan (${what}?)`,
      context: `${visitFact}\nA good low-key plan given their interests: ${what}.`,
      invite: `${first}! you're in town ${dayLabel(vDay, today)} right? let's grab ${what.replace(/^a /, "")}` };
  }
  const g = games.find((x) => diff(today, x.localDate) <= 7);
  if (g && !far) {
    return { kind: "game", key: `game:${g.team.league}:${g.team.id}:${g.localDate}:${g.name}`.slice(0, 120), date: g.localDate,
      headline: `${gameLine(g)} — ${local(g) ? "go" : "watch it"} with ${first}?`, context: gameFact(g), invite: gameInvite(g) };
  }
  const ev = upcoming[0];
  if (ev) {
    return { kind: "event", key: `event:${ev.id}`, date: ev.event_date,
      headline: `${first}: “${ev.content.replace(/[.!]+$/, "").slice(0, 50)}” ${dayLabel(ev.event_date!, today)}`,
      context: `Coming up for ${first} on ${ev.event_date} (${dayLabel(ev.event_date!, today)}): "${ev.content}". Suggest reaching out around it, or a plan to celebrate / catch up after.`,
      invite: `hey ${first}, ${ev.content.replace(/[.!]+$/, "").toLowerCase()} ${dayLabel(ev.event_date!, today)} right? how are you feeling about it?` };
  }
  if (!far && opts.web !== "cached") { // outside events only for the suggestion box, never check-ins
    // Something real from the web (events, markets, shows…) that fits their interests — needs TAVILY_API_KEY
    const web = await webIdea(c, prefs, today, opts.web ?? "full").catch(() => null);
    if (web && (!web.date || web.date <= horizon) && (await outsideEventOk(c.id, `web:${web.url || web.headline}`.slice(0, 120)))) {
      const when = web.date ? ` ${dayLabel(web.date, today)}` : "";
      return { kind: "web", key: `web:${web.url || web.headline}`.slice(0, 120), date: web.date || null,
        headline: `${web.headline.replace(/\s*[·—-]\s*$/, "")}${web.date && !/\b(mon|tue|wed|thu|fri|sat|sun|today|tomorrow)/i.test(web.headline) ? ` ·${when}` : ""} — with ${first}?`,
        context: `Found online: ${web.what}${web.date ? ` (on ${web.date}, ${dayLabel(web.date, today)})` : ""}. Source: ${web.url}. It fits ${first}'s interests (${c.interests}). Suggest going together — mention the specific thing.`,
        invite: `${first} have you seen this? ${web.headline.replace(/\s*·.*$/, "")}${when}, wanna go?` };
    }
    // A concert / comedy show / festival in the user's city that fits their interests
    const shows = await cityEvents(home, today).catch(() => []);
    const show = matchEvent(shows.filter((e) => ok(e.date)), c.interests, notesText, today, horizon);
    if (show && (await outsideEventOk(c.id, `show:${show.name}:${show.date}`.slice(0, 120)))) {
      const when = `${dayLabel(show.date, today)}${show.time ? ` ${show.time}` : ""}`;
      return { kind: "show", key: `show:${show.name}:${show.date}`.slice(0, 120), date: show.date,
        headline: `${show.name} ${when}${show.venue ? ` at ${show.venue}` : ""} — go with ${first}?`,
        context: `${show.name} (${show.kind || "live event"}) is on ${show.date} (${when}${show.venue ? `, at ${show.venue}` : ""}) in ${home}. It fits ${first}'s interests (${c.interests}). Suggest going together.`,
        invite: `${show.name} is on ${when}${show.venue ? ` at ${show.venue}` : ""}, wanna go?` };
    }
    // A movie they'd like
    const movie = matchMovie(await currentMovies(tz, today).catch(() => []), c.interests, notesText);
    if (movie && (await outsideEventOk(c.id, `movie:${movie.title}`.slice(0, 120)))) {
      let day: string | null = null;
      for (let i = 0; i <= 7 && !day; i++) { const d = addDays(today, i); if (d >= movie.date && availabilityOn(prefs, d) === 2) day = d; }
      const out = movie.date > today ? `opens ${dayLabel(movie.date, today)}` : "is in theatres";
      return { kind: "movie", key: `movie:${movie.title}`.slice(0, 120), date: day ?? movie.date,
        headline: `“${movie.title}” ${out} — see it with ${first}${day ? ` ${dayLabel(day, today)}` : ""}?`,
        context: `The movie "${movie.title}" (${movie.genres.join(", ") || "new release"}) ${out} (released ${movie.date}). ${first} likes movies (${c.interests}). Suggest seeing it together${day ? ` on ${day} (${dayLabel(day, today)}), a day the user is free` : ""}.`,
        invite: `have you seen ${movie.title} yet? wanna go${day ? ` ${dayLabel(day, today)}` : ""}?` };
    }
  }
  // A holiday coming up (Boxing Day, New Year's Eve, Canada Day…)
  // (far away → only the "send a note" kind; a hangout holiday isn't much use across the country)
  const hol = upcomingHolidays(today, tz, 7, c.relationship).find((h) => !far || h.type === "greet");
  if (hol) {
    const when = dayLabel(hol.date, today);
    const greet = hol.type === "greet" || far;
    return { kind: "holiday", key: `holiday:${hol.name}:${hol.date}`, date: hol.date,
      headline: greet ? `${hol.name} ${when} — send ${first} a note${far ? " or FaceTime" : ""}` : `${hol.name} ${when} — ${hol.idea} with ${first}?`.replace(/^the /, ""),
      context: `${hol.name} is on ${hol.date} (${when}). Typical idea: ${hol.idea}. ${greet ? `Suggest a warm, personal message${far ? " or a FaceTime" : ""} for it.` : `Suggest getting together for it.`}${where ? ` ${where}` : ""}`,
      invite: greet ? `${/^(Christmas|Easter|Thanksgiving|New Year's Day)$/.test(hol.name) ? `happy ${hol.name.replace("Christmas", "holidays").replace("New Year's Day", "new year")}` : `happy ${hol.name.replace(/^the /, "")}`} ${first}! hope you're doing well` : `${first} what are you up to for ${hol.name}? ${hol.idea}?` };
  }
  // Nothing special: suggest a low-key hangout on the next day the user is free (prefer "Free" days, then "Some time").
  let free: string | null = null;
  for (const want of [2, 1]) {
    for (let i = 1; i <= 7 && !free; i++) if (availabilityOn(prefs, addDays(today, i)) === want) free = addDays(today, i);
    if (free) break;
  }
  const what = far ? "a FaceTime catch-up" : activityFor(c, notes);
  const when = free ? dayLabel(free, today) : "this week";
  return { kind: "casual", key: `casual:${c.id}:${free ?? today}`, date: free,
    headline: `Free ${when} — ${what} with ${first}?`,
    context: `Nothing special is coming up, so suggest a simple, low-key way to get together: ${what}${free ? ` on ${free} (${when}), when the user is free ${windowsText(freeWindowsOn(prefs, free)) || ""}` : " sometime this week"}. Keep it easy to say yes to.${where ? ` ${where}` : ""}`,
    invite: `${first} you free ${when}? ${what}?` };
}
