/**
 * Minimal vCard (.vcf) reader for contact cards shared from iPhone / Android Contacts.
 * Runs in the browser. Returns name, best phone number, email and birthday for each card.
 */
export interface CardContact {
  name: string;
  phone: string;
  email: string;
  birthday: string | null; // "MM-DD" or "YYYY-MM-DD"
}

const unescape = (v: string) => v.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();

function parseBirthday(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})/); // 1990-03-14 or 19900314
  if (m) return m[1] === "1604" || m[1] === "0000" ? `${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]}`; // iPhone uses 1604 for "no year"
  m = s.match(/^--(\d{2})-?(\d{2})/); // --0314 or --03-14 (no year)
  return m ? `${m[1]}-${m[2]}` : null;
}

export function parseVCards(text: string): CardContact[] {
  // Unfold continuation lines (lines starting with a space or tab belong to the previous line)
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const out: CardContact[] = [];
  let card: { fn?: string; n?: string; tels: { v: string; score: number }[]; emails: { v: string; score: number }[]; bday?: string } | null = null;

  for (const line of lines) {
    const idx = line.indexOf(":");
    if (idx < 0) continue;
    const head = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const [rawKey, ...params] = head.split(";");
    const key = rawKey.replace(/^[^.]+\./, "").toUpperCase(); // drop "item1." group prefixes
    const p = params.join(";").toUpperCase();

    if (key === "BEGIN" && /VCARD/i.test(value)) card = { tels: [], emails: [] };
    else if (!card) continue;
    else if (key === "END") {
      const nameFromN = () => {
        const [family = "", given = "", middle = ""] = (card!.n ?? "").split(";").map(unescape);
        return [given, middle, family].filter(Boolean).join(" ");
      };
      const name = (card.fn && unescape(card.fn)) || nameFromN();
      const best = (list: { v: string; score: number }[]) => list.sort((a, b) => b.score - a.score)[0]?.v ?? "";
      if (name) out.push({ name, phone: best(card.tels), email: best(card.emails), birthday: card.bday ? parseBirthday(card.bday) : null });
      card = null;
    } else if (key === "FN") card.fn = value;
    else if (key === "N") card.n = value;
    else if (key === "TEL") {
      const v = unescape(value.replace(/^tel:/i, ""));
      if (v) card.tels.push({ v, score: (/CELL|MOBILE|IPHONE/.test(p) ? 2 : 0) + (/PREF/.test(p) ? 1 : 0) });
    } else if (key === "EMAIL") {
      const v = unescape(value);
      if (v) card.emails.push({ v, score: /PREF/.test(p) ? 1 : 0 });
    } else if (key === "BDAY") card.bday = value;
  }
  return out;
}
