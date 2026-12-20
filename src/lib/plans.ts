/**
 * Plan ideas: turn what CRMe knows about a person into a concrete reason to get together soon.
 *   • a visit — "Blair's in town Thursday" (a dated note in the next 10 days that sounds like a visit)
 *   • a game — their team plays soon (real schedule from ESPN, see sports.ts)
 *   • otherwise a low-key hangout on a day you're free, picked from their interests (beer, coffee, golf…)
 * Used by suggested texts (the green "To <name>" box), check-ins and push notifications.
 */
import { type Contact, type Note, isoDate } from "./db";
import { availabilityOn, type Prefs } from "./prefs";
import { teamsIn, upcomingGames, type Game } from "./sports";

export interface PlanIdea {
  /** Short line shown above the green box / in a check-in, e.g. "Blair's in town Thu · Bruins play 7pm". */
  headline: string;
  /** Plain-English facts for the AI to write the invite from. */
  context: string;
  kind: "visit+game" | "visit" | "game" | "event" | "casual";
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
  const t = `${c.interests} ${notes.slice(0, 10).map((n) => n.content).join(" ")}`.toLowerCase();
  const pick: [RegExp, string][] = [
    [/\bgolf/, "a round of golf"], [/\b(hik(e|ing)|trail)/, "a hike"], [/\b(run(ning)?|marathon|5k|10k)\b/, "a run"],
    [/\b(gym|lift(ing)?|workout|crossfit)/, "a workout"], [/\b(climb(ing)?|boulder)/, "a climbing session"],
    [/\b(craft beer|brewer(y|ies)|ipa|beer)/, "a beer"], [/\b(wine)/, "a glass of wine"], [/\b(coffee|espresso|latte)/, "a coffee"],
    [/\b(cook(ing)?|foodie|restaurant|sushi|tacos|bbq|pizza)/, "dinner"], [/\b(video ?games?|gaming|xbox|playstation|ps5|nintendo)/, "a game night"],
    [/\b(board games?)/, "a board game night"], [/\b(movie|film|cinema)/, "a movie"], [/\b(concert|music|band|gig)/, "a show"],
    [/\b(fish(ing)?)/, "some fishing"], [/\b(ski(ing)?|snowboard)/, "a ski day"], [/\b(tennis|pickleball|padel)/, "a game of pickleball"],
    [/\b(hockey|nhl|basketball|nba|football|nfl|baseball|mlb|soccer|sports)/, "a beer and the game"],
  ];
  for (const [re, what] of pick) if (re.test(t)) return what;
  return /\b(mom|dad|mother|father|grand(ma|pa|mother|father)|aunt|uncle|parent)/i.test(c.relationship) ? "a coffee" : "a beer or a coffee";
}

/**
 * The best reason to get together with this person in the next week or so (or a casual idea on a free day).
 * Never throws: if the sports lookup fails it just skips games.
 */
const sameCity = (a: string, b: string) => a.toLowerCase().replace(/[^a-z]/g, "") === b.toLowerCase().replace(/[^a-z]/g, "");

export async function planIdea(c: Contact, notes: Note[], prefs: Prefs, today: string): Promise<PlanIdea> {
  const first = c.name.split(/\s+/)[0];
  const home = prefs.home_city ?? "";
  // Lives somewhere else → plans are a call, or something for when they visit
  const far = !!(c.city && home && !sameCity(c.city, home));
  const where = far ? `${first} lives in ${c.city} (the user lives in ${home}), so meeting in person needs a visit — otherwise suggest a call/FaceTime.` : "";
  const horizon = addDays(today, 10);
  const upcoming = notes.filter((n) => n.kind !== "reminder" && isoDate(n.event_date) && n.event_date! >= today && n.event_date! <= horizon)
    .sort((a, b) => a.event_date!.localeCompare(b.event_date!));
  const visit = upcoming.find((n) => VISIT.test(n.content));

  let games: Game[] = [];
  try {
    const teams = await teamsIn(`${c.interests}\n${notes.slice(0, 25).map((n) => n.content).join("\n")}`);
    for (const t of teams) games.push(...(await upcomingGames(t, prefs.timezone, 10)));
    games = games.filter((g) => g.localDate >= today && availabilityOn(prefs, g.localDate) !== 0).sort((a, b) => a.date.localeCompare(b.date));
  } catch (err) {
    console.error("planIdea: sports lookup failed", err);
  }
  const gameLine = (g: Game) => `${g.team.name} ${g.home ? "vs" : "at"} ${g.opponent} ${dayLabel(g.localDate, today)} ${g.localTime}`;
  const gameFact = (g: Game) => {
    const local = !!(home && g.venueCity && sameCity(g.venueCity, home));
    return `${first} follows the ${g.team.full}. They play ${g.home ? "at home vs" : "away at"} ${g.opponent} on ${g.localDate} (${dayLabel(g.localDate, today)}) at ${g.localTime} (user's time)${g.venueCity ? `, in ${g.venueCity}` : ""}. ` +
      (local ? `The game is in the user's city — suggest going to it together, or watching at a bar.` : far ? `Suggest texting or calling during the game, or watching it together if they're visiting.` : `Suggest watching it together at a bar or someone's place.`) +
      (where ? ` ${where}` : "");
  };

  if (visit) {
    const vDay = visit.event_date!;
    // A game while they're around: on the visit day or the next few days, else the day before
    const g = games.find((x) => diff(vDay, x.localDate) >= 0 && diff(vDay, x.localDate) <= 3) ?? games.find((x) => diff(vDay, x.localDate) === -1);
    const visitFact = `Visit: "${visit.content}" on ${vDay} (${dayLabel(vDay, today)}). Suggest locking in a plan to see ${first} while they're around.`;
    if (g) {
      return { kind: "visit+game", key: `visit:${visit.id}`, date: vDay,
        headline: `${first}'s in town ${dayLabel(vDay, today)} · ${g.team.name} play ${dayLabel(g.localDate, today)} ${g.localTime}`,
        context: `${visitFact}\n${gameFact(g)}` };
    }
    return { kind: "visit", key: `visit:${visit.id}`, date: vDay,
      headline: `${first}'s in town ${dayLabel(vDay, today)} — make a plan (${activityFor(c, notes)}?)`,
      context: `${visitFact}\nA good low-key plan given their interests: ${activityFor(c, notes)}.` };
  }
  const g = games.find((x) => diff(today, x.localDate) <= 7);
  if (g && !far) {
    return { kind: "game", key: `game:${g.team.league}:${g.team.id}:${g.localDate}`, date: g.localDate,
      headline: `${gameLine(g)} — watch it with ${first}?`, context: gameFact(g) };
  }
  const ev = upcoming[0];
  if (ev) {
    return { kind: "event", key: `event:${ev.id}`, date: ev.event_date,
      headline: `${first}: “${ev.content.replace(/[.!]+$/, "").slice(0, 50)}” ${dayLabel(ev.event_date!, today)}`,
      context: `Coming up for ${first} on ${ev.event_date} (${dayLabel(ev.event_date!, today)}): "${ev.content}". Suggest reaching out around it, or a plan to celebrate / catch up after.` };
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
    context: `Nothing special is coming up, so suggest a simple, low-key way to get together: ${what}${free ? ` on ${free} (${when}), a day the user is free` : " sometime this week"}. Keep it easy to say yes to.${where ? ` ${where}` : ""}` };
}
