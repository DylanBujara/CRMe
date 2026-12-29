/**
 * Which places are close enough to meet up (no AI, no lookups). A metro area = its towns + the pro teams that play there,
 * because teams often play in a suburb (the Florida Panthers in Sunrise, near Miami / Fort Lauderdale).
 */
const AREAS: { towns: string; teams?: string }[] = [
  { towns: "miami|fort lauderdale|ft lauderdale|sunrise|miami beach|miami gardens|hollywood fl|boca raton|west palm beach|palm beach|palm beach gardens|delray beach|boynton beach|pompano beach|deerfield beach|coral springs|coral gables|plantation|weston|pembroke pines|hallandale|hallandale beach|aventura|doral|jupiter|parkland|davie|south florida|florida", teams: "Florida Panthers|Miami Heat|Miami Dolphins|Miami Marlins|Inter Miami CF" },
  { towns: "tampa|tampa bay|st petersburg|clearwater|sarasota|bradenton", teams: "Tampa Bay Lightning|Tampa Bay Buccaneers|Tampa Bay Rays" },
  { towns: "orlando|kissimmee|winter park", teams: "Orlando Magic|Orlando City SC" },
  { towns: "jacksonville", teams: "Jacksonville Jaguars" },
  { towns: "toronto|mississauga|brampton|markham|vaughan|scarborough|etobicoke|north york|richmond hill|oakville|burlington|pickering|ajax|whitby|oshawa|milton|newmarket|aurora|gta|hamilton", teams: "Toronto Maple Leafs|Toronto Raptors|Toronto Blue Jays|Toronto FC" },
  { towns: "montreal|laval|longueuil|brossard", teams: "Montreal Canadiens|CF Montréal" },
  { towns: "ottawa|kanata|gatineau|nepean|orleans", teams: "Ottawa Senators" },
  { towns: "vancouver|burnaby|richmond bc|surrey|north vancouver|coquitlam|new westminster|langley|delta", teams: "Vancouver Canucks|Vancouver Whitecaps" },
  { towns: "calgary|airdrie|okotoks", teams: "Calgary Flames" },
  { towns: "edmonton|sherwood park|st albert", teams: "Edmonton Oilers" },
  { towns: "winnipeg", teams: "Winnipeg Jets" },
  { towns: "halifax|dartmouth|bedford" }, { towns: "moncton|dieppe|riverview" }, { towns: "quebec city|quebec|levis" },
  { towns: "victoria|saanich|langford" }, { towns: "london ontario|london on" }, { towns: "waterloo|kitchener|cambridge ontario|guelph" },
  { towns: "boston|cambridge|somerville|brookline|quincy|foxborough|newton|waltham", teams: "Boston Bruins|Boston Celtics|Boston Red Sox|New England Patriots|New England Revolution" },
  { towns: "new york|new york city|nyc|manhattan|brooklyn|queens|bronx|the bronx|staten island|jersey city|hoboken|newark|elmont|east rutherford|harrison|long island|yonkers|flushing", teams: "New York Rangers|New York Islanders|New Jersey Devils|New York Knicks|Brooklyn Nets|New York Yankees|New York Mets|New York Giants|New York Jets|New York City FC|Red Bull New York" },
  { towns: "philadelphia|philly|chester|camden", teams: "Philadelphia Flyers|Philadelphia 76ers|Philadelphia Eagles|Philadelphia Phillies|Philadelphia Union" },
  { towns: "washington|washington dc|dc|arlington va|alexandria|bethesda|silver spring|landover", teams: "Washington Capitals|Washington Wizards|Washington Commanders|Washington Nationals|D.C. United" },
  { towns: "baltimore|towson", teams: "Baltimore Ravens|Baltimore Orioles" },
  { towns: "pittsburgh", teams: "Pittsburgh Penguins|Pittsburgh Steelers|Pittsburgh Pirates" },
  { towns: "buffalo|orchard park|niagara falls", teams: "Buffalo Sabres|Buffalo Bills" },
  { towns: "detroit|dearborn|ann arbor|royal oak|windsor", teams: "Detroit Red Wings|Detroit Pistons|Detroit Lions|Detroit Tigers" },
  { towns: "chicago|evanston|naperville|oak park|rosemont", teams: "Chicago Blackhawks|Chicago Bulls|Chicago Bears|Chicago Cubs|Chicago White Sox|Chicago Fire FC" },
  { towns: "columbus", teams: "Columbus Blue Jackets|Columbus Crew" },
  { towns: "cleveland|akron", teams: "Cleveland Cavaliers|Cleveland Browns|Cleveland Guardians" },
  { towns: "cincinnati", teams: "Cincinnati Bengals|Cincinnati Reds|FC Cincinnati" },
  { towns: "indianapolis", teams: "Indiana Pacers|Indianapolis Colts" },
  { towns: "milwaukee", teams: "Milwaukee Bucks|Milwaukee Brewers" }, { towns: "green bay", teams: "Green Bay Packers" },
  { towns: "minneapolis|st paul|saint paul|bloomington mn", teams: "Minnesota Wild|Minnesota Timberwolves|Minnesota Vikings|Minnesota Twins|Minnesota United FC" },
  { towns: "st louis|saint louis", teams: "St. Louis Blues|St. Louis Cardinals|St. Louis CITY SC" },
  { towns: "kansas city", teams: "Kansas City Chiefs|Kansas City Royals|Sporting Kansas City" },
  { towns: "nashville|franklin tn", teams: "Nashville Predators|Tennessee Titans|Nashville SC" },
  { towns: "memphis", teams: "Memphis Grizzlies" },
  { towns: "atlanta|marietta|decatur", teams: "Atlanta Hawks|Atlanta Falcons|Atlanta Braves|Atlanta United FC" },
  { towns: "raleigh|durham|cary|chapel hill", teams: "Carolina Hurricanes" },
  { towns: "charlotte", teams: "Charlotte Hornets|Carolina Panthers|Charlotte FC" },
  { towns: "new orleans|metairie", teams: "New Orleans Pelicans|New Orleans Saints" },
  { towns: "dallas|fort worth|arlington|plano|frisco|irving", teams: "Dallas Stars|Dallas Mavericks|Dallas Cowboys|Texas Rangers|FC Dallas" },
  { towns: "houston|sugar land|the woodlands", teams: "Houston Rockets|Houston Texans|Houston Astros|Houston Dynamo FC" },
  { towns: "san antonio", teams: "San Antonio Spurs" }, { towns: "austin|round rock", teams: "Austin FC" },
  { towns: "oklahoma city", teams: "Oklahoma City Thunder" },
  { towns: "denver|boulder|aurora co|commerce city|lakewood", teams: "Colorado Avalanche|Denver Nuggets|Denver Broncos|Colorado Rockies|Colorado Rapids" },
  { towns: "salt lake city|sandy|provo|park city", teams: "Utah Mammoth|Utah Jazz|Real Salt Lake" },
  { towns: "phoenix|scottsdale|tempe|glendale az|mesa|chandler", teams: "Phoenix Suns|Arizona Cardinals|Arizona Diamondbacks" },
  { towns: "las vegas|vegas|henderson|paradise", teams: "Vegas Golden Knights|Las Vegas Raiders" },
  { towns: "los angeles|la|inglewood|santa monica|pasadena|long beach|burbank|glendale|hollywood|west hollywood|carson|anaheim|irvine|orange county|newport beach|santa ana", teams: "Los Angeles Kings|Anaheim Ducks|Los Angeles Lakers|LA Clippers|Los Angeles Rams|Los Angeles Chargers|Los Angeles Dodgers|Los Angeles Angels|LA Galaxy|LAFC" },
  { towns: "san diego|la jolla", teams: "San Diego Padres|San Diego FC" },
  { towns: "san francisco|sf|oakland|berkeley|san jose|palo alto|santa clara|fremont|bay area", teams: "San Jose Sharks|Golden State Warriors|San Francisco 49ers|San Francisco Giants|San Jose Earthquakes" },
  { towns: "sacramento", teams: "Sacramento Kings" },
  { towns: "portland", teams: "Portland Trail Blazers|Portland Timbers" },
  { towns: "seattle|bellevue|tacoma|redmond|kirkland", teams: "Seattle Kraken|Seattle Seahawks|Seattle Mariners|Seattle Sounders FC" },
];
const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const TOWNS = AREAS.map((a) => a.towns.split("|"));

function areaOf(place: string): number {
  const full = norm(place), first = norm(place.split(",")[0]);
  let i = TOWNS.findIndex((t) => t.includes(full));
  if (i < 0) i = TOWNS.findIndex((t) => t.includes(first));
  return i;
}

/** Same city or metro area ("Fort Lauderdale" ~ "Sunrise"). Unknown places only match by name. */
export function near(a: string, b: string): boolean {
  if (!a?.trim() || !b?.trim()) return false;
  if (norm(a.split(",")[0]) === norm(b.split(",")[0])) return true;
  const i = areaOf(a);
  return i >= 0 && i === areaOf(b);
}

/** Time zones by each area's first town, so a game shows the time it is THERE. */
const ZONES: [RegExp, string][] = [
  [/^(vancouver|victoria|los angeles|san diego|san francisco|sacramento|portland|seattle|las vegas)$/, "America/Los_Angeles"],
  [/^(calgary|edmonton|denver|salt lake city)$/, "America/Denver"], [/^phoenix$/, "America/Phoenix"],
  [/^(winnipeg|chicago|milwaukee|green bay|minneapolis|st louis|kansas city|nashville|memphis|new orleans|dallas|houston|san antonio|austin|oklahoma city)$/, "America/Chicago"],
  [/^(halifax|moncton)$/, "America/Halifax"],
];
export function zoneNear(place: string): string | null {
  const first = TOWNS[areaOf(place)]?.[0];
  return first ? ZONES.find(([re]) => re.test(first))?.[1] ?? "America/New_York" : null;
}

/** Full names of the pro teams that play around a place. */
export function teamsNear(place: string): string[] {
  return AREAS[areaOf(place)]?.teams?.split("|") ?? [];
}

/** The first known place named in a sentence ("staying with Lenny in Florida" → "Florida"), or "". */
export function placeIn(text: string): string {
  const words = ` ${text.replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  let best = "", at = Infinity;
  for (const t of TOWNS.flat()) {
    if (t.length < 4) continue; // "la", "sf", "dc" are too easy to mistake
    // Must be written as a name (capital letter), so "delta" or "paradise" the words don't count
    const m = words.match(new RegExp(` (${t.split(" ").map((w) => `[${w[0]}${w[0].toUpperCase()}]${w.slice(1)}`).join(" ")}) `, "u"));
    if (!m || (m.index ?? 0) > at || (m[1][0] === m[1][0].toLowerCase() && !/^(florida|toronto|miami|vancouver|montreal|ottawa|calgary|edmonton|boston|chicago|new york|las vegas|vegas)$/.test(m[1]))) continue;
    if (m.index! < at || m[1].length > best.length) { best = m[1]; at = m.index!; }
  }
  return best ? best.replace(/\b\p{L}/gu, (x) => x.toUpperCase()) : "";
}
