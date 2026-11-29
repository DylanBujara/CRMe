import type { APIRoute } from "astro";
import { db } from "../../lib/db";

/** Download all your data (people, notes, messages) as a JSON file. */
export const GET: APIRoute = async () => {
  const [contacts, notes, messages, groups, contact_groups] = await Promise.all(
    ["contacts", "notes", "messages", "groups", "contact_groups"].map(async (t) => (await db().prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()).results),
  );
  const date = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), contacts, groups, contact_groups, notes, messages }, null, 2), {
    headers: {
      "content-type": "application/json",
      "content-disposition": `attachment; filename="crme-export-${date}.json"`,
    },
  });
};
