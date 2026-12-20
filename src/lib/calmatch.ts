/**
 * "Who is this calendar plan with?" — used for Google Calendar and calendar links (Apple / Outlook / any .ics).
 * Only plans that name someone in CRMe come onto the month line (owner's rule: physical plans WITH people —
 * "run with Pat", "beer with Dan", "hockey game with Dad").
 * Matches, in order: a guest's email, a full name, a first name only one person has, or a family word
 * ("dad", "mom", "sister"…) that only one person's relationship has.
 */
import type { Contact } from "./db";

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "'");
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasWord = (hay: string, needle: string) =>
  needle.length > 1 && new RegExp(`(^|[^\\p{L}])${escRe(needle)}('s)?($|[^\\p{L}])`, "u").test(hay);

/** Family / partner words, and the relationship labels each one points to. */
const FAMILY: [string[], RegExp][] = [
  [["dad", "father", "pops", "papa", "daddy"], /\b(dad|father|papa|pops|daddy|step-?dad)\b/],
  [["mom", "mum", "mother", "mommy", "mama"], /\b(mom|mum|mother|mama|mommy|step-?mom)\b/],
  [["brother", "bro"], /\b(brother|bro)\b/],
  [["sister", "sis"], /\b(sister|sis)\b/],
  [["grandma", "nana", "granny", "grandmother", "oma"], /\b(grandma|nana|granny|grandmother|nan|oma)\b/],
  [["grandpa", "grandfather", "gramps", "opa"], /\b(grandpa|grandfather|gramps|opa)\b/],
  [["uncle"], /\buncle\b/],
  [["aunt", "auntie"], /\baunt(ie)?\b/],
  [["wife"], /\bwife\b/],
  [["husband", "hubby"], /\bhusband\b/],
  [["girlfriend", "gf"], /\bgirlfriend\b/],
  [["boyfriend", "bf"], /\bboyfriend\b/],
  [["partner"], /\bpartner\b/],
  [["son"], /\bson\b/],
  [["daughter"], /\bdaughter\b/],
  [["cousin"], /\bcousin\b/],
];

export interface Guest { email?: string; displayName?: string; self?: boolean }

/** Returns a function: (title, guests?) → contact id, or 0 when the plan isn't with anyone in CRMe. */
export function personMatcher(contacts: Contact[]) {
  const firstCount = new Map<string, number>();
  for (const c of contacts) {
    const f = norm(c.name.split(/\s+/)[0] ?? "");
    firstCount.set(f, (firstCount.get(f) ?? 0) + 1);
  }
  // Family word → the ONE person whose relationship says so (none if two people are "brother")
  const family = new Map<string, number>();
  for (const [words, re] of FAMILY) {
    const who = contacts.filter((c) => re.test(norm(c.relationship ?? "")));
    if (who.length === 1) for (const w of words) family.set(w, who[0].id);
  }
  return (rawTitle: string, guests: Guest[] = []): number => {
    const title = norm(rawTitle ?? "");
    const others = guests.filter((g) => !g.self);
    for (const c of contacts) {
      if (c.email && others.some((g) => g.email?.toLowerCase() === c.email.toLowerCase())) return c.id;
      const full = norm(c.name.trim());
      if (full.includes(" ") && (hasWord(title, full) || others.some((g) => norm(g.displayName ?? "") === full))) return c.id;
    }
    for (const c of contacts) {
      const f = norm(c.name.split(/\s+/)[0] ?? "");
      if (f.length >= 2 && firstCount.get(f) === 1 && hasWord(title, f)) return c.id;
    }
    for (const [w, id] of family) if (hasWord(title, w)) return id;
    return 0;
  };
}
