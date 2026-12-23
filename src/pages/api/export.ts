import type { APIRoute } from "astro";
import { db } from "../../lib/db";
import { currentUser } from "../../lib/user";

/** Download all YOUR data (people, groups, notes, messages, settings) as a JSON file. Only this account's rows. */
export const GET: APIRoute = async () => {
  const me = currentUser();
  const q = (sql: string) => db().prepare(sql).bind(me.id).all().then((r) => r.results);
  const [contacts, groups, contact_groups, notes, messages, settings] = await Promise.all([
    q("SELECT * FROM contacts WHERE user_id = ? ORDER BY id"),
    q("SELECT * FROM groups WHERE user_id = ? ORDER BY id"),
    q("SELECT cg.* FROM contact_groups cg JOIN contacts c ON c.id = cg.contact_id WHERE c.user_id = ?"),
    q("SELECT * FROM notes WHERE user_id = ? ORDER BY id"),
    q("SELECT * FROM messages WHERE user_id = ? ORDER BY id"),
    // Preferences only — not private links or internal caches
    q("SELECT key, value FROM user_settings WHERE user_id = ? AND key NOT LIKE '%\\_key' ESCAPE '\\' AND key NOT LIKE '%:%'"),
  ]);
  const date = new Date().toISOString().slice(0, 10);
  const account = { name: me.name, email: me.email };
  return new Response(
    JSON.stringify({ exported_at: new Date().toISOString(), account, contacts, groups, contact_groups, notes, messages, settings }, null, 2),
    {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="merm-export-${date}.json"`,
      },
    },
  );
};
