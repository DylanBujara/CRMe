/**
 * Plan ideas: turn what MeRM knows about a person into a concrete, REALISTIC reason to get together.
 * First `meetWindow`: when and where could the two of you actually meet? Together now, one of you travelling to the other,
 * or living nearby. If not → no idea. Then the best thing to do there and then: a real game (ESPN schedules), a show,
 * movie or web find that fits their interests, a holiday, or something they like on a day you're free.
 * Used by the "Plan idea" line in a chat, suggested texts, check-ins and the slot machine.
 */
import { type Contact, type Note, isoDate } from "./db";
import { availabilityOn, freeWindowsOn, windowsText, type Prefs } from "./prefs";
import { teamsIn, upcomingGames, sportsIn, localTeams, upcomingFights, type Game, type Team } from "./sports";
import { upcomingHolidays, cityEvents, matchEvent, currentMovies, matchMovie, hasWebSearch, webSearch, webQueries } from "./happenings";
import { getSetting, getTogether, getTrips, setSetting } from "./db";
import { near, placeIn, zoneNear } from "./places";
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
  /** A realistic get-together (only these are shown as "Plan idea"). */
  meet: boolean;
  /** Where to look for tickets, for something they can go to. */
  link?: string;
  /** How MeRM says it in a chat reply (only for a game, or something they like while you're in the same place). */
  say?: string;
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

/** When and where the user and this person could realistically meet — or null if they couldn't (owner's rule: someone
 *  across the country only gets a plan when one of them is travelling to the other). */
interface Window { start: string; end: string; place: string; how: "with" | "trip" | "visit" | "local"; note?: Note }
async function meetWindow(c: Contact, notes: Note[], home: string, today: string): Promise<Window | null> {
  const until = addDays(today, 60);
  const stays = (await getTogether(c.id)).filter((t) => t.end >= today && t.start <= until).sort((a, b) => a.start.localeCompare(b.start));
  const stay = stays[0];
  if (stay) {
    // Where: said outright, else named in what you told MeRM about it, else whose place it is
    const said = stay.place || placeIn(stay.what) ||
      notes.filter((n) => n.in_person === 1 || VISIT.test(n.content) || /\b(stay|spend|trip|host)/i.test(n.content)).slice(0, 5).map((n) => placeIn(n.content)).find(Boolean);
    const atMine = /\b(with me|my (place|house|apartment)|visiting me|in town)\b/i.test(stay.what);
    const place = said || (atMine ? home : c.city || home);
    return { start: stay.start > today ? stay.start : today, end: stay.end, place, how: stay.start <= today ? "with" : near(place, home) ? "visit" : "trip" };
  }
  const far = !!(c.city && home && !near(c.city, home));
  if (c.city && far) {
    const trip = (await getTrips()).filter((t) => t.end >= today && t.start <= until && near(t.place, c.city)).sort((a, b) => a.start.localeCompare(b.start))[0];
    if (trip) return { start: trip.start > today ? trip.start : today, end: trip.end, place: trip.place, how: "trip" };
  }
  // They're coming here: a dated visit that's about seeing the user or being in the user's area (not "visiting his mom in Ohio")
  const visit = notes.filter((n) => n.kind !== "reminder" && isoDate(n.event_date) && n.event_date! >= today && n.event_date! <= until && VISIT.test(n.content))
    .filter((n) => { const p = placeIn(n.content); return p ? near(p, home) : n.in_person === 1 || /\b(in town|(coming|flying|comes?|back) home|home for|visiting (me|us|user|the user))\b/i.test(n.content); })
    .sort((a, b) => a.event_date!.localeCompare(b.event_date!))[0];
  if (visit) return { start: visit.event_date!, end: addDays(visit.event_date!, 3), place: home, how: "visit", note: visit };
  if (far) return null;
  // Lives nearby. If MeRM doesn't know where they live, having met before is a good sign
  if (home && !c.city && !notes.some((n) => n.in_person === 1)) return null;
  return { start: today, end: addDays(today, 10), place: home, how: "local" };
}

/**
 * The best REALISTIC reason to get together, or null. `meet: false` = not a get-together (a holiday note to send).
 */
export async function planIdea(c: Contact, notes: Note[], prefs: Prefs, today: string, opts: { web?: "full" | "cached" } = {}): Promise<PlanIdea | null> {
  const first = c.name.split(/\s+/)[0];
  const home = prefs.home_city ?? "";
  const tz = prefs.timezone || "UTC";
  const win = await meetWindow(c, notes, home, today);
  const notesText = notes.slice(0, 25).map((n) => n.content).join("\n");
  const about = `${c.interests}\n${c.about ?? ""}\n${notesText}`;
  if (!win) {
    // Too far to meet: only a warm note on a holiday (used by check-ins, never shown as a plan)
    const hol = upcomingHolidays(today, tz, 7, c.relationship).find((h) => h.type === "greet");
    return hol ? holidayIdea(hol, first, today, true) : null;
  }
  const tzThere = win.how === "local" ? tz : zoneNear(win.place) ?? tz;
  const together = win.how === "with";
  const horizon = win.end;
  const soon = win.how === "local" ? "" : win.how === "visit" ? `${first} is around from ${win.start}${win.end !== win.start ? ` to about ${win.end}` : ""}.` : together ? `The user is WITH ${first} until ${win.end}${win.place ? ` in ${win.place}` : ""}.` : `The user is in ${win.place} from ${win.start} to ${win.end}, near ${first}.`;
  const ok = (date: string) => date >= win.start && date <= win.end && (win.how !== "local" || availabilityOn(prefs, date) !== 0);

  // Real games they could go to or watch: their team, or the team that plays where the two of you will be
  let games: Game[] = [];
  try {
    const likes = `${c.interests} ${c.about ?? ""} ${notes.filter((n) => n.kind === "interest" || /\b(loves?|likes?|fan|plays?|watch(es|ing)?|into)\b/i.test(n.content)).map((n) => n.content).join(" ")}`;
    const teams: Team[] = await teamsIn(about);
    for (const sp of sportsIn(likes)) for (const t of await localTeams(sp, win.place)) if (!teams.some((x) => x.league === t.league && x.id === t.id)) teams.push(t);
    for (const t of teams.slice(0, 6)) games.push(...(await upcomingGames(t, tzThere, 21)));
    if (/\b(ufc|mma)\b/i.test(about)) games.push(...(await upcomingFights(tzThere, 21)));
    const named = new Set((await teamsIn(about)).map((t) => `${t.league}:${t.id}`));
    // A game on TV is only worth it for a team they actually follow; one they can go to always counts
    games = games.filter((g) => Date.parse(g.date) > Date.now() && ok(g.localDate) && (!!g.title || near(g.venueCity, win.place) || named.has(`${g.team.league}:${g.team.id}`)))
      .filter((g, i, all) => all.findIndex((x) => x.name === g.name && x.date === g.date) === i)
      .sort((a, b) => Number(near(b.venueCity, win.place)) - Number(near(a.venueCity, win.place)) || a.date.localeCompare(b.date));
  } catch (err) {
    console.error("planIdea: sports lookup failed", err);
  }
  const gameName = (g: Game) => g.title ?? `${g.team.name} ${g.home ? "vs" : "at"} ${g.opponent}`;
  const gameLine = (g: Game) => `${gameName(g)} ${dayLabel(g.localDate, today)} ${g.localTime}`;
  const local = (g: Game) => near(g.venueCity, win.place);
  const gameFact = (g: Game) =>
    `${g.title ? `${first} is into UFC. ${g.title}` : `${gameName(g)} (${g.team.full})`} is on ${g.localDate} (${dayLabel(g.localDate, today)}) at ${g.localTime} local time${g.venueCity ? `, in ${g.venueCity}` : ""}. ` +
    (local(g) ? "They could go to it together." : "They could watch it together.") + (soon ? ` ${soon}` : "");
  const gameInvite = (g: Game) => local(g)
    ? `${gameName(g)} ${dayLabel(g.localDate, today)} at ${g.localTime}, wanna go?`
    : `${gameName(g)} ${dayLabel(g.localDate, today)} at ${g.localTime}, wanna watch it together?`;
  const gameSay = (g: Game) => {
    const when = `${dayLabel(g.localDate, today)} at ${g.localTime}`;
    const what = !g.title && /^(nhl|nba|nfl|mlb)$/.test(g.team.league) ? `The ${g.team.name} ${g.home ? "are home to" : "play"} the ${g.opponent} ${when}` : `${gameName(g)} is on ${when}`;
    return `${what}. ${local(g) ? `${first} would probably love that.` : `Could be a good one to watch with ${first}.`}`;
  };
  const g = games[0];
  const activity = activityFor(c, notes);
  const fits = activity !== "a beer or a coffee" && activity !== "a coffee"; // comes from something they actually like

  // 1) You're together, or one of you is travelling to the other
  if (win.how !== "local") {
    const span = win.start === today ? "" : ` ${dayLabel(win.start, today)}`;
    const lead = together ? "" : win.how === "visit" ? `${first}'s in town${span} · ` : `You're in ${win.place}${span} · `;
    if (g) return { meet: true, kind: win.how === "visit" ? "visit+game" : "game", key: `game:${g.team.league}:${g.team.id}:${g.localDate}:${g.name}`.slice(0, 120), date: g.localDate,
      headline: `${lead}${gameLine(g)}${together ? `, ${local(g) ? "go" : "watch it"} with ${first}?` : ""}`, context: gameFact(g), invite: gameInvite(g), say: gameSay(g),
      link: local(g) ? ticketLink(gameName(g), g.localDate) : undefined };
    if (together && !fits) return null; // nothing specific to add: they're already hanging out
    return { meet: true, kind: "visit", key: `visit:${win.note?.id ?? `${c.id}:${win.start}`}`, date: win.start,
      headline: together ? `While you're with ${first}: ${activity}?` : `${lead}${activity}?`,
      say: fits ? `Maybe ${activity} while ${together ? "you're together" : win.how === "visit" ? `${first}'s in town` : `you're in ${win.place}`}.` : undefined,
      context: `${soon} Something that suits them: ${activity}.`,
      invite: win.how === "visit" ? `${first}! you're in town${span} right? let's grab ${activity.replace(/^a /, "")}` : `i'm in ${win.place}${span}! ${activity}?` };
  }

  // 2) They live nearby
  if (g && diff(today, g.localDate) <= 7) {
    return { meet: true, kind: "game", key: `game:${g.team.league}:${g.team.id}:${g.localDate}:${g.name}`.slice(0, 120), date: g.localDate,
      headline: `${gameLine(g)}, ${local(g) ? "go" : "watch it"} with ${first}?`, context: gameFact(g), invite: gameInvite(g), say: gameSay(g), link: local(g) ? ticketLink(gameName(g), g.localDate) : undefined };
  }
  if (opts.web !== "cached") { // outside events only for the suggestion box, never check-ins
    // Something real from the web (events, markets, shows…) that fits their interests — needs TAVILY_API_KEY
    const web = await webIdea(c, prefs, today, opts.web ?? "full").catch(() => null);
    if (web && (!web.date || web.date <= horizon) && (await outsideEventOk(c.id, `web:${web.url || web.headline}`.slice(0, 120)))) {
      const when = web.date ? ` ${dayLabel(web.date, today)}` : "";
      return { meet: true, kind: "web", key: `web:${web.url || web.headline}`.slice(0, 120), date: web.date || null,
        headline: `${web.headline.replace(/\s*[·—-]\s*$/, "")}${web.date && !/\b(mon|tue|wed|thu|fri|sat|sun|today|tomorrow)/i.test(web.headline) ? ` ·${when}` : ""} — with ${first}?`,
        context: `Found online: ${web.what}${web.date ? ` (on ${web.date}, ${dayLabel(web.date, today)})` : ""}. Source: ${web.url}. It fits ${first}'s interests (${c.interests}). Suggest going together — mention the specific thing.`,
        invite: `${first} have you seen this? ${web.headline.replace(/\s*·.*$/, "")}${when}, wanna go?` };
    }
    // A concert / comedy show / festival in the user's city that fits their interests
    const shows = await cityEvents(home, today).catch(() => []);
    const show = matchEvent(shows.filter((e) => ok(e.date)), c.interests, notesText, today, horizon);
    if (show && (await outsideEventOk(c.id, `show:${show.name}:${show.date}`.slice(0, 120)))) {
      const when = `${dayLabel(show.date, today)}${show.time ? ` ${show.time}` : ""}`;
      return { meet: true, kind: "show", key: `show:${show.name}:${show.date}`.slice(0, 120), date: show.date,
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
      return { meet: true, kind: "movie", key: `movie:${movie.title}`.slice(0, 120), date: day ?? movie.date,
        headline: `“${movie.title}” ${out} — see it with ${first}${day ? ` ${dayLabel(day, today)}` : ""}?`,
        context: `The movie "${movie.title}" (${movie.genres.join(", ") || "new release"}) ${out} (released ${movie.date}). ${first} likes movies (${c.interests}). Suggest seeing it together${day ? ` on ${day} (${dayLabel(day, today)}), a day the user is free` : ""}.`,
        invite: `have you seen ${movie.title} yet? wanna go${day ? ` ${dayLabel(day, today)}` : ""}?` };
    }
  }
  // A holiday coming up (Boxing Day, New Year's Eve, Canada Day…)
  const hol = upcomingHolidays(today, tz, 7, c.relationship)[0];
  if (hol) return holidayIdea(hol, first, today, false);
  // Otherwise something they like, on the next day the user is free (prefer "Free" days, then "Some time")
  let free: string | null = null;
  for (const want of [2, 1]) {
    for (let i = 1; i <= 7 && !free; i++) if (availabilityOn(prefs, addDays(today, i)) === want) free = addDays(today, i);
    if (free) break;
  }
  if (!free) return null;
  const when = dayLabel(free, today);
  return { meet: fits, kind: "casual", key: `casual:${c.id}:${free}`, date: free,
    headline: `Free ${when}: ${activity} with ${first}?`,
    context: `Nothing special is coming up, so suggest a simple, low-key way to get together: ${activity} on ${free} (${when}), when the user is free ${windowsText(freeWindowsOn(prefs, free)) || ""}. Keep it easy to say yes to.`,
    invite: `${first} you free ${when}? ${activity}?` };
}

const ticketLink = (what: string, date: string) => `https://www.google.com/search?q=${encodeURIComponent(`${what} tickets ${date}`)}`;

function holidayIdea(hol: ReturnType<typeof upcomingHolidays>[number], first: string, today: string, far: boolean): PlanIdea {
  const when = dayLabel(hol.date, today), greet = hol.type === "greet" || far;
  return { meet: !greet, kind: "holiday", key: `holiday:${hol.name}:${hol.date}`, date: hol.date,
    headline: greet ? `${hol.name} ${when}: send ${first} a note` : `${hol.name} ${when}: ${hol.idea} with ${first}?`.replace(/^the /, ""),
    context: `${hol.name} is on ${hol.date} (${when}). ${greet ? "Suggest a warm, personal message for it (they can't meet in person)." : `Typical idea: ${hol.idea}. Suggest getting together for it.`}`,
    invite: greet ? `${/^(Christmas|Easter|Thanksgiving|New Year's Day)$/.test(hol.name) ? `happy ${hol.name.replace("Christmas", "holidays").replace("New Year's Day", "new year")}` : `happy ${hol.name.replace(/^the /, "")}`} ${first}! hope you're doing well` : `${first} what are you up to for ${hol.name}? ${hol.idea}?` };
}
